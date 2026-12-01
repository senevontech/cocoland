export class SeededRng {
    state;
    constructor(seed) {
        this.state = (seed >>> 0) || 1;
    }
    next() {
        let t = (this.state += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(min, max) {
        return min + (max - min) * this.next();
    }
    int(min, maxInclusive) {
        return Math.floor(this.range(min, maxInclusive + 1));
    }
    pick(items) {
        return items[Math.floor(this.next() * items.length)];
    }
}
function createEmeraldLagoon() {
    const slabs = [
        // Row 1 — Gentle entry stones from start shore (z=0..4)
        { id: 'el-1a', type: 'solid', x: -5.2, y: 0.55, z: 7.4, width: 4.2, height: 0.9, depth: 3.6, style: 'stone' },
        { id: 'el-1b', type: 'solid', x: 0.0, y: 0.6, z: 7.8, width: 4.4, height: 0.9, depth: 3.8, style: 'stone' },
        { id: 'el-1c', type: 'solid', x: 5.2, y: 0.55, z: 7.4, width: 4.2, height: 0.9, depth: 3.6, style: 'stone' },
        // Row 2 — Slightly staggered stones
        { id: 'el-2a', type: 'solid', x: -3.4, y: 0.65, z: 13.5, width: 3.6, height: 0.9, depth: 3.4, style: 'stone' },
        { id: 'el-2b', type: 'sinking', x: 2.2, y: 0.62, z: 13.7, width: 3.5, height: 0.8, depth: 3.4, style: 'ruin' },
        { id: 'el-2c', type: 'solid', x: 7.2, y: 0.65, z: 13.2, width: 3.4, height: 0.9, depth: 3.4, style: 'stone' },
        // Row 3 — Moving driftwood rafts
        { id: 'el-3a', type: 'moving', x: -3.0, y: 0.48, z: 19.6, width: 4.2, height: 0.65, depth: 3.2, moveAxis: 'x', moveRange: 3.4, moveSpeed: 1.15, movePhase: 0, style: 'wood' },
        { id: 'el-3b', type: 'moving', x: 3.5, y: 0.48, z: 20.0, width: 4.2, height: 0.65, depth: 3.2, moveAxis: 'x', moveRange: 3.4, moveSpeed: 1.15, movePhase: Math.PI, style: 'wood' },
        // Row 4 — Stepping stones before checkpoint
        { id: 'el-4a', type: 'solid', x: -5.5, y: 0.68, z: 25.8, width: 3.4, height: 0.9, depth: 3.3, style: 'stone' },
        { id: 'el-4b', type: 'solid', x: 0.0, y: 0.72, z: 26.2, width: 3.6, height: 0.9, depth: 3.4, style: 'stone' },
        { id: 'el-4c', type: 'solid', x: 5.5, y: 0.68, z: 25.8, width: 3.4, height: 0.9, depth: 3.3, style: 'stone' },
        // Checkpoint Island 1
        { id: 'el-cp1', type: 'checkpoint', x: 0.0, y: 0.65, z: 33.0, width: 10.5, height: 1.1, depth: 5.2, checkpointIndex: 1, style: 'sandbar' },
        // Row 5 — Twin lanes with sinking shortcuts
        { id: 'el-5a', type: 'solid', x: -6.2, y: 0.65, z: 39.8, width: 3.5, height: 0.9, depth: 3.4, style: 'stone' },
        { id: 'el-5b', type: 'sinking', x: 0.0, y: 0.68, z: 39.6, width: 3.6, height: 0.8, depth: 3.4, style: 'ruin' },
        { id: 'el-5c', type: 'solid', x: 6.2, y: 0.65, z: 39.8, width: 3.5, height: 0.9, depth: 3.4, style: 'stone' },
        // Row 6 — Forward/back gliding logs + side stones
        { id: 'el-6a', type: 'moving', x: -5.8, y: 0.5, z: 46.2, width: 3.6, height: 0.65, depth: 3.4, moveAxis: 'z', moveRange: 1.8, moveSpeed: 1.4, movePhase: 0.4, style: 'wood' },
        { id: 'el-6b', type: 'solid', x: 0.0, y: 0.75, z: 46.0, width: 3.5, height: 0.9, depth: 3.4, style: 'stone' },
        { id: 'el-6c', type: 'moving', x: 5.8, y: 0.5, z: 46.2, width: 3.6, height: 0.65, depth: 3.4, moveAxis: 'z', moveRange: 1.8, moveSpeed: 1.4, movePhase: Math.PI + 0.4, style: 'wood' },
        // Row 7 — Final bridge stones before Finish Shore (z=58)
        { id: 'el-7a', type: 'solid', x: -4.2, y: 0.65, z: 52.3, width: 3.8, height: 0.9, depth: 3.6, style: 'stone' },
        { id: 'el-7b', type: 'sinking', x: 0.0, y: 0.65, z: 52.5, width: 3.4, height: 0.8, depth: 3.4, style: 'ruin' },
        { id: 'el-7c', type: 'solid', x: 4.2, y: 0.65, z: 52.3, width: 3.8, height: 0.9, depth: 3.6, style: 'stone' },
    ];
    return {
        id: 'emerald_lagoon',
        name: 'Emerald Lagoon',
        description: 'Sunlit turquoise lagoon with wide mossy stones, drifting timber rafts, and a central sandbar.',
        seed: 101,
        lakeWidth: 34,
        courseLength: 58,
        startShoreDepth: 10,
        finishShoreDepth: 10,
        shoreHeight: 0.58,
        slabs,
        monsterCount: 5,
    };
}
function createSunkenRuins() {
    const slabs = [
        { id: 'sr-1a', type: 'solid', x: -4.0, y: 0.65, z: 7.2, width: 3.3, height: 0.9, depth: 3.2, style: 'ruin' },
        { id: 'sr-1b', type: 'sinking', x: 0.5, y: 0.7, z: 7.4, width: 3.2, height: 0.85, depth: 3.2, style: 'ruin' },
        { id: 'sr-1c', type: 'solid', x: 4.8, y: 0.65, z: 7.2, width: 3.3, height: 0.9, depth: 3.2, style: 'ruin' },
        { id: 'sr-2a', type: 'sinking', x: -6.4, y: 0.72, z: 13.0, width: 3.0, height: 0.85, depth: 3.0, style: 'ruin' },
        { id: 'sr-2b', type: 'solid', x: -1.6, y: 0.78, z: 13.2, width: 3.0, height: 0.95, depth: 3.0, style: 'stone' },
        { id: 'sr-2c', type: 'sinking', x: 3.2, y: 0.72, z: 13.2, width: 3.0, height: 0.85, depth: 3.0, style: 'ruin' },
        { id: 'sr-2d', type: 'solid', x: 7.4, y: 0.75, z: 13.0, width: 2.9, height: 0.95, depth: 3.0, style: 'stone' },
        { id: 'sr-3a', type: 'moving', x: -3.5, y: 0.52, z: 19.2, width: 3.4, height: 0.65, depth: 3.0, moveAxis: 'x', moveRange: 3.6, moveSpeed: 1.45, movePhase: 0.2, style: 'wood' },
        { id: 'sr-3b', type: 'solid', x: 0.0, y: 0.82, z: 19.3, width: 2.8, height: 1.0, depth: 2.8, style: 'ruin' },
        { id: 'sr-3c', type: 'moving', x: 3.5, y: 0.52, z: 19.2, width: 3.4, height: 0.65, depth: 3.0, moveAxis: 'x', moveRange: 3.6, moveSpeed: 1.45, movePhase: Math.PI + 0.2, style: 'wood' },
        { id: 'sr-4a', type: 'sinking', x: -4.6, y: 0.75, z: 25.4, width: 3.1, height: 0.85, depth: 3.1, style: 'ruin' },
        { id: 'sr-4b', type: 'sinking', x: 0.0, y: 0.78, z: 25.5, width: 3.2, height: 0.85, depth: 3.1, style: 'ruin' },
        { id: 'sr-4c', type: 'sinking', x: 4.6, y: 0.75, z: 25.4, width: 3.1, height: 0.85, depth: 3.1, style: 'ruin' },
        // Checkpoint 1
        { id: 'sr-cp1', type: 'checkpoint', x: 0.0, y: 0.65, z: 32.0, width: 8.8, height: 1.1, depth: 4.6, checkpointIndex: 1, style: 'sandbar' },
        { id: 'sr-5a', type: 'solid', x: -5.4, y: 0.72, z: 38.4, width: 3.0, height: 0.95, depth: 3.0, style: 'stone' },
        { id: 'sr-5b', type: 'moving', x: 0.0, y: 0.55, z: 38.8, width: 3.5, height: 0.7, depth: 3.0, moveAxis: 'x', moveRange: 3.0, moveSpeed: 1.65, movePhase: 0, style: 'wood' },
        { id: 'sr-5c', type: 'solid', x: 5.4, y: 0.72, z: 38.4, width: 3.0, height: 0.95, depth: 3.0, style: 'stone' },
        { id: 'sr-6a', type: 'sinking', x: -3.2, y: 0.8, z: 44.8, width: 3.0, height: 0.85, depth: 3.0, style: 'ruin' },
        { id: 'sr-6b', type: 'solid', x: 3.2, y: 0.8, z: 44.8, width: 3.0, height: 0.95, depth: 3.0, style: 'ruin' },
        { id: 'sr-7a', type: 'moving', x: -4.2, y: 0.55, z: 51.0, width: 3.2, height: 0.65, depth: 3.0, moveAxis: 'z', moveRange: 1.7, moveSpeed: 1.55, movePhase: 0, style: 'wood' },
        { id: 'sr-7b', type: 'sinking', x: 0.0, y: 0.75, z: 51.2, width: 3.1, height: 0.85, depth: 3.0, style: 'ruin' },
        { id: 'sr-7c', type: 'moving', x: 4.2, y: 0.55, z: 51.0, width: 3.2, height: 0.65, depth: 3.0, moveAxis: 'z', moveRange: 1.7, moveSpeed: 1.55, movePhase: Math.PI, style: 'wood' },
        { id: 'sr-8a', type: 'solid', x: -2.8, y: 0.68, z: 57.2, width: 3.2, height: 0.95, depth: 3.2, style: 'stone' },
        { id: 'sr-8b', type: 'solid', x: 2.8, y: 0.68, z: 57.2, width: 3.2, height: 0.95, depth: 3.2, style: 'stone' },
    ];
    return {
        id: 'sunken_ruins',
        name: 'Sunken Ruins',
        description: 'Ancient submerged temple pillars with crumbling sinking flagstones and tight aerial gaps.',
        seed: 202,
        lakeWidth: 34,
        courseLength: 63,
        startShoreDepth: 10,
        finishShoreDepth: 10,
        shoreHeight: 0.58,
        slabs,
        monsterCount: 6,
    };
}
function createMonsterRapids() {
    const slabs = [
        { id: 'mr-1a', type: 'moving', x: -3.8, y: 0.5, z: 7.4, width: 3.5, height: 0.65, depth: 3.1, moveAxis: 'x', moveRange: 3.0, moveSpeed: 1.5, movePhase: 0, style: 'wood' },
        { id: 'mr-1b', type: 'solid', x: 3.8, y: 0.62, z: 7.4, width: 3.2, height: 0.9, depth: 3.2, style: 'stone' },
        { id: 'mr-2a', type: 'solid', x: -6.0, y: 0.68, z: 13.4, width: 3.0, height: 0.9, depth: 3.0, style: 'stone' },
        { id: 'mr-2b', type: 'sinking', x: 0.0, y: 0.68, z: 13.6, width: 3.2, height: 0.85, depth: 3.0, style: 'ruin' },
        { id: 'mr-2c', type: 'moving', x: 6.0, y: 0.5, z: 13.4, width: 3.3, height: 0.65, depth: 3.0, moveAxis: 'z', moveRange: 1.6, moveSpeed: 1.6, movePhase: 1.1, style: 'wood' },
        { id: 'mr-3a', type: 'moving', x: 0.0, y: 0.5, z: 19.8, width: 4.0, height: 0.65, depth: 3.0, moveAxis: 'x', moveRange: 6.2, moveSpeed: 1.75, movePhase: 0, style: 'wood' },
        { id: 'mr-3b', type: 'sinking', x: -5.8, y: 0.7, z: 19.8, width: 2.9, height: 0.85, depth: 2.9, style: 'ruin' },
        { id: 'mr-3c', type: 'sinking', x: 5.8, y: 0.7, z: 19.8, width: 2.9, height: 0.85, depth: 2.9, style: 'ruin' },
        { id: 'mr-4a', type: 'solid', x: -3.2, y: 0.75, z: 26.2, width: 3.1, height: 0.95, depth: 3.0, style: 'stone' },
        { id: 'mr-4b', type: 'solid', x: 3.2, y: 0.75, z: 26.2, width: 3.1, height: 0.95, depth: 3.0, style: 'stone' },
        // Checkpoint 1
        { id: 'mr-cp1', type: 'checkpoint', x: 0.0, y: 0.65, z: 33.2, width: 8.4, height: 1.1, depth: 4.5, checkpointIndex: 1, style: 'sandbar' },
        { id: 'mr-5a', type: 'moving', x: -4.5, y: 0.5, z: 39.8, width: 3.4, height: 0.65, depth: 3.0, moveAxis: 'x', moveRange: 3.4, moveSpeed: 1.8, movePhase: 0.4, style: 'wood' },
        { id: 'mr-5b', type: 'moving', x: 4.5, y: 0.5, z: 40.0, width: 3.4, height: 0.65, depth: 3.0, moveAxis: 'x', moveRange: 3.4, moveSpeed: 1.8, movePhase: Math.PI + 0.4, style: 'wood' },
        { id: 'mr-6a', type: 'sinking', x: -5.8, y: 0.74, z: 46.2, width: 2.9, height: 0.85, depth: 2.9, style: 'ruin' },
        { id: 'mr-6b', type: 'solid', x: 0.0, y: 0.8, z: 46.2, width: 2.8, height: 1.0, depth: 2.9, style: 'stone' },
        { id: 'mr-6c', type: 'sinking', x: 5.8, y: 0.74, z: 46.2, width: 2.9, height: 0.85, depth: 2.9, style: 'ruin' },
        { id: 'mr-7a', type: 'moving', x: -3.2, y: 0.52, z: 52.6, width: 3.3, height: 0.65, depth: 3.0, moveAxis: 'z', moveRange: 1.8, moveSpeed: 1.75, movePhase: 0, style: 'wood' },
        { id: 'mr-7b', type: 'moving', x: 3.2, y: 0.52, z: 52.6, width: 3.3, height: 0.65, depth: 3.0, moveAxis: 'z', moveRange: 1.8, moveSpeed: 1.75, movePhase: Math.PI, style: 'wood' },
        { id: 'mr-8a', type: 'sinking', x: -4.2, y: 0.7, z: 59.0, width: 3.2, height: 0.85, depth: 3.1, style: 'ruin' },
        { id: 'mr-8b', type: 'solid', x: 0.0, y: 0.72, z: 59.2, width: 3.1, height: 0.95, depth: 3.1, style: 'stone' },
        { id: 'mr-8c', type: 'sinking', x: 4.2, y: 0.7, z: 59.0, width: 3.2, height: 0.85, depth: 3.1, style: 'ruin' },
    ];
    return {
        id: 'monster_rapids',
        name: 'Monster Rapids',
        description: 'High-speed driftwood ferries and treacherous rapids patrolled by aggressive lake leviathans.',
        seed: 303,
        lakeWidth: 36,
        courseLength: 65,
        startShoreDepth: 10,
        finishShoreDepth: 10,
        shoreHeight: 0.58,
        slabs,
        monsterCount: 7,
    };
}
/**
 * Generates a deterministic procedural lake course whose consecutive slab rows
 * always remain within safe un-sprinted jump reach (edge-to-edge <= 4.3m).
 */
export function createProceduralMap(seed = 4040) {
    const rng = new SeededRng(seed);
    const slabs = [];
    const rowCount = 9;
    let zCursor = 7.2;
    const checkpointRow = 4;
    for (let row = 0; row < rowCount; row++) {
        if (row === checkpointRow) {
            slabs.push({
                id: `proc-cp1`,
                type: 'checkpoint',
                x: rng.range(-1.5, 1.5),
                y: 0.65,
                z: zCursor + 0.5,
                width: 9.4,
                height: 1.1,
                depth: 4.8,
                checkpointIndex: 1,
                style: 'sandbar',
            });
            zCursor += 7.1;
            continue;
        }
        const lanes = rng.int(2, 3);
        const laneXs = lanes === 2 ? [-3.8, 3.8] : [-6.0, 0.0, 6.0];
        for (let i = 0; i < laneXs.length; i++) {
            const baseX = laneXs[i] + rng.range(-0.9, 0.9);
            const roll = rng.next();
            const width = rng.range(3.0, 3.9);
            const depth = rng.range(3.0, 3.6);
            if (roll < 0.28) {
                const axis = rng.next() < 0.7 ? 'x' : 'z';
                slabs.push({
                    id: `proc-${row}-${i}`,
                    type: 'moving',
                    x: baseX,
                    y: 0.5,
                    z: zCursor + rng.range(-0.3, 0.3),
                    width: width + 0.3,
                    height: 0.65,
                    depth,
                    moveAxis: axis,
                    moveRange: axis === 'x' ? rng.range(2.2, 3.4) : rng.range(1.2, 1.8),
                    moveSpeed: rng.range(1.1, 1.7),
                    movePhase: i * Math.PI + rng.range(0, 1.2),
                    style: 'wood',
                });
            }
            else if (roll < 0.56) {
                slabs.push({
                    id: `proc-${row}-${i}`,
                    type: 'sinking',
                    x: baseX,
                    y: rng.range(0.62, 0.78),
                    z: zCursor + rng.range(-0.35, 0.35),
                    width,
                    height: 0.85,
                    depth,
                    style: 'ruin',
                });
            }
            else {
                slabs.push({
                    id: `proc-${row}-${i}`,
                    type: 'solid',
                    x: baseX,
                    y: rng.range(0.58, 0.82),
                    z: zCursor + rng.range(-0.35, 0.35),
                    width,
                    height: 0.95,
                    depth,
                    style: 'stone',
                });
            }
        }
        zCursor += rng.range(5.8, 6.4);
    }
    return {
        id: 'procedural',
        name: `Wild Archipelago #${seed % 1000}`,
        description: 'Procedurally charted lake crossing with randomized rafts, stone pillars, and sinking ruins.',
        seed,
        lakeWidth: 36,
        courseLength: Math.round(zCursor + 1.0),
        startShoreDepth: 10,
        finishShoreDepth: 10,
        shoreHeight: 0.58,
        slabs,
        monsterCount: 6,
    };
}
export function getMapDefinition(mapId, seed) {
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
export const MAP_SUMMARIES = [
    {
        id: 'emerald_lagoon',
        name: 'Emerald Lagoon',
        difficulty: 'Balanced',
        description: 'Wide mossy slabs, steady driftwood rafts, and a central sandbar checkpoint.',
    },
    {
        id: 'sunken_ruins',
        name: 'Sunken Ruins',
        difficulty: 'Technical',
        description: 'Tighter temple flagstones with crumbling sinking slabs and narrow pillars.',
    },
    {
        id: 'monster_rapids',
        name: 'Monster Rapids',
        difficulty: 'Hard',
        description: 'Fast moving ferries across wide water channels packed with hungry leviathans.',
    },
    {
        id: 'procedural',
        name: 'Wild Archipelago',
        difficulty: 'Dynamic',
        description: 'Freshly generated lake crossing layout every match.',
    },
];
