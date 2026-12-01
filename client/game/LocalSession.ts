import { BotController } from '@shared/botAI';
import { getMapDefinition } from '@shared/maps';
import {
  computeRankings,
  createInitialSimulation,
  FIXED_DT,
  stepSimulation,
  type PlayerInitConfig,
} from '@shared/simulation';
import type {
  BotDifficulty,
  GameMode,
  MapId,
  PlayerInput,
  PlayerRanking,
  SimulationState,
} from '@shared/types';
import { GameEngine } from './GameEngine';
import { InputCollector } from './InputCollector';

const BOT_COLORS = ['#ef4444', '#f97316', '#eab308', '#10b981', '#06b6d4', '#8b5cf6', '#ec4899'];
const BOT_NAMES = ['CocoBot', 'LagoonRex', 'DriftKing', 'ReefHopper', 'TideRunner', 'PalmDash', 'SnapDodge'];

export interface LocalMatchOptions {
  playerName: string;
  playerColor: string;
  mode: GameMode;
  mapId: MapId;
  botCount: number;
  botDifficulty: BotDifficulty;
}

export interface SessionCallbacks {
  onHudUpdate: (state: SimulationState, localPlayerId: string, scoreboardOpen: boolean) => void;
  onBanner: (text: string, tone: 'info' | 'danger' | 'success', durationMs?: number) => void;
  onMatchEnd: (
    winnerId: string | null,
    coopSuccess: boolean | null,
    reason: string,
    rankings: PlayerRanking[]
  ) => void;
}

export class LocalSession {
  private readonly sim: SimulationState;
  private readonly localId = 'local-1';
  private readonly botAI = new BotController();
  private readonly inputs = new InputCollector();
  private detachInputs: (() => void) | null = null;
  private rafId = 0;
  private paused = false;
  private lastTime = 0;
  private accumulator = 0;
  private endedEmitted = false;
  private lastWaveAnnounced = 0;

  constructor(
    private readonly engine: GameEngine,
    opts: LocalMatchOptions,
    private readonly callbacks: SessionCallbacks
  ) {
    const seed = Math.floor(Math.random() * 900000) + 1000;
    const map = getMapDefinition(opts.mapId, seed);

    const players: PlayerInitConfig[] = [
      {
        id: this.localId,
        name: opts.playerName || 'Explorer',
        color: opts.playerColor || '#38bdf8',
        isBot: false,
      },
    ];

    const count = Math.max(1, Math.min(7, opts.botCount));
    for (let i = 0; i < count; i++) {
      players.push({
        id: `bot-${i + 1}`,
        name: BOT_NAMES[i % BOT_NAMES.length],
        color: BOT_COLORS[i % BOT_COLORS.length],
        isBot: true,
        botDifficulty: opts.botDifficulty,
      });
    }

    this.sim = createInitialSimulation(map, opts.mode, players, false);
    this.engine.loadMatchScene(this.sim.map, this.sim.mode, this.sim.players, this.sim.monsters, this.localId);
    this.detachInputs = this.inputs.attach(this.engine.renderer.domElement);
  }

  public start(): void {
    this.lastTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const frameDt = Math.min(0.1, (now - this.lastTime) / 1000);
      this.lastTime = now;
      // Paused (e.g. phone rotated to portrait): freeze the simulation, keep nothing queued
      if (this.paused) {
        this.accumulator = 0;
        return;
      }
      this.accumulator += frameDt;

      const collectedEvents = [];

      while (this.accumulator >= FIXED_DT) {
        this.accumulator -= FIXED_DT;
        const inputMap = new Map<string, PlayerInput>();
        inputMap.set(this.localId, this.inputs.sample(this.engine.cameraController.yaw));

        for (const p of this.sim.players) {
          if (p.isBot) {
            inputMap.set(p.id, this.botAI.computeInput(this.sim, p, FIXED_DT));
          }
        }

        stepSimulation(this.sim, inputMap, FIXED_DT);
        if (this.sim.events.length > 0) {
          collectedEvents.push(...this.sim.events);
        }
      }

      // Check local banners
      for (const ev of collectedEvents) {
        if (ev.playerId === this.localId && ev.type === 'water_catch') {
          this.callbacks.onBanner('LAKE MONSTER CAUGHT YOU!', 'danger', 1700);
        } else if (ev.playerId === this.localId && ev.type === 'checkpoint') {
          this.callbacks.onBanner('CHECKPOINT ACTIVATED!', 'success', 1600);
        } else if (ev.playerId === this.localId && ev.type === 'finish') {
          this.callbacks.onBanner('SHORE REACHED!', 'success', 2200);
        }
      }

      if (this.sim.mode === 'last_survivor' && this.sim.wave > this.lastWaveAnnounced) {
        this.lastWaveAnnounced = this.sim.wave;
        this.callbacks.onBanner(`WAVE ${this.sim.wave}: SLABS ARE SINKING!`, 'danger', 2100);
      }

      this.engine.updateScene(
        this.sim.players,
        this.sim.slabs,
        this.sim.monsters,
        this.sim.startShoreSubmerged,
        collectedEvents,
        frameDt,
        this.sim.elapsed
      );

      this.callbacks.onHudUpdate(this.sim, this.localId, this.inputs.scoreboardVisible);

      if (this.sim.phase === 'ended' && !this.endedEmitted) {
        this.endedEmitted = true;
        this.engine.releasePointerLock();
        this.callbacks.onMatchEnd(
          this.sim.winnerId,
          this.sim.coopSuccess,
          this.sim.endReason ?? 'Match complete!',
          computeRankings(this.sim)
        );
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  /** Freeze / resume the offline simulation (time does not advance while paused). */
  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.lastTime = performance.now();
  }

  public stop(): void {
    cancelAnimationFrame(this.rafId);
    this.detachInputs?.();
    this.detachInputs = null;
    this.engine.releasePointerLock();
  }
}
