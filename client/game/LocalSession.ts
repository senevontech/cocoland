import { bannerForEvent } from './eventBanners';
import { BotController } from '@shared/botAI';
import { getMapDefinition } from '@shared/maps';
import { botWeapon } from '@shared/weapons';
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
  SimEvent,
  SimulationState,
} from '@shared/types';
import { GameEngine, GHOST_HZ } from './GameEngine';
import { resolveWeaponSwitch } from './weaponSwitch';
import { InputCollector } from './InputCollector';

const BOT_COLORS = ['#6ab089', '#a18867', '#995084', '#ada3aa', '#c27f62', '#c2a65e', '#5e9ea0'];
const BOT_NAMES = ['CocoBot', 'LagoonRex', 'DriftKing', 'ReefHopper', 'TideRunner', 'PalmDash', 'SnapDodge'];

export interface LocalMatchOptions {
  playerName: string;
  playerColor: string;
  mode: GameMode;
  mapId: MapId;
  botCount: number;
  botDifficulty: BotDifficulty;
  /** Hunting weapon (shared/weapons.ts) */
  weapon?: string;
  /** Every weapon the player carries (their unlocked ones) */
  arsenal?: string[];
  /** Daily Lake run: the day (YYYY-MM-DD); the map seed comes from it */
  daily?: string;
  /** Map seed (Daily Lake); random otherwise */
  seed?: number;
}

export interface SessionCallbacks {
  onHudUpdate: (state: SimulationState, localPlayerId: string, scoreboardOpen: boolean) => void;
  onBanner: (text: string, tone: 'info' | 'danger' | 'success', durationMs?: number) => void;
  /** Every simulation event this frame (for stats, XP, codex) */
  onEvents?: (events: SimEvent[], localPlayerId: string) => void;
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
  private slowUntil = 0;
  private ghostKey: string | null = null;
  /** Weapon the player asked to have in hand (number keys / wheel / swap button) */
  private wantWeapon: string | undefined;
  /** This run, recorded for a ghost: [x, y, z, yaw] every 1/GHOST_HZ s of match time */
  private readonly record: number[] = [];

  constructor(
    private readonly engine: GameEngine,
    opts: LocalMatchOptions,
    private readonly callbacks: SessionCallbacks
  ) {
    const seed = opts.seed ?? Math.floor(Math.random() * 900000) + 1000;
    const map = getMapDefinition(opts.mapId, seed);

    const players: PlayerInitConfig[] = [
      {
        id: this.localId,
        name: opts.playerName || 'Explorer',
        color: opts.playerColor || '#678dc9',
        isBot: false,
        weapon: opts.weapon,
        weapons: opts.arsenal,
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
        weapon: botWeapon(opts.botDifficulty, i),
      });
    }

    this.sim = createInitialSimulation(map, opts.mode, players, false);
    this.engine.loadMatchScene(this.sim.map, this.sim.mode, this.sim.players, this.sim.monsters, this.localId);
    // Personal-best ghost (courses that stay the same between matches, and the Daily Lake)
    this.ghostKey = opts.daily ? `daily:${opts.daily}` : opts.mapId === 'procedural' ? null : `${opts.mapId}:${opts.mode}`;
    const ghost = this.ghostKey ? loadGhost(this.ghostKey) : null;
    this.engine.setGhost(ghost?.f ?? null, this.sim.players[0]);
    this.detachInputs = this.inputs.attach(this.engine.renderer.domElement);
  }

  public start(): void {
    this.lastTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const frameDt = Math.min(0.1, (now - this.lastTime) / 1000) * (now < this.slowUntil ? 0.35 : 1);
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
        const mine = this.inputs.sample(this.engine.cameraController.yaw);
        this.wantWeapon = resolveWeaponSwitch(this.sim.players[0], this.wantWeapon, this.inputs.takeWeaponSwitch());
        mine.weapon = this.wantWeapon;
        // aiming: the shot goes exactly through the crosshair; hip-fire picks the creature you face
        this.engine.cameraController.aiming = this.inputs.aiming;
        if (mine.harpoon && this.inputs.aiming) mine.aim = this.engine.aimPoint();
        inputMap.set(this.localId, mine);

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
        const banner = bannerForEvent(ev, this.localId);
        if (banner) this.callbacks.onBanner(...banner);
        // a close call slows time for a heartbeat (offline only: online the host keeps the clock)
        if (ev.type === 'close_call' && ev.playerId === this.localId) this.slowUntil = now + 450;
      }
      if (collectedEvents.length) this.callbacks.onEvents?.(collectedEvents, this.localId);

      if (this.sim.mode === 'last_survivor' && this.sim.wave > this.lastWaveAnnounced) {
        this.lastWaveAnnounced = this.sim.wave;
        this.callbacks.onBanner(`WAVE ${this.sim.wave}: SLABS ARE SINKING!`, 'danger', 2100);
      }

      // record this run, replay the best one
      const me = this.sim.players[0];
      if (this.sim.phase === 'playing' && this.ghostKey && this.record.length / 4 < this.sim.elapsed * GHOST_HZ) {
        const r2 = (v: number) => Math.round(v * 100) / 100;
        this.record.push(r2(me.x), r2(me.y), r2(me.z), r2(me.yaw));
      }
      this.engine.updateGhost(this.sim.elapsed, frameDt);

      this.engine.updateScene(
        this.sim.players,
        this.sim.slabs,
        this.sim.monsters,
        this.sim.startShoreSubmerged,
        collectedEvents,
        frameDt,
        this.sim.elapsed,
        this.sim.bossSince
      );

      this.callbacks.onHudUpdate(this.sim, this.localId, this.inputs.scoreboardVisible);

      if (this.sim.phase === 'ended' && !this.endedEmitted) {
        const fin = this.sim.players[0].finishTime;
        if (this.ghostKey && fin !== null) saveGhostIfBest(this.ghostKey, fin, this.record);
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

// --- Ghost storage (this device) ---------------------------------------------------

interface StoredGhost {
  /** finish time (s) */
  t: number;
  /** frames: [x, y, z, yaw] at GHOST_HZ */
  f: number[];
}

function loadGhost(key: string): StoredGhost | null {
  try {
    const raw = localStorage.getItem(`cocoland-ghost:${key}`);
    const g = raw ? (JSON.parse(raw) as StoredGhost) : null;
    return g && Array.isArray(g.f) && typeof g.t === 'number' ? g : null;
  } catch {
    return null;
  }
}

function saveGhostIfBest(key: string, time: number, frames: number[]): void {
  const prev = loadGhost(key);
  if (prev && prev.t <= time) return;
  try {
    localStorage.setItem(`cocoland-ghost:${key}`, JSON.stringify({ t: Math.round(time * 100) / 100, f: frames }));
  } catch {
    /* storage full: no ghost this time */
  }
}
