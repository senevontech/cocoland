import * as THREE from 'three';
import type { PlayerState } from '@shared/types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TextureFactory } from './TextureFactory';

/*
 * Player avatar: a soft, hand-sculpted plasticine character. One smooth gumdrop body
 * (no separate head) on short stubby legs, mitten arms, glossy inset eyes, clay brows and
 * a little curl on top. Everything is high-resolution and shaded as real clay: thumbprints,
 * dents and tool drags in the relief, a soft sheen, and squash-and-stretch animation.
 */

const BODY_BOTTOM = 0.26;
const BODY_TOP = 1.66;
const FACE_Y = 1.24;

/** Radius of the body at height y (gumdrop: broad hips, softly domed crown). */
function bodyRadius(y: number): number {
  const t = (y - BODY_BOTTOM) / (BODY_TOP - BODY_BOTTOM); // 0 bottom .. 1 top
  if (t <= 0 || t >= 1) return 0.0001;
  // Rounded base, widest just under the middle, tapering into a dome
  const base = Math.sin(Math.min(1, t / 0.16) * Math.PI * 0.5);
  const dome = Math.sqrt(Math.max(0, 1 - ((t - 0.42) / 0.58) ** 2));
  const belly = 1 + 0.06 * Math.exp(-((t - 0.33) ** 2) / 0.03);
  return 0.41 * (t < 0.42 ? base * belly : dome * belly + (1 - dome) * 0);
}

interface SharedGeo {
  body: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  eyeWhite: THREE.BufferGeometry;
  pupil: THREE.BufferGeometry;
  glint: THREE.BufferGeometry;
  brow: THREE.BufferGeometry;
  mouth: THREE.BufferGeometry;
  curl: THREE.BufferGeometry;
}

let shared: SharedGeo | null = null;

/** Tiny deterministic hash for per-vertex clay irregularity. */
function h3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 91.7 + y * 47.3 + z * 13.1) * 43758.5453;
  return s - Math.floor(s);
}

