import { SeededRng } from './maps.js';
import type {
  BotDifficulty,
  GameMode,
  MapDefinition,
  MonsterState,
  PlayerInput,
  PlayerRanking,
  PlayerState,
  SimulationState,
  SlabDefinition,
  SlabRuntimeState,
} from './types.js';

export const FIXED_DT = 1 / 60;
export const GRAVITY = 24;
export const JUMP_SPEED = 9.8;
export const WALK_SPEED = 6.2;
export const SPRINT_SPEED = 8.4;
export const PLAYER_RADIUS = 0.36;
export const PLAYER_HEIGHT = 1.75;
export const WATER_Y = 0;
export const WATER_CATCH_Y = 0.04;
export const COYOTE_TIME = 0.11;
export const JUMP_BUFFER = 0.12;
export const SHOVE_COOLDOWN = 3.5;
export const SHOVE_RANGE = 2.05;
export const SHOVE_IMPULSE = 8.4;
export const CATCH_DURATION = 0.55;
export const RESPAWN_DURATION = 1.6;
export const COOP_RESPAWN_DURATION = 4.0;
export const SINK_HOLD_TIME = 0.95;
export const SINK_DOWN_TIME = 0.45;
export const SINK_RESURFACE_DELAY = 3.2;

// Monster strike (telegraphed breach attack on players standing on slabs)
export const STRIKE_RADIUS = 1.45;
export const STRIKE_LOCK_TIME = 0.5; // final part of windup where the target zone stops tracking
export const STRIKE_HUNT_RANGE = 9.5;
export const STRIKE_KNOCKBACK = 7.8;
export const STRIKE_LIFT = 5.2;
export const STRIKE_DODGE_HEIGHT = 0.85; // airborne players this far above the zone dodge it

// Surface grip (ground acceleration). Default footing is 16.
export const GROUND_GRIP = 16;
export const ICE_GRIP = 1.9;
export const TILE_GRIP = 6.5;
/** Thin ice cracks faster than crumbling ruins */
export const THIN_ICE_HOLD_FACTOR = 0.62;

// Lava vents
export const VENT_WARN_TIME = 1.4;
export const VENT_ERUPT_TIME = 0.55;
export const VENT_LAUNCH_SPEED = 14.5;
export const VENT_THROW = 4.2;
export const VENT_STUN = 0.35;

/** Grace period before the first storm gust */
export const GUST_GRACE = 6;

export type VentPhase = 'idle' | 'warn' | 'erupt';

/** Deterministic vent cycle: idle -> warn (bubbling) -> erupt (launch). */
export function ventPhaseAt(def: SlabDefinition, elapsed: number): VentPhase {
  if (def.style !== 'vent') return 'idle';
  const period = def.ventPeriod ?? 6;
  const t = (((elapsed + (def.ventPhase ?? 0)) % period) + period) % period;
  if (t >= period - VENT_ERUPT_TIME) return 'erupt';
  if (t >= period - VENT_ERUPT_TIME - VENT_WARN_TIME) return 'warn';
  return 'idle';
}

export interface GustSample {
  phase: 'none' | 'warn' | 'blow';
  dir: number;
  /** 0..1 progress through the current phase */
  progress: number;
}

/** Deterministic storm gust state purely from match time (no extra net state needed). */
export function gustAt(map: MapDefinition, elapsed: number): GustSample {
  const g = map.gust;
  if (!g || elapsed < GUST_GRACE) return { phase: 'none', dir: 0, progress: 0 };
  const t = elapsed - GUST_GRACE;
  const k = Math.floor(t / g.period);
  const local = t - k * g.period;
  const dir = hash01(k * 3.17 + map.seed) < 0.5 ? -1 : 1;
  if (local < g.warning) return { phase: 'warn', dir, progress: local / g.warning };
  if (local < g.warning + g.duration) return { phase: 'blow', dir, progress: (local - g.warning) / g.duration };
  return { phase: 'none', dir, progress: 0 };
}

/** Time limit scales with course length so marathon maps stay finishable. */
export function computeTimeLimit(mode: GameMode, map: MapDefinition): number {
  const L = map.courseLength;
  switch (mode) {
    case 'last_survivor':
      return 120;
    case 'respawn_rush':
      return Math.round(45 + L * 1.1);
    case 'coop':
      return Math.round(60 + L * 1.3);
    default:
      return Math.round(40 + L * 1.0);
  }
}

export interface PlayerInitConfig {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
}

export function createInitialSimulation(
  map: MapDefinition,
  mode: GameMode,
  playerConfigs: PlayerInitConfig[],
  skipCountdown = false
): SimulationState {
  const slabs: SlabRuntimeState[] = map.slabs.map((def) => ({
    id: def.id,
    x: def.x,
    y: def.y,
    z: def.z,
    vx: 0,
    vy: 0,
    vz: 0,
    tiltX: 0,
    tiltZ: 0,
    sinkPhase: 'idle',
    sinkTimer: 0,
    permanentlySunk: false,
  }));

  const count = playerConfigs.length;
  const spacing = Math.min(2.2, (map.lakeWidth - 6) / Math.max(1, count));
  const startOffset = -((count - 1) * spacing) / 2;

  const players: PlayerState[] = playerConfigs.map((cfg, idx) => {
    const spawnX = startOffset + idx * spacing;
    const spawnY = map.shoreHeight;
    const spawnZ = 0;
    return {
      id: cfg.id,
      name: cfg.name,
      isBot: cfg.isBot,
      botDifficulty: cfg.botDifficulty,
      color: cfg.color,
      x: spawnX,
      y: spawnY,
      z: spawnZ,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      grounded: true,
      standingSlabId: 'start_shore',
      status: 'alive',
      coyoteTimer: COYOTE_TIME,
      jumpBufferTimer: 0,
      shoveCooldown: 0,
      shoveAnimTimer: 0,
      stunTimer: 0,
      catchTimer: 0,
      respawnTimer: 0,
      checkpointIndex: 0,
      checkpointX: spawnX,
      checkpointY: spawnY,
      checkpointZ: spawnZ,
      finishTime: null,
      maxProgressZ: 0,
      survivalTime: 0,
      deaths: 0,
      shovesLanded: 0,
      lastProcessedInputSeq: 0,
    };
  });

  const monsters = createMonstersForMap(map);

  const timeLimit = computeTimeLimit(mode, map);

  return {
    map,
    mode,
    phase: skipCountdown ? 'playing' : 'countdown',
    tick: 0,
    elapsed: 0,
    countdownTimer: skipCountdown ? 0 : 3.0,
    timeLeft: timeLimit,
    finishingTimer: 0,
    wave: 0,
    waveTimer: mode === 'last_survivor' ? 9.0 : 0,
    startShoreSubmerged: false,
    players,
    slabs,
    monsters,
    events: [],
    winnerId: null,
    coopSuccess: null,
    endReason: null,
  };
}

