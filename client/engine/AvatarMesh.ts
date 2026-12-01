import * as THREE from 'three';
import type { PlayerState } from '@shared/types';

function createAthleticTorsoGeometry(): THREE.BufferGeometry {
  // Smooth contoured chest/waist/hips lathe profile
  const pts = [
    new THREE.Vector2(0.01, -0.30),
    new THREE.Vector2(0.18, -0.28),
    new THREE.Vector2(0.16, -0.10),
    new THREE.Vector2(0.175, 0.05),
    new THREE.Vector2(0.22, 0.22),
    new THREE.Vector2(0.19, 0.29),
    new THREE.Vector2(0.08, 0.32),
    new THREE.Vector2(0.01, 0.33),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.scale(1.12, 1.0, 0.72); // Wider shoulders, natural chest depth
  geo.computeVertexNormals();
  return geo;
}

export class AvatarMesh {
  public readonly group = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly torsoMesh: THREE.Mesh;
  private readonly leftArm: THREE.Group;
  private readonly rightArm: THREE.Group;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;
  private readonly nameplate: THREE.Sprite;

  private animPhase = 0;
  private isFirstPersonLocal = false;

  private static sharedTorsoGeo: THREE.BufferGeometry | null = null;

  constructor(name: string, colorHex: string, isLocal: boolean) {
    if (!AvatarMesh.sharedTorsoGeo) {
      AvatarMesh.sharedTorsoGeo = createAthleticTorsoGeometry();
    }

    const suitMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.62,
      metalness: 0.05,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: '#d9a484',
      roughness: 0.58,
    });
    const shortsMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.78,
    });
    const vestMat = new THREE.MeshStandardMaterial({
      color: '#ea580c',
      roughness: 0.55,
    });
    const shoeMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.7,
    });

    // Articulated athletic legs
    this.leftLeg = this.buildLeg(shortsMat, skinMat, shoeMat);
    this.leftLeg.position.set(-0.13, 0.74, 0);
    this.rightLeg = this.buildLeg(shortsMat, skinMat, shoeMat);
    this.rightLeg.position.set(0.13, 0.74, 0);

    // Contoured torso + fitted life-vest harness
    this.torsoMesh = new THREE.Mesh(AvatarMesh.sharedTorsoGeo, suitMat);
    this.torsoMesh.position.set(0, 1.04, 0);
    this.torsoMesh.castShadow = true;

    const vest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.225, 0.20, 0.36, 16),
      vestMat
    );
    vest.scale.set(1.12, 1.0, 0.76);
    vest.position.set(0, 0.02, 0);
    vest.castShadow = true;
    this.torsoMesh.add(vest);

    // Neck
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.08, 0.14, 10), skinMat);
    neck.position.set(0, 0.33, 0);
    this.torsoMesh.add(neck);

    // Sculpted arms with shoulders & hands
    this.leftArm = this.buildArm(suitMat, skinMat);
    this.leftArm.position.set(-0.29, 1.26, 0);
    this.rightArm = this.buildArm(suitMat, skinMat);
    this.rightArm.position.set(0.29, 1.26, 0);

    // Sculpted human head (cranium + jaw taper + hair + sunglasses)
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 14), skinMat);
    cranium.scale.set(0.92, 1.08, 1.0);
    cranium.castShadow = true;

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.08, 6), skinMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.01, 0.175);

    const hairMat = new THREE.MeshStandardMaterial({ color: '#271c15', roughness: 0.85 });
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hairMat
    );
    hairCap.scale.set(0.95, 1.08, 1.04);
    hairCap.position.set(0, 0.02, -0.01);

    const glassesMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.15,
      metalness: 0.6,
    });
    const glasses = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.172, 0.055, 16, 1, false, -0.75, 1.5), glassesMat);
    glasses.position.set(0, 0.025, 0.01);

    this.headGroup.add(cranium, nose, hairCap, glasses);
    this.headGroup.position.set(0, 1.56, 0);

    this.bodyPivot.add(
      this.leftLeg,
      this.rightLeg,
      this.torsoMesh,
      this.leftArm,
      this.rightArm,
      this.headGroup
    );
    this.group.add(this.bodyPivot);

    this.nameplate = this.createNameplate(name, colorHex);
    this.nameplate.position.set(0, 2.04, 0);
    this.nameplate.visible = !isLocal;
    this.group.add(this.nameplate);
  }

  private buildArm(sleeveMat: THREE.Material, skinMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), sleeveMat);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.18, 4, 10), sleeveMat);
    upper.position.y = -0.14;
    upper.castShadow = true;

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.22, 4, 10), skinMat);
    forearm.position.y = -0.36;
    forearm.castShadow = true;

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 8), skinMat);
    hand.position.y = -0.51;

    g.add(shoulder, upper, forearm, hand);
    return g;
  }

  private buildLeg(
    shortsMat: THREE.Material,
    skinMat: THREE.Material,
    shoeMat: THREE.Material
  ): THREE.Group {
    const g = new THREE.Group();
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.24, 4, 10), shortsMat);
    thigh.position.y = -0.18;
    thigh.castShadow = true;

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.28, 4, 10), skinMat);
    calf.position.y = -0.46;
    calf.castShadow = true;

    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.1, 4, 8), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.position.set(0, -0.68, 0.045);
    shoe.castShadow = true;

    g.add(thigh, calf, shoe);
    return g;
  }

  private createNameplate(name: string, colorHex: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    // 2x resolution of the 4:1 sprite for crisp text; sharp tag sized to the name.
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    const label = name.slice(0, 14);
    ctx.font = '600 44px Inter, "Segoe UI", system-ui, sans-serif';
    const textW = Math.min(440, ctx.measureText(label).width);
    const barW = 8;
    const padX = 22;
    const w = barW + padX * 2 + textW;
    const h = 72;
    const x = (512 - w) / 2;
    const y = (128 - h) / 2;

    ctx.fillStyle = 'rgba(6, 8, 10, 0.78)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = colorHex;
    ctx.fillRect(x, y, barW, h);

    ctx.fillStyle = '#f3f5f6';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + barW + padX, 64 + 2, 440);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.45, 0.36, 1);
    return sprite;
  }

  public setFirstPersonLocal(isFirstPerson: boolean): void {
    this.isFirstPersonLocal = isFirstPerson;
    this.headGroup.visible = !isFirstPerson;
    this.torsoMesh.visible = !isFirstPerson;
    this.leftLeg.visible = !isFirstPerson;
    this.rightLeg.visible = !isFirstPerson;
    this.nameplate.visible = false;
  }

  public updateFromState(state: PlayerState, dt: number, isLocal: boolean): void {
    const visible = state.status === 'alive' || state.status === 'catching';
    this.group.visible = visible;
    if (!visible) return;

    this.group.position.set(state.x, state.y, state.z);
    this.group.rotation.y = state.yaw;

    const speed = Math.hypot(state.vx, state.vz);
    if (state.status === 'catching') {
      this.animPhase += dt * 22;
      this.leftArm.rotation.x = -2.4 + Math.sin(this.animPhase) * 0.6;
      this.rightArm.rotation.x = -2.4 - Math.sin(this.animPhase) * 0.6;
      this.bodyPivot.rotation.x = 0.25;
    } else if (!state.grounded) {
      this.leftLeg.rotation.x = 0.45;
      this.rightLeg.rotation.x = -0.35;
      this.leftArm.rotation.x = -0.9;
      this.rightArm.rotation.x = -0.9;
      this.bodyPivot.rotation.x = 0.08;
    } else if (speed > 0.4) {
      this.animPhase += dt * speed * 2.1;
      const swing = Math.sin(this.animPhase) * 0.72;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.85;
      this.rightArm.rotation.x = swing * 0.85;
      this.bodyPivot.rotation.x = Math.min(0.14, speed * 0.015);
    } else {
      this.animPhase += dt * 2.2;
      this.leftLeg.rotation.x *= 0.82;
      this.rightLeg.rotation.x *= 0.82;
      this.leftArm.rotation.x = Math.sin(this.animPhase) * 0.05;
      this.rightArm.rotation.x = -Math.sin(this.animPhase) * 0.05;
      this.bodyPivot.rotation.x *= 0.85;
    }

    if (state.shoveAnimTimer > 0) {
      this.leftArm.rotation.x = -1.45;
      this.rightArm.rotation.x = -1.45;
      this.leftArm.position.z = 0.18;
      this.rightArm.position.z = 0.18;
    } else {
      this.leftArm.position.z = 0;
      this.rightArm.position.z = 0;
    }

    if (isLocal && this.isFirstPersonLocal) {
      this.leftArm.visible = state.shoveAnimTimer > 0;
      this.rightArm.visible = state.shoveAnimTimer > 0;
    } else {
      this.leftArm.visible = true;
      this.rightArm.visible = true;
    }
  }
}