function buildBody(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 72;
  for (let i = 0; i <= steps; i++) {
    const y = BODY_BOTTOM + ((BODY_TOP - BODY_BOTTOM) * i) / steps;
    pts.push(new THREE.Vector2(bodyRadius(y), y));
  }
  const geo = new THREE.LatheGeometry(pts, 96);
  geo.rotateY(Math.PI); // lathe seam starts at +Z: turn it to the back, away from the face
  // Hand-made: slightly lumpy, a touch deeper front-to-back than a perfect solid of revolution
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const r = Math.hypot(v.x, v.z);
    if (r < 0.01) continue;
    const a = Math.atan2(v.z, v.x);
    const lump =
      Math.sin(a * 3 + v.y * 5.1) * 0.006 + Math.sin(a * 7 - v.y * 11) * 0.003 + (h3(Math.round(a * 6), Math.round(v.y * 8), 1) - 0.5) * 0.006;
    const k = 1 + lump / Math.max(0.05, r);
    v.x *= k;
    v.z *= k * 0.94;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();

  // Vertex colours: lighter belly patch and warm cheeks (multiplied with the clay colour)
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let r = 1;
    let g = 1;
    let b = 1;
    // Belly: soft oval on the front, lower half
    const bx = v.x / 0.26;
    const by = (v.y - 0.72) / 0.3;
    const belly = v.z > 0 ? Math.max(0, 1 - (bx * bx + by * by)) : 0;
    if (belly > 0) {
      const k = Math.min(1, belly * 2.2) * 0.42;
      r += (1.45 - r) * k;
      g += (1.42 - g) * k;
      b += (1.32 - b) * k;
    }
    // Cheeks
    for (const side of [-1, 1]) {
      const cx = (v.x - side * 0.2) / 0.075;
      const cy = (v.y - (FACE_Y - 0.1)) / 0.05;
      const ch = v.z > 0.1 ? Math.max(0, 1 - (cx * cx + cy * cy)) : 0;
      if (ch > 0) {
        r = r * (1 - ch * 0.25) + 1.35 * ch * 0.25;
        g = g * (1 - ch * 0.3) + 0.62 * ch * 0.3;
        b = b * (1 - ch * 0.3) + 0.66 * ch * 0.3;
      }
    }
    col[i * 3] = r;
    col[i * 3 + 1] = g;
    col[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** A clay "worm" along a curve, with soft rounded ends. */
function clayTube(points: THREE.Vector3[], radius: number, segs = 32): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, segs, radius, 14, false);
  // Taper the ends so they look rolled, not cut
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const rings = segs + 1;
  const perRing = 15;
  for (let ring = 0; ring < rings; ring++) {
    const t = ring / segs;
    const taper = Math.sqrt(Math.sin(Math.min(1, Math.min(t, 1 - t) / 0.18) * Math.PI * 0.5));
    const c = curve.getPointAt(t);
    for (let j = 0; j < perRing; j++) {
      const i = ring * perRing + j;
      if (i >= pos.count) break;
      v.fromBufferAttribute(pos, i).sub(c).multiplyScalar(Math.max(0.15, taper)).add(c);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function getShared(): SharedGeo {
  if (shared) return shared;
  // Stubby arm hanging from the shoulder, ending in a chubby mitten hand
  const upperArm = new THREE.CapsuleGeometry(0.068, 0.24, 12, 24);
  upperArm.translate(0, -0.16, 0);
  const mitten = new THREE.SphereGeometry(0.098, 32, 24);
  mitten.scale(0.9, 1.08, 0.78);
  mitten.translate(0, -0.36, 0.01);
  const arm = mergeGeometries([upperArm, mitten])!;
  upperArm.dispose();
  mitten.dispose();
  const leg = new THREE.CapsuleGeometry(0.105, 0.12, 12, 24);
  leg.translate(0, -0.1, 0);
  const foot = new THREE.SphereGeometry(0.13, 32, 20);
  foot.scale(0.95, 0.55, 1.3);
  foot.translate(0, -0.22, 0.05);

  const eyeWhite = new THREE.SphereGeometry(0.085, 40, 28);
  eyeWhite.scale(0.85, 1.12, 0.55);
  const pupil = new THREE.SphereGeometry(0.042, 32, 20);
  pupil.scale(0.9, 1.1, 0.45);
  const glint = new THREE.SphereGeometry(0.012, 12, 8);
  const brow = clayTube([new THREE.Vector3(-0.06, -0.006, 0), new THREE.Vector3(0, 0.012, 0.01), new THREE.Vector3(0.06, 0.002, 0)], 0.016, 20);
  const mouth = clayTube(
    [new THREE.Vector3(-0.07, 0.012, -0.01), new THREE.Vector3(-0.03, -0.012, 0.004), new THREE.Vector3(0.03, -0.012, 0.004), new THREE.Vector3(0.07, 0.012, -0.01)],
    0.012,
    24
  );
  // A rolled clay curl on the crown
  const curlPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const a = t * Math.PI * 2.6;
    const r = 0.075 * (1 - t * 0.7);
    curlPts.push(new THREE.Vector3(Math.sin(a) * r * 0.4, t * 0.16 + Math.sin(a) * 0.012, -Math.cos(a) * r + r));
  }
  const curl = clayTube(curlPts, 0.028, 48);

  shared = { body: buildBody(), arm, leg, foot, eyeWhite, pupil, glint, brow, mouth, curl };
  return shared;
}

function clayMaterial(color: THREE.ColorRepresentation, vertexColors = false): THREE.MeshPhysicalMaterial {
  const tex = TextureFactory.getClaySet();
  const c = new THREE.Color(color);
  const sheen = c.clone().lerp(new THREE.Color('#ffffff'), 0.55);
  return new THREE.MeshPhysicalMaterial({
    color: c,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: tex.roughnessMap,
    roughness: 0.82,
    metalness: 0,
    // Plasticine: a soft, dusty sheen at grazing angles and the faintest waxy coat
    sheen: 0.7,
    sheenColor: sheen,
    sheenRoughness: 0.55,
    clearcoat: 0.06,
    clearcoatRoughness: 0.6,
    vertexColors,
  });
}

export class AvatarMesh {
  public readonly group = new THREE.Group();
  /** Lean / waddle */
  private readonly bodyPivot = new THREE.Group();
  /** Squash & stretch, scaled about the feet */
  private readonly squash = new THREE.Group();
  private readonly torsoMesh: THREE.Mesh;
  private readonly face = new THREE.Group();
  private readonly eyes: THREE.Group[] = [];
  private readonly pupils: THREE.Group[] = [];
  private readonly brows: THREE.Mesh[] = [];
  private readonly mouth: THREE.Mesh;
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly nameplate: THREE.Sprite;

  private animPhase = 0;
  private isFirstPersonLocal = false;
  private time = Math.random() * 10;
  private wasGrounded = true;
  private lastVy = 0;
  /** Squash spring: positive = squashed, negative = stretched */
  private sq = 0;
  private sqVel = 0;
  private blinkTimer = 2 + Math.random() * 3;
  private blink = 0;

  constructor(name: string, colorHex: string, isLocal: boolean) {
    const g = getShared();
    const clay = clayMaterial(colorHex, true);
    const limbClay = clayMaterial(new THREE.Color(colorHex).multiplyScalar(0.92));
    const eyeMat = new THREE.MeshPhysicalMaterial({ color: '#fbfaf5', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 });
    const pupilMat = new THREE.MeshPhysicalMaterial({ color: '#141011', roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
    const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const darkClay = clayMaterial('#2a1d1c');

    // Body (one piece: the head is the top of the gumdrop)
    this.torsoMesh = new THREE.Mesh(g.body, clay);
    this.torsoMesh.castShadow = true;
    this.torsoMesh.receiveShadow = true;
    this.squash.add(this.torsoMesh);

    // Face, pressed into the front of the dome
    const faceZ = bodyRadius(FACE_Y) * 0.94;
    this.face.position.set(0, FACE_Y, faceZ - 0.035);
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(side * 0.105, 0.02, 0);
      eye.rotation.y = side * 0.32;
      const white = new THREE.Mesh(g.eyeWhite, eyeMat);
      const pupilG = new THREE.Group();
      pupilG.position.set(side * -0.008, -0.008, 0.034);
      const pupil = new THREE.Mesh(g.pupil, pupilMat);
      const glint = new THREE.Mesh(g.glint, glintMat);
      glint.position.set(0.014, 0.018, 0.016);
      pupilG.add(pupil, glint);
      eye.add(white, pupilG);
      this.face.add(eye);
      this.eyes.push(eye);
      this.pupils.push(pupilG);

      const brow = new THREE.Mesh(g.brow, darkClay);
      brow.position.set(side * 0.105, 0.125, 0.015);
      brow.rotation.set(-0.15, side * 0.32, side * -0.12);
      brow.scale.x = side;
      this.face.add(brow);
      this.brows.push(brow);
    }
    this.mouth = new THREE.Mesh(g.mouth, darkClay);
    // Sit the mouth on the surface: the body bulges further out below the eyes
    this.mouth.position.set(0, -0.13, bodyRadius(FACE_Y - 0.13) * 0.94 - (faceZ - 0.035) - 0.004);
    this.mouth.rotation.x = -0.25;
    this.face.add(this.mouth);
    this.squash.add(this.face);

    const curl = new THREE.Mesh(g.curl, limbClay);
    curl.position.set(0, BODY_TOP - 0.04, -0.02);
    curl.rotation.y = 0.4;
    curl.castShadow = true;
    this.squash.add(curl);

    // Arms hang from the sides; legs are short stumps under the body
    for (const [arm, side] of [
      [this.leftArm, -1],
      [this.rightArm, 1],
    ] as const) {
      const m = new THREE.Mesh(g.arm, limbClay);
      m.castShadow = true;
      arm.add(m);
      arm.position.set(side * 0.37, 0.98, 0.02);
      arm.rotation.z = side * 0.32;
      this.squash.add(arm);
    }
    for (const [leg, side] of [
      [this.leftLeg, -1],
      [this.rightLeg, 1],
    ] as const) {
      const m = new THREE.Mesh(g.leg, limbClay);
      const f = new THREE.Mesh(g.foot, limbClay);
      m.castShadow = f.castShadow = true;
      leg.add(m, f);
      leg.position.set(side * 0.16, 0.36, 0);
      this.squash.add(leg);
    }

    this.bodyPivot.add(this.squash);
    this.group.add(this.bodyPivot);

    this.nameplate = this.createNameplate(name, colorHex);
    this.nameplate.position.set(0, 2.08, 0);
    this.nameplate.visible = !isLocal;
    this.group.add(this.nameplate);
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
    this.torsoMesh.visible = !isFirstPerson;
    this.face.visible = !isFirstPerson;
    this.leftLeg.visible = !isFirstPerson;
    this.rightLeg.visible = !isFirstPerson;
    this.squash.children.forEach((c) => {
      if (c !== this.leftArm && c !== this.rightArm && c !== this.torsoMesh && c !== this.face && c !== this.leftLeg && c !== this.rightLeg) {
        c.visible = !isFirstPerson;
      }
    });
    this.nameplate.visible = false;
  }

  public updateFromState(state: PlayerState, dt: number, isLocal: boolean): void {
    const visible = state.status === 'alive' || state.status === 'catching';
    this.group.visible = visible;
    if (!visible) {
      this.wasGrounded = true;
      return;
    }
    this.time += dt;

    this.group.position.set(state.x, state.y, state.z);
    this.group.rotation.y = state.yaw;

    // --- Squash & stretch -----------------------------------------------------------
    if (state.grounded && !this.wasGrounded) {
      // Landing: squash proportional to impact speed
      this.sqVel += Math.min(9, Math.abs(this.lastVy) * 0.85);
    } else if (!state.grounded && this.wasGrounded && state.vy > 2) {
      this.sqVel -= 6; // take-off stretch
    }
    this.wasGrounded = state.grounded;
    this.lastVy = state.vy;
    // Damped spring back to rest
    this.sqVel += (-this.sq * 220 - this.sqVel * 13) * dt;
    this.sq += this.sqVel * dt;
    let sq = THREE.MathUtils.clamp(this.sq, -0.35, 0.45);
    if (!state.grounded && state.status === 'alive') sq += THREE.MathUtils.clamp(-Math.abs(state.vy) * 0.012, -0.12, 0);
    const breathe = Math.sin(this.time * 2.4) * 0.012;
    const sy = 1 - sq * 0.5 + breathe;
    const sxz = 1 / Math.sqrt(Math.max(0.4, sy)); // keep the volume
    this.squash.scale.set(sxz, sy, sxz);

    // --- Pose -----------------------------------------------------------------------
    const speed = Math.hypot(state.vx, state.vz);
    let armSwingX = 0;
    let armOut = 0.32;
    let legL = 0;
    let legR = 0;
    let lean = 0;
    let roll = 0;
    let bob = 0;
    if (state.status === 'catching') {
      this.animPhase += dt * 24;
      armSwingX = -2.6;
      armOut = 0.9 + Math.sin(this.animPhase) * 0.5;
      legL = Math.sin(this.animPhase * 1.3) * 0.8;
      legR = -legL;
      lean = 0.2;
      roll = Math.sin(this.animPhase * 0.7) * 0.2;
    } else if (!state.grounded) {
      // Arms up and flapping, legs tucked
      this.animPhase += dt * 14;
      armSwingX = -0.4;
      armOut = 1.25 + Math.sin(this.animPhase) * 0.25;
      legL = 0.5;
      legR = -0.25;
      lean = 0.1;
    } else if (speed > 0.4) {
      // Waddle: whole body rocks side to side, stubby legs scissor
      this.animPhase += dt * (5 + speed * 1.45);
      const s = Math.sin(this.animPhase);
      legL = s * 0.75;
      legR = -s * 0.75;
      armSwingX = -s * 0.7;
      armOut = 0.42 + Math.abs(s) * 0.15;
      roll = s * 0.1;
      bob = Math.abs(Math.cos(this.animPhase)) * 0.045;
      lean = Math.min(0.2, speed * 0.022);
    } else {
      this.animPhase += dt * 2;
      armSwingX = Math.sin(this.animPhase) * 0.05;
      roll = Math.sin(this.time * 1.1) * 0.02;
    }
    // Dizzy wobble while stunned
    if (state.stunTimer > 0 && state.status === 'alive') {
      roll += Math.sin(this.time * 18) * 0.12;
      lean += Math.cos(this.time * 13) * 0.06;
    }

    const k = Math.min(1, dt * 14);
    const lerpR = (o: THREE.Object3D, x: number, z: number) => {
      o.rotation.x += (x - o.rotation.x) * k;
      o.rotation.z += (z - o.rotation.z) * k;
    };
    lerpR(this.leftLeg, legL, 0);
    lerpR(this.rightLeg, legR, 0);
    if (state.shoveAnimTimer > 0) {
      lerpR(this.leftArm, -1.5, -0.15);
      lerpR(this.rightArm, -1.5, 0.15);
      this.leftArm.position.z = this.rightArm.position.z = 0.12;
      lean = Math.max(lean, 0.25);
    } else {
      lerpR(this.leftArm, armSwingX, -armOut);
      lerpR(this.rightArm, -armSwingX * (state.grounded ? 1 : -1), armOut);
      this.leftArm.position.z = this.rightArm.position.z = 0.02;
    }
    this.bodyPivot.rotation.x += (lean - this.bodyPivot.rotation.x) * k;
    this.bodyPivot.rotation.z += (roll - this.bodyPivot.rotation.z) * k;
    this.bodyPivot.position.y = bob;

    // --- Face -----------------------------------------------------------------------
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blink = 1;
      this.blinkTimer = 2.2 + Math.random() * 3.5;
    }
    this.blink = Math.max(0, this.blink - dt * 7);
    const scared = state.status === 'catching' || state.health < 40;
    const eyeOpen = 1 - Math.sin(this.blink * Math.PI) * 0.92;
    for (let i = 0; i < 2; i++) {
      this.eyes[i].scale.set(scared ? 1.12 : 1, (scared ? 1.18 : 1) * eyeOpen, 1);
      this.pupils[i].scale.setScalar(scared ? 0.7 : 1);
      // Brows: worried when hurt, determined while running
      const side = i === 0 ? -1 : 1;
      const worried = scared ? 0.35 : speed > 3 ? -0.18 : 0;
      this.brows[i].rotation.z = side * (-0.12 + worried);
      this.brows[i].position.y = 0.125 + (scared ? 0.025 : 0);
    }
    this.mouth.scale.set(scared ? 0.7 : 1, scared ? -1.4 : 1, 1); // frown flips the smile

    if (isLocal && this.isFirstPersonLocal) {
      this.leftArm.visible = state.shoveAnimTimer > 0;
      this.rightArm.visible = state.shoveAnimTimer > 0;
    } else {
      this.leftArm.visible = true;
      this.rightArm.visible = true;
    }
  }
}
