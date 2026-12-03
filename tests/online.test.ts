import { describe, expect, it } from 'vitest';
import { getMapDefinition } from '../shared/maps';
import { decideMatch, MATCH_JOIN_MARGIN_MS, pickRotation, type SeekerPresence } from '../shared/matchmaking';
import { applyKinematics, applySnapshot, copyHostFields, dynamicSlabIndices, packKinematics, packSnapshot, quantizeInput } from '../shared/netcode';
import { createInitialSimulation, FIXED_DT, stepSimulation, type PlayerInitConfig } from '../shared/simulation';
import type { PlayerInput } from '../shared/types';
import { BotController } from '../shared/botAI';

function runMatch(seconds: number) {
  const map = getMapDefinition('emerald_lagoon', 1234);
  const configs: PlayerInitConfig[] = [
    { id: 'host', name: 'Host', color: '#38bdf8', isBot: false },
    { id: 'guest', name: 'Guest', color: '#f97316', isBot: false },
    { id: 'bot-1', name: 'CocoBot', color: '#ef4444', isBot: true, botDifficulty: 'normal' },
  ];
  const sim = createInitialSimulation(map, 'race_survival', configs, false);
  const ai = new BotController();
  const move: PlayerInput = { seq: 0, moveX: 0, moveZ: 1, yaw: 0, jump: false, sprint: true, shove: false };
  for (let i = 0; i < Math.round(seconds / FIXED_DT); i++) {
    const inputs = new Map<string, PlayerInput>([
      ['host', move],
      ['guest', move],
      ['bot-1', ai.computeInput(sim, sim.players[2], FIXED_DT)],
    ]);
    stepSimulation(sim, inputs, FIXED_DT);
  }
  return sim;
}

describe('online snapshots', () => {
  it('a guest rebuilt from start + snapshot matches the host state', () => {
    const sim = runMatch(6);
    // guest side: start message copies, then one snapshot on top
    const start = createInitialSimulation(getMapDefinition('emerald_lagoon', 1234), 'race_survival', sim.players.map((p) => ({ id: p.id, name: p.name, color: p.color, isBot: p.isBot })), false);
    const players = structuredClone(start.players);
    const monsters = structuredClone(start.monsters);
    const slabs = structuredClone(start.slabs);

    const all = sim.slabs.map((_, i) => i);
    const snap = JSON.parse(JSON.stringify(packSnapshot(sim, all, sim.events)));
    applySnapshot(snap, players, monsters, slabs);

    for (let i = 0; i < sim.players.length; i++) {
      expect(players[i].x).toBeCloseTo(sim.players[i].x, 2);
      expect(players[i].z).toBeCloseTo(sim.players[i].z, 2);
      expect(players[i].status).toBe(sim.players[i].status);
      expect(players[i].health).toBeCloseTo(sim.players[i].health, 2);
      expect(players[i].name).toBe(sim.players[i].name); // static fields kept from start
    }
    for (let i = 0; i < sim.monsters.length; i++) {
      expect(monsters[i].x).toBeCloseTo(sim.monsters[i].x, 2);
      expect(monsters[i].mode).toBe(sim.monsters[i].mode);
    }
    expect(snap.ph).toBe(sim.phase);
  });

  it('only sends slabs that move (plus a short tail after they settle)', () => {
    const sim = runMatch(1);
    const tail: number[] = [];
    const idx = dynamicSlabIndices(sim, tail);
    expect(idx.length).toBeLessThan(sim.slabs.length);
    for (const i of idx) expect(i).toBeLessThan(sim.slabs.length);
  });

  it('keeps an 8-player snapshot small', () => {
    const map = getMapDefinition('emerald_lagoon', 99);
    const configs: PlayerInitConfig[] = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: '#38bdf8', isBot: true, botDifficulty: 'normal' as const }));
    const sim = createInitialSimulation(map, 'race_survival', configs, false);
    const bytes = JSON.stringify(packSnapshot(sim, dynamicSlabIndices(sim, []), [])).length;
    expect(bytes).toBeLessThan(12_000);
  });
});

describe('guest prediction', () => {
  it('rounds input for the wire', () => {
    const q = quantizeInput({ seq: 1, moveX: 0.51, moveZ: 0.99, yaw: 1.0123, jump: true, sprint: false, shove: false });
    expect(q.moveX).toBe(0.5);
    expect(q.moveZ).toBe(1);
    expect(q.jump).toBe(true);
    expect(q.harpoon).toBe(false);
  });

  it('a reported position moves only the runner, never its status or health', () => {
    const sim = runMatch(2);
    const host = structuredClone(sim.players[1]);
    const guest = structuredClone(sim.players[1]);
    guest.x += 3;
    guest.z += 5;
    guest.health = 999;
    guest.status = 'finished';

    // host takes the guest's reported position...
    applyKinematics(host, JSON.parse(JSON.stringify(packKinematics(guest))));
    expect(host.x).toBeCloseTo(guest.x, 2);
    expect(host.z).toBeCloseTo(guest.z, 2);
    expect(host.health).toBe(sim.players[1].health);
    expect(host.status).toBe(sim.players[1].status);

    // ...and the guest takes the host's decisions, keeping its own position
    copyHostFields(host, guest);
    expect(guest.health).toBe(host.health);
    expect(guest.status).toBe(host.status);
    expect(guest.z).toBeCloseTo(host.z, 2);
  });
});

describe('matchmaking', () => {
  const now = 1_000_000;
  const seeker = (key: string, since: number): SeekerPresence => ({ key, since, role: 'seek' });
  const host = (key: string, since: number, extra: Partial<SeekerPresence> = {}): SeekerPresence => ({
    key,
    since,
    role: 'host',
    code: 'ABCD',
    closesAt: now + 20_000,
    n: 2,
    open: true,
    ...extra,
  });

  it('the longest searcher opens the room; others wait for it', () => {
    const a = seeker('a', now - 5000);
    const b = seeker('b', now - 1000);
    expect(decideMatch(a, [b], now)).toEqual({ kind: 'host' });
    expect(decideMatch(b, [a], now)).toEqual({ kind: 'wait' });
  });

  it('joins the oldest open room', () => {
    const me = seeker('me', now);
    const older = host('h1', now - 9000, { code: 'OLD1' });
    const newer = host('h2', now - 2000, { code: 'NEW2' });
    expect(decideMatch(me, [newer, older], now)).toEqual({ kind: 'join', code: 'OLD1' });
  });

  it('skips rooms that are full, closed, or about to start', () => {
    const me = seeker('me', now);
    const full = host('h1', now - 9000, { n: 8 });
    const closed = host('h2', now - 8000, { open: false });
    const leaving = host('h3', now - 7000, { closesAt: now + MATCH_JOIN_MARGIN_MS - 1 });
    expect(decideMatch(me, [full, closed, leaving], now)).toEqual({ kind: 'host' });
  });

  it('a lone newer host folds into an older room', () => {
    const me = host('me', now - 1000, { code: 'MINE', n: 1 });
    const older = host('h1', now - 9000, { code: 'OLD1' });
    expect(decideMatch(me, [older], now)).toEqual({ kind: 'merge', code: 'OLD1' });
    // ...but not once players have joined it
    expect(decideMatch({ ...me, n: 3 }, [older], now)).toEqual({ kind: 'wait' });
  });

  it('rotation picks from the given lists', () => {
    const r = pickRotation(['a', 'b'] as const, ['x', 'y', 'z'] as const, () => 0.99);
    expect(r).toEqual({ mode: 'b', mapId: 'z' });
  });
});
