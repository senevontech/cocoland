import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

/**
 * TEST MODEL: "tall man" (custom Blender model, Draco-compressed).
 * Loaded alongside the existing monsters; nothing else depends on it.
 */
export interface TallManTemplate {
  /** Pivot group: feet at y=0, centred on x/z, 1 unit tall (multiply by wanted height) */
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

/** Rigged + animated in Blender (Idle/Walk/Run/Grab/Eat/Stunned, hand_socket/mouth_socket). The old model is tall-man.glb. */
const MODEL_URL = '/models/tall-man-v2.glb';

/** Shared Draco decoder (files copied from three/examples/jsm/libs/draco/gltf into /public/draco). */
let draco: DRACOLoader | null = null;
export function createGLTFLoader(): GLTFLoader {
  if (!draco) {
    draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
  }
  return new GLTFLoader().setDRACOLoader(draco);
}

type Listener = (t: TallManTemplate) => void;

/** Loads one rigged, animated monster model once and hands out the prepared template. */
class TallManAssetsImpl {
  public template: TallManTemplate | null = null;
  private loading: Promise<TallManTemplate | null> | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly url: string,
    private readonly label: string
  ) {}

  public load(): Promise<TallManTemplate | null> {
    if (!this.loading) {
      this.loading = createGLTFLoader()
        .loadAsync(this.url)
        .then((gltf) => {
          this.template = this.prepare(gltf.scene, gltf.animations);
          for (const l of this.listeners) l(this.template);
          this.listeners.clear();
          return this.template;
        })
        .catch((err) => {
          console.warn(`${this.label} model failed to load`, err);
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

  private prepare(model: THREE.Group, animations: THREE.AnimationClip[]): TallManTemplate {
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // skinned bounds don't follow the animation
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) this.restyle(m as THREE.MeshStandardMaterial);
    });
    // Built standing on the origin: just make sure the feet sit at y=0 (x/z stay put, so
    // the long arms don't shift the body off-centre)
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    model.position.set(0, -box.min.y, 0);
    const height = Math.max(0.001, box.max.y - box.min.y);
    const inner = new THREE.Group();
    inner.add(model);
    inner.scale.setScalar(1 / height);
    const pivot = new THREE.Group();
    pivot.add(inner);
    return { scene: pivot, clips: animations };
  }

  /**
   * The export points the roughness slot at the magenta colour texture (green = 0 → mirror
   * smooth), which made him reflect the bright sky and read as white. Drop those maps and
   * tint each material; the body texture's painted veins still multiply through.
   */
  private restyle(m: THREE.MeshStandardMaterial): void {
    if (!m.isMeshStandardMaterial) return;
    const fresh = FRESH_LOOK[m.name];
    if (fresh) {
      // tall-man-v2: textures/colours come straight from Blender; only tune the finish
      m.roughness = fresh.roughness;
      m.metalness = 0;
      m.envMapIntensity = fresh.env ?? 0.3;
      if (fresh.glow) {
        if (m.emissive.getHex() === 0) m.emissive.set('#d8ecff');
        m.emissiveIntensity = Math.max(m.emissiveIntensity, fresh.glow);
        m.toneMapped = false;
      }
      m.needsUpdate = true;
      return;
    }
    const look = LOOK[m.name];
    if (!look) return;
    m.roughnessMap = null;
    m.metalnessMap = null;
    m.metalness = 0;
    m.roughness = look.roughness;
    m.color.set(look.color);
    m.envMapIntensity = look.env ?? 0.3;
    if (look.emissive) {
      m.emissive.set(look.emissive);
      m.emissiveIntensity = look.emissiveIntensity ?? 1;
      m.toneMapped = false;
    }
    m.needsUpdate = true;
  }
}

/**
 * Per-material look, keyed by the Blender material name. `color` multiplies the texture
 * (where there is one), so darker = dirtier. Tweak freely.
 */
const LOOK: Record<string, { color: string; roughness: number; env?: number; emissive?: string; emissiveIntensity?: number }> = {
  // Skin: waterlogged grey-brown, damp sheen
  CUERPO: { color: '#7a6f66', roughness: 0.55, env: 0.35 },
  // Claws / nails: yellowed horn
  GARRAS: { color: '#6b5636', roughness: 0.4 },
  // Cloth / rags: filthy, soaked
  TELA: { color: '#2b1d06ff', roughness: 0.9, env: 0.15 },
  // Eyes: cold pinprick glow
  'Material.004': { color: '#000000', roughness: 0.2, emissive: '#d8ecff', emissiveIntensity: 3 },
};

/** Finish for the tall-man-v2 materials (names from the Blender file). */
const FRESH_LOOK: Record<string, { roughness: number; env?: number; glow?: number }> = {
  // Damp, waterlogged skin
  Skin: { roughness: 0.5, env: 0.35 },
  Claws: { roughness: 0.4 },
  Teeth: { roughness: 0.3, env: 0.4 },
  Cloth: { roughness: 0.9, env: 0.15 },
  // Glowing eye (old single-eye head)
  Eyes: { roughness: 0.2, glow: 3 },
  // Many-eyed head: melted green flesh (baked colour + normal atlas), wet eyeballs and tongue
  HeadSkin: { roughness: 0.48, env: 0.4 },
  EyeBall: { roughness: 0.12, env: 0.6 },
  Tongue: { roughness: 0.3, env: 0.55 },
  // Grinner (grinner.glb): clammy mauve skin (baked colour + normal atlas), glossy black eyes
  GrinnerSkin: { roughness: 0.45, env: 0.45 },
  GrinnerEye: { roughness: 0.06, env: 0.9 },
  GrinnerTeeth: { roughness: 0.3, env: 0.4 },
  GrinnerClaws: { roughness: 0.35, env: 0.35 },
};

export const TallManAssets = new TallManAssetsImpl(MODEL_URL, 'Tall man');

/** The grinner: 2.2 m, rigged + animated in Blender (E:\s15Ds\models\cocoland\Grinner\grinner.blend), same clip names and sockets. */
export const GrinnerAssets = new TallManAssetsImpl('/models/grinner.glb', 'Grinner');
