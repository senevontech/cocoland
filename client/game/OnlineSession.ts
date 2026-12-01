import type {
  BotDifficulty,
  ClientMessage,
  GameMode,
  LobbyState,
  MapDefinition,
  MapId,
  MonsterState,
  PlayerRanking,
  PlayerState,
  ServerMessage,
  SimEvent,
  SimulationState,
  SlabRuntimeState,
} from '@shared/types';
import { GameEngine } from './GameEngine';
import { InputCollector } from './InputCollector';
import type { SessionCallbacks } from './LocalSession';

export interface OnlineCallbacks extends SessionCallbacks {
  onConnected: () => void;
  onDisconnected: (reason: string) => void;
  onError: (message: string) => void;
  onLobbyUpdate: (lobby: LobbyState, localPlayerId: string) => void;
  onMatchStart: (map: MapDefinition, mode: GameMode) => void;
}

export class OnlineSession {
  private ws: WebSocket | null = null;
  private localPlayerId: string | null = null;
  private lobby: LobbyState | null = null;
  private inputs = new InputCollector();
  private detachInputs: (() => void) | null = null;

  private activeMap: MapDefinition | null = null;
  private activeMode: GameMode = 'race_survival';
  private latestPlayers: PlayerState[] = [];
  private latestSlabs: SlabRuntimeState[] = [];
  private latestMonsters: MonsterState[] = [];
  private pendingEvents: SimEvent[] = [];
  private simMeta: Partial<SimulationState> = {};

  private rafId = 0;
  private lastTime = 0;
  private inputSendAccum = 0;
  private lastWaveAnnounced = 0;

