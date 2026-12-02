/**
 * Online play over Supabase Realtime, no game server.
 *
 * The host's browser is the authority: it runs the shared simulation (the same code offline
 * play uses), bots included, reads each guest's input and broadcasts snapshots. Guests send
 * input and render snapshots. Two ways in:
 *
 *  - Room (code): someone creates a room, friends join with its 4-character code, the host
 *    picks the settings in the lobby and starts.
 *  - Online multiplayer (queue): the Matchmaker puts searching players into one public room;
 *    its host starts it after MATCH_WAIT_MS (or when full) with bots in the empty seats.
 */
import { BotController } from '@shared/botAI';
import { getMapDefinition, MAP_SUMMARIES } from '@shared/maps';
import { MATCH_FILL_TO, MATCH_MAX_PLAYERS, MATCH_WAIT_MS, pickRotation } from '@shared/matchmaking';
import {
  applySnapshot,
  dynamicSlabIndices,
  idleInput,
  INPUT_KEEPALIVE_MS,
  INPUT_MAX_HZ,
  inputChanged,
  packSnapshot,
  quantizeInput,
  SNAPSHOT_HZ,
  type PackedSnapshot,
  type RoomMessage,
} from '@shared/netcode';
import { computeRankings, createInitialSimulation, FIXED_DT, stepSimulation, type PlayerInitConfig } from '@shared/simulation';
import type {
  BotDifficulty,
  GameMode,
  LobbyState,
  MapDefinition,
  MapId,
  MonsterState,
  PlayerInput,
  PlayerState,
  SimEvent,
  SimulationState,
  SlabRuntimeState,
} from '@shared/types';
import { Matchmaker } from '../net/Matchmaker';
import { RoomChannel, type RoomEvents, type RoomMe, type RoomPeer, type RoomStatus } from '../net/RoomChannel';
import { bannerForEvent } from './eventBanners';
import { GameEngine } from './GameEngine';
import { InputCollector } from './InputCollector';
import type { SessionCallbacks } from './LocalSession';

const BOT_COLORS = ['#ef4444', '#f97316', '#eab308', '#10b981', '#06b6d4', '#8b5cf6', '#ec4899'];
const BOT_NAMES = ['CocoBot', 'LagoonRex', 'DriftKing', 'ReefHopper', 'TideRunner', 'PalmDash', 'SnapDodge'];
const ROTATION_MODES: GameMode[] = ['race_survival', 'respawn_rush', 'last_survivor'];
const ROTATION_MAPS: MapId[] = MAP_SUMMARIES.map((m) => m.id);

/** What the queue screen shows */
export interface QueueState {
  /** searching: looking for a room; gathering: in a room, counting down */
  phase: 'searching' | 'gathering';
  players: Array<{ id: string; name: string; color: string; isHost: boolean }>;
  closesAt: number | null;
  mode: GameMode | null;
  mapId: MapId | null;
}

export interface OnlineCallbacks extends SessionCallbacks {
  /** The room closed under us (host left, connection lost) */
  onDisconnected: (reason: string) => void;
  onError: (message: string) => void;
  onLobbyUpdate: (lobby: LobbyState, localPlayerId: string) => void;
  onQueueUpdate: (queue: QueueState) => void;
  onMatchStart: (map: MapDefinition, mode: GameMode) => void;
}

interface RoomSettings {
  kind: 'room' | 'mm';
  mode: GameMode;
  mapId: MapId;
  botCount: number;
  botDifficulty: BotDifficulty;
  /** Public match: when the host starts it */
  closesAt?: number;
}

export class OnlineSession {
  private room: RoomChannel | null = null;
  private mm: Matchmaker | null = null;
  private me: RoomMe = { userId: null, name: 'Explorer', color: '#38bdf8' };
  private lobby: LobbyState | null = null;
  private inMatch = false;
  /** A match has been played in the current room (its queue screen is over) */
  private roomPlayed = false;
  private readonly inputs = new InputCollector();
  private detachInputs: (() => void) | null = null;

  // host
  private sim: SimulationState | null = null;
  private botAI = new BotController();
  private remoteInputs = new Map<string, PlayerInput>();
  private slabTail: number[] = [];
  private hostEvents: SimEvent[] = [];
  private simTimer = 0;
  private simLast = 0;
  private accumulator = 0;
  private snapAccum = 0;
  private startTimer = 0;