function createMonstersForMap(map: MapDefinition): MonsterState[] {
  const rng = new SeededRng(map.seed + 99);
  const monsters: MonsterState[] = [];
  const count = map.monsterCount;
  // Haunt the routes: home each monster beside an evenly-spaced lake slab
  const anchors = map.slabs.filter((s) => s.type !== 'checkpoint');
  const halfW = map.lakeWidth * 0.5 - 3;

  for (let i = 0; i < count; i++) {
    const a = anchors.length > 0 ? anchors[Math.floor(((i + 0.5) / count) * anchors.length)] : null;
    const side = rng.next() < 0.5 ? -1 : 1;
    const homeX = a
      ? Math.max(-halfW, Math.min(halfW, a.x + side * (a.width * 0.5 + rng.range(1.5, 3.5))))
      : (i % 2 === 0 ? -1 : 1) * rng.range(2.5, 6.5);
    const homeZ = a ? Math.max(6, Math.min(map.courseLength - 6, a.z + rng.range(-2, 2))) : 6 + ((i + 0.5) / count) * (map.courseLength - 12);
    monsters.push({
      id: `monster-${i}`,
      homeX,
      homeZ,
      x: homeX,
      y: -0.22,
      z: homeZ,
      yaw: rng.range(0, Math.PI * 2),
      patrolRadiusX: rng.range(4.5, 8.0),
      patrolRadiusZ: rng.range(1.6, 2.8),
      patrolSpeed: rng.range(0.55, 0.95),
      patrolPhase: rng.range(0, Math.PI * 2),
      mode: 'patrol',
      targetPlayerId: null,
      actionTimer: 0,
      jawOpen: 0,
      strikeX: homeX,
      strikeY: 0,
      strikeZ: homeZ,
      strikeWindup: map.strikeWindup,
      // Stagger the first strikes so the opening seconds are survivable
      strikeCooldown: 3.5 + rng.range(0, map.strikeInterval * 1.4),
    });
  }
  return monsters;
}

