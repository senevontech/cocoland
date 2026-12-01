import type { WebSocket } from 'ws';
import { BotController } from '../shared/botAI.js';
import { getMapDefinition } from '../shared/maps.js';
import {
  computeRankings,
  createInitialSimulation,
  FIXED_DT,
  stepSimulation,
  type PlayerInitConfig,
} from '../shared/simulation.js';
import type {
  BotDifficulty,
  GameMode,
  LobbyPlayer,
  LobbyState,
  MapId,
  PlayerInput,
  ServerMessage,
  SimEvent,
  SimulationState,
  SlabRuntimeState,
} from '../shared/types.js';

export interface ConnectedClient {
  id: string;
  name: string;
  color: string;
  ws: WebSocket;
  latestInput: PlayerInput;
}

const BOT_COLORS = ['#ef4444', '#f97316', '#eab308', '#10b981', '#06b6d4', '#8b5cf6', '#ec4899'];
const BOT_NAMES = ['CocoBot', 'LagoonRex', 'DriftKing', 'ReefHopper', 'TideRunner', 'PalmDash', 'SnapDodge'];

export class Room {
  public readonly roomId: string;
  public readonly code: string;
  public isPublic: boolean;
  public mode: GameMode;
  public mapId: MapId;
  public botCount: number;
  public botDifficulty: BotDifficulty;
  public hostId: string;

  public readonly clients = new Map<string, ConnectedClient>();
  private sim: SimulationState | null = null;
  private botAI = new BotController();
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = 0;
  private accumulator = 0;
  private snapshotCounter = 0;
  /** Snapshots left to keep re-sending a slab after it last changed */
  private slabTail: number[] = [];
  private pendingEvents: SimEvent[] = [];

  constructor(opts: {
    roomId: string;
    code: string;
    host: ConnectedClient;
    isPublic: boolean;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }) {
    this.roomId = opts.roomId;
    this.code = opts.code;
    this.hostId = opts.host.id;
    this.isPublic = opts.isPublic;
    this.mode = opts.mode;
    this.mapId = opts.mapId;
    this.botCount = Math.max(0, Math.min(7, opts.botCount));
    this.botDifficulty = opts.botDifficulty;
    this.clients.set(opts.host.id, opts.host);
  }

  public get inMatch(): boolean {
    return this.sim !== null && this.sim.phase !== 'ended';
  }

