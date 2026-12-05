import { describe, expect, it } from 'vitest';
import { getMapDefinition } from '../shared/maps';
import { bossZAt, createInitialSimulation, FIXED_DT, stepSimulation } from '../shared/simulation';
import type { MonsterState, PlayerInput, SimulationState } from '../shared/types';
import { BEAST_HP, BOUNTY, LEVIATHAN_HP, TALLMAN_TAKEDOWN_HP, WEAPONS, botWeapon, unlockedWeapons } from '../shared/weapons';

function setup(weapon: string): SimulationState {
  const sim = createInitialSimulation(getMapDefinition('emerald_lagoon'), 'race_survival', [{ id: 'p1', name: 'A', color: '#38bdf8', isBot: false, weapon }], true);
  const p = sim.players[0];
  p.x = 0;
  p.z = 100;
  p.y = 0.7;
  p.grounded = true;
  // park every creature far away; tests bring the ones they need close
  for (const m of sim.monsters) {
    m.x = 900;
    m.z = 900;
  }
  return sim;
}

const fire = (yaw = 0): Map<string, PlayerInput> =>
  new Map([['p1', { seq: 1, moveX: 0, moveZ: 0, yaw, jump: false, sprint: false, shove: false, harpoon: true }]]);

function place(m: MonsterState, x: number, z: number): void {
  m.x = m.homeX = x;
  m.z = m.homeZ = z;
}

describe('Weapons and hunting', () => {
  it('a shotgun hits every creature in its cone', () => {
    const sim = setup('shotgun');
    const fish = sim.monsters.filter((m) => m.kind === 'fish').slice(0, 3);
    place(fish[0], 0, 104);
    place(fish[1], 1.5, 105);
    place(fish[2], 0, 90); // behind: out of the cone
    for (const f of fish) f.patrolRadiusX = f.patrolRadiusZ = 0;
    stepSimulation(sim, fire(0), FIXED_DT);
    expect(fish[0].mode).toBe('stunned');
    expect(fish[1].mode).toBe('stunned');
    expect(fish[2].mode).not.toBe('stunned');
    expect(sim.players[0].bounty).toBe(BOUNTY.creature * 2);
  });

  it('enough damage in a short time floors a giant: takedown bounty', () => {
    const sim = setup('assault');
    const giant = sim.monsters.find((m) => m.kind === 'tallman' || m.kind === 'grinner')!;
    expect(giant).toBeDefined();
    place(giant, 0, 110);
    const p = sim.players[0];
    let takedown = false;
    for (let shot = 0; shot < 30 && !takedown; shot++) {
      p.ammo = 10;
      p.harpoonCooldown = 0;
      giant.x = 0;
      giant.z = 110;
      stepSimulation(sim, fire(0), FIXED_DT);
      takedown = sim.events.some((e) => e.type === 'takedown');
    }
    expect(takedown).toBe(true);
    expect(p.bounty).toBeGreaterThanOrEqual(BOUNTY.takedown);
  });

  it('the legendary beast falls to enough hits, and the last hit takes the bounty', () => {
    const sim = setup('spear');
    const beast = sim.monsters.find((m) => m.kind === 'beast')!;
    beast.mode = 'patrol';
    beast.y = 0;
    beast.life = 999;
    const p = sim.players[0];
    let shots = 0;
    while ((beast.mode as string) !== 'stunned' && shots < 40) {
      p.harpoonCooldown = 0;
      p.ammo = 10;
      beast.x = 0;
      beast.z = 112;
      stepSimulation(sim, fire(0), FIXED_DT);
      shots++;
    }
    expect(shots).toBe(Math.ceil(BEAST_HP / WEAPONS.spear.damage));
    expect(p.bounty).toBeGreaterThanOrEqual(BOUNTY.beast);
  });

  it('hits stall the leviathan; enough damage drives it off for good', () => {
    const sim = setup('assault');
    const p = sim.players[0];
    sim.bossSince = 0;
    sim.elapsed = 30;
    const z0 = bossZAt(sim)!;
    p.z = z0 + 6;
    p.harpoonCooldown = 0;
    stepSimulation(sim, fire(Math.PI), FIXED_DT); // facing back at it
    expect(sim.bossHp).toBe(WEAPONS.assault.damage);
    // stalled: a second later it has barely moved
    for (let i = 0; i < 30; i++) stepSimulation(sim, new Map(), FIXED_DT);
    expect(bossZAt(sim)! - z0).toBeLessThan(1.5);
    while (!sim.bossDown) {
      p.harpoonCooldown = 0;
      p.ammo = 10;
      p.z = (bossZAt(sim) ?? 0) + 6;
      stepSimulation(sim, fire(Math.PI), FIXED_DT);
    }
    expect(sim.bossHp).toBeGreaterThanOrEqual(LEVIATHAN_HP);
    expect(bossZAt(sim)).toBeNull();
    expect(p.bounty).toBeGreaterThanOrEqual(BOUNTY.leviathanFinal);
  });

  it('bait drops a lure ahead that expires', () => {
    const sim = setup('bait');
    stepSimulation(sim, fire(0), FIXED_DT);
    expect(sim.baits.length).toBe(1);
    expect(sim.baits[0].z).toBeGreaterThan(110);
    sim.elapsed += 10;
    stepSimulation(sim, new Map(), FIXED_DT);
    expect(sim.baits.length).toBe(0);
  });

  it('weapons unlock by level, and bots carry skill-appropriate ones', () => {
    expect(unlockedWeapons(1)).toEqual(['harpoon']);
    expect(unlockedWeapons(8)).toContain('assault');
    expect(['harpoon', 'bait']).toContain(botWeapon('easy', 2));
    expect(['spear', 'shotgun', 'assault', 'flare']).toContain(botWeapon('hard', 1));
  });
});

