import type { MapDefinition, MapId, SlabDefinition } from './types.js';

export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }
}

// --- Slab builder helpers -------------------------------------------------

function solid(id: string, x: number, z: number, width: number, depth: number, y = 0.7): SlabDefinition {
  return { id, type: 'solid', x, y, z, width, height: 0.95, depth, style: 'stone' };
}

function pillar(id: string, x: number, z: number, width: number, depth: number, y = 0.82): SlabDefinition {
  return { id, type: 'solid', x, y, z, width, height: 1.0, depth, style: 'ruin' };
}

function sinker(id: string, x: number, z: number, width: number, depth: number, y = 0.7): SlabDefinition {
  return { id, type: 'sinking', x, y, z, width, height: 0.85, depth, style: 'ruin' };
}

function raft(
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  moveAxis: 'x' | 'z',
  moveRange: number,
  moveSpeed: number,
  movePhase = 0
): SlabDefinition {
  return { id, type: 'moving', x, y: 0.5, z, width, height: 0.65, depth, moveAxis, moveRange, moveSpeed, movePhase, style: 'wood' };
}

/**
 * Tide stone: bobs vertically and periodically dips BELOW the waterline.
 * Standing on it while submerged drops you straight into monster territory.
 */
function tide(id: string, x: number, z: number, width: number, depth: number, moveSpeed: number, movePhase = 0): SlabDefinition {
  return {
    id,
    type: 'moving',
    x,
    y: 0.38,
    z,
    width,
    height: 2.2, // tall column so it never looks like it's floating at high tide
    depth,
    moveAxis: 'y',
    moveRange: 2.0, // vertical offset = sin * range * 0.4 => +-0.8m
    moveSpeed,
    movePhase,
    style: 'tide',
  };
}

function checkpoint(id: string, x: number, z: number, width: number, depth: number, index: number): SlabDefinition {
  return { id, type: 'checkpoint', x, y: 0.65, z, width, height: 1.1, depth, checkpointIndex: index, style: 'sandbar' };
}

/** Finish shore lip sits at courseLength - 2.2; keep the last gap ~3.4m. */
function courseLengthAfter(slabs: SlabDefinition[], gap = 3.4): number {
  let back = 0;
  for (const s of slabs) back = Math.max(back, s.z + s.depth * 0.5 + (s.moveAxis === 'z' ? s.moveRange ?? 0 : 0));
  return Math.round((back + gap + 2.2) * 10) / 10;
}

function createEmeraldLagoon(): MapDefinition {
  const slabs: SlabDefinition[] = [
    // Row 1 — first real leap off the beach (3.5m gaps)
    solid('el-1a', -4.6, 7.2, 3.2, 3.0),
    sinker('el-1b', 0.4, 7.2, 2.9, 2.9),
    solid('el-1c', 5.4, 7.2, 3.0, 3.0),

    // Row 2 — sliding raft or a lonely side stone
    raft('el-2a', -2.4, 13.6, 3.4, 2.9, 'x', 3.2, 1.3, 0),
    solid('el-2b', 5.6, 13.6, 2.6, 2.7, 0.74),

    // Row 3 — tide stone in the middle, crumbling ruin on the right
    solid('el-3a', -5.6, 20.0, 2.6, 2.7, 0.72),
    tide('el-3b', 0.6, 20.0, 2.8, 2.8, 0.95, 0),
    sinker('el-3c', 6.0, 20.0, 2.6, 2.7),

    // Row 4
    solid('el-4a', -2.2, 26.4, 2.6, 2.8, 0.76),
    raft('el-4b', 4.6, 26.2, 3.0, 2.8, 'z', 1.1, 1.4, 0.8),

    checkpoint('el-cp1', 0.0, 33.3, 8.2, 4.2, 1),

    // Row 5
    sinker('el-5a', -4.2, 40.4, 2.6, 2.7),
    raft('el-5b', 2.6, 40.4, 3.2, 2.8, 'x', 3.6, 1.4, 1.2),

    // Row 6 — three narrow options
    solid('el-6a', -6.2, 46.9, 2.4, 2.6, 0.74),
    tide('el-6b', -0.4, 46.9, 2.6, 2.6, 1.05, 2.2),
    solid('el-6c', 5.6, 46.9, 2.4, 2.6, 0.74),

    // Row 7 — twin crumblers
    sinker('el-7a', -3.0, 53.4, 2.6, 2.6),
    sinker('el-7b', 3.0, 53.4, 2.6, 2.6),

    // Row 8 — long ferry across the channel
    raft('el-8a', 0.0, 59.9, 3.4, 2.8, 'x', 5.0, 0.9, 0),
    pillar('el-8b', -6.6, 59.9, 2.3, 2.5),

    checkpoint('el-cp2', 0.0, 67.0, 7.2, 4.0, 2),

    // Row 9
    solid('el-9a', -3.6, 73.8, 2.5, 2.6, 0.76),
    tide('el-9b', 3.0, 73.8, 2.5, 2.6, 1.1, 4.0),

    // Row 10 — final hurdle
    sinker('el-10a', -5.4, 80.2, 2.5, 2.6),
    raft('el-10b', 1.6, 80.2, 3.0, 2.7, 'x', 3.4, 1.5, 0.5),
  ];

  return {
    id: 'emerald_lagoon',
    name: 'Emerald Lagoon',
    description: 'Sunlit turquoise lagoon with mossy stones, drifting rafts, tide stones and two sandbar checkpoints.',
    seed: 101,
    lakeWidth: 34,
    courseLength: courseLengthAfter(slabs),
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: 7,
    strikeInterval: 7.5,
    strikeWindup: 1.25,
  };
}