/** Cheap deterministic hash -> [0,1) used for strike timing variance. */
function hash01(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

export function stepSimulation(
  state: SimulationState,
  inputsByPlayerId: Map<string, PlayerInput>,
  dt: number = FIXED_DT
): void {
  state.events = [];

  if (state.phase === 'ended') {
    updateMonsters(state, dt);
    return;
  }

  state.tick += 1;

  if (state.phase === 'countdown') {
    state.countdownTimer -= dt;
    updateSlabs(state, dt);
    updateMonsters(state, dt);
    if (state.countdownTimer <= 0) {
      state.countdownTimer = 0;
      state.phase = 'playing';
    }
    return;
  }

  state.elapsed += dt;
  state.timeLeft = Math.max(0, state.timeLeft - dt);

  // Storm gust telegraph / onset events
  if (state.map.gust) {
    const now = gustAt(state.map, state.elapsed);
    const prev = gustAt(state.map, state.elapsed - dt);
    if (now.phase !== prev.phase && now.phase !== 'none') {
      state.events.push({ type: now.phase === 'warn' ? 'gust_warn' : 'gust', dir: now.dir, x: 0, y: 0, z: 0 });
    }
  }

  // 1. Update slabs (moving & sinking)
  updateSlabs(state, dt);

  // 2. Last Survivor wave escalation
  if (state.mode === 'last_survivor') {
    updateLastSurvivorWaves(state, dt);
  }

  // 3. Update players
  const slabDefMap = new Map<string, SlabDefinition>();
  for (const def of state.map.slabs) {
    slabDefMap.set(def.id, def);
  }

  for (const player of state.players) {
    if (player.status === 'alive') {
      player.survivalTime += dt;
      const input = inputsByPlayerId.get(player.id);
      if (input) {
        player.lastProcessedInputSeq = input.seq;
      }
      updateAlivePlayer(state, player, input, slabDefMap, dt);
    } else if (player.status === 'catching') {
      player.catchTimer -= dt;
      player.y = Math.max(-0.55, player.y - dt * 0.85);
      if (player.catchTimer <= 0) {
        if (state.mode === 'race_survival' || state.mode === 'last_survivor') {
          player.status = 'eliminated';
        } else {
          player.status = 'respawning';
          player.respawnTimer =
            state.mode === 'coop' ? COOP_RESPAWN_DURATION : RESPAWN_DURATION;
        }
      }
    } else if (player.status === 'respawning') {
      player.respawnTimer -= dt;
      if (player.respawnTimer <= 0) {
        respawnPlayer(state, player);
      }
    }
  }

  // 4. Player-vs-player soft collision & shoves
  resolvePlayerCollisions(state);
  processShoves(state, inputsByPlayerId);

  // 5. Update monsters (patrol & water-catch surges)
  updateMonsters(state, dt);

  // 6. Evaluate match end conditions
  evaluateMatchState(state, dt);
}

function updateSlabs(state: SimulationState, dt: number): void {
  const t = state.elapsed;
  for (let i = 0; i < state.slabs.length; i++) {
    const def = state.map.slabs[i];
    const rt = state.slabs[i];

    const prevX = rt.x;
    const prevY = rt.y;
    const prevZ = rt.z;

    if (def.style === 'vent' && state.phase === 'playing') {
      const now = ventPhaseAt(def, t);
      const prev = ventPhaseAt(def, t - dt);
      if (now !== prev && now !== 'idle') {
        state.events.push({ type: now === 'warn' ? 'vent_warn' : 'vent_erupt', slabId: def.id, x: rt.x, y: rt.y, z: rt.z });
      }
    }

    if (def.type === 'moving') {
      const range = def.moveRange ?? 3.0;
      const speed = def.moveSpeed ?? 1.2;
      const phase = def.movePhase ?? 0;
      const offset = Math.sin(t * speed + phase) * range;
      if (def.moveAxis === 'x') {
        rt.x = def.x + offset;
      } else if (def.moveAxis === 'z') {
        rt.z = def.z + offset;
      } else if (def.moveAxis === 'y') {
        rt.y = def.y + offset * 0.4;
      }
    }

    if (rt.permanentlySunk) {
      rt.sinkPhase = 'sunk';
      rt.y = THREE_LERP(rt.y, def.y - 2.6, Math.min(1, dt * 4));
      rt.tiltX *= 0.92;
      rt.tiltZ *= 0.92;
    } else if (rt.sinkPhase === 'warning') {
      rt.sinkTimer -= dt;
      // Tremble before sinking
      const wobble = Math.sin(t * 36) * 0.055;
      rt.tiltX = wobble;
      rt.tiltZ = Math.cos(t * 29) * 0.055;
      if (rt.sinkTimer <= 0) {
        rt.sinkPhase = 'sunk';
        rt.sinkTimer = SINK_DOWN_TIME + SINK_RESURFACE_DELAY;
        state.events.push({
          type: 'slab_sink',
          slabId: def.id,
          x: rt.x,
          y: rt.y,
          z: rt.z,
        });
      }
    } else if (rt.sinkPhase === 'sunk') {
      rt.sinkTimer -= dt;
      rt.y = THREE_LERP(rt.y, def.y - 2.3, Math.min(1, dt * 6));
      rt.tiltX *= 0.9;
      rt.tiltZ *= 0.9;
      if (rt.sinkTimer <= 0 && def.type === 'sinking' && state.mode !== 'last_survivor') {
        rt.sinkPhase = 'rising';
        rt.sinkTimer = 0.6;
      }
    } else if (rt.sinkPhase === 'rising') {
      rt.sinkTimer -= dt;
      rt.y = THREE_LERP(rt.y, def.y, Math.min(1, dt * 7));
      if (rt.sinkTimer <= 0) {
        rt.y = def.y;
        rt.sinkPhase = 'idle';
        rt.tiltX = 0;
        rt.tiltZ = 0;
      }
    } else {
      rt.tiltX *= 0.85;
      rt.tiltZ *= 0.85;
    }

    rt.vx = (rt.x - prevX) / dt;
    rt.vy = (rt.y - prevY) / dt;
    rt.vz = (rt.z - prevZ) / dt;
  }
}

function updateLastSurvivorWaves(state: SimulationState, dt: number): void {
  state.waveTimer -= dt;
  if (state.waveTimer > 0) return;

  state.wave += 1;
  state.waveTimer = Math.max(4.5, 8.0 - state.wave * 0.45);

  if (state.wave === 1) {
    state.startShoreSubmerged = true;
    state.events.push({
      type: 'slab_sink',
      x: 0,
      y: 0,
      z: 0,
    });
  }

  // Pick up to 2–3 non-sunk slabs (never sinking the very last 2 slabs)
  const candidates = state.slabs
    .map((rt, idx) => ({ rt, def: state.map.slabs[idx] }))
    .filter((item) => !item.rt.permanentlySunk && item.rt.sinkPhase === 'idle')
    .sort((a, b) => a.def.z - b.def.z);

  if (candidates.length <= 2) return;

  const sinkCount = Math.min(3, candidates.length - 2);
  const rng = new SeededRng(state.map.seed + state.wave * 313);

  // Bias toward backmost slabs with slight randomness
  for (let i = 0; i < sinkCount; i++) {
    const poolEnd = Math.min(candidates.length, 4 + i);
    const pickIdx = rng.int(0, poolEnd - 1);
    const chosen = candidates.splice(pickIdx, 1)[0];
    if (!chosen) break;
    chosen.rt.sinkPhase = 'warning';
    chosen.rt.sinkTimer = 2.6;
    chosen.rt.permanentlySunk = false;
    // Mark after warning so it sinks permanently once triggered
    // We handle permanent flag by checking mode in updateSlabs? Better: set permanentlySunk on warning completion if last_survivor
    // Let's set a clean pattern: mark permanentlySunk when wave sinks it -> let's handle in a helper
    markPermanentAfterWarn(state, chosen.rt);
  }
}

function markPermanentAfterWarn(state: SimulationState, rt: SlabRuntimeState): void {
  if (state.mode === 'last_survivor') {
    // Because updateSlabs only resurfaces when `def.type === 'sinking' && state.mode !== 'last_survivor'`,
    // any slab that reaches 'sunk' in last_survivor stays sunk!
    state.events.push({
      type: 'slab_warn',
      slabId: rt.id,
      x: rt.x,
      y: rt.y,
      z: rt.z,
    });
  }
}

function updateAlivePlayer(
  state: SimulationState,
  player: PlayerState,
  input: PlayerInput | undefined,
  slabDefMap: Map<string, SlabDefinition>,
  dt: number
): void {
  // Cooldowns & timers
  player.shoveCooldown = Math.max(0, player.shoveCooldown - dt);
  player.shoveAnimTimer = Math.max(0, player.shoveAnimTimer - dt);
  player.stunTimer = Math.max(0, player.stunTimer - dt);

  if (player.grounded) {
    player.coyoteTimer = COYOTE_TIME;
  } else {
    player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
  }

  if (input?.jump) {
    player.jumpBufferTimer = JUMP_BUFFER;
  } else {
    player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
  }

  // Carry platform velocity when standing on a moving slab
  if (player.grounded && player.standingSlabId) {
    const slabRt = state.slabs.find((s) => s.id === player.standingSlabId);
    if (slabRt) {
      player.x += slabRt.vx * dt;
      player.z += slabRt.vz * dt;
      if (slabRt.sinkPhase === 'sunk') {
        player.grounded = false;
        player.standingSlabId = null;
      } else {
        player.y = slabRt.y;
      }
    }
  }

  // Horizontal movement from camera-relative input
  const moveX = input ? clamp(input.moveX, -1, 1) : 0;
  const moveZ = input ? clamp(input.moveZ, -1, 1) : 0;
  if (input) {
    player.yaw = input.yaw;
  }

  const len = Math.hypot(moveX, moveZ);
  const normX = len > 1 ? moveX / len : moveX;
  const normZ = len > 1 ? moveZ / len : moveZ;

  // Forward vector from yaw (yaw = 0 faces +Z toward Finish Shore)
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  // +moveZ = forward (+Z when yaw=0), +moveX = strafe right (-X when facing +Z in right-handed Three.js)
  const worldDirX = normZ * sinY - normX * cosY;
  const worldDirZ = normZ * cosY + normX * sinY;

  const targetSpeed = input?.sprint ? SPRINT_SPEED : WALK_SPEED;
  const desiredVx = worldDirX * targetSpeed;
  const desiredVz = worldDirZ * targetSpeed;

  let grip = GROUND_GRIP;
  if (player.grounded && player.standingSlabId) {
    const surface = slabDefMap.get(player.standingSlabId)?.style;
    if (surface === 'ice') grip = ICE_GRIP;
    else if (surface === 'tile' || surface === 'float') grip = TILE_GRIP;
  }
  const accel = player.stunTimer > 0 ? 3.5 : player.grounded ? grip : 7.5;
  const blend = Math.min(1, accel * dt);
  player.vx += (desiredVx - player.vx) * blend;
  player.vz += (desiredVz - player.vz) * blend;

  // Storm gusts shove everyone sideways (grounded players are partly braced by grip)
  if (state.map.gust) {
    const gust = gustAt(state.map, state.elapsed);
    if (gust.phase === 'blow') player.vx += gust.dir * state.map.gust.strength * dt;
  }

  // Jump execution (coyote + buffer)
  if (player.jumpBufferTimer > 0 && player.coyoteTimer > 0 && player.stunTimer <= 0) {
    player.vy = JUMP_SPEED;
    player.grounded = false;
    player.standingSlabId = null;
    player.coyoteTimer = 0;
    player.jumpBufferTimer = 0;
    state.events.push({
      type: 'jump',
      playerId: player.id,
      x: player.x,
      y: player.y,
      z: player.z,
    });
  }

  // Gravity & vertical integration
  if (!player.grounded) {
    player.vy -= GRAVITY * dt;
  }

  const prevY = player.y;
  player.x += player.vx * dt;
  player.y += player.vy * dt;
  player.z += player.vz * dt;

  // Keep within lake side cliffs
  const halfLake = state.map.lakeWidth * 0.5 - PLAYER_RADIUS;
  if (player.x < -halfLake) {
    player.x = -halfLake;
    player.vx = Math.max(0, player.vx);
  } else if (player.x > halfLake) {
    player.x = halfLake;
    player.vx = Math.min(0, player.vx);
  }
  const minZ = -state.map.startShoreDepth + 1;
  const maxZ = state.map.courseLength + state.map.finishShoreDepth - 1;
  if (player.z < minZ) {
    player.z = minZ;
    player.vz = Math.max(0, player.vz);
  } else if (player.z > maxZ) {
    player.z = maxZ;
    player.vz = Math.min(0, player.vz);
  }

  // Resolve walkable surface landing / standing
  const support = findSupportingSurface(state, player, prevY, slabDefMap);
  if (support) {
    const wasGrounded = player.grounded;
    player.y = support.topY;
    if (player.vy < 0) player.vy = 0;
    player.grounded = true;
    player.standingSlabId = support.id;

    if (!wasGrounded) {
      state.events.push({
        type: 'land',
        playerId: player.id,
        slabId: support.id,
        x: player.x,
        y: player.y,
        z: player.z,
      });
    }

    // Trigger sinking slab if stepped on
    if (support.slabRt && support.slabDef?.type === 'sinking' && support.slabRt.sinkPhase === 'idle') {
      support.slabRt.sinkPhase = 'warning';
      support.slabRt.sinkTimer = SINK_HOLD_TIME * (support.slabDef.style === 'ice' ? THIN_ICE_HOLD_FACTOR : 1);
      state.events.push({
        type: 'slab_warn',
        slabId: support.id,
        x: support.slabRt.x,
        y: support.slabRt.y,
        z: support.slabRt.z,
      });
    }

    // Erupting lava vent: hurl the player skyward and outward
    if (support.slabRt && support.slabDef?.style === 'vent' && ventPhaseAt(support.slabDef, state.elapsed) === 'erupt') {
      let ox = player.x - support.slabRt.x;
      let oz = player.z - support.slabRt.z;
      let ol = Math.hypot(ox, oz);
      if (ol < 0.15) {
        const a = hash01(state.tick * 0.731 + player.x * 13.1) * Math.PI * 2;
        ox = Math.cos(a);
        oz = Math.sin(a);
        ol = 1;
      }
      player.vy = VENT_LAUNCH_SPEED;
      player.vx += (ox / ol) * VENT_THROW;
      player.vz += (oz / ol) * VENT_THROW;
      player.grounded = false;
      player.standingSlabId = null;
      player.stunTimer = Math.max(player.stunTimer, VENT_STUN);
      state.events.push({ type: 'vent_erupt', playerId: player.id, slabId: support.id, x: player.x, y: player.y, z: player.z });
    }

    // Checkpoint activation
    if (support.slabDef?.type === 'checkpoint') {
      const cpIdx = support.slabDef.checkpointIndex ?? 1;
      if (cpIdx > player.checkpointIndex) {
        player.checkpointIndex = cpIdx;
        player.checkpointX = support.slabRt!.x;
        player.checkpointY = support.slabRt!.y;
        player.checkpointZ = support.slabRt!.z;
        state.events.push({
          type: 'checkpoint',
          playerId: player.id,
          slabId: support.id,
          x: player.x,
          y: player.y,
          z: player.z,
        });

        // In Co-op mode, activating a checkpoint revives downed teammates!
        if (state.mode === 'coop') {
          for (const ally of state.players) {
            if (ally.id !== player.id && ally.status === 'respawning') {
              ally.checkpointIndex = Math.max(ally.checkpointIndex, cpIdx);
              ally.checkpointX = support.slabRt!.x;
              ally.checkpointY = support.slabRt!.y;
              ally.checkpointZ = support.slabRt!.z;
              respawnPlayer(state, ally);
            }
          }
        }
      }
    }

    // Finish shore reached (all modes except Last Survivor)
    if (support.id === 'finish_shore' && state.mode !== 'last_survivor') {
      player.status = 'finished';
      player.finishTime = state.elapsed;
      player.maxProgressZ = state.map.courseLength;
      state.events.push({
        type: 'finish',
        playerId: player.id,
        x: player.x,
        y: player.y,
        z: player.z,
      });
    }
  } else {
    player.grounded = false;
    player.standingSlabId = null;
    resolveSlabSideWalls(state, player, slabDefMap);
  }

  // Track forward crossing progress
  player.maxProgressZ = Math.max(player.maxProgressZ, clamp(player.z, 0, state.map.courseLength));

  // IMMEDIATE WATER MONSTER TRIGGER
  if (player.status === 'alive' && !player.grounded && player.y <= WATER_CATCH_Y) {
    triggerWaterMonsterCatch(state, player);
  }
}

interface SurfaceHit {
  id: string;
  topY: number;
  slabRt?: SlabRuntimeState;
  slabDef?: SlabDefinition;
}

function findSupportingSurface(
  state: SimulationState,
  player: PlayerState,
  prevY: number,
  slabDefMap: Map<string, SlabDefinition>
): SurfaceHit | null {
  const footMargin = PLAYER_RADIUS * 0.72;
  const stepSnap = 0.24;

  // 1. Start Shore
  if (!state.startShoreSubmerged) {
    if (
      player.z >= -state.map.startShoreDepth &&
      player.z <= 2.2 + footMargin &&
      Math.abs(player.x) <= state.map.lakeWidth * 0.5
    ) {
      const topY = state.map.shoreHeight;
      if (player.vy <= 0.1 && prevY >= topY - stepSnap && player.y <= topY + 0.12) {
        return { id: 'start_shore', topY };
      }
    }
  }

  // 2. Finish Shore (disabled in Last Survivor)
  if (state.mode !== 'last_survivor') {
    const finishStartZ = state.map.courseLength - 2.2 - footMargin;
    if (
      player.z >= finishStartZ &&
      player.z <= state.map.courseLength + state.map.finishShoreDepth &&
      Math.abs(player.x) <= state.map.lakeWidth * 0.5
    ) {
      const topY = state.map.shoreHeight;
      if (player.vy <= 0.1 && prevY >= topY - stepSnap && player.y <= topY + 0.12) {
        return { id: 'finish_shore', topY };
      }
    }
  }

  // 3. Lake Slabs
  let bestHit: SurfaceHit | null = null;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.y <= 0.08) continue;
    const def = slabDefMap.get(rt.id);
    if (!def) continue;

    const halfW = def.width * 0.5 + footMargin;
    const halfD = def.depth * 0.5 + footMargin;
    if (Math.abs(player.x - rt.x) <= halfW && Math.abs(player.z - rt.z) <= halfD) {
      const topY = rt.y;
      if (player.vy <= 0.5 && prevY >= topY - stepSnap && player.y <= topY + 0.16) {
        if (!bestHit || topY > bestHit.topY) {
          bestHit = { id: rt.id, topY, slabRt: rt, slabDef: def };
        }
      }
    }
  }

  return bestHit;
}

