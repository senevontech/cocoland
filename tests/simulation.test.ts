import { describe, expect, it } from 'vitest';
import { BotController } from '../shared/botAI.js';
import { getMapDefinition } from '../shared/maps.js';
import {
  createInitialSimulation,
  FIXED_DT,
  getSerpent,
  GRINNER_COUNT,
  GRINNER_GRAB_TIME,
  GRINNER_HOLD_TIME,
  GRINNER_LURK_SPEED,
  GRINNER_FLOOR_Y,
  MONSTER_DAMAGE,
  PLAYER_MAX_HEALTH,
  stepSimulation,
  SWIM_SPEED,
  TALLMAN_GRAB_TIME,
  TALLMAN_HOLD_TIME,
  TALLMEN_ACTIVE,
  TALLMEN_RULES,
  tallManCount,
} from '../shared/simulation.js';
import type { PlayerInput } from '../shared/types.js';

function emptyInput(seq = 1, overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    seq,
    moveX: 0,
    moveZ: 0,
    yaw: 0,
    jump: false,
    sprint: false,
    shove: false,
    ...overrides,
  };
}

describe('CocoLand Physics & Rules Simulation', () => {
  /** Puts p1 just above open water at (x, z), falling. */
  function dropInWater(p: { grounded: boolean; standingSlabId: string | null; x: number; y: number; z: number; vy: number }, x: number, z: number): void {
    p.grounded = false;
    p.standingSlabId = null;
    p.x = x;
    p.z = z;
    p.y = 0.02;
    p.vy = -2;
  }

  function parkSerpentFarAway(sim: ReturnType<typeof createInitialSimulation>): void {
    const s = getSerpent(sim)!;
    s.x = 500;
    s.z = 500;
    s.strikeCooldown = 999;
  }

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('a lake monster bites a player in the water, wounds them and spits them back out', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'race_survival',
      [
        { id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false },
        { id: 'p2', name: 'Bob', color: '#ef4444', isBot: false },
      ],
      true
    );
    parkSerpentFarAway(sim);
    const p1 = sim.players[0];
    expect(p1.health).toBe(PLAYER_MAX_HEALTH);

    dropInWater(p1, 0, 4.2);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(sim.events.some((e) => e.type === 'monster_bite' && e.playerId === 'p1')).toBe(true);
    expect(p1.status).toBe('alive');
    expect(p1.health).toBe(PLAYER_MAX_HEALTH - MONSTER_DAMAGE);
    expect(p1.y).toBeGreaterThan(0.5); // back on solid footing
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('three wounds and the lake monster takes you', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'race_survival',
      [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }],
      true
    );
    parkSerpentFarAway(sim);
    const p1 = sim.players[0];
    let caught = false;
    for (let bite = 0; bite < 3; bite++) {
      p1.hurtGrace = 0;
      dropInWater(p1, 0, 4.2);
      stepSimulation(sim, new Map(), FIXED_DT);
      caught = sim.events.some((e) => e.type === 'water_catch' && e.playerId === 'p1');
    }
    expect(caught).toBe(true);
    expect(p1.status).toBe('catching');
    expect(sim.monsters.some((m) => m.kind !== 'serpent' && m.mode === 'surging' && m.targetPlayerId === 'p1')).toBe(true);
    for (let i = 0; i < 45; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('eliminated');
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('health regenerates slowly after a while out of danger', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(map, 'race_survival', [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }], true);
    parkSerpentFarAway(sim);
    const p1 = sim.players[0];
    dropInWater(p1, 0, 4.2);
    stepSimulation(sim, new Map(), FIXED_DT);
    const wounded = p1.health;
    for (let i = 0; i < 60 * 3; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.health).toBe(wounded); // still within the regen delay
    for (let i = 0; i < 60 * 4; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.health).toBeGreaterThan(wounded);
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('the serpent instantly takes anyone who touches the water near it', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(map, 'race_survival', [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }], true);
    const p1 = sim.players[0];
    const s = getSerpent(sim)!;
    s.x = 2;
    s.z = 8;
    dropInWater(p1, 0, 4.2);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(sim.events.some((e) => e.type === 'serpent_strike' && e.playerId === 'p1')).toBe(true);
    expect(p1.status).toBe('catching');
    expect(p1.health).toBe(0);
    for (let i = 0; i < 60 * 2.2; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('eliminated');
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('a harpoon stuns a lake monster, but provokes the serpent if it is close', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'race_survival',
      [
        { id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false },
        { id: 'p2', name: 'Bob', color: '#ef4444', isBot: false },
      ],
      true
    );
    parkSerpentFarAway(sim);
    const p1 = sim.players[0];
    const angler = sim.monsters.find((m) => m.kind !== 'serpent')!;
    angler.x = p1.x;
    angler.z = p1.z + 6;
    angler.homeX = angler.x;
    angler.homeZ = angler.z;
    angler.patrolRadiusX = 0;
    angler.patrolRadiusZ = 0;

    const inputs = new Map<string, PlayerInput>();
    inputs.set('p1', emptyInput(1, { harpoon: true, yaw: 0 }));
    stepSimulation(sim, inputs, FIXED_DT);
    expect(angler.mode).toBe('stunned');
    expect(p1.status).toBe('alive');
    expect(p1.harpoonCooldown).toBeGreaterThan(0);

    // Second player throws with the serpent lurking right below
    const p2 = sim.players[1];
    const s = getSerpent(sim)!;
    s.x = p2.x + 3;
    s.z = p2.z + 10;
    const inputs2 = new Map<string, PlayerInput>();
    inputs2.set('p2', emptyInput(2, { harpoon: true, yaw: 0 }));
    stepSimulation(sim, inputs2, FIXED_DT);
    expect(sim.events.some((e) => e.type === 'serpent_strike' && e.playerId === 'p2')).toBe(true);
    expect(p2.status).toBe('catching');
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('the serpent surfaces on its own, watches, and sinks back without hurting anyone', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(map, 'race_survival', [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }], true);
    const p1 = sim.players[0];
    const s = getSerpent(sim)!;
    const seen = new Set<string>();
    for (let i = 0; i < 60 * 30; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
      seen.add(s.mode);
    }
    expect(seen.has('rising')).toBe(true);
    expect(seen.has('watching')).toBe(true);
    expect(seen.has('sinking')).toBe(true);
    expect(p1.status).toBe('alive');
  });

  // Classic (anglerfish / serpent) rules only
  it.skipIf(TALLMEN_RULES)('respawns caught players at start or checkpoint in respawn_rush mode', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'respawn_rush',
      [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }],
      true
    );

    const p1 = sim.players[0];
    parkSerpentFarAway(sim);
    p1.health = 10;
    dropInWater(p1, 0, 4.2);

    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('catching');

    // Step through catch (0.55s) + respawn (1.6s) => ~2.3s (140 ticks)
    for (let i = 0; i < 150; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
    }
    expect(p1.status).toBe('alive');
    expect(p1.deaths).toBe(1);
    expect(p1.health).toBe(PLAYER_MAX_HEALTH);
    expect(p1.z).toBeCloseTo(0, 1);
  });

  it('triggers sinking slabs to warn, sink, and resurface', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'respawn_rush',
      [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }],
      true
    );

    const sinkSlabDef = map.slabs.find((s) => s.type === 'sinking')!;
    const p1 = sim.players[0];
    p1.x = sinkSlabDef.x;
    p1.z = sinkSlabDef.z;
    p1.y = sinkSlabDef.y;
    p1.grounded = true;
    p1.standingSlabId = sinkSlabDef.id;

    stepSimulation(sim, new Map(), FIXED_DT);
    const rt = sim.slabs.find((s) => s.id === sinkSlabDef.id)!;
    expect(rt.sinkPhase).toBe('warning');

    // Advance 1.5s -> should sink and drop player into water
    for (let i = 0; i < 95; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
    }
    expect(rt.sinkPhase).toBe('sunk');
  });

  it('allows shoving in competitive modes and disables it in coop', () => {
    const map = getMapDefinition('emerald_lagoon');
    const compSim = createInitialSimulation(
      map,
      'race_survival',
      [
        { id: 'p1', name: 'A', color: '#38bdf8', isBot: false },
        { id: 'p2', name: 'B', color: '#ef4444', isBot: false },
      ],
      true
    );
    compSim.players[0].x = 0;
    compSim.players[0].z = 0;
    compSim.players[1].x = 0;
    compSim.players[1].z = 1.2;

    const inputs = new Map<string, PlayerInput>();
    inputs.set('p1', emptyInput(1, { shove: true, yaw: 0 }));
    stepSimulation(compSim, inputs, FIXED_DT);

    expect(compSim.players[0].shovesLanded).toBe(1);
    expect(compSim.players[1].vz).toBeGreaterThan(5);

    // Now test coop mode disables shove
    const coopSim = createInitialSimulation(
      map,
      'coop',
      [
        { id: 'p1', name: 'A', color: '#38bdf8', isBot: false },
        { id: 'p2', name: 'B', color: '#ef4444', isBot: false },
      ],
      true
    );
    coopSim.players[0].x = 0;
    coopSim.players[0].z = 0;
    coopSim.players[1].x = 0;
    coopSim.players[1].z = 1.2;
    stepSimulation(coopSim, inputs, FIXED_DT);
    expect(coopSim.players[0].shovesLanded).toBe(0);
    expect(coopSim.players[1].vz).toBe(0);
  });

  it('completes race_survival when a player reaches the finish shore', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'race_survival',
      [{ id: 'p1', name: 'Winner', color: '#38bdf8', isBot: false }],
      true
    );

    const p1 = sim.players[0];
    p1.x = 0;
    p1.z = map.courseLength + 0.5;
    p1.y = map.shoreHeight;
    p1.vy = -0.1;
    p1.relicMask = 0b111; // three relics: the gate lets them through

    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('finished');

    // The only human is done -> match ends with p1 as winner
    for (let i = 0; i < 400; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
      if (sim.phase === 'ended') break;
    }
    expect(sim.phase).toBe('ended');
    expect(sim.winnerId).toBe('p1');
  });

  it('keeps a race going after the first finish until every human is done', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'race_survival',
      [
        { id: 'fast', name: 'Fast', color: '#38bdf8', isBot: false },
        { id: 'slow', name: 'Slow', color: '#f97316', isBot: false },
        { id: 'bot-1', name: 'Bot', color: '#10b981', isBot: true, botDifficulty: 'normal' },
      ],
      true
    );
    const [fast, slow] = sim.players;
    fast.x = 0;
    fast.z = map.courseLength + 0.5;
    fast.y = map.shoreHeight;
    fast.vy = -0.1;
    fast.relicMask = 0b111;

    // long after the old 5.5 s finishing countdown, the slow player is still racing
    for (let i = 0; i < 60 * 12; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(fast.status).toBe('finished');
    expect(sim.phase).toBe('playing');

    // the last human is done -> the match ends, even though the bot is still out there
    slow.status = 'eliminated';
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(sim.phase).toBe('ended');
    expect(sim.winnerId).toBe('fast');
  });

  it('allows AI bots to cross slabs and make meaningful lake progress', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'respawn_rush',
      [
        { id: 'bot-1', name: 'BotOne', color: '#10b981', isBot: true, botDifficulty: 'hard' },
        { id: 'bot-2', name: 'BotTwo', color: '#f97316', isBot: true, botDifficulty: 'normal' },
      ],
      true
    );
    const botAI = new BotController();

    for (let i = 0; i < 60 * 18; i++) {
      const inputs = new Map<string, PlayerInput>();
      for (const b of sim.players) {
        inputs.set(b.id, botAI.computeInput(sim, b, FIXED_DT));
      }
      stepSimulation(sim, inputs, FIXED_DT);
      if (sim.phase === 'ended') break;
    }

    const maxReached = Math.max(...sim.players.map((p) => p.maxProgressZ));
    expect(maxReached).toBeGreaterThan(20);
  });
});

