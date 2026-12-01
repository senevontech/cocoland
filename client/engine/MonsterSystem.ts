import * as THREE from 'three';
import type { MonsterState } from '@shared/types';
import { TextureFactory } from './TextureFactory';

interface MonsterRig {
  root: THREE.Group;
  upperJaw: THREE.Group;
  lowerJaw: THREE.Group;
  tailSegs: THREE.Group[];
  flippers: THREE.Group[];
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

export class MonsterSystem {
  public readonly root = new THREE.Group();
  private readonly rigs = new Map<string, MonsterRig>();
  private swimTime = 0;

  private readonly sharedBodyGeo = createTaperedBodyGeo();
  private readonly sharedUpperSkullGeo = createSkullGeo(true);
  private readonly sharedLowerJawGeo = createSkullGeo(false);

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
    const scales = TextureFactory.getMonsterScaleSet();
    const hideMat = new THREE.MeshStandardMaterial({
      map: scales.map,
      normalMap: scales.normalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughnessMap: scales.roughnessMap,
      roughness: 0.34,
      metalness: 0.08,
      color: '#224433',
    });
    const underbellyMat = new THREE.MeshStandardMaterial({
      color: '#535f4a',
      roughness: 0.52,
    });
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: '#12221a',
      roughness: 0.42,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: '#fbbf24',
      emissive: '#f59e0b',
      emissiveIntensity: 1.8,
      roughness: 0.12,
    });
    const teethMat = new THREE.MeshStandardMaterial({
      color: '#f3ede0',
      roughness: 0.3,
    });

    const root = new THREE.Group();

    // Sculpted organic body
    const body = new THREE.Mesh(this.sharedBodyGeo, hideMat);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    // Subtle pale belly ridge
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10), underbellyMat);
    belly.scale.set(0.95, 0.32, 2.0);
    belly.position.set(0, -0.14, 0);
    root.add(belly);

    // Organic curved dorsal osteoderm fins breaking the water surface
    const finGeo = new THREE.ConeGeometry(0.13, 0.56, 7);
    for (let i = 0; i < 6; i++) {
      const fin = new THREE.Mesh(finGeo, ridgeMat);
      const frac = i / 5;
      fin.position.set(0, 0.42 - frac * 0.14, 0.72 - frac * 1.65);
      fin.scale.set(0.55, 1.0 - frac * 0.35, 1.45);
      fin.rotation.x = -0.45;
      fin.castShadow = true;
      root.add(fin);
    }

    // Articulated reptilian skull & jaws
    const upperJaw = new THREE.Group();
    upperJaw.position.set(0, 0.1, 1.05);
    const skull = new THREE.Mesh(this.sharedUpperSkullGeo, hideMat);
    skull.castShadow = true;
    upperJaw.add(skull);

    // Raised reptilian brow ridges + glowing eyes
    const browGeo = new THREE.SphereGeometry(0.13, 10, 8);
    const eyeGeo = new THREE.SphereGeometry(0.075, 10, 8);
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(browGeo, hideMat);
      brow.scale.set(0.9, 0.65, 1.35);
      brow.position.set(side * 0.28, 0.17, 0.25);
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(side * 0.31, 0.16, 0.28);
      upperJaw.add(brow, eye);
    }

    // Curved conical fangs
    const toothGeo = new THREE.ConeGeometry(0.036, 0.15, 6);
    for (let t = 0; t < 6; t++) {
      const zt = 0.32 + t * 0.18;
      const xSpread = 0.34 - t * 0.032;
      for (const side of [-1, 1]) {
        const tooth = new THREE.Mesh(toothGeo, teethMat);
        tooth.position.set(side * xSpread, -0.05, zt);
        tooth.rotation.x = Math.PI - 0.12;
        tooth.rotation.z = side * 0.12;
        upperJaw.add(tooth);
      }
    }

    const lowerJaw = new THREE.Group();
    lowerJaw.position.set(0, -0.04, 1.04);
    const lowerMesh = new THREE.Mesh(this.sharedLowerJawGeo, hideMat);
    lowerMesh.castShadow = true;
    lowerJaw.add(lowerMesh);
    for (let t = 0; t < 5; t++) {
      const zt = 0.38 + t * 0.18;
      const xSpread = 0.30 - t * 0.03;
      for (const side of [-1, 1]) {
        const tooth = new THREE.Mesh(toothGeo, teethMat);
        tooth.position.set(side * xSpread, 0.04, zt);
        tooth.scale.setScalar(0.82);
        lowerJaw.add(tooth);
      }
    }

    root.add(upperJaw, lowerJaw);

    // Sinuous 3-segment articulated tail
    const tailSegs: THREE.Group[] = [];
    let parentGroup: THREE.Group = root;
    const segLengths = [0.95, 0.9, 0.85];
    const segRadii = [0.42, 0.28, 0.15];

    for (let s = 0; s < 3; s++) {
      const segPivot = new THREE.Group();
      segPivot.position.set(0, s === 0 ? 0.04 : 0, s === 0 ? -1.1 : -segLengths[s - 1] * 0.85);

      const segGeo = new THREE.CylinderGeometry(
        segRadii[s] * 0.65,
        segRadii[s],
        segLengths[s],
        10
      );
      segGeo.rotateX(-Math.PI / 2);
      segGeo.translate(0, 0, -segLengths[s] * 0.5);
      const segMesh = new THREE.Mesh(segGeo, hideMat);
      segMesh.scale.set(1.0, 0.68, 1.0);
      segMesh.castShadow = true;

      const tailCrest = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 5), ridgeMat);
      tailCrest.position.set(0, segRadii[s] * 0.68, -segLengths[s] * 0.5);
      tailCrest.rotation.x = -0.5;

      segPivot.add(segMesh, tailCrest);
      parentGroup.add(segPivot);
      tailSegs.push(segPivot);
      parentGroup = segPivot;
    }

    // 4 webbed paddling limbs
    const flippers: THREE.Group[] = [];
    const limbGeo = new THREE.CapsuleGeometry(0.11, 0.38, 4, 8);
    limbGeo.rotateZ(Math.PI / 2);
    const limbOffsets: Array<[number, number, number]> = [
      [-0.68, -0.08, 0.62],
      [0.68, -0.08, 0.62],
      [-0.62, -0.08, -0.65],
      [0.62, -0.08, -0.65],
    ];
    for (const [lx, ly, lz] of limbOffsets) {
      const fPivot = new THREE.Group();
      fPivot.position.set(lx, ly, lz);
      const fMesh = new THREE.Mesh(limbGeo, hideMat);
      fMesh.position.x = lx > 0 ? 0.2 : -0.2;
      fPivot.add(fMesh);
      root.add(fPivot);
      flippers.push(fPivot);
    }

    return { root, upperJaw, lowerJaw, tailSegs, flippers };
  }

  public sync(monsters: MonsterState[], dt: number): void {
    this.swimTime += dt;

    for (const m of monsters) {
      let rig = this.rigs.get(m.id);
      if (!rig) {
        rig = this.createMonsterRig();
        this.root.add(rig.root);
        this.rigs.set(m.id, rig);
      }

      rig.root.position.lerp(new THREE.Vector3(m.x, m.y, m.z), Math.min(1, dt * 16));

      let diff = m.yaw - rig.root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      rig.root.rotation.y += diff * Math.min(1, dt * 14);

      // Nose up while breaching out of the water
      rig.root.rotation.order = 'YXZ';
      const targetPitch = m.mode === 'lunging' ? -0.6 : m.mode === 'stalking' ? -0.08 : 0;
      rig.root.rotation.x += (targetPitch - rig.root.rotation.x) * Math.min(1, dt * 10);

      const speedFactor =
        m.mode === 'surging' || m.mode === 'lunging' ? 15 : m.mode === 'stalking' ? 9.5 : 5.5;
      // Traveling S-wave down the 3 tail segments
      rig.tailSegs.forEach((seg, idx) => {
        seg.rotation.y = Math.sin(this.swimTime * speedFactor + m.patrolPhase - idx * 0.85) * (0.28 + idx * 0.1);
      });

      rig.flippers.forEach((f, idx) => {
        const phase = this.swimTime * speedFactor + (idx % 2 === 0 ? 0 : Math.PI);
        f.rotation.y = Math.sin(phase) * 0.45;
      });

      const jawAngle = m.jawOpen * 0.62;
      rig.upperJaw.rotation.x = -jawAngle * 0.65;
      rig.lowerJaw.rotation.x = jawAngle * 0.85;
    }
  }
}