function resolveSlabSideWalls(
  state: SimulationState,
  player: PlayerState,
  slabDefMap: Map<string, SlabDefinition>
): void {
  const r = PLAYER_RADIUS * 0.85;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.y <= 0.15) continue;
    const def = slabDefMap.get(rt.id);
    if (!def) continue;

    // Only collide horizontally if player's feet are genuinely below the top lip
    if (player.y >= rt.y - 0.24 || player.y + PLAYER_HEIGHT <= rt.y - def.height) continue;

    const halfW = def.width * 0.5 + r;
    const halfD = def.depth * 0.5 + r;
    const dx = player.x - rt.x;
    const dz = player.z - rt.z;

    if (Math.abs(dx) < halfW && Math.abs(dz) < halfD) {
      const penX = halfW - Math.abs(dx);
      const penZ = halfD - Math.abs(dz);
      if (penX < penZ) {
        player.x += dx >= 0 ? penX : -penX;
        player.vx = 0;
      } else {
        player.z += dz >= 0 ? penZ : -penZ;
        player.vz = 0;
      }
    }
  }
}

export function triggerWaterMonsterCatch(state: SimulationState, player: PlayerState): void {
  player.status = 'catching';
  player.catchTimer = CATCH_DURATION;
  player.grounded = false;
  player.standingSlabId = null;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.y = -0.06;
  player.deaths += 1;

  // Summon nearest monster immediately
  let chosen: MonsterState | null = null;
  let bestDist = Infinity;
  for (const m of state.monsters) {
    const d = Math.hypot(m.x - player.x, m.z - player.z);
    const penalty = m.mode === 'patrol' ? 0 : 12;
    if (d + penalty < bestDist) {
      bestDist = d + penalty;
      chosen = m;
    }
  }

  if (chosen) {
    chosen.mode = 'surging';
    chosen.targetPlayerId = player.id;
    chosen.actionTimer = CATCH_DURATION;
    chosen.jawOpen = 1;
  }

  state.events.push({
    type: 'water_catch',
    playerId: player.id,
    monsterId: chosen?.id,
    x: player.x,
    y: 0,
    z: player.z,
  });
}