describe('Map hazards', () => {
  it('scales time limits with course length', async () => {
    const { computeTimeLimit } = await import('../shared/simulation.js');
    const map = getMapDefinition('poolrooms');
    expect(computeTimeLimit('race_survival', map)).toBeGreaterThan(map.courseLength);
    expect(computeTimeLimit('last_survivor', map)).toBe(120);
  });

  it('storm gusts are deterministic and telegraphed before blowing', async () => {
    const { gustAt, GUST_GRACE } = await import('../shared/simulation.js');
    const map = getMapDefinition('storm_reach');
    const g = map.gust!;
    expect(gustAt(map, GUST_GRACE - 1).phase).toBe('none');
    expect(gustAt(map, GUST_GRACE + 0.1).phase).toBe('warn');
    expect(gustAt(map, GUST_GRACE + g.warning + 0.1).phase).toBe('blow');
    expect(gustAt(map, 40)).toEqual(gustAt(map, 40));
  });
});

describe('Tall men', () => {
  /** The grinners would get to a swimmer first: these tests are about the tall men alone */
  const withoutGrinners = <T extends { monsters: { kind?: string }[] }>(sim: T): T => {
    sim.monsters = sim.monsters.filter((m) => m.kind !== 'grinner');
    return sim;
  };
  const solo = (mode: 'race_survival' | 'respawn_rush' = 'race_survival') =>
    withoutGrinners(
      createInitialSimulation(getMapDefinition('emerald_lagoon'), mode, [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }], true)
    );

  /** Open water well away from any slab, near the given tall man. */
  function openWaterNear(sim: ReturnType<typeof solo>, mx: number, mz: number, dist: number): { x: number; z: number } {
    for (let a = 0; a < Math.PI * 2; a += 0.2) {
      const x = mx + Math.cos(a) * dist;
      const z = mz + Math.sin(a) * dist;
      const clear = sim.map.slabs.every((d) => Math.abs(x - d.x) > d.width / 2 + 2 || Math.abs(z - d.z) > d.depth / 2 + 2);
      if (clear && z > 6 && z < sim.map.courseLength - 6) return { x, z };
    }
    throw new Error('no open water found');
  }

  it.runIf(TALLMEN_RULES)('2 grinners in every lake; the tall men only when switched on (1-2)', () => {
    const sim = createInitialSimulation(getMapDefinition('emerald_lagoon'), 'race_survival', [{ id: 'p1', name: 'A', color: '#38bdf8', isBot: false }], true);
    const tall = sim.monsters.filter((m) => m.kind === 'tallman');
    const grin = sim.monsters.filter((m) => m.kind === 'grinner');
    expect(tall.length).toBe(TALLMEN_ACTIVE ? tallManCount(sim.map) : 0);
    expect(tallManCount(sim.map)).toBeGreaterThanOrEqual(1);
    expect(tallManCount(sim.map)).toBeLessThanOrEqual(2);
    expect(grin.length).toBe(GRINNER_COUNT);
    // (lake creatures and the legendary beast are separate from the giants)
    expect(tall.length + grin.length).toBe(sim.monsters.filter((m) => m.kind !== 'fish' && m.kind !== 'beast').length);
  });

  it.runIf(TALLMEN_RULES)('falling in the water means swimming, not damage', () => {
    const sim = solo();
    for (const m of sim.monsters) m.x = 900; // nobody near
    const p1 = sim.players[0];
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.x = 0;
    p1.z = 4.5;
    p1.y = 0.02;
    p1.vy = -2;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('alive');
    expect(p1.swimming).toBe(true);
    expect(p1.health).toBe(PLAYER_MAX_HEALTH);
    expect(sim.events.some((e) => e.type === 'swim_start')).toBe(true);
    // Swims slowly
    for (let i = 0; i < 60; i++) stepSimulation(sim, new Map([['p1', emptyInput(i + 2, { moveZ: 1 })]]), FIXED_DT);
    expect(Math.hypot(p1.vx, p1.vz)).toBeLessThanOrEqual(SWIM_SPEED + 0.01);
    expect(p1.y).toBeLessThan(0);
  });

  it.runIf(TALLMEN_RULES && TALLMEN_ACTIVE)('a tall man rushes a swimmer, grabs them and kills them', () => {
    const sim = solo();
    const tm = sim.monsters[0];
    for (const m of sim.monsters.slice(1)) m.x = 900;
    const spot = openWaterNear(sim, tm.x, tm.z, 30);
    const p1 = sim.players[0];
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.x = spot.x;
    p1.z = spot.z;
    p1.y = 0.02;
    p1.vy = -2;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.swimming).toBe(true);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(tm.mode).toBe('hunting');
    let grabbed = false;
    for (let i = 0; i < 60 * 12 && !grabbed; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
      grabbed = p1.status === 'catching';
    }
    expect(grabbed).toBe(true);
    expect(tm.mode).toBe('grabbing');
    for (let i = 0; i < Math.ceil((TALLMAN_GRAB_TIME + TALLMAN_HOLD_TIME) * 60) + 5; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('eliminated');
    // He held them up high before the end
    expect(p1.y).toBeGreaterThan(5);
  });

  it.runIf(TALLMEN_RULES && TALLMEN_ACTIVE)('climbing back onto land makes you safe: the tall man gives up', () => {
    const sim = solo();
    const tm = sim.monsters[0];
    for (const m of sim.monsters.slice(1)) m.x = 900;
    const spot = openWaterNear(sim, tm.x, tm.z, 30);
    const p1 = sim.players[0];
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.x = spot.x;
    p1.z = spot.z;
    p1.y = 0.02;
    p1.vy = -2;
    stepSimulation(sim, new Map(), FIXED_DT);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(tm.mode).toBe('hunting');
    // Teleport them onto the start shore, as if they'd climbed out
    p1.swimming = false;
    p1.grounded = true;
    p1.standingSlabId = 'start_shore';
    p1.x = 0;
    p1.z = 0;
    p1.y = sim.map.shoreHeight;
    for (let i = 0; i < 30; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(tm.mode).toBe('staring');
    expect(p1.status).toBe('alive');
  });

  it.runIf(TALLMEN_RULES)('a swimmer can kick up out of the water onto a slab', () => {
    const sim = solo();
    for (const m of sim.monsters) m.x = 900;
    const slab = sim.map.slabs.filter((d) => (d.type === 'solid' || d.type === 'checkpoint') && !d.moveAxis && d.style !== 'vent').sort((a, b) => b.width * b.depth - a.width * a.depth)[0];
    const p1 = sim.players[0];
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.swimming = true;
    p1.x = slab.x;
    p1.z = slab.z - slab.depth / 2 - 0.7;
    p1.y = -0.95;
    let landed = false;
    for (let i = 0; i < 90 && !landed; i++) {
      stepSimulation(sim, new Map([['p1', emptyInput(i + 1, { moveZ: 1, jump: i < 3 })]]), FIXED_DT);
      landed = p1.grounded && p1.standingSlabId === slab.id;
    }
    expect(landed).toBe(true);
    expect(p1.swimming).toBe(false);
  });

  it.runIf(TALLMEN_RULES)('bots that fall in swim back out', () => {
    const sim = createInitialSimulation(
      getMapDefinition('emerald_lagoon'),
      'respawn_rush',
      [{ id: 'bot-1', name: 'B', color: '#10b981', isBot: true, botDifficulty: 'hard' }],
      true
    );
    withoutGrinners(sim);
    for (const m of sim.monsters) m.x = 900;
    const bot = sim.players[0];
    const slab = sim.map.slabs.filter((d) => (d.type === 'solid' || d.type === 'checkpoint') && !d.moveAxis && d.style !== 'vent').sort((a, b) => b.width * b.depth - a.width * a.depth)[0];
    bot.grounded = false;
    bot.standingSlabId = null;
    bot.swimming = true;
    bot.x = slab.x + slab.width / 2 + 2.5;
    bot.z = slab.z;
    bot.y = -0.95;
    const ai = new BotController();
    let out = false;
    for (let i = 0; i < 60 * 6 && !out; i++) {
      stepSimulation(sim, new Map([['bot-1', ai.computeInput(sim, bot, FIXED_DT)]]), FIXED_DT);
      out = bot.grounded && !bot.swimming;
    }
    expect(out).toBe(true);
  });
});

