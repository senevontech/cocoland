import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MonsterState } from '@shared/types';
import { SERPENT_DEEP_Y } from '@shared/simulation';
import { SerpentAssets, skinMaterial, type SerpentTemplate } from './SerpentAssets';

/** Rearing height of the body (m). The anglerfish are ~3m long; this is something else. */
const HEIGHT = 9.5;
/** How far up the body the head sits (fraction of HEIGHT) */
const HEAD_FRAC = 0.9;
const HAND_LENGTH = 2.3;

interface Finger {
  bones: THREE.Bone[];
  base: THREE.Quaternion[];
  phase: number;
  thumb: boolean;
}

interface HandRig {
  root: THREE.Group;
  fingers: Finger[];
  /** Smoothed world placement */
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  up: THREE.Vector3;
  curl: number;
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  side: number;
  phase: number;
}

let glowTex: THREE.Texture | null = null;
function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.32, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

let shadowTex: THREE.Texture | null = null;
function shadowTexture(): THREE.Texture {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.75)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}

/** A knobbly, uneven limb segment (unit height along +Y, origin at the base). */
function makeLimbGeometry(seed: number, rBase: number, rTip: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTip, rBase, 1, 7, 8, true);
  geo.translate(0, 0.5, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    // Knuckled joints, a bony ridge on one side, and uneven swelling
    const knob = Math.exp(-((y - 0.92) ** 2) / 0.004) * 0.6 + Math.exp(-((y - 0.45 - seed * 0.1) ** 2) / 0.01) * 0.25;
    const ridge = Math.max(0, Math.cos(a - seed * 2)) ** 6 * 0.3;
    const wob = Math.sin(y * 17 + seed * 5) * 0.08 + Math.sin(a * 3 + y * 9 + seed) * 0.07;
    const k = 1 + knob + ridge + wob;
    pos.setXYZ(i, x * k, y, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

const EYE_IDLE = new THREE.Color('#f1ecc0');
const EYE_HUNT = new THREE.Color('#ff2414');

/**
 * Client-side body of the Deep One. The simulation only says where it is and what it's
 * doing; everything unsettling about how it moves is decided here, per viewer: while up,
 * it stares at *your* camera in sudden jerks, cocks its head, blinks its many eyes out
 * of step, and its fingers never stop moving.
 */
export class SerpentRenderer {
  public readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly shadow: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly limbMat = skinMaterial();
  private model: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private current = '';
  private jaw: THREE.Bone | null = null;
  private jawBase = new THREE.Quaternion();
  private chest: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;
  private eyes: THREE.Sprite[] = [];
  private eyeMats: THREE.SpriteMaterial[] = [];
  private eyePhase: number[] = [];
  private hands: HandRig[] = [];
  private readonly unsubscribe: () => void;

  private time = 0;
  private offsetY = 0;
  private pitch = -Math.PI * 0.46;
  private rise = 1;
  /** Jerky stare: the yaw it snaps to, and when it next snaps */
  private stareYaw = 0;
  private stareTimer = 0;
  private tilt = 0;
  private tiltTarget = 0;
  private initialised = false;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor() {
    this.root.add(this.body);
    this.body.rotation.order = 'YXZ';

    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture(),
      color: '#000000',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sg = new THREE.PlaneGeometry(1, 1);
    sg.rotateX(-Math.PI / 2);
    this.shadow = new THREE.Mesh(sg, this.shadowMat);
    this.shadow.renderOrder = 4;
    this.root.add(this.shadow);

    this.unsubscribe = SerpentAssets.onReady((t) => this.build(t));
    void SerpentAssets.load();
  }

  private build(t: SerpentTemplate): void {
    const model = cloneSkinned(t.scene) as THREE.Group;
    model.scale.setScalar(t.unitScale * HEIGHT);
    this.body.add(model);
    this.model = model;

    const bone = (name: string) => {
      let b: THREE.Bone | null = null;
      model.traverse((o) => {
        if (!b && (o as THREE.Bone).isBone && o.name === name) b = o as THREE.Bone;
      });
      return b as THREE.Bone | null;
    };
    this.jaw = bone('LowerMouth');
    if (this.jaw) this.jawBase.copy(this.jaw.quaternion);
    this.chest = bone('Chest');
    this.head = bone('Mouth'); // the skull hangs off 'Mouth' in this rig

    this.mixer = new THREE.AnimationMixer(model);
    for (const name of ['Snake_Idle', 'Snake_Walk', 'Snake_Attack']) {
      const clip = t.clips.get(name);
      if (!clip) continue;
      const a = this.mixer.clipAction(clip);
      if (name === 'Snake_Attack') {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions.set(name, a);
    }
    this.play('Snake_Walk', 0);

    // Its many eyes
    if (this.head) {
      model.updateMatrixWorld(true);
      const s = this.head.getWorldScale(new THREE.Vector3()).x;
      t.eyes.forEach((e, i) => {
        const mat = new THREE.SpriteMaterial({
          map: glowTexture(),
          color: EYE_IDLE.clone(),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.position.copy(e.pos);
        sp.userData.base = (0.95 * e.size) / Math.max(1e-6, s);
        sp.scale.setScalar(sp.userData.base);
        sp.renderOrder = 5;
        this.head!.add(sp);
        this.eyes.push(sp);
        this.eyeMats.push(mat);
        this.eyePhase.push(i * 2.39 + (i % 3) * 0.7);
      });
    }

    // Hands: two big ones that grip, one smaller mirrored one that never stops feeling around
    const specs = [
      { side: 1, size: 1.0, mirror: false },
      { side: -1, size: 1.12, mirror: true },
      { side: -1, size: 0.72, mirror: true },
    ];
    specs.forEach((sp, i) => {
      const hand = cloneSkinned(t.hand.scene) as THREE.Group;
      const fix = new THREE.Group();
      const sc = t.hand.unitScale * HAND_LENGTH * sp.size;
      fix.scale.setScalar(sc);
      fix.quaternion.copy(t.hand.fix);
      fix.position.copy(t.hand.wrist).applyQuaternion(t.hand.fix).multiplyScalar(-sc);
      fix.add(hand);
      const root = new THREE.Group();
      root.add(fix);
      if (sp.mirror) root.scale.x = -1;
      this.root.add(root);

      const fingers: Finger[] = [];
      const names = [
        ['ThumbRoot', 'ThumbMiddle', 'ThumbTop'],
        ['IndexRoot', 'IndexF_lower', 'IndexF_middle', 'IndexF_tip'],
        ['MiddleRoot', 'MiddleF_lower', 'MiddleF_middle', 'MiddleF_tip'],
        ['RingRoot', 'RingF_lower', 'RingF_middle', 'RingF_tip'],
        ['PinkyRoot', 'PinkyF_lower', 'PinkyF_middle', 'PinkyF_tip'],
      ];
      names.forEach((chain, f) => {
        const bones: THREE.Bone[] = [];
        hand.traverse((o) => {
          if ((o as THREE.Bone).isBone && chain.includes(o.name)) bones.push(o as THREE.Bone);
        });
        bones.sort((a, b) => chain.indexOf(a.name) - chain.indexOf(b.name));
        fingers.push({ bones, base: bones.map((b) => b.quaternion.clone()), phase: i * 3.1 + f * 1.37, thumb: f === 0 });
      });

      const upper = new THREE.Mesh(makeLimbGeometry(i + 0.3, 0.42 * sp.size, 0.26 * sp.size), this.limbMat);
      const fore = new THREE.Mesh(makeLimbGeometry(i + 1.7, 0.3 * sp.size, 0.17 * sp.size), this.limbMat);
      upper.castShadow = fore.castShadow = true;
      upper.frustumCulled = fore.frustumCulled = false;
      this.root.add(upper, fore);

      this.hands.push({
        root,
        fingers,
        pos: new THREE.Vector3(0, -6, 0),
        fwd: new THREE.Vector3(0, 0, 1),
        up: new THREE.Vector3(0, 1, 0),
        curl: 0.3,
        upper,
        fore,
        side: sp.side,
        phase: i * 1.9,
      });
    });
  }

  private play(name: string, fade = 0.4, timeScale = 1): void {
    const a = this.actions.get(name);
    if (!a) return;
    a.timeScale = timeScale;
    if (this.current === name) return;
    const prev = this.actions.get(this.current);
    a.reset();
    a.play();
    if (prev && fade > 0) a.crossFadeFrom(prev, fade, false);
    else if (prev) prev.stop();
    this.current = name;
  }

  public sync(m: MonsterState, dt: number, camera?: { x: number; y: number; z: number }): void {
    this.time += dt;
    const up = m.mode === 'rising' || m.mode === 'watching' || m.mode === 'sinking';
    const attacking = m.mode === 'striking' || m.mode === 'devouring';
    const L = HEIGHT * HEAD_FRAC;

    // --- Pose targets -----------------------------------------------------------------
    this.rise += ((m.rise ?? 1) - this.rise) * Math.min(1, dt * 3);
    let pitchT: number;
    let offT: number;
    if (attacking) {
      // Lean the head out over its prey: the base sinks so the jaws land where the player is
      // (negative pitch = leaning forward, toward +Z in model space)
      pitchT = -Math.asin(Math.min(0.95, 2.6 / L));
      offT = 0.8 - L * Math.cos(pitchT);
    } else if (up) {
      pitchT = m.mode === 'sinking' ? 0.12 : -0.08;
      // Full rise leaves ~7m of it above the water; a peek leaves only the crown of the skull
      const full = -2.6;
      const peek = -(L - 1.1);
      offT = peek + (full - peek) * Math.min(1, Math.max(0, (this.rise - 0.35) / 0.65));
    } else {
      pitchT = -Math.PI * 0.46; // lying along its swim direction, far below
      offT = 0;
    }
    if (!this.initialised) {
      this.pitch = pitchT;
      this.offsetY = offT;
      this.stareYaw = m.yaw;
      this.initialised = true;
    }
    const poseRate = attacking ? 16 : 1.6;
    this.pitch += (pitchT - this.pitch) * Math.min(1, dt * poseRate);
    this.offsetY += (offT - this.offsetY) * Math.min(1, dt * poseRate);

    // --- Yaw: jerky staring at whoever is looking at it -----------------------------------
    let yaw = m.yaw;
    if (up && camera) {
      this.stareTimer -= dt;
      if (this.stareTimer <= 0) {
        const toCam = Math.atan2(camera.x - m.x, camera.z - m.z);
        // Not quite on you, then exactly on you
        const miss = Math.random() < 0.35 ? (Math.random() - 0.5) * 0.7 : 0;
        this.stareYaw = toCam + miss;
        this.stareTimer = 0.35 + Math.random() * 1.1;
        // Cock its head, like it's trying to understand what you are
        this.tiltTarget = Math.random() < 0.6 ? (Math.random() < 0.5 ? -1 : 1) * (0.18 + Math.random() * 0.22) : 0;
      }
      yaw = this.stareYaw;
    } else {
      this.tiltTarget = 0;
    }
    let dy = yaw - this.body.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    // Snaps fast, then holds dead still
    this.body.rotation.y += dy * Math.min(1, dt * (up ? 22 : attacking ? 30 : 2));
    this.tilt += (this.tiltTarget - this.tilt) * Math.min(1, dt * 14);

    this.body.rotation.x = this.pitch;
    // A slow, breathing sway under the tilt, and a shudder while it feeds
    this.body.rotation.z = this.tilt + Math.sin(this.time * 0.7) * 0.03 + (m.mode === 'devouring' ? Math.sin(this.time * 38) * 0.06 : 0);
    this.body.position.set(m.x, m.y + this.offsetY, m.z);

    // --- Animation -------------------------------------------------------------------
    if (this.mixer) {
      if (m.mode === 'striking') this.play('Snake_Attack', 0.06, 1.8);
      else if (m.mode === 'devouring') this.play('Snake_Idle', 0.1, 3.5);
      else if (up) this.play('Snake_Idle', 0.6, 0.35);
      else this.play('Snake_Walk', 0.8, 0.45);
      this.mixer.update(dt);
      if (this.jaw) {
        // Hangs open a little too wide
        this.jaw.quaternion.copy(this.jawBase);
        this.jaw.rotateX(-m.jawOpen * 0.5);
      }
    }

    // --- Eyes ------------------------------------------------------------------------
    const hunting = attacking;
    for (let i = 0; i < this.eyes.length; i++) {
      const sp = this.eyes[i];
      const mat = this.eyeMats[i];
      mat.color.lerp(hunting ? EYE_HUNT : EYE_IDLE, Math.min(1, dt * 10));
      // Each eye blinks on its own schedule
      const cyc = (this.time * (0.31 + (i % 4) * 0.07) + this.eyePhase[i]) % 1;
      const blink = cyc < 0.06 ? Math.abs(Math.cos((cyc / 0.06) * Math.PI)) : 1;
      const base = sp.userData.base as number;
      const pulse = hunting ? 1.5 : 0.9 + Math.sin(this.time * 1.7 + i) * 0.1;
      sp.scale.set(base * pulse, base * pulse * Math.max(0.05, blink), 1);
      mat.opacity = (up || attacking ? 1 : 0.55) * (0.6 + 0.4 * blink);
    }

    // --- Shadow on the surface while it lurks ------------------------------------------
    const depth = Math.min(1, Math.max(0, -(m.y + this.offsetY) / -SERPENT_DEEP_Y));
    this.shadowMat.opacity = (up || attacking ? 0.12 : 0.42) * (0.5 + 0.5 * depth);
    this.shadow.position.set(m.x + Math.sin(this.body.rotation.y) * 3, 0.04, m.z + Math.cos(this.body.rotation.y) * 3);
    this.shadow.rotation.y = this.body.rotation.y;
    this.shadow.scale.set(5.5, 1, 14);

    this.syncHands(m, dt, up, attacking);
  }

  private syncHands(m: MonsterState, dt: number, up: boolean, attacking: boolean): void {
    if (this.hands.length === 0 || !this.model) return;
    this.model.updateMatrixWorld(true);
    const yaw = this.body.rotation.y;
    const fwd = this.tmp.set(Math.sin(yaw), 0, Math.cos(yaw));
    const right = this.tmp2.set(fwd.z, 0, -fwd.x);
    // Shoulders: either side of the chest, one hunched lower than the other
    const chest = this.chest ? this.chest.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(m.x, m.y, m.z);

    // How far through its rise it is: the hands break the surface first
    const k = up ? Math.min(1, Math.max(0, 1 - m.y / SERPENT_DEEP_Y)) : attacking ? 1 : 0;
    const handsUp = Math.min(1, k * 1.8);
    const peek = (m.rise ?? 1) < 0.5;
    const grip = up && !peek && m.gripSlabId && m.gripX !== undefined && m.gripZ !== undefined;

    this.hands.forEach((h, i) => {
      const target = new THREE.Vector3();
      const tFwd = new THREE.Vector3();
      let curl: number;
      let rate = 5;
      if (attacking) {
        // Reaching for, then clutching, the prey right in front of its jaws
        const reach = m.mode === 'striking' ? 3.2 : 2.4;
        const bx = m.x + fwd.x * reach;
        const bz = m.z + fwd.z * reach;
        const by = m.mode === 'striking' ? Math.max(0.2, m.strikeY + 0.4) : m.y + 0.9;
        const spread = i === 2 ? -0.4 : h.side * 1.1;
        target.set(bx + right.x * spread, by + (i === 2 ? 0.7 : 0), bz + right.z * spread);
        tFwd.set(-right.x * h.side, 0, -right.z * h.side).addScaledVector(fwd, 0.5);
        curl = m.mode === 'striking' ? 0.05 : 1.25;
        rate = 18;
      } else if (grip && i < 2) {
        // Hauling itself up: both big hands flat on the slab, fingers over the edge
        const gx = m.gripX!;
        const gz = m.gripZ!;
        const gy = m.gripY ?? 0.6;
        const inX = gx - m.x;
        const inZ = gz - m.z;
        const il = Math.hypot(inX, inZ) || 1;
        const ix = inX / il;
        const iz = inZ / il;
        const along = (i === 0 ? 1 : -1) * 1.35;
        target.set(gx - ix * 0.25 + -iz * along, gy + 0.18, gz - iz * 0.25 + ix * along);
        target.y = -3 + (target.y + 3) * handsUp;
        tFwd.set(ix, -0.05, iz);
        curl = 0.55;
      } else {
        // Feeling across the surface beside it, fingers splayed and creeping
        const side = h.side * (i === 2 ? 3.6 : 2.8);
        const ahead = i === 2 ? -0.5 : 1.4;
        const crawl = Math.sin(this.time * 0.6 + h.phase) * 0.5;
        const surfaceY = peek ? -0.25 : 0.06;
        target.set(
          m.x + right.x * side + fwd.x * (ahead + crawl),
          up ? -3 + (surfaceY + 3) * handsUp : m.y + 1.2,
          m.z + right.z * side + fwd.z * (ahead + crawl)
        );
        tFwd.set(right.x * h.side, 0, right.z * h.side).addScaledVector(fwd, 0.6);
        curl = 0.2;
      }
      tFwd.normalize();
      const f = Math.min(1, dt * rate);
      h.pos.lerp(target, f);
      h.fwd.lerp(tFwd, f).normalize();
      h.curl += (curl - h.curl) * Math.min(1, dt * (attacking ? 14 : 4));

      // Orient: fingers along fwd, back of the hand up
      const upv = new THREE.Vector3(0, 1, 0);
      const x = new THREE.Vector3().crossVectors(upv, h.fwd).normalize();
      const y = new THREE.Vector3().crossVectors(h.fwd, x).normalize();
      h.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, h.fwd));
      h.root.position.copy(h.pos);
      h.root.visible = true;

      this.animateFingers(h, i);

      // Arm: shoulder -> raised, wrong-angled elbow -> wrist
      const shoulder = chest
        .clone()
        .addScaledVector(right, h.side * (i === 2 ? 0.8 : 1.1))
        .add(new THREE.Vector3(0, i === 2 ? -1.6 : i === 1 ? -0.4 : 0, 0));
      const wrist = h.pos;
      const mid = shoulder.clone().lerp(wrist, 0.5);
      const span = shoulder.distanceTo(wrist);
      const elbow = mid
        .addScaledVector(right, h.side * (0.9 + span * 0.12))
        .add(new THREE.Vector3(0, 0.8 + span * 0.28 + Math.sin(this.time * 2.1 + h.phase) * 0.12, 0));
      this.placeLimb(h.upper, shoulder, elbow);
      this.placeLimb(h.fore, elbow, wrist);
    });
  }

  private animateFingers(h: HandRig, i: number): void {
    const t = this.time;
    for (const f of h.fingers) {
      // Constant small movement, and every so often a sharp twitch
      const drum = Math.sin(t * 3.3 + f.phase) * 0.12;
      const twitch = Math.max(0, Math.sin(t * (1.1 + i * 0.3) + f.phase * 2.7)) ** 12 * 0.9;
      const c = (h.curl + drum + twitch) * (f.thumb ? 0.5 : 1);
      f.bones.forEach((b, j) => {
        b.quaternion.copy(f.base[j]);
        // Root joints barely bend; the rest bend hard
        b.rotateZ(c * (j === 0 ? 0.25 : 0.55 + j * 0.08));
      });
    }
  }

  private placeLimb(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    const d = b.clone().sub(a);
    const len = d.length();
    mesh.position.copy(a);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(Math.max(1e-4, len)));
    mesh.scale.set(1, len, 1);
  }

  public dispose(): void {
    this.unsubscribe();
    this.mixer?.stopAllAction();
    for (const m of this.eyeMats) m.dispose();
    this.shadowMat.dispose();
    this.shadow.geometry.dispose();
    this.limbMat.dispose();
    for (const h of this.hands) {
      h.upper.geometry.dispose();
      h.fore.geometry.dispose();
    }
  }
}
