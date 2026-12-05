import { weaponOf } from '@shared/weapons';
import { makeWeaponModel } from './WeaponModels';
import * as THREE from 'three';
import type { PlayerState } from '@shared/types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { TextureFactory } from './TextureFactory';
import { PlayerAssets, type PlayerTemplate } from './PlayerAssets';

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

/** GFX Lite (phones): plain standard clay, no sheen / clearcoat layers. Applies to avatars built afterwards. */
let avatarLite = false;
export function setAvatarLite(lite: boolean): void {
  avatarLite = lite;
}

function clayMaterial(color: THREE.ColorRepresentation, vertexColors = false): THREE.MeshStandardMaterial {
  const tex = TextureFactory.getClaySet();
  const c = new THREE.Color(color);
  if (avatarLite) {
    return new THREE.MeshStandardMaterial({
      color: c,
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.85,
      metalness: 0,
      vertexColors,
    });
  }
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

/** Deterministic per-player proportions, so the same player looks the same on every client. */
interface AvatarLook {
  /** Overall build: width (x/z) and height */
  width: number;
  height: number;
  eyeSize: number;
  pupilSize: number;
  limbThickness: number;
  /** How lively the googly pupils are */
  wobble: number;
}

function makeLook(seed: string): AvatarLook {
  // FNV-1a hash -> mulberry32
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let s = h >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (a: number, b: number) => a + (b - a) * rnd();
  return {
    width: range(0.93, 1.08),
    height: range(0.94, 1.06),
    eyeSize: range(0.92, 1.12),
    pupilSize: range(0.88, 1.1),
    limbThickness: range(0.9, 1.12),
    wobble: range(0.8, 1.25),
  };
}

/** A bone the avatar poses: its rest local rotation and its rest rotation in model space. */
interface DrivenBone {
  bone: THREE.Object3D;
  rest: THREE.Quaternion;
  rw: THREE.Quaternion;
  rwInv: THREE.Quaternion;
}

interface ClayRig {
  figure: THREE.Group;
  bones: Map<string, DrivenBone>;
}

/** Joint angles of the clay figure (radians, in model axes; see AvatarMesh.poseFigure). */
const POSE_KEYS = [
  'lean', 'twist', 'neck', 'headX', 'headY', 'headZ', 'jaw',
  'armL', 'armR', 'outL', 'outR', 'elbowL', 'elbowR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'splayL', 'splayR', 'curl',
] as const;
type Pose = Record<(typeof POSE_KEYS)[number], number>;
function restPose(): Pose {
  const p = {} as Pose;
  for (const k of POSE_KEYS) p[k] = 0;
  return p;
}
const FINGERS = ['index1', 'index2', 'middle1', 'middle2', 'ring1', 'ring2', 'pinky1', 'pinky2'];

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _eu = new THREE.Euler();
const _ax = new THREE.Vector3(1, 0, 0);
const _ay = new THREE.Vector3(0, 1, 0);

/** The player's colour of clay over the figure's baked greyscale clay atlas (AO, lumps, thumbprints). */
function figureClay(color: string, src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const c = new THREE.Color(color);
  const common = {
    color: c,
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughness: 0.82,
    metalness: 0,
  };
  if (avatarLite) return new THREE.MeshStandardMaterial(common);
  return new THREE.MeshPhysicalMaterial({
    ...common,
    // Plasticine: a soft, dusty sheen at grazing angles and the faintest waxy coat
    sheen: 0.7,
    sheenColor: c.clone().lerp(new THREE.Color('#ffffff'), 0.55),
    sheenRoughness: 0.55,
    clearcoat: 0.06,
    clearcoatRoughness: 0.6,
  });
}

/** Googly pupil: a little puck rolling over the eyeball, pushed around by gravity and the body's motion */
interface Googly {
  /** Pivot at the eyeball centre: turning it rolls the pupil over the surface */
  pivot: THREE.Object3D;
  /** The eye's resting rotation in model space (pupil motion is worked out in model axes) */
  eyeRest: THREE.Quaternion;
  /** How far the pupil can roll from the middle (radians) */
  range: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export class AvatarMesh {
  public readonly group = new THREE.Group();
  /** Lean / waddle */
  private readonly bodyPivot = new THREE.Group();
  /** Per-player build (wider / taller), scaled about the feet */
  private readonly shape = new THREE.Group();
  private readonly look: AvatarLook;
  /** Squash & stretch, scaled about the feet */
  private readonly squash = new THREE.Group();
  private torsoMesh: THREE.Object3D;
  private readonly face = new THREE.Group();
  private readonly eyes: THREE.Object3D[] = [];
  private readonly pupils: THREE.Object3D[] = [];
  private readonly brows: THREE.Object3D[] = [];
  /** Each brow's resting height and tilt (expressions are offsets from these) */
  private readonly browBase: { y: number; rz: number }[] = [];
  private mouth: THREE.Object3D;
  private curl: THREE.Object3D | null = null;
  /** Set once the clay puppet is in: googly eyes, no brows / mouth / blinking */
  private googly: Googly[] = [];
  private lastVx = 0;
  private lastVz = 0;
  private lastVyG = 0;
  private readonly colorHex: string;
  private readonly unsubscribeModel: () => void;
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly nameplate: THREE.Sprite;
  /** The rigged clay figure, once loaded (posed bone by bone every frame) */
  private rig: ClayRig | null = null;
  private readonly pose = restPose();
  private eyeScale = 1;

  private animPhase = 0;
  private isFirstPersonLocal = false;
  /** The hunting weapon carried at the right side, pointing where the player faces */
  private weapon: THREE.Group | null = null;
  private weaponId = '';
  /** Recoil: 1 right after a shot, springs back to 0 */
  private kick = 0;
  private time = Math.random() * 10;
  private wasGrounded = true;
  private lastVy = 0;
  /** Squash spring: positive = squashed, negative = stretched */
  private sq = 0;
  private sqVel = 0;
  private blinkTimer = 2 + Math.random() * 3;
  private blink = 0;

  /** `seed` picks the body / topper / proportions (pass the player id so every client agrees). */
  constructor(name: string, colorHex: string, isLocal: boolean, seed: string = name) {
    this.colorHex = colorHex;
    this.look = makeLook(seed);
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
      this.browBase.push({ y: 0.125, rz: side * -0.12 });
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
    this.curl = curl;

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

    this.shape.add(this.squash);
    this.bodyPivot.add(this.shape);
    this.group.add(this.bodyPivot);

    this.nameplate = this.createNameplate(name, colorHex);
    this.nameplate.position.set(0, 2.08, 0);
    this.nameplate.visible = !isLocal;
    this.group.add(this.nameplate);

    // Swap in the Blender clay puppet as soon as it's loaded (the built-in one covers the gap)
    this.unsubscribeModel = PlayerAssets.onReady((t) => this.applyClayModel(t));
    void PlayerAssets.load();
  }

  /**
   * Replaces the built-in geometry with the rigged Blender clay figure. Squash, lean and waddle
   * still act on the groups above it; arms, legs, head, jaw and fingers are posed bone by bone.
   */
  private applyClayModel(t: PlayerTemplate): void {
    const look = this.look;
    const figure = SkeletonUtils.clone(t.scene) as THREE.Group;
    // Rest orientations, measured before the figure goes under the (non-uniformly) scaled groups
    figure.updateMatrixWorld(true);
    const rootInv = figure.matrixWorld.clone().invert();
    const restOf = (o: THREE.Object3D) => {
      const q = new THREE.Quaternion();
      new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld).decompose(new THREE.Vector3(), q, new THREE.Vector3());
      return q;
    };
    const bones = new Map<string, DrivenBone>();
    figure.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const rw = restOf(o);
      bones.set(o.name, { bone: o, rest: o.quaternion.clone(), rw, rwInv: rw.clone().invert() });
    });

    // Materials: one colour of clay (the player's) over the baked greyscale clay atlas
    const lite = avatarLite;
    let clayMat: THREE.Material | null = null;
    const eyeWhite = lite
      ? new THREE.MeshStandardMaterial({ color: '#f4f1e8', roughness: 0.15 })
      : new THREE.MeshPhysicalMaterial({ color: '#f4f1e8', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 });
    const pupilMat = lite
      ? new THREE.MeshStandardMaterial({ color: '#0b0b0b', roughness: 0.15 })
      : new THREE.MeshPhysicalMaterial({ color: '#0b0b0b', roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
    figure.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      if (src.name === 'ClayMain') {
        if (!clayMat) clayMat = figureClay(this.colorHex, src);
        mesh.material = clayMat;
        mesh.castShadow = true;
      } else if (src.name === 'EyeWhite') {
        mesh.material = eyeWhite;
      } else if (src.name === 'Pupil') {
        mesh.material = pupilMat;
      }
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // skinned bounds don't follow the pose
    });

    // Swap the built-in body out
    this.squash.clear();
    this.curl = null;
    this.squash.add(figure);
    this.torsoMesh = figure;
    this.shape.scale.set(look.width, look.height, look.width);
    this.nameplate.position.y = 2.15 * look.height;

    // Googly eyes: a pivot at each eyeball centre carries its pupil round the surface
    this.eyes.length = 0;
    this.pupils.length = 0;
    this.brows.length = 0;
    this.browBase.length = 0;
    this.googly = [];
    this.eyeScale = look.eyeSize;
    for (const side of ['L', 'R'] as const) {
      const eye = figure.getObjectByName(`Eye${side}`)!;
      const pupil = figure.getObjectByName(`Pupil${side}`)!;
      const eyeRest = restOf(eye);
      const pivot = new THREE.Group();
      eye.add(pivot);
      pivot.add(pupil); // keeps its offset from the eye centre
      pupil.scale.setScalar(look.pupilSize);
      eye.scale.setScalar(look.eyeSize);
      this.eyes.push(eye);
      this.pupils.push(pupil);
      // eyeball radius 0.05, pupil 0.0195: roll until the pupil's edge nears the rim of the visible eye
      this.googly.push({ pivot, eyeRest, range: 0.5 / Math.max(0.85, look.pupilSize), x: 0, y: -1, vx: 0, vy: 0 });
    }
    this.face.clear();
    this.mouth = new THREE.Group(); // the jaw bone does the expressions

    this.rig = { figure, bones };
    // Arrived while already in first person: keep the body hidden
    if (this.isFirstPersonLocal) figure.visible = false;
  }

  /**
   * Googly eyes: each pupil is a puck in a dish. Gravity pulls it to the bottom; the body's
   * acceleration (inertia) and turning slosh it around; in free fall it floats.
   */
  private updateGoogly(state: PlayerState, dt: number): void {
    if (dt <= 0) return;
    const clampA = (v: number) => THREE.MathUtils.clamp(v, -45, 45);
    const ax = clampA((state.vx - this.lastVx) / dt);
    const az = clampA((state.vz - this.lastVz) / dt);
    const ay = clampA((state.vy - this.lastVyG) / dt);
    this.lastVx = state.vx;
    this.lastVz = state.vz;
    this.lastVyG = state.vy;
    // Acceleration along the puppet's local +X axis
    const right = ax * Math.cos(state.yaw) - az * Math.sin(state.yaw);
    const w = this.look.wobble;
    for (let i = 0; i < this.googly.length; i++) {
      const g = this.googly[i];
      // forces in "eye radii per second^2": inertia opposes the body's acceleration
      const fx = (-right * 0.09 + Math.sin(this.time * 3 + i) * 0.05) * w;
      const fy = (-(9.8 + (state.grounded ? 0 : ay)) * 0.09 - (state.grounded ? ay * 0.05 : 0)) * w;
      g.vx += (fx * 9 - g.vx * 3.2) * dt;
      g.vy += (fy * 9 - g.vy * 3.2) * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      const r = Math.hypot(g.x, g.y);
      if (r > 1) {
        // hit the rim: stay inside, lose the outward speed, keep sliding along it
        g.x /= r;
        g.y /= r;
        const out = g.vx * g.x + g.vy * g.y;
        if (out > 0) {
          g.vx -= out * g.x * 1.35;
          g.vy -= out * g.y * 1.35;
        }
      }
      // Roll about the model's vertical (sideways) and sideways (up / down) axes, then into the eye's own frame
      _qa.setFromAxisAngle(_ay, g.x * g.range);
      _qb.setFromAxisAngle(_ax, -g.y * g.range * 0.8);
      _qa.multiply(_qb);
      g.pivot.quaternion.copy(g.eyeRest).invert().multiply(_qa).multiply(g.eyeRest);
    }
  }

  /** Sets a bone from a rotation given in model axes (x = pitch, y = turn, z = roll), relative to its rest pose. */
  private setBone(name: string, x: number, y: number, z: number): void {
    const b = this.rig?.bones.get(name);
    if (!b) return;
    _qa.setFromEuler(_eu.set(x, y, z, 'XYZ'));
    b.bone.quaternion.copy(b.rest).multiply(_qb.copy(b.rwInv).multiply(_qa).multiply(b.rw));
  }

  /** Works out this frame's pose for the clay figure from the player's state, eases toward it and applies it. */
  private poseFigure(state: PlayerState, dt: number, speed: number, scared: boolean): void {
    const t: Pose = restPose();
    const ph = this.animPhase;
    if (state.status === 'catching') {
      // Held by a monster: flailing, kicking, mouth wide open
      t.armL = -2.2 + Math.sin(ph) * 0.6;
      t.armR = -2.2 - Math.sin(ph) * 0.6;
      t.outL = t.outR = 0.7 + Math.sin(ph * 1.3) * 0.4;
      t.elbowL = t.elbowR = 0.5;
      t.thighL = Math.sin(ph * 1.3) * 0.7;
      t.thighR = -t.thighL;
      t.shinL = t.shinR = 0.8;
      t.headZ = Math.sin(ph * 0.9) * 0.25;
      t.headX = -0.25;
      t.jaw = 0.42;
      t.curl = -0.3;
    } else if (state.swimming) {
      // Doggy paddle, face held up out of the water
      const s = Math.sin(ph);
      t.lean = 0.55;
      t.neck = -0.25;
      t.headX = -0.45;
      t.armL = -1.7 + s * 0.7;
      t.armR = -1.7 - s * 0.7;
      t.outL = t.outR = 0.25;
      t.elbowL = 0.6 - s * 0.4;
      t.elbowR = 0.6 + s * 0.4;
      t.thighL = s * 0.45;
      t.thighR = -s * 0.45;
      t.shinL = t.shinR = 0.5;
      t.jaw = 0.22;
      t.curl = 0.2;
    } else if (!state.grounded) {
      // Airborne: arms flung up and out, one knee tucked, a happy shout
      t.armL = t.armR = -0.35;
      t.outL = 1.9 + Math.sin(ph) * 0.25;
      t.outR = 1.9 - Math.sin(ph) * 0.25;
      t.elbowL = t.elbowR = 0.35;
      t.thighL = -0.95;
      t.shinL = 1.4;
      t.thighR = 0.15;
      t.shinR = 0.55;
      t.footR = 0.4;
      t.splayL = t.splayR = 0.12;
      t.headX = -0.15;
      t.jaw = state.vy > 0 ? 0.3 : 0.18;
      t.curl = -0.25;
    } else if (speed > 0.4) {
      // Long loping strides: knees lift on the swing, arms swing opposite with bent elbows
      const run = THREE.MathUtils.clamp((speed - 4) / 4, 0, 1);
      const s = Math.sin(ph);
      const c = Math.cos(ph);
      const reach = 0.5 + run * 0.35;
      t.thighL = -reach * s;
      t.thighR = reach * s;
      t.shinL = 0.15 + (0.9 + run * 0.7) * Math.max(0, c);
      t.shinR = 0.15 + (0.9 + run * 0.7) * Math.max(0, -c);
      t.footL = -0.35 * Math.max(0, c) + 0.2 * Math.max(0, -c);
      t.footR = -0.35 * Math.max(0, -c) + 0.2 * Math.max(0, c);
      t.armL = (0.45 + run * 0.4) * s;
      t.armR = -(0.45 + run * 0.4) * s;
      t.elbowL = 0.25 + run * 0.9 + Math.max(0, -s) * 0.3;
      t.elbowR = 0.25 + run * 0.9 + Math.max(0, s) * 0.3;
      t.outL = t.outR = 0.1 + run * 0.08;
      t.lean = 0.08 + run * 0.18;
      t.twist = -s * 0.18;
      t.neck = run * 0.15;
      t.headX = -run * 0.2;
      t.headZ = s * 0.06;
      t.curl = 0.35 + run * 0.6;
    } else {
      // Idle: a loose sway, the occasional head tilt, fingers relaxed
      const sw = Math.sin(this.time * 1.1);
      t.armL = Math.sin(ph) * 0.05;
      t.armR = -Math.sin(ph) * 0.05;
      t.outL = t.outR = 0.1;
      t.elbowL = t.elbowR = 0.15;
      t.headZ = Math.sin(this.time * 0.45) * 0.12;
      t.headY = Math.sin(this.time * 0.31) * 0.2;
      t.twist = sw * 0.04;
      t.curl = 0.3;
    }
    if (state.shoveAnimTimer > 0) {
      // Both hands thrust forward
      t.armL = t.armR = -1.5;
      t.outL = t.outR = -0.12;
      t.elbowL = t.elbowR = 0.05;
      t.lean = Math.max(t.lean, 0.3);
      t.curl = -0.2;
      t.jaw = 0.15;
    }
    if (state.stunTimer > 0 && state.status === 'alive') {
      t.headZ += Math.sin(this.time * 9) * 0.3;
      t.headY += Math.cos(this.time * 7) * 0.25;
      t.jaw = Math.max(t.jaw, 0.2);
    }
    if (scared) t.jaw = Math.max(t.jaw, 0.28);

    const k = Math.min(1, dt * 14);
    const p = this.pose;
    for (const key of POSE_KEYS) p[key] += (t[key] - p[key]) * k;

    this.setBone('spine', p.lean * 0.5, p.twist * 0.5, 0);
    this.setBone('chest', p.lean * 0.5, p.twist * 0.5, 0);
    this.setBone('neck', p.neck, -p.twist * 0.5, 0);
    this.setBone('head', p.headX - p.lean * 0.6, p.headY - p.twist * 0.5, p.headZ);
    this.setBone('jaw', p.jaw, 0, 0);
    this.setBone('upper_armL', p.armL, 0, p.outL);
    this.setBone('upper_armR', p.armR, 0, -p.outR);
    this.setBone('forearmL', -p.elbowL, 0, 0);
    this.setBone('forearmR', -p.elbowR, 0, 0);
    this.setBone('thighL', p.thighL, 0, p.splayL);
    this.setBone('thighR', p.thighR, 0, -p.splayR);
    this.setBone('shinL', p.shinL, 0, 0);
    this.setBone('shinR', p.shinR, 0, 0);
    this.setBone('footL', p.footL, 0, 0);
    this.setBone('footR', p.footR, 0, 0);
    // Fingers curl toward the palm (palms face the thighs); negative = splayed
    for (const f of FINGERS) {
      const seg = f.endsWith('1') ? 0.8 : 1.1;
      this.setBone(`${f}L`, 0, 0, -p.curl * seg);
      this.setBone(`${f}R`, 0, 0, p.curl * seg);
    }
  }

  public dispose(): void {
    this.unsubscribeModel();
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
    if (this.weapon) this.weapon.visible = !isFirstPerson;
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

  /** Give this avatar a weapon to carry (id from shared/weapons.ts) */
  public setWeapon(id: string | undefined): void {
    const want = id ?? 'harpoon';
    if (want === this.weaponId) return;
    if (this.weapon) this.group.remove(this.weapon);
    this.weaponId = want;
    this.weapon = makeWeaponModel(weaponOf(want).id);
    this.weapon.scale.setScalar(0.85);
    this.weapon.position.set(0.3, 0.78, 0.18);
    this.group.add(this.weapon);
  }

  /** Kick the weapon back (a shot was fired) */
  public fireKick(): void {
    this.kick = 1;
  }

  /** World position of the weapon's barrel tip; false if no weapon is shown */
  public muzzleWorld(out: THREE.Vector3): boolean {
    const m = this.weapon?.getObjectByName('muzzle');
    if (!m || !this.weapon?.visible || !this.group.visible) return false;
    m.getWorldPosition(out);
    return true;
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

    if (this.weapon) {
      this.kick = Math.max(0, this.kick - dt * 6);
      this.weapon.visible = state.status === 'alive' && !this.isFirstPersonLocal;
      // held up out of the water while swimming
      const y = state.swimming ? 1.05 : 0.78 + Math.sin(this.time * 2.4) * 0.01;
      this.weapon.position.set(0.3, y, 0.18 - this.kick * 0.14);
      this.weapon.rotation.x = -this.kick * 0.45;
    }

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

    const scaredNow = state.status === 'catching' || state.health < 40;
    if (this.rig) {
      this.poseFigure(state, dt, speed, scaredNow);
      // The skeleton swings the limbs: keep the whole-body lean / roll gentle
      lean *= 0.35;
      roll *= 0.6;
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
    const googly = this.googly.length > 0;
    // Plastic googly eyes don't blink
    const eyeOpen = googly ? 1 : 1 - Math.sin(this.blink * Math.PI) * 0.92;
    for (let i = 0; i < 2; i++) {
      if (this.rig) {
        // Wide eyes, tiny pupils when scared
        this.eyes[i].scale.setScalar(this.eyeScale * (scared ? 1.1 : 1));
        this.pupils[i].scale.setScalar(this.look.pupilSize * (scared ? 0.7 : 1));
        continue;
      }
      this.eyes[i].scale.set(scared ? 1.12 : 1, (scared ? 1.18 : 1) * eyeOpen, 1);
      this.pupils[i].scale.setScalar(scared ? 0.7 : 1);
      // Brows: worried when hurt, determined while running
      if (!this.brows[i]) continue;
      const side = i === 0 ? -1 : 1;
      const worried = scared ? 0.35 : speed > 3 ? -0.18 : 0;
      this.brows[i].rotation.z = this.browBase[i].rz + side * worried;
      this.brows[i].position.y = this.browBase[i].y + (scared ? 0.025 : 0);
    }
    if (googly) this.updateGoogly(state, dt);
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
