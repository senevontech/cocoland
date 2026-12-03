/**
 * Bot navigation: a jump graph over the course's slabs, built once per map, with a distance
 * field to every goal (each relic island and the finish shore). Bots step to whichever
 * reachable slab is closest to their goal along the graph, so they can find their way
 * sideways across relic bridges instead of only ever heading north.
 */
import type { MapDefinition, SlabDefinition } from './types.js';

/** Edge-to-edge gap a jump is assumed to clear when planning (bots re-check live positions). */
const PLAN_REACH = 5.0;

export interface BotNav {
  /** Distance (m along the graph) from each slab to the finish shore */
  finish: Float32Array;
  /** ...and to each relic's island */
  relic: Float32Array[];
  /** Slab index of each relic's island */
  relicSlab: number[];
}

const cache = new WeakMap<MapDefinition, BotNav>();

function reachOf(s: SlabDefinition): { rx: number; rz: number } {
  // moving footing can be met anywhere along its path: plan with the whole sweep
  if (s.moveAxis === 'x') return { rx: s.width * 0.5 + (s.moveRange ?? 0), rz: s.depth * 0.5 };
  if (s.moveAxis === 'z') return { rx: s.width * 0.5, rz: s.depth * 0.5 + (s.moveRange ?? 0) };
  return { rx: s.width * 0.5, rz: s.depth * 0.5 };
}

function centre(s: SlabDefinition): { x: number; z: number } {
  return s.moveAxis === 'orbit' ? { x: s.orbitX ?? s.x, z: s.orbitZ ?? s.z } : { x: s.x, z: s.z };
}

export function getBotNav(map: MapDefinition): BotNav {
  const hit = cache.get(map);
  if (hit) return hit;

  const slabs = map.slabs;
  const n = slabs.length;
  const pos = slabs.map((s) => {
    const c = centre(s);
    const r = reachOf(s);
    // orbiting slabs sweep a ring: plan as if they reach the whole circle
    const ring = s.moveAxis === 'orbit' ? s.moveRange ?? 0 : 0;
    return { x: c.x, z: c.z, rx: r.rx + ring, rz: r.rz + ring };
  });
  const order = pos.map((_, i) => i).sort((a, b) => pos[a].z - pos[b].z);

  const adj: Array<Array<[number, number]>> = Array.from({ length: n }, () => []);
  for (let oi = 0; oi < n; oi++) {
    const i = order[oi];
    const a = pos[i];
    for (let oj = oi + 1; oj < n; oj++) {
      const j = order[oj];
      const b = pos[j];
      if (b.z - a.z > PLAN_REACH + a.rz + b.rz + 8) break;
      const gx = Math.max(0, Math.abs(a.x - b.x) - a.rx - b.rx);
      const gz = Math.max(0, Math.abs(a.z - b.z) - a.rz - b.rz);
      if (Math.hypot(gx, gz) > PLAN_REACH) continue;
      // crumbling and moving footing costs a little more than solid stone
      const cost = Math.hypot(a.x - b.x, a.z - b.z) + (slabs[j].type === 'sinking' || slabs[i].type === 'sinking' ? 1.5 : 0) + (slabs[j].type === 'moving' || slabs[i].type === 'moving' ? 1 : 0);
      adj[i].push([j, cost]);
      adj[j].push([i, cost]);
    }
  }

  const field = (sources: Array<[number, number]>): Float32Array => {
    const dist = new Float32Array(n).fill(Infinity);
    const done = new Uint8Array(n);
    for (const [s, d] of sources) dist[s] = Math.min(dist[s], d);
    // n is a few hundred: a plain O(n^2) Dijkstra is fast enough and runs once per map
    for (let k = 0; k < n; k++) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
      if (u < 0) break;
      done[u] = 1;
      for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) dist[v] = dist[u] + w;
    }
    return dist;
  };

  const finishLip = map.courseLength - 2.2;
  const finishSources: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const front = finishLip - (pos[i].z + pos[i].rz);
    if (front <= PLAN_REACH) finishSources.push([i, Math.max(0, front)]);
  }
  const relicSlab = (map.relics ?? []).map((r) => slabs.findIndex((s) => s.id === r.slabId));
  const nav: BotNav = {
    finish: field(finishSources),
    relic: relicSlab.map((i) => (i >= 0 ? field([[i, 0]]) : new Float32Array(n).fill(Infinity))),
    relicSlab,
  };
  cache.set(map, nav);
  return nav;
}
