import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * The Deep One's assets: Quaternius' CC0 "Snake" for the body and J-Toastie's CC-BY
 * "Rigged Hand" for its hands (see client/public/models/CREDITS.md).
 *
 * On load the snake is made wrong: drowned-corpse skin, lumpy asymmetric growths
 * pushed through its hide, and a scatter of mismatched extra eyes across its skull.
 */

export interface SerpentTemplate {
  scene: THREE.Group;
  clips: Map<string, THREE.AnimationClip>;
  /** Multiply by the wanted height to size the rearing body */
  unitScale: number;
  /** Bind-pose eye spots (head-bone local) with a size factor each */
  eyes: Array<{ pos: THREE.Vector3; size: number }>;
  hand: HandTemplate;
}

export interface HandTemplate {
  scene: THREE.Group;
  /** Rotation that turns the raw model so fingers point +Z, back of the hand +Y */
  fix: THREE.Quaternion;
  /** Wrist position in the raw model (after `fix` is applied, wrist sits at the origin) */
  wrist: THREE.Vector3;
  /** Scale that makes the hand 1m from wrist to middle fingertip */
  unitScale: number;
}

const BODY_URL = '/models/serpent.glb';
const HAND_URL = '/models/serpent-hand.glb';

type Listener = (t: SerpentTemplate) => void;

/** Deterministic hash noise (no dependency on Math.random so every client sees the same monster). */
function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function smoothNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let r = 0;
  for (let dz = 0; dz <= 1; dz++)
    for (let dy = 0; dy <= 1; dy++)
      for (let dx = 0; dx <= 1; dx++) {
        const wt = (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
        r += wt * hash3(xi + dx, yi + dy, zi + dz);
      }
  return r;
}

export const skinMaterial = (): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({
    // Waterlogged, bloodless skin with a faint bruise in the shadows
    color: '#8f877a',
    roughness: 0.42,
    metalness: 0,
    envMapIntensity: 0.35,
    emissive: '#1c0f14',
    emissiveIntensity: 0.4,
    flatShading: true,
  });

class SerpentAssetsImpl {
  public template: SerpentTemplate | null = null;
  private loading: Promise<SerpentTemplate | null> | null = null;
  private readonly listeners = new Set<Listener>();

  public load(): Promise<SerpentTemplate | null> {
    if (!this.loading) {
      const loader = new GLTFLoader();
      this.loading = Promise.all([loader.loadAsync(BODY_URL), loader.loadAsync(HAND_URL)])
        .then(([body, hand]) => {
          this.template = this.prepare(body.scene, body.animations, hand.scene);
          for (const l of this.listeners) l(this.template);
          this.listeners.clear();
          return this.template;
        })
        .catch((err) => {
          console.warn('Serpent model failed to load', err);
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

  private prepare(scene: THREE.Group, animations: THREE.AnimationClip[], handScene: THREE.Group): SerpentTemplate {
    const skin = skinMaterial();
    skin.vertexColors = true;
    const belly = new THREE.MeshStandardMaterial({ color: '#b3a998', roughness: 0.38, envMapIntensity: 0.4, flatShading: true, vertexColors: true });
    const bruise = new THREE.MeshStandardMaterial({ color: '#3b2a33', roughness: 0.5, emissive: '#12060a', flatShading: true });
    const flesh = new THREE.MeshStandardMaterial({ color: '#1e0306', roughness: 0.2, emissive: '#160103', emissiveIntensity: 0.5 });
    const teeth = new THREE.MeshStandardMaterial({ color: '#d8d0b4', roughness: 0.3, emissive: '#2c271c', emissiveIntensity: 0.5, flatShading: true });
    // Its own eyes: small, sunken, wet and black, with an ember slit. The ones that glow are extras.
    const eyes = new THREE.MeshStandardMaterial({ color: '#050404', roughness: 0.03, metalness: 0.5, envMapIntensity: 1.4 });
    const slit = new THREE.MeshStandardMaterial({ color: '#ff5a1a', emissive: '#ff3a0a', emissiveIntensity: 2.2, toneMapped: false });
    const byName: Record<string, THREE.Material> = {
      DarkGreen: skin,
      LightGreen: belly,
      Purple: bruise,
      Red: flesh,
      DarkRed: slit,
      Teeth: teeth,
      Yellow: eyes,
    };

    const skinnedMeshes: THREE.SkinnedMesh[] = [];
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false; // skinned bounds don't follow the rearing pose
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => byName[m.name] ?? m) : byName[mesh.material.name] ?? mesh.material;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) skinnedMeshes.push(mesh as THREE.SkinnedMesh);
    });

    const bounds = new THREE.Box3().setFromObject(scene);
    const size = bounds.getSize(new THREE.Vector3());
    const eyeSpots: Array<{ pos: THREE.Vector3; size: number }> = [];
    if (skinnedMeshes.length > 0) {
      // All primitives share one local space: deform them with the same field so they stay together
      const bb = new THREE.Box3();
      for (const m of skinnedMeshes) {
        m.geometry.computeBoundingBox();
        bb.union(m.geometry.boundingBox!);
      }
      const eyeballs = skinnedMeshes.filter((m) => m.material === eyes || m.material === slit);
      this.shrinkEyes(eyeballs, skinnedMeshes.find((m) => m.material === eyes));
      for (const m of skinnedMeshes) {
        if (eyeballs.includes(m)) continue;
        this.deform(m, bb);
        if (m.material === skin || m.material === belly) this.mottle(m, bb, m.material === belly);
      }
      const hide = skinnedMeshes.find((m) => m.material === skin);
      if (hide) this.pickEyeSpots(hide, eyeSpots);

    }

    return {
      scene,
      clips: new Map(animations.map((c) => [c.name.replace(/^.*\|/, ''), c])),
      unitScale: 1 / Math.max(0.001, size.y),
      eyes: eyeSpots,
      hand: this.prepareHand(handScene),
    };
  }

