import * as THREE from 'three';
import { createGLTFLoader } from './TallManAssets';

/**
 * Claymation player built in Blender (E:\s15\3Ds\models\cocoland\Player\player-clayman.blend, from
 * player_model.png): a tall plasticine figure of normal build (reshaped in player-clayman-normal.blend:
 * fuller torso, limbs and neck, slightly bigger hands and feet) with googly eyes and a wide grin.
 * One skinned mesh (Body) on a 42-bone skeleton, posed procedurally by AvatarMesh (no baked clips).
 *   Bones (glTF strips the dots: "thigh.L" -> "thighL"): hips, spine, chest, neck, head, jaw,
 *   shoulder/upper_arm/forearm/hand + index/middle/ring/pinky 1-2 + thumb1-2 (L/R), thigh/shin/foot/toes (L/R).
 *   Rigid parts: EyeL/EyeR on the head bone (origin = eyeball centre), PupilL/PupilR inside them, Tongue on the jaw.
 * Materials by name: ClayMain (greyscale clay atlas with baked AO + normal map; tinted with the player's colour),
 * EyeWhite, Pupil, Tongue. Feet at y=0, facing +Z, the character's left on +X.
 */
export const PLAYER_NODES = ['Body', 'EyeL', 'EyeR', 'PupilL', 'PupilR', 'head', 'jaw', 'hips'] as const;

export interface PlayerTemplate {
  /** The whole rigged figure as loaded; clone it with SkeletonUtils.clone */
  scene: THREE.Group;
}

const MODEL_URL = '/models/player-clayman.glb';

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
          for (const name of PLAYER_NODES) {
            if (!gltf.scene.getObjectByName(name)) throw new Error(`player-clayman.glb is missing ${name}`);
          }
          this.template = { scene: gltf.scene };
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
