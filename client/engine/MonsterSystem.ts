import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MonsterState } from '@shared/types';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { TextureFactory } from './TextureFactory';
import { MonsterAssets, type MonsterTemplate } from './MonsterAssets';
import { TallManRenderer } from './TallManRenderer';
import { GrinnerRenderer } from './GrinnerRenderer';
import { SerpentRenderer } from './SerpentRenderer';

interface MonsterRig {
  root: THREE.Group;
  phase?: number;
  // Model rig (GLB)
  mixer?: THREE.AnimationMixer;
  actions?: Map<string, THREE.AnimationAction>;
  current?: string;
  glow?: THREE.Sprite;
  glowMat?: THREE.SpriteMaterial;
  pupils?: THREE.Sprite[];
  pupilMat?: THREE.SpriteMaterial;
  // Procedural fallback rig
  upperJaw?: THREE.Group;
  lowerJaw?: THREE.Group;
  tailSegs?: THREE.Group[];
}

function createTaperedBodyGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.7, 22, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Stretch into muscular reptilian trunk (z: -1.35 .. +1.25)
    z *= 1.85;
    const t = (z + 1.3) / 2.6; // 0 tail-root .. 1 shoulders
    const widthProfile = 0.72 + Math.sin(t * Math.PI) * 0.42;
    x *= widthProfile;
    // Flatten underside, arch muscular back
    y = y > 0 ? y * 0.68 : y * 0.36;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSkullGeo(isUpper: boolean): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.18, 0.46, 1.45, 14, 6);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.72);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i); // 0 .. 1.45
    const t = z / 1.45;
    // Broaden jaws horizontally, flatten vertically
    x *= 1.25 - t * 0.25;
    if (isUpper) {
      y = y > 0 ? y * 0.55 + Math.sin(t * Math.PI) * 0.06 : y * 0.14;
      // Slight snout bridge flare at nostrils
      if (t > 0.78 && y > 0) y += 0.05;
    } else {
      y = y < 0 ? y * 0.42 : y * 0.12;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

type V3 = [number, number, number];

/** A transformed, non-indexed copy of `geo` with only position/normal/uv. */
function part(geo: THREE.BufferGeometry, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1]): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      new THREE.Vector3(...scale)
    )
  );
  return g;
}

