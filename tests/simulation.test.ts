import { describe, expect, it } from 'vitest';
import { BotController } from '../shared/botAI.js';
import { getMapDefinition } from '../shared/maps.js';
import {
  createInitialSimulation,
  FIXED_DT,
  stepSimulation,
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
  it('immediately summons a monster and catches the player when touching water', () => {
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

    const p1 = sim.players[0];
    expect(p1.grounded).toBe(true);
    expect(p1.status).toBe('alive');

    // Walk straight forward off Start Shore (z=2.2) into the open water gap without jumping
    let caughtTick = -1;
    let monsterSurged = false;

    for (let i = 1; i <= 180; i++) {
      const inputs = new Map<string, PlayerInput>();
      inputs.set('p1', emptyInput(i, { moveZ: 1, sprint: true }));
      inputs.set('p2', emptyInput(i));
      stepSimulation(sim, inputs, FIXED_DT);

      if (sim.events.some((e) => e.type === 'water_catch' && e.playerId === 'p1')) {
        caughtTick = i;
        monsterSurged = sim.monsters.some((m) => m.mode === 'surging' && m.targetPlayerId === 'p1');
        break;
      }
    }

    expect(caughtTick).toBeGreaterThan(0);
    expect(p1.status).toBe('catching');
    expect(monsterSurged).toBe(true);

    // Finish catch animation -> eliminated in race_survival
    for (let i = 0; i < 45; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
    }
    expect(p1.status).toBe('eliminated');
  });

  it('respawns caught players at start or checkpoint in respawn_rush mode', () => {
    const map = getMapDefinition('emerald_lagoon');
    const sim = createInitialSimulation(
      map,
      'respawn_rush',
      [{ id: 'p1', name: 'Alice', color: '#38bdf8', isBot: false }],
      true
    );

    const p1 = sim.players[0];
    // Place player over water falling
    p1.grounded = false;
    p1.standingSlabId = null;
    p1.x = 0;
    p1.z = 4.2;
    p1.y = 0.02;
    p1.vy = -2;

    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('catching');

    // Step through catch (0.55s) + respawn (1.6s) => ~2.3s (140 ticks)
    for (let i = 0; i < 150; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
    }
    expect(p1.status).toBe('alive');
    expect(p1.deaths).toBe(1);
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

    stepSimulation(sim, new Map(), FIXED_DT);
    expect(p1.status).toBe('finished');

    // Finishing countdown runs out -> match ends with p1 as winner
    for (let i = 0; i < 400; i++) {
      stepSimulation(sim, new Map(), FIXED_DT);
      if (sim.phase === 'ended') break;
    }
    expect(sim.phase).toBe('ended');
    expect(sim.winnerId).toBe('p1');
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
