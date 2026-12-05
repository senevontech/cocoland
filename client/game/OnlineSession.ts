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
import { botWeapon, unlockedWeapons } from '@shared/weapons';
import { resolveWeaponSwitch } from './weaponSwitch';
import { getMapDefinition, MAP_SUMMARIES } from '@shared/maps';
import { MATCH_FILL_TO, MATCH_MAX_PLAYERS, MATCH_WAIT_MS, pickRotation } from '@shared/matchmaking';
import {
  applyKinematics,
  applySnapshot,
  copyHostFields,
  dynamicSlabIndices,
  GUEST_SEND_HZ,
  idleInput,
  packKinematics,
  packSnapshot,
  quantizeInput,
  SNAPSHOT_HZ,
  type Packed,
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
} from '@shared/types';
import { Matchmaker } from '../net/Matchmaker';
import { RoomChannel, type RoomEvents, type RoomMe, type RoomPeer, type RoomStatus } from '../net/RoomChannel';
import { bannerForEvent } from './eventBanners';
import { GameEngine } from './GameEngine';
import { InputCollector } from './InputCollector';
import type { SessionCallbacks } from './LocalSession';

const BOT_COLORS = ['#6ab089', '#a18867', '#995084', '#ada3aa', '#c27f62', '#c2a65e', '#5e9ea0'];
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
  private me: RoomMe = { userId: null, name: 'Explorer', color: '#678dc9' };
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
  /** Latest position each guest reported for its own runner, applied on the next step */
  private pendingKin = new Map<string, Packed>();
  private slabTail: number[] = [];
  private hostEvents: SimEvent[] = [];
  private simTimer = 0;
  private simLast = 0;
  private accumulator = 0;
  private snapAccum = 0;
  private startTimer = 0;

  // guest: a local copy of the match. My runner is predicted here (no round-trip delay);
  // everything else comes from the host's snapshots and is smoothed for display.
  private gsim: SimulationState | null = null;
  private hostPlayers: PlayerState[] = [];
  private viewPlayers: PlayerState[] = [];
  private viewMonsters: MonsterState[] = [];
  private localIdx = -1;
  private gAccum = 0;
  private sendAccum = 0;
  private snapAt = 0;
  private edges: { jump: boolean; shove: boolean; harpoon: boolean; aim?: [number, number, number] } = { jump: false, shove: false, harpoon: false };
  private holdSince = 0;
  private forceHost = false;
  private activeMode: GameMode = 'race_survival';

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

  /** Hunting weapon this player starts online matches with (set from the loadout) */
  public weapon = 'harpoon';
  /** Player level: decides which weapons they carry */
  public level = 1;
  /** Weapon the player asked to have in hand (number keys / wheel / swap button) */
  private wantWeapon: string | undefined;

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
    this.me = { userId: opts.userId, name: opts.name, color: opts.color, weapon: this.weapon, level: this.level };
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
    this.me = { userId, name, color, weapon: this.weapon, level: this.level };
    this.openRoom((ev) => RoomChannel.join(code, this.me, ev));
  }

  /** Online multiplayer: find a public match (or open one and wait for players). */
  public quickPlay(userId: string | null, name: string, color: string): void {
    this.leaveRoom();
    this.me = { userId, name, color, weapon: this.weapon, level: this.level };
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
    // the match runs in the host's browser: if the host leaves mid-race, everyone else gets
    // the standings so far instead of a dead match
    const sim = this.sim;
    if (this.room?.isHost && sim && sim.phase !== 'ended') {
      this.room.send({
        t: 'end',
        winnerId: computeRankings(sim)[0]?.id ?? null,
        coopSuccess: sim.mode === 'coop' ? false : null,
        reason: 'The host left the match. Standings so far.',
        rankings: computeRankings(sim),
      });
      // let that last message go out before the channel closes
      const room = this.room;
      this.room = null;
      window.setTimeout(() => room.leave(), 500);
    }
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
      onInput: (clientId: string, input: PlayerInput, kin?: Packed) => {
        if (!current()) return;
        if (kin) this.pendingKin.set(clientId, kin);
        const prev = this.remoteInputs.get(clientId);
        // jump / shove / harpoon are edges: keep them until a tick consumes them
        this.remoteInputs.set(clientId, {
          ...input,
          jump: input.jump || !!prev?.jump,
          shove: input.shove || !!prev?.shove,
          harpoon: !!input.harpoon || !!prev?.harpoon,
          aim: input.aim ?? (prev?.harpoon ? prev.aim : undefined),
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
      // a guest left mid-match: they're out, so the race doesn't wait for them
      const present = new Set(peers.map((p) => p.clientId));
      for (const id of [...this.remoteInputs.keys()]) if (!present.has(id)) this.remoteInputs.delete(id);
      for (const p of this.sim.players) {
        if (!p.isBot && !present.has(p.id) && (p.status === 'alive' || p.status === 'catching' || p.status === 'respawning')) {
          p.status = 'eliminated';
        }
      }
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
    const configs: PlayerInitConfig[] = room.players.map((p) => ({
      id: p.clientId, name: p.name, color: p.color, isBot: false, weapon: p.weapon, weapons: unlockedWeapons(p.level),
    }));
    const bots = s.kind === 'mm' ? Math.max(0, MATCH_FILL_TO - configs.length) : Math.max(0, Math.min(s.botCount, MATCH_MAX_PLAYERS - configs.length));
    for (let i = 0; i < bots; i++) {
      configs.push({
        id: `bot-${i + 1}`,
        name: BOT_NAMES[i % BOT_NAMES.length],
        color: BOT_COLORS[i % BOT_COLORS.length],
        isBot: true,
        botDifficulty: s.botDifficulty,
        weapon: botWeapon(s.botDifficulty, i),
      });
    }

    this.botAI = new BotController();
    this.remoteInputs.clear();
    this.pendingKin.clear();
    this.slabTail = [];
    this.hostEvents = [];
    this.sim = createInitialSimulation(map, s.mode, configs, false);
    room.send({ t: 'start', mapId: s.mapId, seed, mode: s.mode, players: this.sim.players, monsters: this.sim.monsters });

    this.simLast = performance.now();
    this.accumulator = 0;
    this.snapAccum = 0;
    this.beginMatch(this.sim.map, this.sim.mode, this.sim.players, this.sim.monsters);
    // The simulation steps in the render loop (smooth, in step with drawing). When the host's
    // tab is hidden the render loop stops, so a timer keeps the match going for everyone else.
    this.simTimer = window.setInterval(() => {
      if (document.hidden) this.hostStep();
    }, 50);
  }

  private hostStep(): void {
    const sim = this.sim;
    const room = this.room;
    if (!sim || !room) return;
    const now = performance.now();
    this.accumulator += Math.min(0.25, (now - this.simLast) / 1000);
    this.simLast = now;

    // guests move their own runners: take their latest reported position, unless the host
    // is in the middle of knocking them back or they're no longer running
    for (const [id, kin] of this.pendingKin) {
      const p = sim.players.find((q) => q.id === id);
      if (p && p.status === 'alive' && p.stunTimer <= 0) applyKinematics(p, kin);
    }
    this.pendingKin.clear();

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      const inputs = new Map<string, PlayerInput>();
      const mine = this.inputs.sample(this.engine.cameraController.yaw);
      this.wantWeapon = resolveWeaponSwitch(sim.players.find((p) => p.id === room.clientId), this.wantWeapon, this.inputs.takeWeaponSwitch());
      mine.weapon = this.wantWeapon;
      this.engine.cameraController.aiming = this.inputs.aiming;
      if (mine.harpoon && this.inputs.aiming) mine.aim = this.engine.aimPoint();
      inputs.set(room.clientId, mine);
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
        this.announce(sim.events, room.clientId, sim.wave);
      }

      this.snapAccum += FIXED_DT;
      if (this.snapAccum >= 1 / SNAPSHOT_HZ || sim.phase === 'ended') {
        this.snapAccum = 0;
        room.send({ t: 'snap', s: packSnapshot(sim, dynamicSlabIndices(sim, this.slabTail), this.hostEvents) });
        this.hostEvents = [];
      }

      if (sim.phase === 'ended') {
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
      this.beginGuest(msg.mapId, msg.seed, msg.mode, msg.players, msg.monsters);
    } else if (msg.t === 'snap' && this.inMatch) {
      this.applyGuestSnapshot(msg.s);
    } else if (msg.t === 'end' && this.inMatch) {
      this.finish(msg.winnerId, msg.coopSuccess, msg.reason, msg.rankings);
    }
  }

  private beginGuest(mapId: MapId, seed: number, mode: GameMode, players: PlayerState[], monsters: MonsterState[]): void {
    const map = getMapDefinition(mapId, seed);
    const configs: PlayerInitConfig[] = players.map((p) => ({ id: p.id, name: p.name, color: p.color, isBot: p.isBot, botDifficulty: p.botDifficulty }));
    const g = createInitialSimulation(map, mode, configs, false);
    g.players = structuredClone(players);
    g.monsters = structuredClone(monsters);
    this.gsim = g;
    this.hostPlayers = structuredClone(players);
    this.localIdx = players.findIndex((p) => p.id === this.localPlayerId);
    this.viewPlayers = players.map((p, i) => (i === this.localIdx ? g.players[i] : structuredClone(p)));
    this.viewMonsters = structuredClone(monsters);
    this.gAccum = 0;
    this.sendAccum = 0;
    this.edges = { jump: false, shove: false, harpoon: false };
    this.holdSince = 0;
    this.forceHost = false;
    this.snapAt = performance.now();
    this.beginMatch(map, mode, this.viewPlayers, this.viewMonsters);
  }

  private applyGuestSnapshot(s: PackedSnapshot): void {
    const g = this.gsim;
    if (!g) return;
    const me = this.localPlayerId;
    // (moving slabs' positions are recomputed from the match clock on the next local step)
    applySnapshot(s, this.hostPlayers, g.monsters, g.slabs);
    for (let i = 0; i < g.players.length; i++) if (i !== this.localIdx && this.hostPlayers[i]) Object.assign(g.players[i], this.hostPlayers[i]);

    g.tick = s.k;
    g.phase = s.ph;
    g.countdownTimer = s.ct;
    g.timeLeft = s.tl;
    g.finishingTimer = s.ft;
    g.wave = s.w;
    g.waveTimer = s.wt;
    g.startShoreSubmerged = s.ss;
    g.bossSince = s.bs ?? null;
    g.bossHp = s.bh ?? 0;
    g.bossPause = s.bp ?? 0;
    g.bossDown = !!s.bd;
    if (Math.abs(g.elapsed - s.e) > 0.3) g.elapsed = s.e;
    this.snapAt = performance.now();

    const events = s.ev ?? [];
    for (const ev of events) {
      // the host knocked / caught / moved my runner: its word wins over my prediction
      // (a shove names the attacker as playerId: only being shoved counts)
      const mine = ev.type === 'shove' ? ev.targetId === me : ev.targetId === me || ev.playerId === me;
      if (mine && HOST_OVERRIDE_EVENTS.has(ev.type)) this.forceHost = true;
    }
    // my own jumps and landings already played locally, without the round trip
    const fresh = events.filter((ev) => !(ev.playerId === me && (ev.type === 'jump' || ev.type === 'land')));
    if (fresh.length) this.renderEvents.push(...fresh);
    this.announce(events, me, s.w);
  }

  /** Keep my predicted runner in line with what the host has decided. */
  private reconcile(now: number): void {
    const g = this.gsim!;
    const mine = g.players[this.localIdx];
    const host = this.hostPlayers[this.localIdx];
    if (!mine || !host) return;
    if (this.forceHost || host.status !== 'alive') {
      Object.assign(mine, host);
      this.forceHost = false;
      this.holdSince = 0;
      return;
    }
    if (mine.status !== 'alive') {
      // I predicted a catch / finish; give the host a moment to agree before taking its word
      if (!this.holdSince) this.holdSince = now;
      else if (now - this.holdSince > 1000) {
        Object.assign(mine, host);
        this.holdSince = 0;
      }
      return;
    }
    this.holdSince = 0;
    // relics only ever add up: keep one I just picked up until the host's snapshot has it too
    const relics = mine.relicMask | host.relicMask;
    copyHostFields(host, mine);
    mine.relicMask = relics;
  }

  private guestFrame(dt: number, now: number): SimEvent[] {
    const g = this.gsim!;
    const room = this.room;
    const mine = g.players[this.localIdx];
    const raw = this.inputs.sample(this.engine.cameraController.yaw);
    this.wantWeapon = resolveWeaponSwitch(g.players[this.localIdx], this.wantWeapon, this.inputs.takeWeaponSwitch());
    this.edges.jump ||= raw.jump;
    this.edges.shove ||= raw.shove;
    this.engine.cameraController.aiming = this.inputs.aiming;
    if (raw.harpoon) {
      // remember where the crosshair was when the trigger was pulled (hip-fire sends none)
      this.edges.harpoon = true;
      this.edges.aim = this.inputs.aiming ? this.engine.aimPoint() : undefined;
    }
    const local: SimEvent[] = [];

    // my runner moves now; shoves and harpoons are the host's call, so they aren't predicted
    this.gAccum += dt;
    // (weapon switches are the host's to make: no local prediction, so the weapon never flickers)
    const myInput: PlayerInput = { ...raw, shove: false, harpoon: false, weapon: undefined };
    while (this.gAccum >= FIXED_DT) {
      this.gAccum -= FIXED_DT;
      const inputs = new Map<string, PlayerInput>();
      for (const p of g.players) inputs.set(p.id, p === mine ? myInput : idleInput());
      stepSimulation(g, inputs, FIXED_DT);
      for (const ev of g.events) if (ev.playerId === mine?.id && (ev.type === 'jump' || ev.type === 'land')) local.push(ev);
      this.reconcile(now);
    }

    this.sendAccum += dt;
    if (room && mine && this.sendAccum >= 1 / GUEST_SEND_HZ) {
      this.sendAccum = 0;
      const input = quantizeInput({ ...raw, jump: this.edges.jump || raw.jump, shove: this.edges.shove, harpoon: this.edges.harpoon, aim: this.edges.harpoon ? this.edges.aim : undefined, weapon: this.wantWeapon });
      room.sendInput(input, mine.status === 'alive' ? packKinematics(mine) : undefined);
      this.edges = { jump: false, shove: false, harpoon: false };
    }

    // everyone else: glide toward where the last snapshot says they are now
    const k = 1 - Math.exp(-dt * 14);
    const age = Math.min(0.25, (now - this.snapAt) / 1000);
    for (let i = 0; i < this.viewPlayers.length; i++) {
      if (i === this.localIdx) continue;
      const v = this.viewPlayers[i];
      const src = g.players[i];
      if (!src) continue;
      const moving = src.status === 'alive';
      const tx = src.x + (moving ? src.vx * age : 0);
      const ty = src.y + (moving ? src.vy * age : 0);
      const tz = src.z + (moving ? src.vz * age : 0);
      const { x, y, z, yaw } = v;
      Object.assign(v, src);
      if (Math.hypot(tx - x, tz - z) > 4) {
        v.x = tx;
        v.y = ty;
        v.z = tz;
      } else {
        v.x = x + (tx - x) * k;
        v.y = y + (ty - y) * k;
        v.z = z + (tz - z) * k;
        v.yaw = lerpAngle(yaw, src.yaw, k);
      }
    }
    for (let i = 0; i < this.viewMonsters.length; i++) {
      const v = this.viewMonsters[i];
      const src = g.monsters[i];
      if (!src) continue;
      const { x, y, z, yaw } = v;
      Object.assign(v, src);
      if (Math.hypot(src.x - x, src.z - z) < 6) {
        v.x = x + (src.x - x) * k;
        v.y = y + (src.y - y) * k;
        v.z = z + (src.z - z) * k;
        v.yaw = lerpAngle(yaw, src.yaw, k);
      }
    }
    return local;
  }

  // ------------------------------------------------------------------ both

  private beginMatch(map: MapDefinition, mode: GameMode, players: PlayerState[], monsters: MonsterState[]): void {
    this.stopRender();
    this.inMatch = true;
    this.wantWeapon = undefined;
    this.roomPlayed = true;
    this.endedEmitted = false;
    this.lastWaveAnnounced = 0;
    this.renderEvents = [];
    this.activeMode = mode;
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
    if (sim) {
      this.hostStep();
      if (!this.sim) return; // the match ended this step
      const events = this.renderEvents;
      this.renderEvents = [];
      this.engine.updateScene(sim.players, sim.slabs, sim.monsters, sim.startShoreSubmerged, events, dt, sim.elapsed, sim.bossSince);
      this.callbacks.onHudUpdate(sim, localId, this.inputs.scoreboardVisible);
      return;
    }

    const g = this.gsim;
    if (!g) return;
    const local = this.guestFrame(dt, now);
    const events = local.length ? [...this.renderEvents, ...local] : this.renderEvents;
    this.renderEvents = [];
    this.engine.updateScene(this.viewPlayers, g.slabs, this.viewMonsters, g.startShoreSubmerged, events, dt, g.elapsed, g.bossSince);
    this.callbacks.onHudUpdate({ ...g, players: this.viewPlayers, monsters: this.viewMonsters }, localId, this.inputs.scoreboardVisible);
  };

  private announce(events: SimEvent[], localId: string | null, wave: number): void {
    if (localId && events.length) this.callbacks.onEvents?.(events, localId);
    for (const ev of events) {
      const banner = bannerForEvent(ev, localId);
      if (banner) this.callbacks.onBanner(...banner);
    }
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
    this.gsim = null;
    this.inMatch = false;
  }
}

/** Events after which the host's position for my runner replaces my prediction */
const HOST_OVERRIDE_EVENTS = new Set<SimEvent['type']>([
  'shove',
  'respawn',
  'water_catch',
  'chomp',
  'monster_hit',
  'monster_bite',
  'serpent_kill',
]);

function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