function createSunkenRuins(): MapDefinition {
  const slabs: SlabDefinition[] = [
    sinker('sr-1a', -4.0, 7.3, 2.5, 2.6),
    pillar('sr-1b', 0.8, 7.3, 2.2, 2.4),
    sinker('sr-1c', 5.4, 7.3, 2.5, 2.6),

    tide('sr-2a', -6.2, 13.7, 2.4, 2.4, 1.1, 0),
    sinker('sr-2b', -1.4, 13.9, 2.4, 2.4),
    pillar('sr-2c', 3.4, 13.9, 2.1, 2.2, 0.9),
    tide('sr-2d', 7.6, 13.7, 2.4, 2.4, 1.1, Math.PI),

    raft('sr-3a', -3.4, 20.4, 2.8, 2.6, 'x', 3.6, 1.4, 0.2),
    pillar('sr-3b', 0.2, 20.6, 2.0, 2.0, 0.95),
    raft('sr-3c', 3.8, 20.4, 2.8, 2.6, 'x', 3.6, 1.4, Math.PI + 0.2),

    sinker('sr-4a', -4.8, 26.9, 2.4, 2.5),
    sinker('sr-4b', 0.0, 27.0, 2.4, 2.5),
    sinker('sr-4c', 4.8, 26.9, 2.4, 2.5),

    checkpoint('sr-cp1', 0.0, 33.8, 6.8, 3.8, 1),

    pillar('sr-5a', -5.4, 40.3, 2.1, 2.2, 0.9),
    raft('sr-5b', 0.0, 40.5, 2.9, 2.6, 'x', 4.0, 1.3, 0),
    tide('sr-5c', 5.4, 40.3, 2.3, 2.3, 1.2, 1.4),

    sinker('sr-6a', -3.2, 46.8, 2.3, 2.4),
    tide('sr-6b', 3.2, 46.8, 2.3, 2.4, 1.15, 3.6),

    raft('sr-7a', -4.2, 53.4, 2.7, 2.5, 'z', 1.3, 1.7, 0),
    sinker('sr-7b', 0.0, 53.2, 2.3, 2.4),
    raft('sr-7c', 4.2, 53.4, 2.7, 2.5, 'z', 1.3, 1.7, Math.PI),

    pillar('sr-8a', -2.6, 60.0, 2.1, 2.2, 0.92),
    pillar('sr-8b', 3.0, 60.0, 2.1, 2.2, 0.92),

    checkpoint('sr-cp2', 0.0, 66.6, 6.0, 3.6, 2),

    tide('sr-9a', -4.0, 73.0, 2.3, 2.3, 1.25, 0.6),
    sinker('sr-9b', 0.6, 73.2, 2.3, 2.4),
    tide('sr-9c', 5.0, 73.0, 2.3, 2.3, 1.25, 0.6 + Math.PI),

    raft('sr-10a', -1.0, 79.6, 2.8, 2.5, 'x', 4.6, 1.15, 0.9),
    sinker('sr-10b', 6.2, 79.6, 2.3, 2.4),
  ];

  return {
    id: 'sunken_ruins',
    name: 'Sunken Ruins',
    description: 'Ancient temple pillars, crumbling flagstones and tide stones that vanish under the surface.',
    seed: 202,
    lakeWidth: 34,
    courseLength: courseLengthAfter(slabs),
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: 8,
    strikeInterval: 6.0,
    strikeWindup: 1.1,
  };
}