  // guest
  private activeMap: MapDefinition | null = null;
  private activeMode: GameMode = 'race_survival';
  private players: PlayerState[] = [];
  private slabs: SlabRuntimeState[] = [];
  private monsters: MonsterState[] = [];
  private meta: Partial<SimulationState> = {};
  private lastSent: PlayerInput | null = null;
  private lastSentAt = 0;

  // both
  private renderEvents: SimEvent[] = [];
  private rafId = 0;
  private lastFrame = 0;
  private lastWaveAnnounced = 0;
  private endedEmitted = false;

  constructor(
    private readonly engine: GameEngine,
    private readonly callbacks: OnlineCallbacks
  ) {}

  public get localPlayerId(): string | null {
    return this.room?.clientId ?? null;
  }

  /** In a public (matchmade) match rather than a code room */
  public get isQueue(): boolean {
    return this.mm !== null || this.settings()?.kind === 'mm';
  }

  public getLobby(): LobbyState | null {
    return this.lobby;
  }

  // ------------------------------------------------------------------ entry points

  public createRoom(opts: {
    userId: string | null;
    name: string;
    color: string;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }): void {
    this.leaveRoom();
    this.me = { userId: opts.userId, name: opts.name, color: opts.color };
    const settings: RoomSettings = {
      kind: 'room',
      mode: opts.mode,
      mapId: opts.mapId,
      botCount: opts.botCount,
      botDifficulty: opts.botDifficulty,
    };
    this.openRoom((ev) => RoomChannel.host(this.me, { ...settings }, ev));
  }

  public joinRoom(code: string, userId: string | null, name: string, color: string): void {
    this.leaveRoom();
    this.me = { userId, name, color };
    this.openRoom((ev) => RoomChannel.join(code, this.me, ev));
  }

  /** Online multiplayer: find a public match (or open one and wait for players). */
  public quickPlay(userId: string | null, name: string, color: string): void {
    this.leaveRoom();
    this.me = { userId, name, color };
    this.callbacks.onQueueUpdate({ phase: 'searching', players: [], closesAt: null, mode: null, mapId: null });
    const mm = new Matchmaker({
      onHost: () => {
        const { mode, mapId } = pickRotation(ROTATION_MODES, ROTATION_MAPS);
        const settings: RoomSettings = {
          kind: 'mm',
          mode,
          mapId,
          botCount: MATCH_FILL_TO - 1,
          botDifficulty: 'normal',
          closesAt: Date.now() + MATCH_WAIT_MS,
        };
        this.openRoom((ev) => RoomChannel.host(this.me, { ...settings }, ev));
      },
      onJoin: (code) => {
        this.openRoom((ev) => RoomChannel.join(code, this.me, ev));
      },
      onMerge: (code) => {
        window.clearInterval(this.startTimer);
        this.room?.leave();
        this.openRoom((ev) => RoomChannel.join(code, this.me, ev));
      },
      onError: (message) => {
        this.leaveRoom();
        this.callbacks.onDisconnected(message);
      },
    });
    this.mm = mm;
    void mm.start();
  }

  /** Host, code room: change settings from the lobby. */
  public updateLobby(s: { mode: GameMode; mapId: MapId; botCount: number; botDifficulty: BotDifficulty }): void {
    const room = this.room;
    if (!room?.isHost || this.inMatch) return;
    room.setMeta({ mode: s.mode, mapId: s.mapId, botCount: s.botCount, botDifficulty: s.botDifficulty });
    this.publishLobby(room.players);
  }

  public leaveRoom(): void {
    this.stopMatch();
    window.clearInterval(this.startTimer);
    this.mm?.leave();
    this.mm = null;
    this.room?.leave();
    this.room = null;
    this.lobby = null;
  }

  public dispose(): void {
    this.leaveRoom();
  }

  // ------------------------------------------------------------------ room events

  private settings(): RoomSettings | null {
    const m = this.room?.settings as Partial<RoomSettings> | undefined;
    if (!m || (m.kind !== 'room' && m.kind !== 'mm')) return null;
    return m as RoomSettings;
  }

  /** Open a room; events from a room we've since left are ignored. */
  private openRoom(make: (events: RoomEvents) => RoomChannel): void {
    let ch: RoomChannel | null = null;
    const current = () => ch !== null && ch === this.room;
    const events: RoomEvents = {
      onStatus: (status: RoomStatus, note?: string) => {
        if (!current()) return;
        if (status === 'lobby') this.onSeated();
        else if (status === 'error') this.onRoomFailed(note ?? 'Connection lost.');
      },
      onPeers: (peers: RoomPeer[]) => {
        if (current()) this.onPeers(peers);
      },
      onMessage: (msg: RoomMessage) => {
        if (current()) this.onMessage(msg);
      },
      onInput: (clientId: string, input: PlayerInput) => {
        if (!current()) return;
        const prev = this.remoteInputs.get(clientId);
        // jump / shove / harpoon are edges: keep them until a tick consumes them
        this.remoteInputs.set(clientId, {
          ...input,
          jump: input.jump || !!prev?.jump,
          shove: input.shove || !!prev?.shove,
          harpoon: !!input.harpoon || !!prev?.harpoon,
        });
      },
    };
    ch = make(events);
    this.room = ch;
    this.roomPlayed = false;
  }