  public getLobbyState(): LobbyState {
    const players: LobbyPlayer[] = Array.from(this.clients.values()).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      isHost: c.id === this.hostId,
      ready: true,
    }));

    return {
      roomId: this.roomId,
      code: this.code,
      isPublic: this.isPublic,
      mode: this.mode,
      mapId: this.mapId,
      botCount: this.botCount,
      botDifficulty: this.botDifficulty,
      inMatch: this.inMatch,
      players,
    };
  }

  public addClient(client: ConnectedClient): void {
    this.clients.set(client.id, client);
    this.sendTo(client, {
      type: 'room_joined',
      playerId: client.id,
      lobby: this.getLobbyState(),
    });
    this.broadcastLobby();
  }

  public removeClient(clientId: string): void {
    this.clients.delete(clientId);
    if (this.clients.size === 0) {
      this.stopLoop();
      return;
    }
    if (this.hostId === clientId) {
      const nextHost = this.clients.keys().next().value;
      if (nextHost) this.hostId = nextHost;
    }
    this.broadcastLobby();
  }

  public updateLobbySettings(
    requesterId: string,
    settings: {
      mode: GameMode;
      mapId: MapId;
      botCount: number;
      botDifficulty: BotDifficulty;
      isPublic: boolean;
    }
  ): void {
    if (requesterId !== this.hostId || this.inMatch) return;
    this.mode = settings.mode;
    this.mapId = settings.mapId;
    this.botCount = Math.max(0, Math.min(8 - this.clients.size, settings.botCount));
    this.botDifficulty = settings.botDifficulty;
    this.isPublic = settings.isPublic;
    this.broadcastLobby();
  }

  public startMatch(requesterId: string): void {
    if (requesterId !== this.hostId || this.inMatch) return;

    const seed = Math.floor(Math.random() * 900000) + 1000;
    const map = getMapDefinition(this.mapId, seed);

    const playerConfigs: PlayerInitConfig[] = [];
    for (const c of this.clients.values()) {
      playerConfigs.push({
        id: c.id,
        name: c.name,
        color: c.color,
        isBot: false,
      });
    }

    const totalBots = Math.min(this.botCount, Math.max(0, 8 - playerConfigs.length));
    for (let i = 0; i < totalBots; i++) {
      playerConfigs.push({
        id: `bot-${i + 1}`,
        name: BOT_NAMES[i % BOT_NAMES.length],
        color: BOT_COLORS[i % BOT_COLORS.length],
        isBot: true,
        botDifficulty: this.botDifficulty,
      });
    }

    this.botAI = new BotController();
    this.pendingEvents = [];
    this.sim = createInitialSimulation(map, this.mode, playerConfigs, false);

    this.broadcast({
      type: 'match_start',
      map: this.sim.map,
      mode: this.sim.mode,
      players: this.sim.players,
      monsters: this.sim.monsters,
    });
    this.broadcastLobby();

    this.stopLoop();
    this.lastTickTime = Date.now();
    this.accumulator = 0;
    this.snapshotCounter = 0;
    this.slabTail = [];

    this.tickInterval = setInterval(() => this.stepLoop(), 16);
  }

  private stepLoop(): void {
    if (!this.sim) return;

    const now = Date.now();
    const frameDt = Math.min(0.1, (now - this.lastTickTime) / 1000);
    this.lastTickTime = now;
    this.accumulator += frameDt;

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      const inputs = new Map<string, PlayerInput>();
      for (const client of this.clients.values()) {
        inputs.set(client.id, client.latestInput);
        // Clear one-shot jump/shove edge flags after consuming a tick if needed;
        // jump buffer handles brief holds, shove has cooldown.
      }
      for (const p of this.sim.players) {
        if (p.isBot) {
          inputs.set(p.id, this.botAI.computeInput(this.sim, p, FIXED_DT));
        }
      }

      stepSimulation(this.sim, inputs, FIXED_DT);
      if (this.sim.events.length > 0) {
        this.pendingEvents.push(...this.sim.events);
      }

      this.snapshotCounter += 1;
      if (this.snapshotCounter >= 3) {
        // 20 Hz network snapshots
        this.snapshotCounter = 0;
        this.broadcastSnapshot();
      }

      if (this.sim.phase === 'ended') {
        this.broadcastSnapshot();
        this.broadcast({
          type: 'match_end',
          winnerId: this.sim.winnerId,
          coopSuccess: this.sim.coopSuccess,
          reason: this.sim.endReason ?? 'Match ended!',
          rankings: computeRankings(this.sim),
        });
        this.stopLoop();
        this.broadcastLobby();
        return;
      }
    }
  }

  private broadcastSnapshot(): void {
    if (!this.sim) return;
    const events = this.pendingEvents;
    this.pendingEvents = [];

    this.broadcast({
      type: 'snapshot',
      tick: this.sim.tick,
      elapsed: this.sim.elapsed,
      phase: this.sim.phase,
      countdownTimer: this.sim.countdownTimer,
      timeLeft: this.sim.timeLeft,
      finishingTimer: this.sim.finishingTimer,
      wave: this.sim.wave,
      waveTimer: this.sim.waveTimer,
      startShoreSubmerged: this.sim.startShoreSubmerged,
      players: this.sim.players,
      slabs: this.dynamicSlabs(),
      monsters: this.sim.monsters,
      events,
    });
  }

  /**
   * Square maps have ~250 slabs but most are static. Send only the moving /
   * sinking / settling ones (plus a few snapshots after they come to rest).
   */
  private dynamicSlabs(): Array<SlabRuntimeState & { i: number }> {
    const sim = this.sim!;
    const out: Array<SlabRuntimeState & { i: number }> = [];
    if (this.slabTail.length !== sim.slabs.length) this.slabTail = new Array(sim.slabs.length).fill(3);
    for (let i = 0; i < sim.slabs.length; i++) {
      const rt = sim.slabs[i];
      const def = sim.map.slabs[i];
      const active =
        def.type === 'moving' ||
        rt.sinkPhase !== 'idle' ||
        rt.permanentlySunk ||
        Math.abs(rt.tiltX) + Math.abs(rt.tiltZ) > 0.002 ||
        Math.abs(rt.y - def.y) > 0.001;
      if (active) this.slabTail[i] = 3;
      if (this.slabTail[i] > 0) {
        if (!active) this.slabTail[i]--;
        out.push({ ...rt, i });
      }
    }
    return out;
  }

  public setClientInput(clientId: string, input: PlayerInput): void {
    const client = this.clients.get(clientId);
    if (client) {
      client.latestInput = input;
    }
  }

  public broadcastLobby(): void {
    this.broadcast({ type: 'lobby_update', lobby: this.getLobbyState() });
  }

  public sendTo(client: ConnectedClient, msg: ServerMessage): void {
    if (client.ws.readyState === 1) {
      client.ws.send(JSON.stringify(msg));
    }
  }

  public broadcast(msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.ws.readyState === 1) {
        c.ws.send(payload);
      }
    }
  }

  public stopLoop(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }
}