function createMonsterRapids(): MapDefinition {
  const slabs: SlabDefinition[] = [
    raft('mr-1a', -3.0, 7.3, 3.0, 2.7, 'x', 3.6, 1.5, 0),
    sinker('mr-1b', 5.0, 7.3, 2.4, 2.5),

    tide('mr-2a', -5.8, 13.8, 2.3, 2.3, 1.3, 0.5),
    raft('mr-2b', 1.4, 13.8, 2.8, 2.6, 'z', 1.3, 2.0, 1.1),

    raft('mr-3a', 0.0, 20.4, 3.2, 2.6, 'x', 7.0, 0.8, 0),
    pillar('mr-3b', -7.6, 20.4, 2.0, 2.1, 0.9),

    sinker('mr-4a', -3.0, 27.0, 2.3, 2.4),
    tide('mr-4b', 3.2, 27.0, 2.3, 2.4, 1.35, 2.0),

    checkpoint('mr-cp1', 0.0, 33.9, 6.0, 3.6, 1),

    raft('mr-5a', -4.2, 40.6, 2.8, 2.5, 'x', 4.0, 1.4, 0.4),
    raft('mr-5b', 4.2, 40.8, 2.8, 2.5, 'x', 4.0, 1.4, Math.PI + 0.4),

    sinker('mr-6a', -5.8, 47.2, 2.2, 2.3),
    pillar('mr-6b', 0.0, 47.2, 1.9, 2.0, 0.95),
    tide('mr-6c', 5.8, 47.2, 2.2, 2.3, 1.4, 1.0),

    raft('mr-7a', -3.2, 53.9, 2.7, 2.5, 'z', 1.5, 2.1, 0),
    raft('mr-7b', 3.2, 53.9, 2.7, 2.5, 'z', 1.5, 2.1, Math.PI),

    tide('mr-8a', -4.0, 61.0, 2.2, 2.2, 1.5, 0),
    sinker('mr-8b', 1.0, 61.0, 2.2, 2.3),
    tide('mr-8c', 6.0, 61.0, 2.2, 2.2, 1.5, Math.PI),

    checkpoint('mr-cp2', 0.0, 67.8, 5.4, 3.4, 2),

    raft('mr-9a', 0.0, 74.4, 3.0, 2.5, 'x', 7.5, 0.75, 0.3),

    pillar('mr-10a', -4.6, 80.8, 1.9, 2.0, 0.95),
    sinker('mr-10b', 0.4, 80.8, 2.2, 2.3),
    tide('mr-10c', 5.4, 80.8, 2.1, 2.1, 1.6, 2.6),

    raft('mr-11a', -1.4, 87.2, 2.8, 2.5, 'x', 5.0, 1.1, 1.7),
  ];

  return {
    id: 'monster_rapids',
    name: 'Monster Rapids',
    description: 'High-speed ferries, plunging tide stones and relentless leviathans that hunt you on every slab.',
    seed: 303,
    lakeWidth: 36,
    courseLength: courseLengthAfter(slabs),
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: 9,
    strikeInterval: 4.6,
    strikeWindup: 0.95,
  };
}

/**
 * Generates a deterministic procedural lake course. Consecutive rows keep an
 * edge-to-edge gap of ~3.3-4.3m: tough, but always within a sprint jump.
 */