  private onSeated(): void {
    const room = this.room!;
    const s = this.settings();
    if (this.mm && s?.kind === 'mm') {
      if (room.isHost) {
        this.mm.setHosting(room.code, s.closesAt ?? Date.now(), 1, true);
        this.startTimer = window.setInterval(() => this.checkQueueStart(), 250);
      } else {
        // in a room now: stop advertising as a seeker
        this.mm.leave();
        this.mm = null;
      }
    }
  }

  private onRoomFailed(note: string): void {
    const wasMatch = this.inMatch;
    if (this.mm && !wasMatch) {
      // the room we tried was full / gone: keep searching
      this.room = null;
      this.mm.setSeeking();
      this.callbacks.onQueueUpdate({ phase: 'searching', players: [], closesAt: null, mode: null, mapId: null });
      return;
    }
    if (this.settings()?.kind === 'mm' && !wasMatch && !this.roomPlayed) {
      // the public room's host left before it started: back into the queue
      const me = this.me;
      this.quickPlay(me.userId, me.name, me.color);
      return;
    }
    const seated = this.lobby !== null || wasMatch;
    this.leaveRoom();
    if (seated) this.callbacks.onDisconnected(note);
    else this.callbacks.onError(note);
  }

  private onPeers(peers: RoomPeer[]): void {
    const room = this.room!;
    const s = this.settings();
    if (room.isHost && this.sim) {
      // a guest left mid-match: their runner stands still from now on
      const present = new Set(peers.map((p) => p.clientId));
      for (const id of [...this.remoteInputs.keys()]) if (!present.has(id)) this.remoteInputs.delete(id);
    }
    if (s?.kind === 'mm') {
      if (room.isHost && this.mm) this.mm.setHosting(room.code, s.closesAt ?? Date.now(), peers.length, !this.inMatch && peers.length < MATCH_MAX_PLAYERS);
      if (!this.inMatch && !this.roomPlayed) {
        this.callbacks.onQueueUpdate({
          phase: 'gathering',
          players: peers.map((p) => ({ id: p.clientId, name: p.name, color: p.color, isHost: p.isHost })),
          closesAt: s.closesAt ?? null,
          mode: s.mode,
          mapId: s.mapId,
        });
      }
      return;
    }
    this.publishLobby(peers);
  }

  private publishLobby(peers: RoomPeer[]): void {
    const room = this.room;
    const s = this.settings();
    if (!room || !s) return;
    this.lobby = {
      roomId: room.code,
      code: room.code,
      isPublic: s.kind === 'mm',
      mode: s.mode,
      mapId: s.mapId,
      botCount: Math.max(0, Math.min(MATCH_MAX_PLAYERS - peers.length, s.botCount)),
      botDifficulty: s.botDifficulty,
      inMatch: this.inMatch,
      players: peers.map((p) => ({ id: p.clientId, name: p.name, color: p.color, isHost: p.isHost, ready: true })),
    };
    if (!this.inMatch) this.callbacks.onLobbyUpdate(this.lobby, room.clientId);
  }

  private checkQueueStart(): void {
    const room = this.room;
    const s = this.settings();
    if (!room?.isHost || !s || this.inMatch) return;
    if (Date.now() >= (s.closesAt ?? 0) || room.players.length >= MATCH_MAX_PLAYERS) {
      window.clearInterval(this.startTimer);
      this.mm?.leave();
      this.mm = null;
      this.startMatch();
    }
  }

  // ------------------------------------------------------------------ host