describe('Relics, gate, leviathan, tide', () => {
  const map = () => getMapDefinition('emerald_lagoon');

  it('keeps the finish gate shut until a player carries 3 relics', () => {
    const m = map();
    const sim = createInitialSimulation(m, 'race_survival', [{ id: 'p1', name: 'A', color: '#38bdf8', isBot: false }], true);
    const p = sim.players[0];
    p.z = m.courseLength + 0.5;
    p.y = m.shoreHeight;
    p.vy = -0.1;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p.status).toBe('alive'); // on the shore, but not through the gate
    p.relicMask = 0b10101;
    p.vy = -0.1;
    p.y = m.shoreHeight + 0.05;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p.status).toBe('finished');
  });

  it('picks up a relic, and the third one wakes the leviathan which sweeps up stragglers', async () => {
    const { bossZAt, relicCount, BOSS_RISE_DELAY } = await import('../shared/simulation.js');
    const m = map();
    const sim = createInitialSimulation(
      m,
      'race_survival',
      [
        { id: 'p1', name: 'A', color: '#38bdf8', isBot: false },
        { id: 'p2', name: 'B', color: '#f97316', isBot: false },
      ],
      true
    );
    const [runner, straggler] = sim.players;
    const relic = m.relics![2];
    const isle = sim.slabs.find((s) => s.id === relic.slabId)!;
    runner.relicMask = 0b00011;
    runner.x = relic.x;
    runner.z = relic.z;
    runner.y = isle.y + 0.02;
    runner.vy = -0.1;
    runner.grounded = false;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(relicCount(runner)).toBe(3);
    expect(sim.bossSince).not.toBeNull();

    // the straggler idles on the start shore: the sweep line reaches them soon after it rises
    for (let i = 0; i < 60 * (BOSS_RISE_DELAY + 5); i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(bossZAt(sim)!).toBeGreaterThan(0);
    expect(['catching', 'eliminated']).toContain(straggler.status);
  });

  it('relics the leviathan has swept past stop counting toward the gate', async () => {
    const { relicsNeeded, gateOpen } = await import('../shared/simulation.js');
    const m = map();
    const sim = createInitialSimulation(m, 'respawn_rush', [{ id: 'p1', name: 'A', color: '#38bdf8', isBot: false }], true);
    const p = sim.players[0];
    p.relicMask = 0b00001; // one relic
    expect(relicsNeeded(sim, p)).toBe(2);
    // the leviathan has passed all but one of the others: only one more is still possible
    const zs = m.relics!.map((r) => r.z).sort((a, b) => a - b);
    sim.bossSince = 0;
    sim.elapsed = 0;
    // move the sweep line just past the 4th relic by setting the time it rose far back
    const { bossZAt } = await import('../shared/simulation.js');
    while ((bossZAt(sim) ?? -1) < zs[3] + 0.5) sim.elapsed += 0.5;
    expect(relicsNeeded(sim, p)).toBeLessThanOrEqual(1);
    p.relicMask |= 1 << m.relics!.findIndex((r) => r.z === zs[4]);
    expect(gateOpen(sim, p)).toBe(true);
  });

  it('a tidal wave knocks grounded players but not ones jumping over it', async () => {
    const { tideAt } = await import('../shared/simulation.js');
    const m = map();
    const sim = createInitialSimulation(
      m,
      'race_survival',
      [
        { id: 'low', name: 'Low', color: '#38bdf8', isBot: false },
        { id: 'high', name: 'High', color: '#f97316', isBot: false },
      ],
      true
    );
    // jump to the moment the first wave sweeps x = 0
    const c = m.tide!;
    const half = m.lakeWidth * 0.5 + 6;
    let t = c.grace + c.warning + half / c.speed;
    const s = tideAt(m, t);
    expect(s.phase).toBe('sweep');
    t -= (s.front - 0) / (s.dir * c.speed); // exact crossing time of x = 0
    sim.elapsed = t - FIXED_DT * 0.5;
    const [low, high] = sim.players;
    for (const p of sim.players) {
      p.x = 0;
      p.z = -3;
    }
    low.y = m.shoreHeight;
    low.grounded = true;
    high.y = 2.4;
    high.grounded = false;
    high.vy = 0.5;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(low.tideHit).toBe(s.index);
    expect(Math.abs(low.vx)).toBeGreaterThan(5);
    // jumping it is a clean escape: a close call, no knock
    expect(sim.events.some((e) => e.type === 'tide_hit' && e.playerId === 'high')).toBe(false);
    expect(sim.events.some((e) => e.type === 'close_call' && e.playerId === 'high')).toBe(true);
    expect(Math.abs(high.vx)).toBeLessThan(1);
  });
});