function respawnPlayer(state: SimulationState, player: PlayerState): void {
  const jitter = ((player.deaths % 3) - 1) * 0.85;
  player.x = player.checkpointX + jitter;
  player.y = player.checkpointY + 0.15;
  player.z = player.checkpointZ;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.grounded = true;
  player.standingSlabId = player.checkpointIndex > 0 ? null : 'start_shore';
  player.status = 'alive';
  player.stunTimer = 0;
  player.catchTimer = 0;
  player.respawnTimer = 0;

  state.events.push({
    type: 'respawn',
    playerId: player.id,
    x: player.x,
    y: player.y,
    z: player.z,
  });
}

function resolvePlayerCollisions(state: SimulationState): void {
  const minDist = PLAYER_RADIUS * 2;
  for (let i = 0; i < state.players.length; i++) {
    const a = state.players[i];
    if (a.status !== 'alive') continue;
    for (let j = i + 1; j < state.players.length; j++) {
      const b = state.players[j];
      if (b.status !== 'alive') continue;
      if (Math.abs(a.y - b.y) > 1.35) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0001 && dist < minDist) {
        const overlap = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const nz = dz / dist;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;
      }
    }
  }
}

function processShoves(state: SimulationState, inputsByPlayerId: Map<string, PlayerInput>): void {
  if (state.mode === 'coop') return; // Friendly space in Co-op

  for (const attacker of state.players) {
    if (attacker.status !== 'alive') continue;
    const input = inputsByPlayerId.get(attacker.id);
    if (!input?.shove || attacker.shoveCooldown > 0 || attacker.stunTimer > 0) continue;

    attacker.shoveCooldown = SHOVE_COOLDOWN;
    attacker.shoveAnimTimer = 0.28;

    const fwdX = Math.sin(attacker.yaw);
    const fwdZ = Math.cos(attacker.yaw);

    let hitAny = false;
    for (const target of state.players) {
      if (target.id === attacker.id || target.status !== 'alive') continue;
      if (Math.abs(target.y - attacker.y) > 1.3) continue;

      const dx = target.x - attacker.x;
      const dz = target.z - attacker.z;
      const dist = Math.hypot(dx, dz);
      if (dist > SHOVE_RANGE || dist < 0.001) continue;

      const dot = (dx / dist) * fwdX + (dz / dist) * fwdZ;
      if (dot < 0.35) continue; // ~70 deg cone

      target.vx += (dx / dist) * SHOVE_IMPULSE;
      target.vz += (dz / dist) * SHOVE_IMPULSE;
      target.vy = Math.max(target.vy, 2.4);
      target.grounded = false;
      target.standingSlabId = null;
      target.stunTimer = 0.35;
      attacker.shovesLanded += 1;
      hitAny = true;

      state.events.push({
        type: 'shove',
        playerId: attacker.id,
        targetId: target.id,
        x: target.x,
        y: target.y + 0.8,
        z: target.z,
      });
    }

    if (!hitAny) {
      state.events.push({
        type: 'shove',
        playerId: attacker.id,
        x: attacker.x + fwdX * 0.8,
        y: attacker.y + 0.8,
        z: attacker.z + fwdZ * 0.8,
      });
    }
  }
}

