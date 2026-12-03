import * as THREE from 'three';
import { createGLTFLoader } from './TallManAssets';

/**
 * Claymation player puppet built in Blender (E:\s15\3Ds\models\cocoland\Player\player-clay.blend).
 * Each animated piece is its own node with its origin at its pivot. Shared by every look:
 *   LegL/LegR (hip), EyeL/EyeR, PupilL/PupilR, BrowL/BrowR, Mouth.
 * Variants, so players don't all look alike:
 *   Body0..Body3 (slab armour, spotty/striped, patchwork + back spikes, chubby heart belly),
 *   ArmL/ArmR (fists) or ArmL_b/ArmR_b (three clay fingers), Top_* head toppers (origin on the crown).
 * Every mesh carries baked ambient occlusion + clay mottling in COLOR_0 and box-projected UVs
 * for the tiling clay detail maps.
 * Materials are recoloured per player by name: ClayMain (player colour), ClayAccent, ClayAccent2,
 * ClayCheek, EyeWhite, Pupil, Glint.
 */
export const PLAYER_PARTS = ['LegL', 'LegR', 'EyeL', 'EyeR', 'PupilL', 'PupilR', 'BrowL', 'BrowR', 'Mouth'] as const;
export type PlayerPartName = (typeof PLAYER_PARTS)[number];

const BODY_NAMES = ['Body0', 'Body1', 'Body2', 'Body3'];
const ARM_SETS = [
  ['ArmL', 'ArmR'],
  ['ArmL_b', 'ArmR_b'],
] as const;
export const TOPPER_NAMES = ['Top_curl', 'Top_horns', 'Top_antenna', 'Top_leaf', 'Top_spikes'] as const;

export interface PlayerTemplate {
  /** Each shared part as exported (position = its pivot in model space, feet at y=0, facing +Z) */
  parts: Record<PlayerPartName, THREE.Object3D>;
  bodies: THREE.Object3D[];
  arms: { L: THREE.Object3D; R: THREE.Object3D }[];
  /** Same order as TOPPER_NAMES */
  toppers: THREE.Object3D[];
}

const MODEL_URL = '/models/player-clay.glb';

type Listener = (t: PlayerTemplate) => void;

class PlayerAssetsImpl {
  public template: PlayerTemplate | null = null;
  private loading: Promise<PlayerTemplate | null> | null = null;
  private readonly listeners = new Set<Listener>();

  public load(): Promise<PlayerTemplate | null> {
    if (!this.loading) {
      this.loading = createGLTFLoader()
        .loadAsync(MODEL_URL)
        .then((gltf) => {
          const get = (name: string): THREE.Object3D => {
            const o = gltf.scene.getObjectByName(name);
            if (!o) throw new Error(`player-clay.glb is missing part ${name}`);
            return o;
          };
          const parts = {} as Record<PlayerPartName, THREE.Object3D>;
          for (const name of PLAYER_PARTS) parts[name] = get(name);
          this.template = {
            parts,
            bodies: BODY_NAMES.map(get),
            arms: ARM_SETS.map(([l, r]) => ({ L: get(l), R: get(r) })),
            toppers: TOPPER_NAMES.map(get),
          };
          for (const l of this.listeners) l(this.template);
          this.listeners.clear();
          return this.template;
        })
        .catch((err) => {
          console.warn('Clay player model failed to load; using the built-in avatar', err);
          return null;
        });
    }
    return this.loading;
  }

  public onReady(listener: Listener): () => void {
    if (this.template) {
      listener(this.template);
      return () => {};
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const PlayerAssets = new PlayerAssetsImpl();
