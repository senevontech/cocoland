import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MonsterState } from '@shared/types';
import { TALLMAN_GRAB_TIME, TALLMAN_HEIGHT, TALLMAN_HOLD_TIME, TALLMAN_SUBMERGE } from '@shared/simulation';
import { TallManAssets, type TallManTemplate } from './TallManAssets';

const DRAW_RANGE = 260;

/**
 * Bones of the tall-man rig (unnamed in Blender, so by number):
 * Bone = hips, Bone.001 = chest, Bone.003 / Bone.007 = upper arms, Bone.005 / Bone.008 = forearms,
 * Bone.006 / Bone.009 = hands, Bone.010 = neck, Bone.011 = head.
 * If the rig is re-exported with real names, update these.
 */
const BONES = {
  hips: 'Bone',
  chest: 'Bone.001',
  armA: 'Bone.003',
  armB: 'Bone.007',
  elbowA: 'Bone.005',
  elbowB: 'Bone.008',
  neck: 'Bone.010',
};
const POINTS = { handA: 'Bone.006', handB: 'Bone.009', head: 'Bone.011' };

/** Procedural pose layered on top of the clip (radians; + = bend forward, - = back). */
interface Pose {
  hips: number;
  chest: number;
  arms: number;
  elbows: number;
  neck: number;
}
const POSES: Record<string, Pose> = {
  patrol: { hips: 0, chest: 0, arms: 0, elbows: 0, neck: 0.1 },
  hunting: { hips: 0.38, chest: 0.2, arms: -0.6, elbows: -0.2, neck: -0.3 },
  /** Bent double, both hands down in the water */
  grabbing: { hips: 0.75, chest: 0.45, arms: -1.1, elbows: -0.3, neck: 0.25 },
  staring: { hips: 0.08, chest: 0.12, arms: 0, elbows: 0, neck: 0.3 },
  stunned: { hips: -0.22, chest: -0.15, arms: 0.3, elbows: 0, neck: -0.4 },
};

/**
 * The eating sequence, over the hold time (0..1). Each phase has a pose and how snappily
 * he moves into it.
 */
const EAT = {
  /** Straighten up and lift the prey in both hands */
  lift: { until: 0.4, rate: 5, pose: { hips: 0.05, chest: 0, arms: -1.5, elbows: -1.2, neck: 0.15 } },
  /** Bring it to his face, rear his head back, mouth wide */
  rear: { until: 0.62, rate: 6, pose: { hips: -0.08, chest: -0.2, arms: -1.7, elbows: -1.6, neck: -0.6 } },
  /** Snap forward: the bite */
  bite: { until: 0.74, rate: 16, pose: { hips: 0.1, chest: 0.3, arms: -1.6, elbows: -1.7, neck: 0.5 } },
  /** Hands drop, head bobs as he chews and swallows */
  chew: { until: 1, rate: 4, pose: { hips: 0.05, chest: 0.15, arms: -0.6, elbows: -0.4, neck: 0.25 } },
};
/** Point in the hold (0..1) where the prey is bitten and vanishes */
const BITE_AT = 0.66;
const SWALLOW_TIME = 0.06;

export interface PreyPlacement {
  /** Avatar scale (shrinks to 0 when swallowed) */
  scale: number;
  /** True on the one frame the bite lands */
  bite: boolean;
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** One wading giant, driven by its MonsterState from the simulation. */
export class TallManRenderer {
  public readonly root = new THREE.Group();
  private figure: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  private bones: Partial<Record<keyof typeof BONES, THREE.Bone>> = {};
  private points: Partial<Record<keyof typeof POINTS, THREE.Bone>> = {};
  private readonly pose: Pose = { hips: 0, chest: 0, arms: 0, elbows: 0, neck: 0 };
  /** Each bent bone's pure animated rotation (before our procedural bend) */
  private readonly animated = new Map<THREE.Bone, THREE.Quaternion>();
  private readonly unsubscribe: () => void;
  private placed = false;
  private time = Math.random() * 10;
  private lastEatK = 0;
  // scratch
  private readonly axis = new THREE.Vector3();
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor() {
    this.root.rotation.order = 'YXZ';
    this.unsubscribe = TallManAssets.onReady((t) => this.build(t));
    void TallManAssets.load();
  }