function isStrikeableSlab(state: SimulationState, slabId: string | null): boolean {
  if (!slabId || slabId === 'start_shore' || slabId === 'finish_shore') return false;
  const def = state.map.slabs.find((s) => s.id === slabId);
  return !!def && def.type !== 'checkpoint';
}

function findStrikeVictim(state: SimulationState, m: MonsterState): PlayerState | null {
  let best: PlayerState | null = null;
  let bestDist = STRIKE_HUNT_RANGE;
  for (const p of state.players) {
    if (p.status !== 'alive' || !p.grounded) continue;
    if (!isStrikeableSlab(state, p.standingSlabId)) continue;
    // One hunter per player at a time keeps it readable & fair
    if (state.monsters.some((o) => o !== m && (o.mode === 'stalking' || o.mode === 'lunging') && o.targetPlayerId === p.id)) {
      continue;
    }
    const d = Math.hypot(p.x - m.x, p.z - m.z);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

function resolveMonsterStrike(state: SimulationState, m: MonsterState): void {
  state.events.push({
    type: 'monster_strike',
    monsterId: m.id,
    playerId: m.targetPlayerId ?? undefined,
    x: m.strikeX,
    y: m.strikeY,
    z: m.strikeZ,
  });

  for (const p of state.players) {
    if (p.status !== 'alive') continue;
    const dx = p.x - m.strikeX;
    const dz = p.z - m.strikeZ;
    if (Math.hypot(dx, dz) > STRIKE_RADIUS) continue;
    if (p.y > m.strikeY + STRIKE_DODGE_HEIGHT || p.y < m.strikeY - 1.2) continue;

    // Knock the player away from the breaching monster
    let kx = p.x - m.x;
    let kz = p.z - m.z;
    let kl = Math.hypot(kx, kz);
    if (kl < 0.05) {
      kx = dx;
      kz = dz;
      kl = Math.hypot(kx, kz);
    }
    if (kl < 0.05) {
      kx = 0;
      kz = 1;
      kl = 1;
    }
    p.vx = (kx / kl) * STRIKE_KNOCKBACK;
    p.vz = (kz / kl) * STRIKE_KNOCKBACK;
    p.vy = STRIKE_LIFT;
    p.grounded = false;
    p.standingSlabId = null;
    p.coyoteTimer = 0;
    p.stunTimer = 0.55;

    state.events.push({
      type: 'monster_hit',
      monsterId: m.id,
      playerId: m.targetPlayerId ?? undefined,
      targetId: p.id,
      x: p.x,
      y: p.y + 0.6,
      z: p.z,
    });
  }
}

function updateMonsters(state: SimulationState, dt: number): void {
  const waveSpeedBoost = state.mode === 'last_survivor' ? 1 + state.wave * 0.14 : 1;
  const canStrike = state.phase === 'playing' || state.phase === 'finishing';

  for (let mi = 0; mi < state.monsters.length; mi++) {
    const m = state.monsters[mi];
    if (m.mode === 'patrol') {
      m.patrolPhase += m.patrolSpeed * waveSpeedBoost * dt;
      const targetX = m.homeX + Math.sin(m.patrolPhase) * m.patrolRadiusX;
      const targetZ = m.homeZ + Math.sin(m.patrolPhase * 2) * m.patrolRadiusZ;
      const dx = targetX - m.x;
      const dz = targetZ - m.z;
      if (Math.hypot(dx, dz) > 0.001) {
        m.yaw = Math.atan2(dx, dz);
      }
      m.x = targetX;
      m.z = targetZ;
      m.y = -0.22 + Math.sin(m.patrolPhase * 2.5) * 0.05;
      m.jawOpen = Math.max(0, m.jawOpen - dt * 3);

      if (canStrike) {
        m.strikeCooldown -= dt * waveSpeedBoost;
        if (m.strikeCooldown <= 0) {
          const victim = findStrikeVictim(state, m);
          if (victim) {
            m.mode = 'stalking';
            m.targetPlayerId = victim.id;
            m.strikeWindup = Math.max(0.75, state.map.strikeWindup / Math.sqrt(waveSpeedBoost));
            m.actionTimer = m.strikeWindup;
            m.strikeX = victim.x;
            m.strikeY = victim.y;
            m.strikeZ = victim.z;
            state.events.push({
              type: 'monster_warn',
              monsterId: m.id,
              playerId: victim.id,
              x: victim.x,
              y: victim.y,
              z: victim.z,
            });
          } else {
            m.strikeCooldown = 0.6;
          }
        }
      }
    } else if (m.mode === 'stalking') {
      m.actionTimer -= dt;
      const target = state.players.find((p) => p.id === m.targetPlayerId);
      if (!target || target.status !== 'alive' || !canStrike) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 0.8;
        m.strikeCooldown = 1.5;
        continue;
      }

      // Zone tracks the victim until it locks for the final beat
      if (m.actionTimer > STRIKE_LOCK_TIME && target.grounded && isStrikeableSlab(state, target.standingSlabId)) {
        m.strikeX = target.x;
        m.strikeY = target.y;
        m.strikeZ = target.z;
      }

      // Circle in just beside the strike zone, dorsal ridge breaking the surface
      const dx = m.strikeX - m.x;
      const dz = m.strikeZ - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) m.yaw = Math.atan2(dx, dz);
      if (dist > 1.6) {
        const step = Math.min(dist - 1.6, 11 * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, -0.04, Math.min(1, dt * 5));
      m.jawOpen = Math.min(0.45, m.jawOpen + dt * 0.8);

      if (m.actionTimer <= 0) {
        m.mode = 'lunging';
        m.actionTimer = 0.42;
        m.jawOpen = 1;
        resolveMonsterStrike(state, m);
      }
    } else if (m.mode === 'lunging') {
      m.actionTimer -= dt;
      const t = 1 - Math.max(0, m.actionTimer) / 0.42;
      // Breach arc over the strike zone
      m.x = THREE_LERP(m.x, m.strikeX, Math.min(1, dt * 9));
      m.z = THREE_LERP(m.z, m.strikeZ, Math.min(1, dt * 9));
      m.y = -0.1 + Math.sin(t * Math.PI) * 1.25;
      m.jawOpen = Math.max(0, 1 - t * 1.6);
      if (m.actionTimer <= 0) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 1.1;
        m.strikeCooldown = state.map.strikeInterval * (0.65 + hash01(state.tick + mi * 31) * 0.7);
      }
    } else if (m.mode === 'surging') {
      m.actionTimer -= dt;
      const target = state.players.find((p) => p.id === m.targetPlayerId);
      if (!target) {
        m.mode = 'returning';
        m.actionTimer = 0.8;
        continue;
      }

      const dx = target.x - m.x;
      const dz = target.z - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        m.yaw = Math.atan2(dx, dz);
        const speed = Math.max(20, dist / Math.max(0.08, m.actionTimer - 0.18));
        const step = Math.min(dist, speed * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, 0.08, Math.min(1, dt * 14));
      m.jawOpen = Math.min(1, m.jawOpen + dt * 6);

      if (dist < 0.75 || m.actionTimer <= 0.22) {
        m.mode = 'chomping';
        m.actionTimer = 0.28;
        m.jawOpen = 0.05;
        state.events.push({
          type: 'chomp',
          monsterId: m.id,
          playerId: target.id,
          x: m.x,
          y: 0.1,
          z: m.z,
        });
      }
    } else if (m.mode === 'chomping') {
      m.actionTimer -= dt;
      m.y = THREE_LERP(m.y, -0.18, Math.min(1, dt * 5));
      m.jawOpen = Math.max(0, m.jawOpen - dt * 6);
      if (m.actionTimer <= 0) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 1.0;
      }
    } else if (m.mode === 'returning') {
      m.actionTimer -= dt;
      const targetX = m.homeX + Math.sin(m.patrolPhase) * m.patrolRadiusX;
      const targetZ = m.homeZ + Math.sin(m.patrolPhase * 2) * m.patrolRadiusZ;
      const dx = targetX - m.x;
      const dz = targetZ - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.1) {
        m.yaw = Math.atan2(dx, dz);
        const step = Math.min(dist, 9 * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, -0.22, Math.min(1, dt * 4));
      if (dist < 0.5 || m.actionTimer <= 0) {
        m.mode = 'patrol';
      }
    }
  }
}