  /** Host: start the match with everyone seated plus bots. */
  public startMatch(): void {
    const room = this.room;
    const s = this.settings();
    if (!room?.isHost || !s || this.inMatch) return;

    const seed = Math.floor(Math.random() * 900000) + 1000;
    const map = getMapDefinition(s.mapId, seed);
    const configs: PlayerInitConfig[] = room.players.map((p) => ({ id: p.clientId, name: p.name, color: p.color, isBot: false }));
    const bots = s.kind === 'mm' ? Math.max(0, MATCH_FILL_TO - configs.length) : Math.max(0, Math.min(s.botCount, MATCH_MAX_PLAYERS - configs.length));
    for (let i = 0; i < bots; i++) {
      configs.push({
        id: `bot-${i + 1}`,
        name: BOT_NAMES[i % BOT_NAMES.length],
        color: BOT_COLORS[i % BOT_COLORS.length],
        isBot: true,
        botDifficulty: s.botDifficulty,
      });
    }

    this.botAI = new BotController();
    this.remoteInputs.clear();
    this.slabTail = [];
    this.hostEvents = [];
    this.sim = createInitialSimulation(map, s.mode, configs, false);
    room.send({ t: 'start', mapId: s.mapId, seed, mode: s.mode, players: this.sim.players, monsters: this.sim.monsters });

    this.beginMatch(this.sim.map, this.sim.mode, this.sim.players, this.sim.monsters);
    this.simLast = performance.now();
    this.accumulator = 0;
    this.snapAccum = 0;
    // the simulation runs on a timer, not the render loop, so it keeps going if the host's
    // tab is in the background (throttled, but not frozen for everyone else)
    this.simTimer = window.setInterval(() => this.hostStep(), 16);
  }