describe('Grinners', () => {
  const setup = () => {
    const sim = createInitialSimulation(
      getMapDefinition('emerald_lagoon'),
      'race_survival',
      [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }],
      true
    );
    // Only the grinners: the tall men are tested on their own
    sim.monsters = sim.monsters.filter((m) => m.kind === 'grinner');
    return sim;
  };
  const bigSlab = (sim: ReturnType<typeof setup>) =>
    sim.map.slabs
      .filter((d) => (d.type === 'solid' || d.type === 'checkpoint') && !d.moveAxis && d.style !== 'vent')
      .sort((a, b) => b.width * b.depth - a.width * a.depth)[0];
  const standOn = (sim: ReturnType<typeof setup>, slab: ReturnType<typeof bigSlab>) => {
    const p1 = sim.players[0];
    const rt = sim.slabs.find((r) => r.id === slab.id)!;
    p1.x = slab.x;
    p1.z = slab.z;
    p1.y = rt.y;
    p1.vy = 0;
    p1.grounded = true;
    p1.standingSlabId = slab.id;
    p1.swimming = false;
    return p1;
  };
  const jumpIn = (sim: ReturnType<typeof setup>, x: number, z: number) => {
    const p1 = sim.players[0];
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.x = x;
    p1.z = z;
    p1.y = 0.02;
    p1.vy = -2;
    return p1;
  };

  it.runIf(TALLMEN_RULES)('squat on the lake floor with only the head out and shadow the player', () => {
    const sim = setup();
    const p1 = standOn(sim, bigSlab(sim));
    for (const g of sim.monsters) {
      g.x = p1.x;
      g.z = p1.z + 34;
    }
    stepSimulation(sim, new Map(), FIXED_DT); // (kept inside the lake)
    const start = sim.monsters.map((g) => ({ x: g.x, z: g.z }));
    for (let i = 0; i < 60 * 15; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('alive');
    sim.monsters.forEach((g, i) => {
      expect(g.mode).toBe('lurking');
      expect(g.rise).toBe(0);
      expect(g.y).toBeCloseTo(GRINNER_FLOOR_Y, 5);
      expect(g.targetPlayerId).toBe('p1');
      // Creeping, never hurrying while nobody is in the water
      expect(Math.hypot(g.x - start[i].x, g.z - start[i].z)).toBeLessThanOrEqual(GRINNER_LURK_SPEED * 15 + 0.01);
      expect(Math.hypot(g.x - p1.x, g.z - p1.z)).toBeLessThan(Math.hypot(start[i].x - p1.x, start[i].z - p1.z));
    });
  });

  it.runIf(TALLMEN_RULES)('touch the water and one stands up and catches you within seconds', () => {
    const sim = setup();
    const slab = bigSlab(sim);
    standOn(sim, slab);
    // One squats 20 units off, the other far away
    sim.monsters[0].x = slab.x;
    sim.monsters[0].z = slab.z + 20;
    sim.monsters[1].z = slab.z + 200;
    for (let i = 0; i < 60 * 2; i++) stepSimulation(sim, new Map(), FIXED_DT);
    const p1 = jumpIn(sim, slab.x + slab.width / 2 + 1.5, slab.z);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.swimming).toBe(true);
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(sim.monsters.some((g) => g.mode === 'hunting' && g.targetPlayerId === 'p1')).toBe(true);
    let t = 0;
    while (p1.status === 'alive' && t < 6) {
      // Swimming away as hard as they can
      stepSimulation(sim, new Map([['p1', emptyInput(Math.round(t * 60) + 1, { moveX: 1, sprint: true })]]), FIXED_DT);
      t += FIXED_DT;
    }
    expect(p1.status).toBe('catching');
    expect(t).toBeLessThan(3);
    const g = sim.monsters.find((m) => m.mode === 'grabbing' && m.targetPlayerId === 'p1')!;
    expect(g).toBeDefined();
    // Standing waist deep by now
    for (let i = 0; i < 30; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(g.rise).toBe(1);
    expect(g.y).toBeCloseTo(GRINNER_FLOOR_Y, 5);
    for (let i = 0; i < Math.ceil((GRINNER_GRAB_TIME + GRINNER_HOLD_TIME) * 60) + 5; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('eliminated');
  });

  it.runIf(TALLMEN_RULES)('get back on land and it stares, then sinks back to lurking', () => {
    const sim = setup();
    const slab = bigSlab(sim);
    for (const g of sim.monsters) g.x = 900; // far off at the lake edge
    const p1 = jumpIn(sim, slab.x + slab.width / 2 + 1.5, slab.z);
    stepSimulation(sim, new Map(), FIXED_DT);
    stepSimulation(sim, new Map(), FIXED_DT);
    const g = sim.monsters.find((m) => m.mode === 'hunting')!;
    expect(g).toBeDefined();
    standOn(sim, slab);
    for (let i = 0; i < 10; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(g.mode).toBe('staring');
    for (let i = 0; i < 60 * 4; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(g.mode).toBe('lurking');
    expect(g.rise).toBe(0);
    expect(p1.status).toBe('alive');
  });
});
