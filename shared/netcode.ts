/**
 * Wire format for online matches (Supabase Realtime broadcast).
 *
 * The host's browser runs the simulation and broadcasts snapshots. Realtime bills per message
 * and per byte, so snapshots are positional arrays: only the fields that change during a match,
 * numbers rounded, and only slabs that are moving. Fields that never change (names, colours,
 * monster kinds) arrive once in the `start` message.
 */
import type {
  GameMode,
  MapId,
  MonsterState,
  PlayerInput,
  PlayerRanking,
  PlayerState,
  SimEvent,
  SimulationState,
  SlabRuntimeState,
} from './types';

/** Snapshot rate. 10 Hz keeps an 8-player match inside Realtime's free-tier message budget. */
export const SNAPSHOT_HZ = 10;
/**
 * Guests report input + their own position this often. Guests move their own runner locally
 * (no round-trip delay); the host takes the reported position and stays in charge of everything
 * else: catches, health, shoves, checkpoints, finishing.
 */
export const GUEST_SEND_HZ = 15;

const PLAYER_KEYS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'grounded', 'standingSlabId', 'status',
  'coyoteTimer', 'jumpBufferTimer', 'shoveCooldown', 'shoveAnimTimer', 'stunTimer', 'catchTimer',
  'respawnTimer', 'checkpointIndex', 'checkpointX', 'checkpointY', 'checkpointZ', 'finishTime',
  'maxProgressZ', 'survivalTime', 'deaths', 'shovesLanded', 'health', 'sinceHurt', 'hurtGrace',
  'harpoonCooldown', 'swimming', 'lastProcessedInputSeq', 'relicMask', 'bounty', 'huntBuff', 'tideHit', 'bossDamage', 'combo', 'bestCombo', 'comboSlab', 'ammo', 'reloadTimer', 'weapon', 'mags', 'switchTimer',
] as const satisfies readonly (keyof PlayerState)[];

/** What a guest reports about its own runner */
const KIN_KEYS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'grounded', 'standingSlabId'] as const satisfies readonly (keyof PlayerState)[];

/** Fields only the host decides; a guest's predicted runner takes these from snapshots */
const HOST_KEYS = PLAYER_KEYS.filter(
  (k) => !(KIN_KEYS as readonly string[]).includes(k) && k !== 'coyoteTimer' && k !== 'jumpBufferTimer'
) as Array<keyof PlayerState>;

const MONSTER_KEYS = [
  'homeX', 'homeZ', 'x', 'y', 'z', 'yaw', 'patrolPhase', 'mode', 'targetPlayerId', 'actionTimer',
  'jawOpen', 'strikeX', 'strikeY', 'strikeZ', 'strikeWindup', 'strikeCooldown', 'gripX', 'gripY',
  'gripZ', 'gripSlabId', 'rise', 'hp', 'life',
] as const satisfies readonly (keyof MonsterState)[];

const SLAB_KEYS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'tiltX', 'tiltZ', 'sinkPhase', 'sinkTimer', 'permanentlySunk',
] as const satisfies readonly (keyof SlabRuntimeState)[];

export type Packed = Array<number | string | boolean | null>;

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function pack<T extends object>(obj: T, keys: readonly (keyof T)[]): Packed {
  return keys.map((k) => {
    const v = obj[k] as unknown;
    if (typeof v === 'number') return r3(v);
    if (v === undefined) return null;
    return v as string | boolean | null;
  });
}

/** Optional fields: sent as null when unset, restored as undefined. */
const OPTIONAL = new Set<string>(['swimming', 'rise', 'gripX', 'gripY', 'gripZ', 'gripSlabId', 'hp', 'life']);

function unpackInto<T extends object>(target: T, keys: readonly (keyof T)[], vals: unknown): void {
  if (!Array.isArray(vals)) return;
  const t = target as Record<keyof T, unknown>;
  for (let i = 0; i < keys.length && i < vals.length; i++) {
    const v = vals[i];
    t[keys[i]] = v === null && OPTIONAL.has(keys[i] as string) ? undefined : v;
  }
}

export interface PackedSnapshot {
  k: number; // tick
  e: number; // elapsed
  ph: SimulationState['phase'];
  ct: number;
  tl: number;
  ft: number;
  w: number;
  wt: number;
  ss: boolean;
  /** When the leviathan rose (null: asleep) */
  bs: number | null;
  /** Leviathan: damage taken, seconds stalled, driven off */
  bh: number;
  bp: number;
  bd: boolean;
  p: Packed[]; // players, in `start` order
  m: Packed[]; // monsters, in `start` order
  s: Array<[number, ...Packed]>; // [slab index, ...fields] for slabs that moved
  ev: SimEvent[];
}