  private hostStep(): void {
    const sim = this.sim;
    const room = this.room;
    if (!sim || !room) return;
    const now = performance.now();
    this.accumulator += Math.min(0.25, (now - this.simLast) / 1000);
    this.simLast = now;

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      const inputs = new Map<string, PlayerInput>();
      inputs.set(room.clientId, this.inputs.sample(this.engine.cameraController.yaw));
      for (const p of sim.players) {
        if (p.isBot) inputs.set(p.id, this.botAI.computeInput(sim, p, FIXED_DT));
        else if (p.id !== room.clientId) inputs.set(p.id, this.remoteInputs.get(p.id) ?? idleInput());
      }
      stepSimulation(sim, inputs, FIXED_DT);
      for (const inp of this.remoteInputs.values()) {
        inp.jump = false;
        inp.shove = false;
        inp.harpoon = false;
      }
      if (sim.events.length) {
        this.hostEvents.push(...sim.events);
        this.renderEvents.push(...sim.events);
        this.announce(sim.events, room.clientId);
      }

      this.snapAccum += FIXED_DT;
      if (this.snapAccum >= 1 / SNAPSHOT_HZ || sim.phase === 'ended') {
        this.snapAccum = 0;
        room.send({ t: 'snap', s: packSnapshot(sim, dynamicSlabIndices(sim, this.slabTail), this.hostEvents) });
        this.hostEvents = [];
      }

      if (sim.phase === 'ended') {
        window.clearInterval(this.simTimer);
        const end = {
          winnerId: sim.winnerId,
          coopSuccess: sim.coopSuccess,
          reason: sim.endReason ?? 'Match complete!',
          rankings: computeRankings(sim),
        };
        room.send({ t: 'end', ...end });
        this.finish(end.winnerId, end.coopSuccess, end.reason, end.rankings);
        return;
      }
    }
  }

  // ------------------------------------------------------------------ guest

  private onMessage(msg: RoomMessage): void {
    if (this.room?.isHost) return;
    if (msg.t === 'start') {
      const map = getMapDefinition(msg.mapId, msg.seed);
      this.beginMatch(map, msg.mode, msg.players, msg.monsters);
    } else if (msg.t === 'snap' && this.inMatch) {
      this.applyGuestSnapshot(msg.s);
    } else if (msg.t === 'end' && this.inMatch) {
      this.finish(msg.winnerId, msg.coopSuccess, msg.reason, msg.rankings);
    }
  }

  private applyGuestSnapshot(s: PackedSnapshot): void {
    applySnapshot(s, this.players, this.monsters, this.slabs);
    this.meta = {
      tick: s.k,
      elapsed: s.e,
      phase: s.ph,
      countdownTimer: s.ct,
      timeLeft: s.tl,
      finishingTimer: s.ft,
      wave: s.w,
      waveTimer: s.wt,
      startShoreSubmerged: s.ss,
    };
    if (s.ev?.length) {
      this.renderEvents.push(...s.ev);
      this.announce(s.ev, this.localPlayerId);
    }
  }

  private sendGuestInput(): void {
    const room = this.room;
    if (!room || room.isHost) return;
    const now = performance.now();
    const input = quantizeInput(this.inputs.sample(this.engine.cameraController.yaw));
    const edge = input.jump || input.shove || !!input.harpoon;
    const due = now - this.lastSentAt >= 1000 / INPUT_MAX_HZ;
    if (edge || (due && inputChanged(this.lastSent, input)) || now - this.lastSentAt >= INPUT_KEEPALIVE_MS) {
      room.sendInput(input);
      this.lastSent = input;
      this.lastSentAt = now;
    }
  }

  // ------------------------------------------------------------------ both

  private beginMatch(map: MapDefinition, mode: GameMode, players: PlayerState[], monsters: MonsterState[]): void {
    this.stopRender();
    this.inMatch = true;
    this.roomPlayed = true;
    this.endedEmitted = false;
    this.lastWaveAnnounced = 0;
    this.renderEvents = [];
    this.activeMap = map;
    this.activeMode = mode;
    this.players = players;
    this.monsters = monsters;
    this.slabs = map.slabs.map((s) => ({
      id: s.id, x: s.x, y: s.y, z: s.z, vx: 0, vy: 0, vz: 0, tiltX: 0, tiltZ: 0,
      sinkPhase: 'idle', sinkTimer: 0, permanentlySunk: false,
    }));
    this.meta = {};
    this.lastSent = null;
    this.lastSentAt = 0;
    this.engine.loadMatchScene(map, mode, players, monsters, this.localPlayerId);
    this.callbacks.onMatchStart(map, mode);
    this.detachInputs = this.inputs.attach(this.engine.renderer.domElement);
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.rafId = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const localId = this.localPlayerId;
    if (!localId) return;

    const sim = this.sim;
    const events = this.renderEvents;
    this.renderEvents = [];

    if (sim) {
      this.engine.updateScene(sim.players, sim.slabs, sim.monsters, sim.startShoreSubmerged, events, dt, sim.elapsed);
      this.callbacks.onHudUpdate(sim, localId, this.inputs.scoreboardVisible);
      return;
    }

    this.sendGuestInput();
    // smooth positions between 10 Hz snapshots
    for (const p of this.players) {
      if (p.status === 'alive') {
        p.x += p.vx * dt * 0.5;
        p.z += p.vz * dt * 0.5;
      }
    }
    this.engine.updateScene(this.players, this.slabs, this.monsters, !!this.meta.startShoreSubmerged, events, dt, this.meta.elapsed ?? 0);
    if (this.activeMap) {
      const hud: SimulationState = {
        map: this.activeMap,
        mode: this.activeMode,
        phase: this.meta.phase ?? 'countdown',
        tick: this.meta.tick ?? 0,
        elapsed: this.meta.elapsed ?? 0,
        countdownTimer: this.meta.countdownTimer ?? 3,
        timeLeft: this.meta.timeLeft ?? 0,
        finishingTimer: this.meta.finishingTimer ?? 0,
        wave: this.meta.wave ?? 0,
        waveTimer: this.meta.waveTimer ?? 0,
        startShoreSubmerged: !!this.meta.startShoreSubmerged,
        players: this.players,
        slabs: this.slabs,
        monsters: this.monsters,
        events: [],
        winnerId: null,
        coopSuccess: null,
        endReason: null,
      };
      this.callbacks.onHudUpdate(hud, localId, this.inputs.scoreboardVisible);
    }
  };

  private announce(events: SimEvent[], localId: string | null): void {
    for (const ev of events) {
      const banner = bannerForEvent(ev, localId);
      if (banner) this.callbacks.onBanner(...banner);
    }
    const wave = this.sim?.wave ?? this.meta.wave ?? 0;
    if (this.activeMode === 'last_survivor' && wave > this.lastWaveAnnounced) {
      this.lastWaveAnnounced = wave;
      this.callbacks.onBanner(`WAVE ${wave}: SLABS ARE SINKING!`, 'danger', 2100);
    }
  }

  private finish(...args: Parameters<SessionCallbacks['onMatchEnd']>): void {
    if (this.endedEmitted) return;
    this.endedEmitted = true;
    this.stopMatch();
    this.callbacks.onMatchEnd(...args);
    // a code room goes back to its lobby for the next round
    if (this.room && this.settings()?.kind === 'room') this.publishLobby(this.room.players);
  }

  private stopRender(): void {
    cancelAnimationFrame(this.rafId);
    this.detachInputs?.();
    this.detachInputs = null;
    this.engine.releasePointerLock();
  }

  /** Stop simulating / rendering the current match (the room stays open). */
  public stopMatch(): void {
    window.clearInterval(this.simTimer);
    this.stopRender();
    this.sim = null;
    this.inMatch = false;
  }
}