export function createProceduralMap(seed = 4040): MapDefinition {
  const rng = new SeededRng(seed);
  const slabs: SlabDefinition[] = [];
  const rowCount = 13;
  const checkpointRows = [4, 9];
  let zCursor = 7.3;

  for (let row = 0; row < rowCount; row++) {
    if (checkpointRows.includes(row)) {
      const idx = checkpointRows.indexOf(row) + 1;
      slabs.push(checkpoint(`proc-cp${idx}`, rng.range(-1.5, 1.5), zCursor + 0.6, rng.range(5.8, 7.6), 3.8, idx));
      zCursor += 7.2;
      continue;
    }

    const lanes = rng.next() < 0.3 ? 2 : 3;
    const laneXs = lanes === 2 ? [-3.6, 3.6] : [-5.8, 0.0, 5.8];
    // Guarantee at least one non-tide slab per row so it's always crossable
    const safeLane = rng.int(0, laneXs.length - 1);

    for (let i = 0; i < laneXs.length; i++) {
      const id = `proc-${row}-${i}`;
      const baseX = laneXs[i] + rng.range(-0.8, 0.8);
      const z = zCursor + rng.range(-0.25, 0.25);
      const width = rng.range(2.2, 2.9);
      const depth = rng.range(2.3, 2.7);
      const roll = rng.next();

      if (roll < 0.28) {
        const axis = rng.next() < 0.7 ? 'x' : 'z';
        slabs.push(
          raft(
            id,
            baseX,
            z,
            width + 0.3,
            depth,
            axis,
            axis === 'x' ? rng.range(2.4, 3.6) : rng.range(1.0, 1.4),
            rng.range(1.1, 1.6),
            i * Math.PI + rng.range(0, 1.2)
          )
        );
      } else if (roll < 0.52) {
        slabs.push(sinker(id, baseX, z, width, depth, rng.range(0.64, 0.78)));
      } else if (roll < 0.7 && i !== safeLane) {
        slabs.push(tide(id, baseX, z, width, depth, rng.range(0.95, 1.4), rng.range(0, Math.PI * 2)));
      } else if (rng.next() < 0.5) {
        slabs.push(pillar(id, baseX, z, width - 0.3, depth - 0.2, rng.range(0.78, 0.95)));
      } else {
        slabs.push(solid(id, baseX, z, width, depth, rng.range(0.62, 0.82)));
      }
    }

    zCursor += rng.range(6.0, 6.6);
  }

  return {
    id: 'procedural',
    name: `Wild Archipelago #${seed % 1000}`,
    description: 'Procedurally charted lake crossing with randomized rafts, tide stones, pillars, and sinking ruins.',
    seed,
    lakeWidth: 36,
    courseLength: courseLengthAfter(slabs),
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: 8,
    strikeInterval: 6.0,
    strikeWindup: 1.1,
  };
}

export function getMapDefinition(mapId: MapId, seed?: number): MapDefinition {
  switch (mapId) {
    case 'emerald_lagoon':
      return createEmeraldLagoon();
    case 'sunken_ruins':
      return createSunkenRuins();
    case 'monster_rapids':
      return createMonsterRapids();
    case 'procedural':
      return createProceduralMap(seed ?? 4040);
  }
}

export const MAP_SUMMARIES: Array<{ id: MapId; name: string; difficulty: string; description: string }> = [
  {
    id: 'emerald_lagoon',
    name: 'Emerald Lagoon',
    difficulty: 'Challenging',
    description: 'Mossy stones, sliding rafts and tide stones. Two sandbar checkpoints.',
  },
  {
    id: 'sunken_ruins',
    name: 'Sunken Ruins',
    difficulty: 'Expert',
    description: 'Narrow pillars, crumbling flagstones and vanishing tide stones.',
  },
  {
    id: 'monster_rapids',
    name: 'Monster Rapids',
    difficulty: 'Brutal',
    description: 'Racing ferries, tiny footholds and leviathans that strike constantly.',
  },
  {
    id: 'procedural',
    name: 'Wild Archipelago',
    difficulty: 'Random',
    description: 'A freshly generated, tough crossing layout every match.',
  },
];