export function packSnapshot(sim: SimulationState, slabIdx: number[], events: SimEvent[]): PackedSnapshot {
  return {
    k: sim.tick,
    e: r3(sim.elapsed),
    ph: sim.phase,
    ct: r3(sim.countdownTimer),
    tl: r3(sim.timeLeft),
    ft: r3(sim.finishingTimer),
    w: sim.wave,
    wt: r3(sim.waveTimer),
    ss: sim.startShoreSubmerged,
    bs: sim.bossSince,
    bh: sim.bossHp,
    bp: Math.round(sim.bossPause * 1000) / 1000,
    bd: sim.bossDown,
    p: sim.players.map((p) => pack(p, PLAYER_KEYS)),
    m: sim.monsters.map((m) => pack(m, MONSTER_KEYS)),
    s: slabIdx.map((i) => [i, ...pack(sim.slabs[i], SLAB_KEYS)] as [number, ...Packed]),
    ev: events.map((e) => ({ ...e, x: r3(e.x), y: r3(e.y), z: r3(e.z) })),
  };
}

/** Apply a snapshot onto the guest's copies (created from the `start` message). */
export function applySnapshot(
  snap: PackedSnapshot,
  players: PlayerState[],
  monsters: MonsterState[],
  slabs: SlabRuntimeState[]
): void {
  snap.p?.forEach((vals, i) => players[i] && unpackInto(players[i], PLAYER_KEYS, vals));
  snap.m?.forEach((vals, i) => monsters[i] && unpackInto(monsters[i], MONSTER_KEYS, vals));
  for (const row of snap.s ?? []) {
    if (!Array.isArray(row)) continue;
    const [i, ...vals] = row;
    if (typeof i === 'number' && slabs[i]) unpackInto(slabs[i], SLAB_KEYS, vals);
  }
}

export function packKinematics(p: PlayerState): Packed {
  return pack(p, KIN_KEYS);
}

export function applyKinematics(p: PlayerState, vals: unknown): void {
  unpackInto(p, KIN_KEYS, vals);
}

/** Copy the host-decided fields (status, health, timers, progress...) from `from` onto `to`. */
export function copyHostFields(from: PlayerState, to: PlayerState): void {
  const src = from as unknown as Record<string, unknown>;
  const dst = to as unknown as Record<string, unknown>;
  for (const k of HOST_KEYS) dst[k] = src[k];
}

/**
 * Slabs worth sending this snapshot: the moving / sinking / tilted ones, plus a few snapshots
 * after they settle so the guest sees them come to rest. `tail` is the host's per-slab counter.
 */
export function dynamicSlabIndices(sim: SimulationState, tail: number[]): number[] {
  if (tail.length !== sim.slabs.length) {
    // guests build every slab from the map at start, so only changes need sending
    tail.length = sim.slabs.length;
    tail.fill(0);
  }
  const out: number[] = [];
  for (let i = 0; i < sim.slabs.length; i++) {
    const rt = sim.slabs[i];
    const def = sim.map.slabs[i];
    // moving slabs follow the match clock, so every client already has them exactly;
    // only sinking / tilting state needs to travel
    const active =
      rt.sinkPhase !== 'idle' ||
      rt.permanentlySunk ||
      (def.type !== 'moving' && (Math.abs(rt.tiltX) + Math.abs(rt.tiltZ) > 0.002 || Math.abs(rt.y - def.y) > 0.001));
    if (active) tail[i] = 3;
    if (tail[i] > 0) {
      if (!active) tail[i]--;
      out.push(i);
    }
  }
  return out;
}

/** Input as sent by a guest: rounded so tiny stick / mouse jitter doesn't cause a send. */
export function quantizeInput(input: PlayerInput): PlayerInput {
  return {
    seq: input.seq,
    moveX: Math.round(input.moveX * 10) / 10,
    moveZ: Math.round(input.moveZ * 10) / 10,
    yaw: Math.round(input.yaw * 50) / 50,
    jump: input.jump,
    sprint: input.sprint,
    shove: input.shove,
    harpoon: !!input.harpoon,
    weapon: input.weapon,
    aim: input.aim ? [Math.round(input.aim[0] * 20) / 20, Math.round(input.aim[1] * 20) / 20, Math.round(input.aim[2] * 20) / 20] : undefined,
  };
}

export function idleInput(): PlayerInput {
  return { seq: 0, moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, shove: false, harpoon: false };
}

/** Messages on a room channel (broadcast event "m"). */
export type RoomMessage =
  | {
      t: 'start';
      mapId: MapId;
      seed: number;
      mode: GameMode;
      players: PlayerState[];
      monsters: MonsterState[];
    }
  | { t: 'snap'; s: PackedSnapshot }
  | {
      t: 'end';
      winnerId: string | null;
      coopSuccess: boolean | null;
      reason: string;
      rankings: PlayerRanking[];
    }
  | { t: 'room-full'; to: string };

/** Message on a guest's input channel, read only by the host. */
export interface InputMessage {
  t: 'in';
  i: PlayerInput;
  /** The guest's own runner (packKinematics), while it is alive */
  s?: Packed;
}
