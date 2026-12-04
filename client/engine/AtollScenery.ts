import * as THREE from 'three';
import { AtollScenery, type ModelKit } from './EnvAssets';
import { getTerrainMaterial } from './TerrainMaterial';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Terrain chunks with their plants merged in, built once per loaded kit and reused by every match.
 * coco-atoll.glb stores each palm / tree / bush / boulder shape once and places copies as nodes named
 * F_<i>_<j>_<n> (chunk i, j): merging them here keeps the download small and the draw calls at one per chunk.
 */
const chunkCache = new WeakMap<ModelKit, THREE.BufferGeometry[]>();

function buildChunks(kit: ModelKit): THREE.BufferGeometry[] {
  const cached = chunkCache.get(kit);
  if (cached) return cached;
  const parts = new Map<string, THREE.BufferGeometry[]>();
  const add = (key: string, g: THREE.BufferGeometry) => {
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key)!.push(g);
  };
  for (const [name, mesh] of kit.meshes) {
    let key: string | null = null;
    if (name.startsWith('Terrain_')) key = name.slice('Terrain_'.length);
    else {
      const m = /^F_(\d+)_(\d+)_/.exec(name);
      if (m) key = `${m[1]}_${m[2]}`;
    }
    if (!key) continue;
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    add(key, g);
  }
  const out: THREE.BufferGeometry[] = [];
  for (const list of parts.values()) {
    const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
    if (!merged) {
      // attribute mismatch: fall back to separate meshes rather than dropping the chunk
      for (const g of list) {
        g.computeBoundingSphere();
        out.push(g);
      }
      continue;
    }
    if (list.length > 1) for (const g of list) g.dispose();
    merged.computeBoundingSphere();
    out.push(merged);
  }
  chunkCache.set(kit, out);
  return out;
}

/**
 * The world around Coco Atoll's lagoon from coco-atoll.glb: sculpted cliffs, jungle and hills in 72 m chunks
 * (one draw call each, frustum culled) drawn with the shared PBR TerrainMaterial, waterfalls with a scrolling
 * stripe texture, and a ring of distant islands + volcano that travels with the camera inside the fog, unlit.
 */
export class AtollSceneryRenderer {
  public readonly root = new THREE.Group();
  private backdrop: THREE.Mesh | null = null;
  private fallTex: THREE.CanvasTexture | null = null;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly unsubscribe: () => void;

  constructor(
    private readonly fogFar: number,
    highQuality: boolean
  ) {
    // shared with the islands (never disposed here: the next match reuses the compiled program)
    const ground = getTerrainMaterial(highQuality);
    this.unsubscribe = AtollScenery.onReady((kit) => this.build(kit, ground));
  }

  private build(kit: ModelKit, ground: THREE.Material): void {
    for (const geo of buildChunks(kit)) {
      const m = new THREE.Mesh(geo, ground);
      m.matrixAutoUpdate = false; // static: never recompute its matrix
      m.updateMatrix();
      m.receiveShadow = true;
      this.root.add(m);
    }

    const falls = kit.get('Waterfalls');
    if (falls) {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 64;
      const g = c.getContext('2d')!;
      g.fillStyle = '#bfe9f2';
      g.fillRect(0, 0, 16, 64);
      for (let i = 0; i < 14; i++) {
        g.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.95)' : 'rgba(140,205,225,0.7)';
        g.fillRect((i * 5) % 16, (i * 23) % 64, 2 + (i % 3), 10 + ((i * 7) % 14));
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 1);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.fallTex = tex;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(falls, mat);
      m.renderOrder = 1;
      this.root.add(m);
      this.disposables.push(tex, mat);
    }

    const ring = kit.get('Backdrop');
    if (ring) {
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
      const m = new THREE.Mesh(ring, mat);
      // just inside the fog: anything further away is hidden behind it, and it is already nearly fog coloured
      m.scale.setScalar(this.fogFar * 0.9);
      m.frustumCulled = false;
      this.backdrop = m;
      this.root.add(m);
      this.disposables.push(mat);
    }
  }

  public update(camera: THREE.Camera, nowSec: number): void {
    if (this.backdrop) {
      this.backdrop.position.set(camera.position.x, 0, camera.position.z);
    }
    if (this.fallTex) this.fallTex.offset.y = -nowSec * 1.4;
  }

  public dispose(): void {
    this.unsubscribe();
    for (const d of this.disposables) d.dispose();
    // the kit's geometries are cached by AtollScenery and reused next match
    this.root.clear();
  }
}
