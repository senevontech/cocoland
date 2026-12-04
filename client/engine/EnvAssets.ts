import * as THREE from 'three';
import { createGLTFLoader } from './TallManAssets';

/**
 * A static, vertex-coloured model file loaded once and handed out as named meshes. Only each mesh's
 * geometry is used (node placement in the .blend is ignored), so the renderers can instance them freely.
 */
export interface ModelKit {
  meshes: Map<string, THREE.Mesh>;
  get(name: string): THREE.BufferGeometry | null;
}

type Listener = (kit: ModelKit) => void;

class ModelKitAsset {
  public kit: ModelKit | null = null;
  private loading: Promise<ModelKit | null> | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly url: string,
    private readonly label: string,
    private readonly required: readonly string[]
  ) {}

  public load(): Promise<ModelKit | null> {
    if (!this.loading) {
      this.loading = createGLTFLoader()
        .loadAsync(this.url)
        .then((gltf) => {
          const meshes = new Map<string, THREE.Mesh>();
          gltf.scene.updateMatrixWorld(true); // node placement matters for the map's plant copies
          gltf.scene.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            // the map ships without normals (smaller file): rebuild them once, smooth (shared geometry: once)
            if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
            meshes.set(m.name, m);
          });
          for (const name of this.required) {
            if (!meshes.has(name)) throw new Error(`${this.url} is missing ${name}`);
          }
          const kit: ModelKit = { meshes, get: (name) => meshes.get(name)?.geometry ?? null };
          this.kit = kit;
          for (const l of this.listeners) l(kit);
          this.listeners.clear();
          return kit;
        })
        .catch((err) => {
          console.warn(`${this.label} failed to load`, err);
          return null;
        });
    }
    return this.loading;
  }

  /** Calls back once the kit is ready (immediately if it already is). Returns an unsubscribe. */
  public onReady(listener: Listener): () => void {
    if (this.kit) {
      listener(this.kit);
      return () => {};
    }
    this.listeners.add(listener);
    void this.load();
    return () => this.listeners.delete(listener);
  }
}

/**
 * Island kit (E:\s15\3Ds\models\cocoland\islands\islands.blend). Footprint pieces are unit sized: the walkable
 * top spans x,z in [-0.5, 0.5] at y = 0 and is scaled by the slab's width / height / depth.
 *   IsleGrassA, IsleGrassB, IsleMoss, IsleSand: solid stepping stones; Pillar: basalt columns;
 *   Crumble: cracked sandstone (sinking slabs); Tide: barnacled tide column; Sandbar: checkpoint / relic key.
 * In metres: Raft (x/z unit footprint, y real), Palm, ShoreA/ShoreB (24 m beach modules, lake edge at z = 0,
 * water toward +z, top at y = 0), FinishGate (posts at x = +-5.4, torch bowls at y = 4.35), StartCamp,
 * FlagPole (checkpoint pole on a stone cairn, base at y = 0) and FlagCloth (its flag, UV mapped, x 0.09..1.55).
 */
export const ISLAND_PIECES = [
  'IsleGrassA', 'IsleGrassB', 'IsleMoss', 'IsleSand', 'Pillar', 'Crumble', 'Tide', 'Raft', 'Sandbar',
  'Palm', 'ShoreA', 'ShoreB', 'FinishGate', 'StartCamp', 'FlagPole', 'FlagCloth',
] as const;
export type IslandPiece = (typeof ISLAND_PIECES)[number];
export const IslandKit = new ModelKitAsset('/models/islands.glb', 'Island kit', ISLAND_PIECES);

/**
 * Coco Atoll surroundings (E:\s15\3Ds\models\cocoland\map\coco-atoll.blend), in world metres around the
 * 200 x 200 lake: Terrain_i_j chunks (cliffs, jungle, beaches, sea stacks, wreck), Waterfalls (UV strips)
 * and Backdrop (a unit-radius ring of distant islands, drawn unlit around the camera).
 */
export const AtollScenery = new ModelKitAsset('/models/coco-atoll.glb', 'Coco Atoll scenery', ['Backdrop', 'Waterfalls']);
