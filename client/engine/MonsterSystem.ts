import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MonsterState } from '@shared/types';
import { TextureFactory } from './TextureFactory';

interface MonsterRig {
  root: THREE.Group;
  upperJaw: THREE.Group;
  lowerJaw: THREE.Group;
  tailSegs: THREE.Group[];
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

export class MonsterSystem {
  public readonly root = new THREE.Group();
  private readonly rigs = new Map<string, MonsterRig>();
  private readonly kit = new MonsterKit();
  private readonly tmp = new THREE.Vector3();
  private swimTime = 0;

  constructor(initialMonsters: MonsterState[]) {
    for (const m of initialMonsters) {
      const rig = this.createMonsterRig();
      rig.root.position.set(m.x, m.y, m.z);
      rig.root.rotation.y = m.yaw;
      this.root.add(rig.root);
      this.rigs.set(m.id, rig);
    }
  }

  private createMonsterRig(): MonsterRig {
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

    // Sinuous 3-segment articulated tail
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

    return { root, upperJaw, lowerJaw, tailSegs };
  }

  /** `camera` enables distance culling across the (very large) lake. */
  public sync(monsters: MonsterState[], dt: number, camera?: { x: number; z: number }): void {
    this.swimTime += dt;

    for (const m of monsters) {
      let rig = this.rigs.get(m.id);
      if (!rig) {
        rig = this.createMonsterRig();
        this.root.add(rig.root);
        this.rigs.set(m.id, rig);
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
      const targetPitch = m.mode === 'lunging' ? -0.6 : m.mode === 'stalking' ? -0.08 : 0;
      rig.root.rotation.x += (targetPitch - rig.root.rotation.x) * Math.min(1, dt * 10);

      const speedFactor = m.mode === 'surging' || m.mode === 'lunging' ? 15 : m.mode === 'stalking' ? 9.5 : 5.5;
      // Traveling S-wave down the 3 tail segments
      rig.tailSegs.forEach((seg, idx) => {
        seg.rotation.y = Math.sin(this.swimTime * speedFactor + m.patrolPhase - idx * 0.85) * (0.28 + idx * 0.1);
      });
      // Gentle body roll stands in for the old per-limb paddling
      rig.root.rotation.z = Math.sin(this.swimTime * speedFactor * 0.5 + m.patrolPhase) * 0.05;

      const jawAngle = m.jawOpen * 0.62;
      rig.upperJaw.rotation.x = -jawAngle * 0.65;
      rig.lowerJaw.rotation.x = jawAngle * 0.85;
    }
  }

  public dispose(): void {
    this.kit.dispose();
  }
}