  constructor(
    private readonly engine: GameEngine,
    private readonly callbacks: OnlineCallbacks
  ) {}

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.callbacks.onConnected();
        resolve();
      };

      ws.onerror = () => {
        reject(new Error('Could not connect to CocoLand multiplayer server.'));
      };

      ws.onclose = () => {
        this.stopRenderLoop();
        this.callbacks.onDisconnected('Disconnected from multiplayer server.');
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data as string) as ServerMessage;
        this.handleServerMessage(msg);
      };
    });
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public createRoom(opts: {
    name: string;
    color: string;
    isPublic: boolean;
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
  }): void {
    this.send({ type: 'create_room', ...opts });
  }

  public joinRoom(code: string, name: string, color: string): void {
    this.send({ type: 'join_room', code, name, color });
  }

  public quickPlay(name: string, color: string): void {
    this.send({ type: 'quick_play', name, color });
  }

  public updateLobby(settings: {
    mode: GameMode;
    mapId: MapId;
    botCount: number;
    botDifficulty: BotDifficulty;
    isPublic: boolean;
  }): void {
    this.send({ type: 'update_lobby', ...settings });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public leaveRoom(): void {
    this.send({ type: 'leave_room' });
    this.stopRenderLoop();
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'error':
        this.callbacks.onError(msg.message);
        break;

      case 'room_joined':
        this.localPlayerId = msg.playerId;
        this.lobby = msg.lobby;
        this.callbacks.onLobbyUpdate(msg.lobby, msg.playerId);
        break;

      case 'lobby_update':
        this.lobby = msg.lobby;
        if (this.localPlayerId) {
          this.callbacks.onLobbyUpdate(msg.lobby, this.localPlayerId);
        }
        break;

      case 'match_start':
        this.activeMap = msg.map;
        this.activeMode = msg.mode;
        this.latestPlayers = msg.players;
        this.latestMonsters = msg.monsters;
        this.latestSlabs = msg.map.slabs.map((s) => ({
          id: s.id,
          x: s.x,
          y: s.y,
          z: s.z,
          vx: 0,
          vy: 0,
          vz: 0,
          tiltX: 0,
          tiltZ: 0,
          sinkPhase: 'idle',
          sinkTimer: 0,
          permanentlySunk: false,
        }));
        this.lastWaveAnnounced = 0;
        this.engine.loadMatchScene(msg.map, msg.mode, msg.players, msg.monsters, this.localPlayerId);
        this.callbacks.onMatchStart(msg.map, msg.mode);
        this.startRenderLoop();
        break;

      case 'snapshot':
        this.latestPlayers = msg.players;
        // Delta: only changed slabs arrive; merge them into the full list
        for (const u of msg.slabs) {
          const { i, ...rt } = u;
          if (i >= 0 && i < this.latestSlabs.length) this.latestSlabs[i] = rt;
        }
        this.latestMonsters = msg.monsters;
        this.simMeta = {
          tick: msg.tick,
          elapsed: msg.elapsed,
          phase: msg.phase,
          countdownTimer: msg.countdownTimer,
          timeLeft: msg.timeLeft,
          finishingTimer: msg.finishingTimer,
          wave: msg.wave,
          waveTimer: msg.waveTimer,
          startShoreSubmerged: msg.startShoreSubmerged,
        };
        if (msg.events.length > 0) {
          this.pendingEvents.push(...msg.events);
          for (const ev of msg.events) {
            if (ev.playerId === this.localPlayerId && ev.type === 'water_catch') {
              this.callbacks.onBanner('LAKE MONSTER CAUGHT YOU!', 'danger', 1700);
            } else if (ev.playerId === this.localPlayerId && ev.type === 'checkpoint') {
              this.callbacks.onBanner('CHECKPOINT ACTIVATED!', 'success', 1600);
            } else if (ev.playerId === this.localPlayerId && ev.type === 'finish') {
              this.callbacks.onBanner('SHORE REACHED!', 'success', 2200);
            }
          }
        }
        if (this.activeMode === 'last_survivor' && msg.wave > this.lastWaveAnnounced) {
          this.lastWaveAnnounced = msg.wave;
          this.callbacks.onBanner(`WAVE ${msg.wave}: SLABS ARE SINKING!`, 'danger', 2100);
        }
        break;

      case 'match_end':
        this.engine.releasePointerLock();
        this.callbacks.onMatchEnd(
          msg.winnerId,
          msg.coopSuccess,
          msg.reason,
          msg.rankings as PlayerRanking[]
        );
        break;
    }
  }

  private startRenderLoop(): void {
    this.stopRenderLoop();
    this.detachInputs = this.inputs.attach(this.engine.renderer.domElement);
    this.lastTime = performance.now();

    const loop = (now: number) => {
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.lastTime) / 1000);
      this.lastTime = now;

      // Send input to authoritative server at ~30Hz (or immediately on jump/shove)
      this.inputSendAccum += dt;
      const sampled = this.inputs.sample(this.engine.cameraController.yaw);
      if (sampled.jump || sampled.shove || this.inputSendAccum >= 1 / 30) {
        this.inputSendAccum = 0;
        this.send({ type: 'input', input: sampled });
      }

      // Smoothly extrapolate player positions between 20Hz server snapshots
      for (const p of this.latestPlayers) {
        if (p.status === 'alive') {
          p.x += p.vx * dt * 0.45;
          p.z += p.vz * dt * 0.45;
        }
      }

      const events = this.pendingEvents;
      this.pendingEvents = [];

      this.engine.updateScene(
        this.latestPlayers,
        this.latestSlabs,
        this.latestMonsters,
        Boolean(this.simMeta.startShoreSubmerged),
        events,
        dt,
        this.simMeta.elapsed ?? 0
      );

      if (this.activeMap && this.localPlayerId) {
        const hudState: SimulationState = {
          map: this.activeMap,
          mode: this.activeMode,
          phase: this.simMeta.phase ?? 'playing',
          tick: this.simMeta.tick ?? 0,
          elapsed: this.simMeta.elapsed ?? 0,
          countdownTimer: this.simMeta.countdownTimer ?? 0,
          timeLeft: this.simMeta.timeLeft ?? 0,
          finishingTimer: this.simMeta.finishingTimer ?? 0,
          wave: this.simMeta.wave ?? 0,
          waveTimer: this.simMeta.waveTimer ?? 0,
          startShoreSubmerged: Boolean(this.simMeta.startShoreSubmerged),
          players: this.latestPlayers,
          slabs: this.latestSlabs,
          monsters: this.latestMonsters,
          events: [],
          winnerId: null,
          coopSuccess: null,
          endReason: null,
        };
        this.callbacks.onHudUpdate(hudState, this.localPlayerId, this.inputs.scoreboardVisible);
      }
    };

    this.rafId = requestAnimationFrame(loop);
  }

  public stopRenderLoop(): void {
    cancelAnimationFrame(this.rafId);
    this.detachInputs?.();
    this.detachInputs = null;
    this.engine.releasePointerLock();
  }

  public dispose(): void {
    this.stopRenderLoop();
    this.ws?.close();
    this.ws = null;
  }

  public getLobby(): LobbyState | null {
    return this.lobby;
  }
}
