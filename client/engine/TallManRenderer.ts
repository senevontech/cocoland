import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MonsterState } from '@shared/types';
import { TALLMAN_GRAB_TIME, TALLMAN_HEIGHT, TALLMAN_HOLD_TIME, TALLMAN_SUBMERGE } from '@shared/simulation';
import { TallManAssets, type TallManTemplate } from './TallManAssets';

const DRAW_RANGE = 260;

/** Animation clips baked into tall-man-v2.glb (action names in Blender). */
type ClipName = 'Idle' | 'Walk' | 'Run' | 'Grab' | 'Eat' | 'Stunned';

/**
 * Timing of the Blender clips, as a fraction of each clip (24 fps).
 * Grab (17 frames): hands hit the water on frame 11 and close on frame 14.
 * Eat (63 frames): prey at his face from frame 26, pushed into the mouth by 34, bitten on 40.
 */
const GRAB_REACH = { from: 0.45, to: 0.8 };
const EAT_TO_MOUTH = { from: 0.5, to: 0.6 };
const BITE_AT = 39 / 63;
/** How quickly (fraction of the eat) the prey shrinks away once bitten */
const SWALLOW_TIME = 0.05;
/** The caught player's origin is at their feet: hang them so their middle sits in the grip */
const PREY_DROP = 0.8;

/** Crossfade time into each clip (seconds) */
const FADE: Record<ClipName, number> = { Idle: 0.5, Walk: 0.4, Run: 0.25, Grab: 0.12, Eat: 0.08, Stunned: 0.15 };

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
  private readonly actions = new Map<ClipName, THREE.AnimationAction>();
  private current: ClipName | null = null;
  private handSocket: THREE.Object3D | null = null;
  private mouthSocket: THREE.Object3D | null = null;
  private readonly unsubscribe: () => void;
  private placed = false;
  private time = Math.random() * 10;
  private lastEatK = 0;
  // scratch
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();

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
    this.handSocket = figure.getObjectByName('hand_socket') ?? null;
    this.mouthSocket = figure.getObjectByName('mouth_socket') ?? null;

    this.mixer = new THREE.AnimationMixer(figure);
    for (const clip of t.clips) {
      const action = this.mixer.clipAction(clip);
      const once = clip.name === 'Grab' || clip.name === 'Eat';
      action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = once;
      this.actions.set(clip.name as ClipName, action);
    }
    this.play('Idle', 0);
    // Out of step with each other
    const idle = this.actions.get('Idle');
    if (idle) idle.time = Math.random() * idle.getClip().duration;
  }

  /** Crossfade to a clip (no-op if it's already playing). */
  private play(name: ClipName, fade = FADE[name]): THREE.AnimationAction | null {
    const next = this.actions.get(name);
    if (!next) return null;
    if (this.current === name) return next;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    next.reset();
    next.setEffectiveWeight(1);
    next.play();
    if (prev && fade > 0) next.crossFadeFrom(prev, fade, false);
    else if (prev) prev.stop();
    this.current = name;
    return next;
  }

  /** 0..1 through the grab (grabbing) or the eat (devouring). */
  private progress(m: MonsterState): number {
    const total = m.mode === 'grabbing' ? TALLMAN_GRAB_TIME : TALLMAN_HOLD_TIME;
    return THREE.MathUtils.clamp(1 - Math.max(0, m.actionTimer) / total, 0, 1);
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
    if (!this.root.visible || !this.mixer) return;

    const speed = m.patrolSpeed;
    if (busy) {
      // Scrub the one-shot clip in step with the simulation's timer
      const action = this.play(m.mode === 'grabbing' ? 'Grab' : 'Eat');
      if (action) {
        action.timeScale = 0;
        action.time = this.progress(m) * action.getClip().duration;
      }
    } else if (m.mode === 'stunned') {
      const a = this.play('Stunned');
      if (a) a.timeScale = 1;
    } else if (m.mode === 'hunting' || speed > 3.2) {
      const a = this.play('Run');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / 10, 0.55, 2.2);
    } else if (speed > 0.25) {
      const a = this.play('Walk');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / 1.6, 0.4, 2.2);
    } else {
      const a = this.play('Idle');
      if (a) a.timeScale = 1;
    }
    this.mixer.update(dt);
  }

  /**
   * Where the caught player should be drawn this frame: snatched from the water into his
   * hand, carried up to his mouth, then bitten and swallowed. `simPos` is where the
   * simulation put them; the result is written to `out`.
   */
  public placePrey(m: MonsterState, simPos: THREE.Vector3, out: THREE.Vector3): PreyPlacement {
    out.copy(simPos);
    const hand = this.handSocket;
    const mouth = this.mouthSocket;
    if (!this.figure || !this.root.visible || !hand || !mouth) return { scale: 1, bite: false };
    this.figure.updateMatrixWorld(true);
    const grip = hand.getWorldPosition(this.va);
    grip.y -= PREY_DROP;
    const k = this.progress(m);

    if (m.mode === 'grabbing') {
      out.lerp(grip, smooth((k - GRAB_REACH.from) / (GRAB_REACH.to - GRAB_REACH.from)));
      this.lastEatK = 0;
      return { scale: 1, bite: false };
    }

    // devouring: in the fist, then shoved into the mouth
    const mouthPos = mouth.getWorldPosition(this.vb);
    mouthPos.y -= PREY_DROP;
    out.copy(grip).lerp(mouthPos, smooth((k - EAT_TO_MOUTH.from) / (EAT_TO_MOUTH.to - EAT_TO_MOUTH.from)));
    const scale = k < BITE_AT ? 1 : Math.max(0, 1 - (k - BITE_AT) / SWALLOW_TIME);
    const bite = this.lastEatK < BITE_AT && k >= BITE_AT;
    this.lastEatK = k;
    return { scale, bite };
  }

  /** The mouth, for bite effects. */
  public mouthPosition(out: THREE.Vector3): THREE.Vector3 {
    if (!this.mouthSocket) return out.copy(this.root.position);
    return this.mouthSocket.getWorldPosition(out);
  }

  public dispose(): void {
    this.unsubscribe();
    this.mixer?.stopAllAction();
    this.root.clear();
  }
}
