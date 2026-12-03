import { describe, expect, it } from 'vitest';
import { ALL_MAP_IDS, createProceduralMap, getMapDefinition } from '../shared/maps.js';
import type { SlabDefinition } from '../shared/types.js';

/** Route id from `${prefix}-r${route}-...` */
function routeOf(s: SlabDefinition): string {
  return s.id.split('-').slice(0, 2).join('-');
}

describe('Square archipelago maps', () => {
  it('are square, large and stay inside the lake', () => {
    for (const id of ALL_MAP_IDS) {
      const map = getMapDefinition(id);
      expect(map.lakeWidth).toBe(map.courseLength);
      expect(map.lakeWidth).toBeGreaterThanOrEqual(180);
      expect(new Set(map.slabs.map((s) => s.id)).size).toBe(map.slabs.length);
      for (const s of map.slabs) {
        const reach = s.width * 0.5 + (s.moveAxis === 'x' ? s.moveRange ?? 0 : 0);
        expect(Math.abs(s.x) + reach).toBeLessThanOrEqual(map.lakeWidth * 0.5);
        expect(s.z).toBeGreaterThan(2.2);
        expect(s.z).toBeLessThan(map.courseLength - 2.2);
      }
    }
  });

  it('every route is crossable start to finish with five checkpoints', () => {
    for (const id of ALL_MAP_IDS) {
      const map = getMapDefinition(id);
      const routes = new Map<string, SlabDefinition[]>();
      for (const s of map.slabs) {
        if (!/-r\d+-/.test(s.id)) continue; // relic bridges join routes; they aren't routes
        const r = routeOf(s);
        if (!routes.has(r)) routes.set(r, []);
        routes.get(r)!.push(s);
      }
      expect(routes.size).toBeGreaterThanOrEqual(5);

      for (const [route, slabs] of routes) {
        expect(slabs.filter((s) => s.type === 'checkpoint').map((s) => s.checkpointIndex).sort()).toEqual([1, 2, 3, 4, 5]);
        const sorted = [...slabs].sort((a, b) => a.z - b.z);
        expect(sorted[0].z - sorted[0].depth * 0.5 - 2.2, `${id} ${route} first`).toBeLessThanOrEqual(4.5);
        let back = 2.2;
        for (const s of sorted) {
          const front = s.z - s.depth * 0.5;
          expect(front - back, `${id} ${route} ${s.id}`).toBeLessThanOrEqual(5.0);
          back = Math.max(back, s.z + s.depth * 0.5);
        }
        expect(map.courseLength - 2.2 - back, `${id} ${route} finish`).toBeLessThanOrEqual(5.0);
      }
    }
  });

  it('gives vents a cycle and only uses vents on volcanic maps', () => {
    for (const id of ALL_MAP_IDS) {
      const vents = getMapDefinition(id).slabs.filter((s) => s.style === 'vent');
      if (id === 'magma_caldera') expect(vents.length).toBeGreaterThan(0);
      else expect(vents.length).toBe(0);
      for (const v of vents) expect(v.ventPeriod).toBeGreaterThan(2);
    }
  });

  it('generates deterministic procedural maps for a given seed', () => {
    const a = createProceduralMap(7777);
    const b = createProceduralMap(7777);
    const c = createProceduralMap(8888);

    expect(a.slabs).toEqual(b.slabs);
    expect(a.courseLength).toBe(b.courseLength);
    expect(a.slabs).not.toEqual(c.slabs);
  });
});

describe('Objectives on every map', () => {
  it('places 5 relics on islands reachable by stepping stones from two routes', () => {
    for (const id of ALL_MAP_IDS) {
      const map = getMapDefinition(id);
      expect(map.relics?.length, id).toBe(5);
      for (const r of map.relics!) {
        const isle = map.slabs.find((s) => s.id === r.slabId)!;
        expect(isle, `${id} ${r.id}`).toBeDefined();
        expect(Math.abs(r.x - isle.x)).toBeLessThan(0.01);
        // from the island, hop across non-moving slabs (gaps up to 4 m) and reach a route on each side
        const still = map.slabs.filter((s) => s.type !== 'moving');
        const gap = (a: SlabDefinition, b: SlabDefinition) =>
          Math.hypot(
            Math.max(0, Math.abs(a.x - b.x) - (a.width + b.width) * 0.5),
            Math.max(0, Math.abs(a.z - b.z) - (a.depth + b.depth) * 0.5)
          );
        const seen = new Set([isle.id]);
        const queue = [isle];
        const reached: number[] = [];
        while (queue.length) {
          const cur = queue.shift()!;
          if (/-r\d+-/.test(cur.id)) {
            reached.push(cur.x);
            continue; // stop at the first route slab on each side
          }
          for (const s of still) {
            if (!seen.has(s.id) && gap(cur, s) <= 4.0) {
              seen.add(s.id);
              queue.push(s);
            }
          }
        }
        expect(reached.some((x) => x < isle.x), `${id} ${r.id} west`).toBe(true);
        expect(reached.some((x) => x > isle.x), `${id} ${r.id} east`).toBe(true);
      }
    }
  });

  it('has whirlpools with circling slabs, currents and tidal waves', () => {
    for (const id of ALL_MAP_IDS) {
      const map = getMapDefinition(id);
      expect(map.whirlpools?.length, id).toBeGreaterThan(0);
      expect(map.slabs.some((s) => s.moveAxis === 'orbit'), id).toBe(true);
      expect(map.currents?.length, id).toBeGreaterThan(0);
      expect(map.tide, id).toBeDefined();
    }
  });
});
