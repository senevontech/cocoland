import { describe, expect, it } from 'vitest';
import { createProceduralMap, getMapDefinition } from '../shared/maps.js';

describe('Lake Map Definitions', () => {
  it('validates all preset maps have reachable slab gaps and valid shores', () => {
    for (const id of ['emerald_lagoon', 'sunken_ruins', 'monster_rapids'] as const) {
      const map = getMapDefinition(id);
      expect(map.slabs.length).toBeGreaterThanOrEqual(15);
      expect(map.monsterCount).toBeGreaterThanOrEqual(4);
      expect(map.courseLength).toBeGreaterThan(40);

      // Sort slabs by Z and verify consecutive Z-gaps don't exceed safe jump reach (~5.2m edge-to-edge)
      const sorted = [...map.slabs].sort((a, b) => a.z - b.z);
      const firstFrontZ = sorted[0].z - sorted[0].depth * 0.5;
      expect(firstFrontZ - 2.2).toBeLessThanOrEqual(4.5);

      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        const prevBack = prev.z + prev.depth * 0.5 + (prev.moveAxis === 'z' ? prev.moveRange ?? 0 : 0);
        const currFront = curr.z - curr.depth * 0.5 - (curr.moveAxis === 'z' ? curr.moveRange ?? 0 : 0);
        expect(currFront - prevBack).toBeLessThanOrEqual(5.0);
      }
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