/** Solid vertex colour so differently-tinted parts can share one material. */
function tint(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

const HIDE = '#224433';
const RIDGE = '#12221a';

/**
 * Shared, pre-merged monster parts (built once per match, reused by every
 * monster). A monster is now 9 draw calls instead of 46: body, skull, eyes,
 * upper teeth, jaw, lower teeth and three tail segments.
 */
class MonsterKit {
  static readonly segLengths = [0.95, 0.9, 0.85];
  readonly hideMat: THREE.MeshStandardMaterial;
  readonly eyeMat: THREE.MeshStandardMaterial;
  readonly teethMat: THREE.MeshStandardMaterial;
  readonly body: THREE.BufferGeometry;
  readonly skull: THREE.BufferGeometry;
  readonly eyes: THREE.BufferGeometry;
  readonly upperTeeth: THREE.BufferGeometry;
  readonly jaw: THREE.BufferGeometry;
  readonly lowerTeeth: THREE.BufferGeometry;
  readonly tail: THREE.BufferGeometry[];

  constructor() {
    const scales = TextureFactory.getMonsterScaleSet();
    this.hideMat = new THREE.MeshStandardMaterial({
      map: scales.map,
      normalMap: scales.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: scales.roughnessMap,
      roughness: 0.34,
      metalness: 0.08,
      vertexColors: true,
    });
    this.eyeMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#f59e0b', emissiveIntensity: 1.8, roughness: 0.12 });
    this.teethMat = new THREE.MeshStandardMaterial({ color: '#f3ede0', roughness: 0.3 });

    const bodyGeo = createTaperedBodyGeo();
    const bellyGeo = new THREE.SphereGeometry(0.55, 14, 10);
    const finGeo = new THREE.ConeGeometry(0.13, 0.56, 7);
    const limbGeo = new THREE.CapsuleGeometry(0.11, 0.38, 4, 8);
    limbGeo.rotateZ(Math.PI / 2);

    const bodyParts = [tint(part(bodyGeo), HIDE), tint(part(bellyGeo, [0, -0.14, 0], [0, 0, 0], [0.95, 0.32, 2.0]), '#535f4a')];
    for (let i = 0; i < 6; i++) {
      const f = i / 5;
      bodyParts.push(tint(part(finGeo, [0, 0.42 - f * 0.14, 0.72 - f * 1.65], [-0.45, 0, 0], [0.55, 1.0 - f * 0.35, 1.45]), RIDGE));
    }
    const limbs: V3[] = [
      [-0.68, -0.08, 0.62],
      [0.68, -0.08, 0.62],
      [-0.62, -0.08, -0.65],
      [0.62, -0.08, -0.65],
    ];
    for (const [lx, ly, lz] of limbs) {
      bodyParts.push(tint(part(limbGeo, [lx + (lx > 0 ? 0.2 : -0.2), ly, lz], [0, lx > 0 ? -0.25 : 0.25, 0]), HIDE));
    }
    this.body = merge(bodyParts);

    const browGeo = new THREE.SphereGeometry(0.13, 10, 8);
    const eyeGeo = new THREE.SphereGeometry(0.075, 10, 8);
    const toothGeo = new THREE.ConeGeometry(0.036, 0.15, 6);
    const upperSkull = createSkullGeo(true);
    const lowerSkull = createSkullGeo(false);

    const skullParts = [tint(part(upperSkull), HIDE)];
    const eyeParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      skullParts.push(tint(part(browGeo, [side * 0.28, 0.17, 0.25], [0, 0, 0], [0.9, 0.65, 1.35]), HIDE));
      eyeParts.push(part(eyeGeo, [side * 0.31, 0.16, 0.28]));
    }
    const upperTeeth: THREE.BufferGeometry[] = [];
    for (let t = 0; t < 6; t++) {
      for (const side of [-1, 1]) {
        upperTeeth.push(part(toothGeo, [side * (0.34 - t * 0.032), -0.05, 0.32 + t * 0.18], [Math.PI - 0.12, 0, side * 0.12]));
      }
    }
    this.skull = merge(skullParts);
    this.eyes = merge(eyeParts);
    this.upperTeeth = merge(upperTeeth);

    this.jaw = tint(part(lowerSkull), HIDE);
    this.jaw.computeBoundingSphere();
    const lowerTeeth: THREE.BufferGeometry[] = [];
    for (let t = 0; t < 5; t++) {
      for (const side of [-1, 1]) {
        lowerTeeth.push(part(toothGeo, [side * (0.3 - t * 0.03), 0.04, 0.38 + t * 0.18], [0, 0, 0], [0.82, 0.82, 0.82]));
      }
    }
    this.lowerTeeth = merge(lowerTeeth);

    const radii = [0.42, 0.28, 0.15];
    this.tail = MonsterKit.segLengths.map((len, s) => {
      const seg = new THREE.CylinderGeometry(radii[s] * 0.65, radii[s], len, 10);
      seg.rotateX(-Math.PI / 2);
      seg.translate(0, 0, -len * 0.5);
      const crest = new THREE.ConeGeometry(0.08, 0.32, 5);
      const merged = merge([
        tint(part(seg, [0, 0, 0], [0, 0, 0], [1, 0.68, 1]), HIDE),
        tint(part(crest, [0, radii[s] * 0.68, -len * 0.5], [-0.5, 0, 0]), RIDGE),
      ]);
      seg.dispose();
      crest.dispose();
      return merged;
    });

    for (const g of [bodyGeo, bellyGeo, finGeo, limbGeo, browGeo, eyeGeo, toothGeo, upperSkull, lowerSkull]) g.dispose();
  }

  dispose(): void {
    for (const g of [this.body, this.skull, this.eyes, this.upperTeeth, this.jaw, this.lowerTeeth, ...this.tail]) g.dispose();
    this.hideMat.dispose();
    this.eyeMat.dispose();
    this.teethMat.dispose();
  }
}