function evaluateMatchState(state: SimulationState, dt: number): void {
  const finishedPlayers = state.players.filter((p) => p.status === 'finished');
  const activePlayers = state.players.filter(
    (p) => p.status === 'alive' || p.status === 'catching' || p.status === 'respawning'
  );
  const alivePlayers = state.players.filter((p) => p.status === 'alive');

  if (state.mode === 'race_survival') {
    if (finishedPlayers.length > 0 && state.phase === 'playing') {
      state.phase = 'finishing';
      state.finishingTimer = 5.5;
    }
    if (state.phase === 'finishing') {
      state.finishingTimer -= dt;
      if (state.finishingTimer <= 0 || activePlayers.length === 0) {
        finalizeMatch(state, 'First finishers crossed the lake!');
        return;
      }
    } else if (activePlayers.length === 0) {
      finalizeMatch(state, 'The lake monsters claimed every contestant!');
      return;
    } else if (state.timeLeft <= 0) {
      finalizeMatch(state, 'Time expired!');
      return;
    }
  } else if (state.mode === 'respawn_rush') {
    if (finishedPlayers.length === state.players.length) {
      finalizeMatch(state, 'All players crossed the lake!');
      return;
    }
    if (finishedPlayers.length > 0 && state.phase === 'playing') {
      state.phase = 'finishing';
      state.finishingTimer = 10.0;
    }
    if (state.phase === 'finishing') {
      state.finishingTimer -= dt;
      if (state.finishingTimer <= 0) {
        finalizeMatch(state, 'Race completed!');
        return;
      }
    }
    if (state.timeLeft <= 0) {
      finalizeMatch(state, 'Time expired!');
      return;
    }
  } else if (state.mode === 'last_survivor') {
    if (state.players.length > 1 && activePlayers.length <= 1) {
      const last = alivePlayers[0] ?? activePlayers[0];
      finalizeMatch(
        state,
        last ? `${last.name} is the Last Survivor!` : 'Everyone was claimed by the lake!'
      );
      return;
    }
    if (state.players.length === 1 && activePlayers.length === 0) {
      finalizeMatch(state, 'Claimed by the lake monsters!');
      return;
    }
    if (state.timeLeft <= 0) {
      finalizeMatch(state, 'Survived the monster storm!');
      return;
    }
  } else if (state.mode === 'coop') {
    if (finishedPlayers.length === state.players.length) {
      state.coopSuccess = true;
      finalizeMatch(state, 'Full Squad Crossed Safely!');
      return;
    }
    if (state.timeLeft <= 0) {
      const required = Math.ceil(state.players.length / 2);
      state.coopSuccess = finishedPlayers.length >= required;
      finalizeMatch(
        state,
        state.coopSuccess
          ? `Squad escaped (${finishedPlayers.length}/${state.players.length} crossed)!`
          : `Squad fell short (${finishedPlayers.length}/${state.players.length} crossed).`
      );
      return;
    }
  }
}

