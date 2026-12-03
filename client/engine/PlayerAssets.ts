import * as THREE from 'three';
import { createGLTFLoader } from './TallManAssets';

/**
 * Claymation player puppet built in Blender (E:\s15\3Ds\models\cocoland\Player\player-claymate.blend):
 * a plain plasticine figure in one colour, googly eyes, hands on hips, stubby legs.
 * Each animated piece is its own node with its origin at its pivot:
 *   Body, ArmL/ArmR (shoulder), LegL/LegR (hip), EyeL/EyeR, PupilL/PupilR.
 * Every mesh carries baked ambient occlusion + clay mottling in COLOR_0 and box-projected UVs
 * for the tiling clay detail maps. Materials by name: ClayMain (player colour), EyeWhite, Pupil.
 */
export const PLAYER_PARTS = ['Body', 'ArmL', 'ArmR', 'LegL', 'LegR', 'EyeL', 'EyeR', 'PupilL', 'PupilR'] as const;
export type PlayerPartName = (typeof PLAYER_PARTS)[number];

export interface PlayerTemplate {
  /** Each part as exported (position = its pivot in model space, feet at y=0, facing +Z) */
  parts: Record<PlayerPartName, THREE.Object3D>;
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
          const parts = {} as Record<PlayerPartName, THREE.Object3D>;
          for (const name of PLAYER_PARTS) {
            const o = gltf.scene.getObjectByName(name);
            if (!o) throw new Error(`player-clay.glb is missing part ${name}`);
            parts[name] = o;
          }
          this.template = { parts };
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