describe('Aiming', () => {
  it('a single shot hits the creature under the crosshair, not another one nearer the facing', () => {
    const sim = setup('spear');
    const fish = sim.monsters.filter((m) => m.kind === 'fish').slice(0, 2);
    for (const f of fish) f.patrolRadiusX = f.patrolRadiusZ = 0;
    // one straight ahead, one off to the side: aim at the side one
    place(fish[0], 0, 108);
    place(fish[1], 6, 108);
    const input = new Map([['p1', { seq: 1, moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, shove: false, harpoon: true, aim: [6, -0.25, 108] as [number, number, number] }]]);
    stepSimulation(sim, input, FIXED_DT);
    expect(fish[1].mode).toBe('stunned');
    expect(fish[0].mode).not.toBe('stunned');
  });

  it('a shot aimed clear of a creature misses it, and flies to the aim point', () => {
    const sim = setup('spear');
    const f = sim.monsters.find((m) => m.kind === 'fish')!;
    f.patrolRadiusX = f.patrolRadiusZ = 0;
    place(f, 0, 108);
    const input = new Map([['p1', { seq: 1, moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, shove: false, harpoon: true, aim: [3, 0, 106] as [number, number, number] }]]);
    stepSimulation(sim, input, FIXED_DT);
    expect(f.mode).not.toBe('stunned');
    const shot = sim.events.find((e) => e.type === 'harpoon')!;
    expect(shot.tx).toBeCloseTo(3, 0);
    expect(shot.tz).toBeCloseTo(106, 0);
  });
});

describe('Hip-fire', () => {
  it('without aiming, a shot takes the creature you face, even down at the water', () => {
    const sim = setup('harpoon');
    const f = sim.monsters.find((m) => m.kind === 'fish')!;
    f.patrolRadiusX = f.patrolRadiusZ = 0;
    place(f, 1, 108);
    stepSimulation(sim, fire(0), FIXED_DT);
    expect(f.mode).toBe('stunned');
  });
});

describe('Magazines', () => {
  it('10 shots, then a 2 second reload, then 10 more', () => {
    const sim = setup('assault');
    const p = sim.players[0];
    let shots = 0;
    for (let i = 0; i < 60 * 4; i++) {
      stepSimulation(sim, fire(0), FIXED_DT);
      shots += sim.events.filter((e) => e.type === 'harpoon').length;
      if (i === 60 * 2 - 1) {
        // 2 s of holding the trigger: one magazine fired, reloading
        expect(shots).toBe(10);
        expect(p.ammo).toBe(0);
        expect(p.reloadTimer).toBeGreaterThan(0);
      }
    }
    // reloaded and firing again
    expect(shots).toBeGreaterThan(10);
    expect(shots).toBeLessThanOrEqual(20);
  });
});

describe('Weapon switching', () => {
  it('switches only to carried weapons, keeps each magazine, and blocks firing while drawing', () => {
    const sim = createInitialSimulation(getMapDefinition('emerald_lagoon'), 'race_survival', [
      { id: 'p1', name: 'A', color: '#38bdf8', isBot: false, weapon: 'harpoon', weapons: ['harpoon', 'spear', 'shotgun'] },
    ], true);
    const p = sim.players[0];
    for (const m of sim.monsters) m.x = 900;
    expect(p.arsenal).toEqual(['harpoon', 'spear', 'shotgun']);
    const step = (extra: Partial<PlayerInput>) =>
      stepSimulation(sim, new Map([['p1', { seq: 1, moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, shove: false, ...extra }]]), FIXED_DT);

    step({ harpoon: true }); // one harpoon round gone
    expect(p.ammo).toBe(9);
    p.harpoonCooldown = 0;
    step({ weapon: 'assault' }); // not carried: ignored
    expect(p.weapon).toBe('harpoon');
    step({ weapon: 'spear', harpoon: true }); // switch: the shot in the same moment doesn't fire
    expect(p.weapon).toBe('spear');
    expect(p.ammo).toBe(10);
    expect(p.switchTimer).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) step({ weapon: 'spear' });
    step({ weapon: 'harpoon' }); // back: its magazine is as it was left
    expect(p.weapon).toBe('harpoon');
    expect(p.ammo).toBe(9);
  });
});