function finalizeMatch(state: SimulationState, reason: string): void {
  state.phase = 'ended';
  state.endReason = reason;
  const rankings = computeRankings(state);
  if (state.mode === 'coop') {
    const required = Math.ceil(state.players.length / 2);
    const finishedCount = state.players.filter((p) => p.status === 'finished').length;
    state.coopSuccess = finishedCount >= required;
    state.winnerId = rankings[0]?.id ?? null;
  } else {
    state.winnerId = rankings[0]?.id ?? null;
  }
}

export function computeRankings(state: SimulationState): PlayerRanking[] {
  const sorted = [...state.players].sort((a, b) => {
    if (state.mode === 'last_survivor') {
      const aAlive = a.status === 'alive' ? 1 : 0;
      const bAlive = b.status === 'alive' ? 1 : 0;
      if (aAlive !== bAlive) return bAlive - aAlive;
      if (Math.abs(a.survivalTime - b.survivalTime) > 0.01) {
        return b.survivalTime - a.survivalTime;
      }
      return b.maxProgressZ - a.maxProgressZ;
    }

    // Finished players first, sorted by fastest finishTime
    const aFin = a.finishTime !== null;
    const bFin = b.finishTime !== null;
    if (aFin && bFin) return a.finishTime! - b.finishTime!;
    if (aFin !== bFin) return aFin ? -1 : 1;

    // Alive ahead of eliminated
    const aActive = a.status !== 'eliminated' ? 1 : 0;
    const bActive = b.status !== 'eliminated' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    // Then furthest crossing progress
    if (Math.abs(a.maxProgressZ - b.maxProgressZ) > 0.05) {
      return b.maxProgressZ - a.maxProgressZ;
    }
    return a.deaths - b.deaths;
  });

  return sorted.map((p, idx) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isBot: p.isBot,
    rank: idx + 1,
    status: p.status,
    finishTime: p.finishTime,
    progressPct: Math.round(clamp(p.maxProgressZ / state.map.courseLength, 0, 1) * 100),
    survivalTime: p.survivalTime,
    deaths: p.deaths,
    shovesLanded: p.shovesLanded,
  }));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function THREE_LERP(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