  private build(t: TallManTemplate): void {
    const figure = SkeletonUtils.clone(t.scene) as THREE.Group;
    figure.scale.setScalar(TALLMAN_HEIGHT);
    this.root.add(figure);
    this.figure = figure;
    figure.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      for (const [k, name] of Object.entries(BONES)) {
        if (o.name === name) {
          this.bones[k as keyof typeof BONES] = o as THREE.Bone;
          this.animated.set(o as THREE.Bone, o.quaternion.clone());
        }
      }
      for (const [k, name] of Object.entries(POINTS)) {
        if (o.name === name) this.points[k as keyof typeof POINTS] = o as THREE.Bone;
      }
    });
    if (t.clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(figure);
      this.action = this.mixer.clipAction(t.clips[0]);
      this.action.time = Math.random() * t.clips[0].duration; // out of step with each other
      this.action.play();
    }
  }

  /** Progress through the eating sequence, 0..1 (only meaningful while devouring). */
  private eatProgress(m: MonsterState): number {
    return 1 - Math.max(0, m.actionTimer) / TALLMAN_HOLD_TIME;
  }

  public sync(m: MonsterState, dt: number, camera?: { x: number; z: number }): void {
    this.time += dt;
    const baseY = -TALLMAN_HEIGHT * TALLMAN_SUBMERGE + Math.sin(this.time * 1.4) * TALLMAN_HEIGHT * 0.004;
    if (!this.placed) {
      this.root.position.set(m.x, baseY, m.z);
      this.root.rotation.y = m.yaw;
      this.placed = true;
    }
    this.root.position.x += (m.x - this.root.position.x) * Math.min(1, dt * 14);
    this.root.position.z += (m.z - this.root.position.z) * Math.min(1, dt * 14);
    this.root.position.y = baseY;
    let dy = m.yaw - this.root.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.root.rotation.y += dy * Math.min(1, dt * 10);

    // Never cull one that is holding someone: the victim's camera is right there
    const busy = m.mode === 'grabbing' || m.mode === 'devouring';
    const visible = busy || !camera || (m.x - camera.x) ** 2 + (m.z - camera.z) ** 2 < DRAW_RANGE * DRAW_RANGE;
    this.root.visible = visible && !!this.figure;
    if (!this.root.visible || !this.mixer || !this.action) return;

    // Clip speed follows how fast he's actually moving
    const wantScale = busy ? 0.5 : m.mode === 'stunned' ? 0.2 : THREE.MathUtils.clamp(0.3 + m.patrolSpeed * 0.3, 0.3, 4.5);
    this.action.timeScale = THREE.MathUtils.damp(this.action.timeScale, wantScale, 4, dt);
    // Undo last frame's bend first: the mixer only rewrites a bone when its animated value
    // changes, so on held keyframes the bend would otherwise pile up and spin him round.
    for (const [bone, q] of this.animated) bone.quaternion.copy(q);
    this.mixer.update(dt);
    for (const [bone, q] of this.animated) q.copy(bone.quaternion);

    // Pick this frame's target pose
    let target = POSES[m.mode] ?? POSES.patrol;
    let rate = m.mode === 'grabbing' ? 9 : 4;
    let chew = 0;
    if (m.mode === 'devouring') {
      const k = this.eatProgress(m);
      const phase = k < EAT.lift.until ? EAT.lift : k < EAT.rear.until ? EAT.rear : k < EAT.bite.until ? EAT.bite : EAT.chew;
      target = phase.pose;
      rate = phase.rate;
      if (phase === EAT.chew) chew = Math.sin(this.time * 15) * 0.14;
    }
    for (const k of Object.keys(this.pose) as (keyof Pose)[]) {
      this.pose[k] = THREE.MathUtils.damp(this.pose[k], target[k], rate, dt);
    }
    const wobble = m.mode === 'stunned' ? Math.sin(this.time * 9) * 0.08 : 0;

    this.figure!.updateMatrixWorld(true);
    this.bend(this.bones.hips, this.pose.hips + wobble);
    this.bend(this.bones.chest, this.pose.chest);
    this.bend(this.bones.armA, this.pose.arms);
    this.bend(this.bones.armB, this.pose.arms);
    this.bend(this.bones.elbowA, this.pose.elbows);
    this.bend(this.bones.elbowB, this.pose.elbows);
    this.bend(this.bones.neck, this.pose.neck + chew);
  }

  /**
   * Where the caught player should be drawn this frame: pulled from the water into his
   * hands, carried up to his mouth, then bitten and swallowed. `simPos` is where the
   * simulation put them; the result is written to `out`.
   */
  public placePrey(m: MonsterState, simPos: THREE.Vector3, out: THREE.Vector3): PreyPlacement {
    out.copy(simPos);
    const { handA, handB, head } = this.points;
    if (!this.figure || !this.root.visible || !handA || !handB || !head) return { scale: 1, bite: false };

    this.fwd.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    this.up.set(0, 1, 0);
    // Cupped between both hands, a little past the wrists
    const hands = this.va
      .copy(handA.getWorldPosition(this.va))
      .add(handB.getWorldPosition(this.vb))
      .multiplyScalar(0.5)
      .addScaledVector(this.fwd, TALLMAN_HEIGHT * 0.025);
    hands.y -= 0.6; // player's feet hang below the grip

    if (m.mode === 'grabbing') {
      const kg = 1 - Math.max(0, m.actionTimer) / TALLMAN_GRAB_TIME;
      out.lerp(hands, smooth(kg * 1.4));
      this.lastEatK = 0;
      return { scale: 1, bite: false };
    }

    // devouring
    const k = this.eatProgress(m);
    const mouth = head
      .getWorldPosition(this.vb)
      .addScaledVector(this.up, TALLMAN_HEIGHT * 0.03)
      .addScaledVector(this.fwd, TALLMAN_HEIGHT * 0.05);
    mouth.y -= 0.9; // centre the player's body on the mouth, not their feet
    if (k < EAT.lift.until) out.copy(hands);
    else out.copy(hands).lerp(mouth, smooth((k - EAT.lift.until) / (BITE_AT - EAT.lift.until)));

    const scale = k < BITE_AT ? 1 : Math.max(0, 1 - (k - BITE_AT) / SWALLOW_TIME);
    const bite = this.lastEatK < BITE_AT && k >= BITE_AT;
    this.lastEatK = k;
    return { scale, bite };
  }

  /** The mouth, for bite effects. */
  public mouthPosition(out: THREE.Vector3): THREE.Vector3 {
    const head = this.points.head;
    if (!head) return out.copy(this.root.position);
    this.fwd.set(0, 0, 1).applyQuaternion(this.root.quaternion);
    return head.getWorldPosition(out).addScaledVector(this.fwd, TALLMAN_HEIGHT * 0.05);
  }

  /** Rotates a bone about the figure's own left-right axis (+ tips it forward, toward +Z). */
  private bend(bone: THREE.Bone | undefined, angle: number): void {
    if (!bone || Math.abs(angle) < 1e-4 || !bone.parent) return;
    // Figure's right axis in world space, brought into the bone's parent space
    this.axis.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(this.qa));
    this.axis.applyQuaternion(bone.parent.getWorldQuaternion(this.qb).invert()).normalize();
    bone.quaternion.premultiply(this.qa.setFromAxisAngle(this.axis, angle));
    bone.updateMatrixWorld(true);
  }

  public dispose(): void {
    this.unsubscribe();
    this.mixer?.stopAllAction();
    this.root.clear();
  }
}