  /**
   * Pushes uneven tumours and ridges through the hide. Displacement is along a smoothed
   * (position-welded) normal so the flat-shaded facets don't crack apart.
   */
  private deform(mesh: THREE.SkinnedMesh, bb: THREE.Box3): void {
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const key = (i: number) => `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
    const welded = new Map<string, THREE.Vector3>();
    for (let i = 0; i < pos.count; i++) {
      const k = key(i);
      const n = welded.get(k) ?? new THREE.Vector3();
      n.x += nrm.getX(i);
      n.y += nrm.getY(i);
      n.z += nrm.getZ(i);
      welded.set(k, n);
    }
    for (const n of welded.values()) n.normalize();

    const ext = bb.getSize(new THREE.Vector3());
    const scale = Math.max(ext.x, ext.y, ext.z);
    // A handful of big lopsided growths, all on one flank
    const growths = [
      new THREE.Vector3(0.7, 0.55, 0.62),
      new THREE.Vector3(0.82, 0.35, 0.4),
      new THREE.Vector3(0.25, 0.75, 0.8),
      new THREE.Vector3(0.6, 0.2, 0.25),
    ].map((g) => new THREE.Vector3(bb.min.x + g.x * ext.x, bb.min.y + g.y * ext.y, bb.min.z + g.z * ext.z));
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = welded.get(key(i))!;
      const p = v.clone().divideScalar(scale);
      let d = (smoothNoise(p.x * 9, p.y * 9, p.z * 9) - 0.5) * 0.08 + (smoothNoise(p.x * 23 + 4, p.y * 23, p.z * 23) - 0.5) * 0.03;
      for (let g = 0; g < growths.length; g++) {
        const r = v.distanceTo(growths[g]) / (scale * (0.09 + g * 0.02));
        if (r < 1) d += (1 - r * r) ** 2 * (0.15 - g * 0.02);
      }
      v.addScaledVector(n, d * scale);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  /** Shrinks the cartoon eyeballs (and their slits) toward each eye's centre so they sit small and sunken. */
  private shrinkEyes(meshes: THREE.SkinnedMesh[], balls: THREE.SkinnedMesh | undefined): void {
    if (!balls) return;
    const centres = new Map<number, THREE.Vector3>();
    const counts = new Map<number, number>();
    const bp = balls.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) {
      const side = Math.sign(bp.getX(i)) || 1;
      const c = centres.get(side) ?? new THREE.Vector3();
      c.x += bp.getX(i);
      c.y += bp.getY(i);
      c.z += bp.getZ(i);
      centres.set(side, c);
      counts.set(side, (counts.get(side) ?? 0) + 1);
    }
    for (const [side, c] of centres) c.divideScalar(counts.get(side)!);
    for (const m of meshes) {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      const k = m === balls ? 0.5 : 0.42;
      for (let i = 0; i < pos.count; i++) {
        const c = centres.get(Math.sign(pos.getX(i)) || 1);
        if (!c) continue;
        pos.setXYZ(i, c.x + (pos.getX(i) - c.x) * k, c.y + (pos.getY(i) - c.y) * k, c.z + (pos.getZ(i) - c.z) * k);
      }
      pos.needsUpdate = true;
      m.geometry.computeBoundingSphere();
    }
  }

  /** Patchy, bloodless colouring: livid bruises, grey-green rot, darker wet streaks. */
  private mottle(mesh: THREE.SkinnedMesh, bb: THREE.Box3, isBelly: boolean): void {
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const ext = bb.getSize(new THREE.Vector3());
    const scale = Math.max(ext.x, ext.y, ext.z);
    const pale = new THREE.Color('#ffffff');
    const rot = new THREE.Color('#8d9a7c');
    const bruiseC = new THREE.Color('#6b4a5e');
    const dark = new THREE.Color('#3a3530');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) / scale;
      const y = pos.getY(i) / scale;
      const z = pos.getZ(i) / scale;
      c.copy(pale);
      const n1 = smoothNoise(x * 7 + 11, y * 7, z * 7);
      const n2 = smoothNoise(x * 13, y * 13 + 3, z * 13);
      const streak = smoothNoise(x * 4, y * 4, z * 40);
      if (n1 > 0.48) c.lerp(bruiseC, Math.min(1, (n1 - 0.48) * 5));
      if (n2 > 0.5) c.lerp(rot, Math.min(0.85, (n2 - 0.5) * 5));
      if (!isBelly && streak > 0.52) c.lerp(dark, Math.min(0.75, (streak - 0.52) * 5));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  /** Scatters extra eyes over the skull, clustered and uneven, in head-bone space. */
  private pickEyeSpots(mesh: THREE.SkinnedMesh, out: Array<{ pos: THREE.Vector3; size: number }>): void {
    // The skull is skinned to the 'Mouth' bone in this rig, not 'Head'
    const head = mesh.skeleton.bones.find((b) => b.name === 'Mouth');
    if (!head) return;
    const headIdx = mesh.skeleton.bones.indexOf(head);
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const si = geo.attributes.skinIndex as THREE.BufferAttribute;
    const sw = geo.attributes.skinWeight as THREE.BufferAttribute;
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    mesh.updateMatrixWorld(true);
    const headPts: Array<{ p: THREE.Vector3; n: THREE.Vector3 }> = [];
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === headIdx) w += sw.getComponent(i, k);
      if (w < 0.7) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      // Upper / forward-facing surface of the skull only
      if (n.y < 0.15) continue;
      headPts.push({ p: v.clone(), n: n.clone() });
    }
    if (headPts.length === 0) return;
    // Deterministic, lopsided pick: more eyes on the left of the skull than the right
    const picks: THREE.Vector3[] = [];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    let guard = 0;
    while (picks.length < 9 && guard++ < 600) {
      const c = headPts[Math.floor(rnd() * headPts.length)];
      if (c.p.x > 0 && rnd() < 0.55) continue;
      if (picks.some((q) => q.distanceTo(c.p) < 0.0025 * 100 * 0.6)) continue;
      picks.push(c.p.clone().addScaledVector(c.n, 0.02));
    }
    head.updateMatrixWorld(true);
    for (let i = 0; i < picks.length; i++) {
      out.push({ pos: head.worldToLocal(picks[i].clone()), size: i === 0 ? 1.7 : 0.55 + rnd() * 0.8 });
    }
  }

  private prepareHand(scene: THREE.Group): HandTemplate {
    const mat = skinMaterial();
    mat.color.set('#9a9184');
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = mat;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
    });
    scene.updateMatrixWorld(true);
    const find = (name: string) => {
      let r: THREE.Object3D | undefined;
      scene.traverse((o) => {
        if (!r && o.name === name) r = o;
      });
      return r;
    };
    const wp = (name: string) => {
      const o = find(name);
      return o ? o.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
    };
    const wrist = wp('HandMain');
    const tip = wp('MiddleF_tip_end');
    const thumb = wp('ThumbTop_end');
    const pinky = wp('PinkyF_tip_end');
    const fwd = tip.clone().sub(wrist).normalize();
    // Across the hand, thumb side to pinky side
    const across = thumb.clone().sub(pinky);
    across.addScaledVector(fwd, -across.dot(fwd)).normalize();
    // Back of the hand: for a right hand, fwd × across points out of the palm
    const back = new THREE.Vector3().crossVectors(fwd, across).normalize();
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(back, fwd), back, fwd);
    const fix = new THREE.Quaternion().setFromRotationMatrix(basis).invert();
    return { scene, fix, wrist, unitScale: 1 / Math.max(1e-6, tip.distanceTo(wrist)) };
  }
}

export const SerpentAssets = new SerpentAssetsImpl();