/** Monsters further than this from the camera are not drawn (they'd be lost in the fog). */
const MONSTER_DRAW_RANGE = 70;

type ClipName = 'Swimming_Normal' | 'Swimming_Fast' | 'Swimming_Impulse' | 'Attack';

/** Which model animation plays for each simulation mode. */
function clipFor(mode: MonsterState['mode']): ClipName {
  switch (mode) {
    case 'stalking':
      return 'Swimming_Impulse';
    case 'surging':
    case 'returning':
      return 'Swimming_Fast';
    case 'lunging':
    case 'chomping':
      return 'Attack';
    default:
      return 'Swimming_Normal';
  }
}

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

let glowTexture: THREE.Texture | null = null;
function getGlowTexture(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

const LURE_IDLE = new THREE.Color('#7ff3ff');
const LURE_HUNT = new THREE.Color('#ff2a2a');
const PUPIL_IDLE = new THREE.Color('#ffd27a');
const PUPIL_HUNT = new THREE.Color('#ff1e1e');

export class MonsterSystem {
  public readonly root = new THREE.Group();
  private readonly rigs = new Map<string, MonsterRig>();
  private readonly kit = new MonsterKit();
  private readonly tmp = new THREE.Vector3();
  private swimTime = 0;
  private readonly unsubscribe: () => void;

  private serpent: SerpentRenderer | null = null;
  private readonly tallMen = new Map<string, TallManRenderer>();
  private readonly grinners = new Map<string, GrinnerRenderer>();
  /** Lake creatures: small glowing fish, cheap meshes (shared geometry + material) */
  private readonly fish = new Map<string, THREE.Group>();
  private fishGeo: THREE.BufferGeometry | null = null;
  private fishTailGeo: THREE.BufferGeometry | null = null;
  private fishMat: THREE.MeshBasicMaterial | null = null;

  constructor(initialMonsters: MonsterState[]) {
    for (const m of initialMonsters) {
      if (m.kind === 'serpent') this.ensureSerpent();
      else if (m.kind === 'tallman') this.ensureTallMan(m.id);
      else if (m.kind === 'grinner') this.ensureGrinner(m.id);
      else if (m.kind === 'fish') this.ensureFish(m.id);
      else this.addRig(m);
    }
    // Swap procedural stand-ins for the real model as soon as it has loaded
    this.unsubscribe = MonsterAssets.onReady(() => {
      for (const [id, rig] of this.rigs) {
        if (rig.mixer) continue;
        const pos = rig.root.position.clone();
        const yaw = rig.root.rotation.y;
        this.removeRig(id);
        const fresh = this.createRig(id);
        fresh.root.position.copy(pos);
        fresh.root.rotation.y = yaw;
        this.root.add(fresh.root);
        this.rigs.set(id, fresh);
      }
    });
    void MonsterAssets.load();
  }

  private ensureSerpent(): SerpentRenderer {
    if (!this.serpent) {
      this.serpent = new SerpentRenderer();
      this.root.add(this.serpent.root);
    }
    return this.serpent;
  }

  /** The renderer for a tall man or a grinner (anything that catches and eats players), if one exists. */
  public getTallMan(id: string): TallManRenderer | GrinnerRenderer | undefined {
    return this.tallMen.get(id) ?? this.grinners.get(id);
  }

  private ensureGrinner(id: string): GrinnerRenderer {
    let g = this.grinners.get(id);
    if (!g) {
      g = new GrinnerRenderer();
      this.grinners.set(id, g);
      this.root.add(g.root);
    }
    return g;
  }

  private ensureTallMan(id: string): TallManRenderer {
    let t = this.tallMen.get(id);
    if (!t) {
      t = new TallManRenderer();
      this.tallMen.set(id, t);
      this.root.add(t.root);
    }
    return t;
  }

  private addRig(m: MonsterState): MonsterRig {
    const rig = this.createRig(m.id);
    rig.root.position.set(m.x, m.y, m.z);
    rig.root.rotation.y = m.yaw;
    this.root.add(rig.root);
    this.rigs.set(m.id, rig);
    return rig;
  }

  private removeRig(id: string): void {
    const rig = this.rigs.get(id);
    if (!rig) return;
    rig.mixer?.stopAllAction();
    rig.glowMat?.dispose();
    rig.pupilMat?.dispose();
    this.root.remove(rig.root);
    this.rigs.delete(id);
  }

  private createRig(id: string): MonsterRig {
    const t = MonsterAssets.template;
    return t ? this.createModelRig(id, t) : this.createProceduralRig();
  }

  /** Skinned anglerfish clone with its own animation mixer and lure glow. */
  private createModelRig(id: string, t: MonsterTemplate): MonsterRig {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    const model = cloneSkinned(t.scene) as THREE.Group;
    // Size spread: some are merely big, some are horrifying
    const length = 2.6 + hash01(id) * 1.6;
    model.scale.setScalar(t.unitScale * length);
    root.add(model);

    const mixer = new THREE.AnimationMixer(model);
    const actions = new Map<string, THREE.AnimationAction>();
    for (const name of ['Swimming_Normal', 'Swimming_Fast', 'Swimming_Impulse', 'Attack'] as ClipName[]) {
      const clip = t.clips.get(name);
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      if (name === 'Attack') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      actions.set(name, action);
    }
    const idle = actions.get('Swimming_Normal');
    if (idle) {
      idle.play();
      idle.time = hash01(id + 'phase') * idle.getClip().duration;
      idle.timeScale = 0.75 + hash01(id + 'speed') * 0.4;
    }

    // Glow halo around the lure bulb, hung on the head bone so it sways with the animation
    const glowMat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: LURE_IDLE.clone(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const glow = new THREE.Sprite(glowMat);
    let bone: THREE.Object3D | undefined;
    model.traverse((o) => {
      if (!bone && o.name === t.lureBone) bone = o;
    });
    if (bone) {
      bone.add(glow);
      glow.position.copy(t.lureOffset);
      model.updateMatrixWorld(true);
      const s = new THREE.Vector3();
      bone.getWorldScale(s);
      glow.userData.baseScale = (0.55 * length) / 3.2 / Math.max(1e-6, s.x);
    } else {
      root.add(glow);
      glow.position.set(0, length * 0.35, length * 0.55);
      glow.userData.baseScale = 0.55;
    }
    glow.scale.setScalar(glow.userData.baseScale);

    // Pinprick pupils glowing in the dead black eyes
    const pupilMat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: PUPIL_IDLE.clone(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const pupils: THREE.Sprite[] = [];
    if (bone) {
      const s = new THREE.Vector3();
      bone.getWorldScale(s);
      for (const off of t.eyeOffsets) {
        const p = new THREE.Sprite(pupilMat);
        p.position.copy(off);
        p.renderOrder = 3;
        p.userData.baseScale = (0.16 * length) / 3.2 / Math.max(1e-6, s.x);
        p.scale.setScalar(p.userData.baseScale);
        bone.add(p);
        pupils.push(p);
      }
    }

    return { root, mixer, actions, current: 'Swimming_Normal', glow, glowMat, pupils, pupilMat, phase: hash01(id) * 10 };
  }

  /** Fallback while the model loads (or if it can't): the old procedural monster. */
  private createProceduralRig(): MonsterRig {
    const k = this.kit;
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';

    const body = new THREE.Mesh(k.body, k.hideMat);
    body.castShadow = true;
    root.add(body);

    const upperJaw = new THREE.Group();
    upperJaw.position.set(0, 0.1, 1.05);
    const skull = new THREE.Mesh(k.skull, k.hideMat);
    skull.castShadow = true;
    upperJaw.add(skull, new THREE.Mesh(k.eyes, k.eyeMat), new THREE.Mesh(k.upperTeeth, k.teethMat));

    const lowerJaw = new THREE.Group();
    lowerJaw.position.set(0, -0.04, 1.04);
    lowerJaw.add(new THREE.Mesh(k.jaw, k.hideMat), new THREE.Mesh(k.lowerTeeth, k.teethMat));
    root.add(upperJaw, lowerJaw);

    const tailSegs: THREE.Group[] = [];
    let parent: THREE.Group = root;
    for (let s = 0; s < 3; s++) {
      const pivot = new THREE.Group();
      pivot.position.set(0, s === 0 ? 0.04 : 0, s === 0 ? -1.1 : -MonsterKit.segLengths[s - 1] * 0.85);
      const seg = new THREE.Mesh(k.tail[s], k.hideMat);
      seg.castShadow = true;
      pivot.add(seg);
      parent.add(pivot);
      tailSegs.push(pivot);
      parent = pivot;
    }

    return { root, upperJaw, lowerJaw, tailSegs, phase: 0 };
  }

  /** `camera` enables distance culling across the (very large) lake. */
  public sync(monsters: MonsterState[], dt: number, camera?: { x: number; y: number; z: number }): void {
    this.swimTime += dt;

    for (const m of monsters) {
      if (m.kind === 'serpent') {
        this.ensureSerpent().sync(m, dt, camera);
        continue;
      }
      if (m.kind === 'tallman') {
        this.ensureTallMan(m.id).sync(m, dt, camera);
        continue;
      }
      if (m.kind === 'grinner') {
        this.ensureGrinner(m.id).sync(m, dt, camera);
        continue;
      }
      if (m.kind === 'fish') {
        const f = this.ensureFish(m.id);
        const near = !camera || (m.x - camera.x) ** 2 + (m.z - camera.z) ** 2 < MONSTER_DRAW_RANGE * MONSTER_DRAW_RANGE;
        f.visible = near && m.y > -1.6;
        if (f.visible) {
          f.position.lerp(this.tmp.set(m.x, m.y, m.z), Math.min(1, dt * 12));
          f.rotation.y = m.yaw;
          f.children[1].rotation.y = Math.sin(this.swimTime * 14 + m.patrolPhase) * 0.5;
        }
        continue;
      }
      const rig = this.rigs.get(m.id) ?? this.addRig(m);
      // the legendary beast: the anglerfish, grown enormous, lure burning red
      if (m.kind === 'beast') {
        rig.root.scale.setScalar(4.2);
        rig.glowMat?.color.set('#ff2a3d');
      }

      const visible = !camera || (m.x - camera.x) ** 2 + (m.z - camera.z) ** 2 < MONSTER_DRAW_RANGE * MONSTER_DRAW_RANGE;
      rig.root.visible = visible;
      if (!visible) {
        rig.root.position.set(m.x, m.y, m.z);
        continue;
      }

      rig.root.position.lerp(this.tmp.set(m.x, m.y, m.z), Math.min(1, dt * 16));

      let diff = m.yaw - rig.root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      rig.root.rotation.y += diff * Math.min(1, dt * 14);

      // Nose up while breaching out of the water
      const targetPitch = m.mode === 'lunging' ? -0.6 : m.mode === 'stalking' ? -0.08 : m.mode === 'stunned' ? 0.5 : 0;
      rig.root.rotation.x += (targetPitch - rig.root.rotation.x) * Math.min(1, dt * 10);

      if (rig.mixer && rig.actions) {
        this.animateModel(rig, m, dt);
        continue;
      }

      // Procedural fallback animation
      const speedFactor = m.mode === 'surging' || m.mode === 'lunging' ? 15 : m.mode === 'stalking' ? 9.5 : 5.5;
      rig.tailSegs?.forEach((seg, idx) => {
        seg.rotation.y = Math.sin(this.swimTime * speedFactor + m.patrolPhase - idx * 0.85) * (0.28 + idx * 0.1);
      });
      rig.root.rotation.z = Math.sin(this.swimTime * speedFactor * 0.5 + m.patrolPhase) * 0.05;
      const jawAngle = m.jawOpen * 0.62;
      if (rig.upperJaw) rig.upperJaw.rotation.x = -jawAngle * 0.65;
      if (rig.lowerJaw) rig.lowerJaw.rotation.x = jawAngle * 0.85;
    }
  }

  private animateModel(rig: MonsterRig, m: MonsterState, dt: number): void {
    const want = clipFor(m.mode);
    if (want !== rig.current) {
      const from = rig.actions!.get(rig.current!);
      const to = rig.actions!.get(want);
      if (to) {
        to.reset();
        to.timeScale = want === 'Attack' ? 1.25 : 1;
        to.play();
        if (from) to.crossFadeFrom(from, want === 'Attack' ? 0.12 : 0.35, false);
        rig.current = want;
      }
    }
    rig.mixer!.update(dt);

    // Lure: lazy cyan pulse while patrolling, blood-red throb while hunting you
    if (rig.glow && rig.glowMat) {
      const hunting = m.mode === 'stalking' || m.mode === 'lunging' || m.mode === 'surging';
      const t = this.swimTime + (rig.phase ?? 0);
      const pulse = hunting ? 0.75 + 0.25 * Math.sin(t * 14) : 0.7 + 0.3 * Math.sin(t * 2.2);
      rig.glowMat.color.lerp(hunting ? LURE_HUNT : LURE_IDLE, Math.min(1, dt * 6));
      rig.glowMat.opacity = pulse;
      rig.glow.scale.setScalar(rig.glow.userData.baseScale * (hunting ? 1.5 : 1) * (0.85 + pulse * 0.3));
    }
    // Pupils: dim amber while idle, flaring red and swelling when it locks on to you
    if (rig.pupils && rig.pupilMat) {
      const hunting = m.mode === 'stalking' || m.mode === 'lunging' || m.mode === 'surging';
      rig.pupilMat.color.lerp(hunting ? PUPIL_HUNT : PUPIL_IDLE, Math.min(1, dt * 8));
      rig.pupilMat.opacity = hunting ? 1 : 0.75;
      for (const p of rig.pupils) p.scale.setScalar(p.userData.baseScale * (hunting ? 1.6 : 1));
    }
  }

  private ensureFish(id: string): THREE.Group {
    let f = this.fish.get(id);
    if (!f) {
      if (!this.fishGeo) {
        this.fishGeo = new THREE.SphereGeometry(0.22, 8, 6).scale(0.8, 0.7, 1.6);
        this.fishTailGeo = new THREE.ConeGeometry(0.18, 0.32, 4).rotateX(-Math.PI / 2).translate(0, 0, -0.42);
        this.fishMat = new THREE.MeshBasicMaterial({ color: '#7ff7ff', toneMapped: false });
      }
      f = new THREE.Group();
      // a little shoal of three
      const body = new THREE.Mesh(this.fishGeo, this.fishMat!);
      const tail = new THREE.Mesh(this.fishTailGeo!, this.fishMat!);
      const mates = new THREE.Group();
      for (const [dx, dz] of [[0.5, -0.4], [-0.45, -0.55]]) {
        const b = new THREE.Mesh(this.fishGeo, this.fishMat!);
        b.position.set(dx, -0.05, dz);
        b.scale.setScalar(0.8);
        mates.add(b);
      }
      f.add(body, tail, mates);
      this.fish.set(id, f);
      this.root.add(f);
    }
    return f;
  }

  public dispose(): void {
    this.unsubscribe();
    for (const f of this.fish.values()) this.root.remove(f);
    this.fish.clear();
    this.fishGeo?.dispose();
    this.fishTailGeo?.dispose();
    this.fishMat?.dispose();
    for (const id of [...this.rigs.keys()]) this.removeRig(id);
    this.serpent?.dispose();
    for (const t of this.tallMen.values()) t.dispose();
    this.tallMen.clear();
    for (const g of this.grinners.values()) g.dispose();
    this.grinners.clear();
    this.serpent = null;
    this.kit.dispose();
  }
}
