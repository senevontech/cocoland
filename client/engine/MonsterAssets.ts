import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Loads the lake-monster model (Quaternius "Anglerfish", CC0 — see
 * client/public/models/CREDITS.md) once, and re-materials it to be properly
 * unsettling: near-black wet skin, bone-white fangs, milky glowing eyes and a
 * lure that actually glows.
 */
export interface MonsterTemplate {
  scene: THREE.Group;
  clips: Map<string, THREE.AnimationClip>;
  /** Scale that makes the model ~1m long (multiply by the wanted length) */
  unitScale: number;
  /** Lure bulb position in the head bone's local space */
  lureOffset: THREE.Vector3;
  /** Eye centres (head bone local) — glowing pinprick pupils go here */
  eyeOffsets: THREE.Vector3[];
  lureBone: string;
  materials: {
    eyes: THREE.MeshStandardMaterial;
    lure: THREE.MeshStandardMaterial;
  };
}

const MODEL_URL = '/models/anglerfish.glb';

type Listener = (t: MonsterTemplate) => void;

class MonsterAssetsImpl {
  public template: MonsterTemplate | null = null;
  private loading: Promise<MonsterTemplate | null> | null = null;
  private readonly listeners = new Set<Listener>();

  /** Starts (or returns) the one-time load. Resolves null if the model can't be loaded. */
  public load(): Promise<MonsterTemplate | null> {
    if (!this.loading) {
      this.loading = new GLTFLoader()
        .loadAsync(MODEL_URL)
        .then((gltf) => {
          this.template = this.prepare(gltf.scene, gltf.animations);
          for (const l of this.listeners) l(this.template);
          this.listeners.clear();
          return this.template;
        })
        .catch((err) => {
          console.warn('Monster model failed to load, using fallback monsters', err);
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

  private prepare(scene: THREE.Group, animations: THREE.AnimationClip[]): MonsterTemplate {
    // Near-black wet hide: low env reflection so bright skies don't wash it grey
    const skin = new THREE.MeshStandardMaterial({
      color: '#0b0605',
      roughness: 0.6,
      metalness: 0,
      envMapIntensity: 0.15,
      emissive: '#2a0503',
      emissiveIntensity: 0.25,
      flatShading: true,
    });
    const belly = new THREE.MeshStandardMaterial({ color: '#2a1410', roughness: 0.5, metalness: 0, envMapIntensity: 0.3, flatShading: true });
    const fins = new THREE.MeshStandardMaterial({
      color: '#4a3b30',
      roughness: 0.55,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    const teeth = new THREE.MeshStandardMaterial({
      color: '#e9e0c9',
      roughness: 0.32,
      emissive: '#3d362a',
      emissiveIntensity: 0.6,
      flatShading: true,
    });
    // Dead, glossy black eyes (a pinprick of light floats in each — see MonsterSystem)
    const eyes = new THREE.MeshStandardMaterial({
      color: '#020202',
      roughness: 0.04,
      metalness: 0.6,
      envMapIntensity: 1.2,
    });
    const lure = new THREE.MeshStandardMaterial({
      color: '#2fd8ff',
      emissive: '#18c8ff',
      emissiveIntensity: 1.8,
      roughness: 0.1,
      toneMapped: false,
    });
    const byName: Record<string, THREE.Material> = {
      Anglerfish_Main: skin,
      Anglerfish_Light: belly,
      Anglerfish_Fins: fins,
      Anglerfish_Teeth: teeth,
      Eyes: eyes,
      Light: lure,
    };

    let lureBox: THREE.Box3 | null = null;
    const eyePoints: THREE.Vector3[] = [];
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      const swap = (m: THREE.Material) => {
        const replacement = byName[m.name];
        if (m.name === 'Light' || m.name === 'Eyes') {
          // Bind-pose bounds of the lure bulb (to hang a glow sprite on it)
          const geo = mesh.geometry;
          const box = new THREE.Box3();
          const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index?.count ?? 0, materialIndex: 0 }];
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const idx = geo.index;
          const pos = geo.attributes.position;
          const v = new THREE.Vector3();
          for (const g of groups) {
            if (mats[g.materialIndex ?? 0] !== m || !idx) continue;
            for (let i = g.start; i < g.start + g.count; i++) {
              v.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(mesh.matrixWorld);
              box.expandByPoint(v);
            }
          }
          if (m.name === 'Eyes') {
            // Split the two eyes by side (x) and keep each one's centre
            for (const side of [-1, 1]) {
              const sb = new THREE.Box3();
              for (const g of groups) {
                if (mats[g.materialIndex ?? 0] !== m || !idx) continue;
                for (let i = g.start; i < g.start + g.count; i++) {
                  v.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(mesh.matrixWorld);
                  if (Math.sign(v.x) === side) sb.expandByPoint(v);
                }
              }
              if (!sb.isEmpty()) {
                // Nudge the pinprick to the outer surface of the eyeball
                const c = sb.getCenter(new THREE.Vector3());
                const size = sb.getSize(new THREE.Vector3());
                c.x += side * size.x * 0.62;
                c.z += size.z * 0.22;
                eyePoints.push(c);
              }
            }
          } else if (!box.isEmpty()) {
            lureBox = box;
          }
        }
        return replacement ?? m;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    });

    const bounds = new THREE.Box3().setFromObject(scene);
    const size = bounds.getSize(new THREE.Vector3());
    const length = Math.max(size.z, 0.001);

    // The lure is carried by the first (head) bone of the spine chain
    let headBone: THREE.Bone | null = null;
    scene.traverse((o) => {
      if (!headBone && (o as THREE.Bone).isBone) headBone = o as THREE.Bone;
    });
    const lureOffset = new THREE.Vector3();
    const lureCenter = lureBox ? (lureBox as THREE.Box3).getCenter(new THREE.Vector3()) : new THREE.Vector3(0, size.y * 0.3, bounds.max.z);
    if (headBone) (headBone as THREE.Bone).worldToLocal(lureOffset.copy(lureCenter));
    const eyeOffsets = eyePoints.map((p) => (headBone ? (headBone as THREE.Bone).worldToLocal(p.clone()) : p));

    return {
      scene,
      clips: new Map(animations.map((c) => [c.name.replace(/^.*\|/, ''), c])),
      unitScale: 1 / length,
      lureOffset,
      eyeOffsets,
      lureBone: headBone ? (headBone as THREE.Bone).name : '',
      materials: { eyes, lure },
    };
  }
}

export const MonsterAssets = new MonsterAssetsImpl();
