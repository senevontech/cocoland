import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MonsterState } from '@shared/types';
import { GRINNER_FLOOR_Y, GRINNER_GRAB_TIME, GRINNER_HEIGHT, GRINNER_HOLD_TIME, GRINNER_SCALE } from '@shared/simulation';
import { GrinnerAssets, type TallManTemplate } from './TallManAssets';
import type { PreyPlacement } from './TallManRenderer';

const DRAW_RANGE = 260;

/** Animation clips baked into grinner.glb (action names in Blender). */
type ClipName = 'Idle' | 'Walk' | 'Run' | 'Grab' | 'Eat' | 'Stunned' | 'SitIdle' | 'SitWalk';

/**
 * Timing of the Blender clips, as a fraction of each clip (24 fps).
 * Grab (12 frames): arms fully out on frame 5, claws shut on frame 9.
 * Eat (60 frames): prey up at the mouth by frame 12, bites on 18, 26 and 34, swallow by 46.
 */
const GRAB_REACH = { from: 0.35, to: 0.75 };
const EAT_TO_MOUTH = { from: 0.08, to: 0.22 };
const BITES = [18 / 60, 26 / 60, 34 / 60];
/** What is left of the prey after each bite */
const AFTER_BITE = [0.72, 0.42, 0];
/** The caught player's origin is at their feet: hang them so their middle sits in the grip */
const PREY_DROP = 0.85;
/**
 * Squatting: the mouth bone sits this far below the water, which puts the waterline at its nose
 * (on the model the nose is 0.12 m above the mouth bone): only the eyes and the huge skull show.
 */
const LURK_MOUTH_Y = -GRINNER_SCALE * 0.12;

/** Crossfades; the one into Run is the stand-up out of the squat */
const FADE: Record<ClipName, number> = {
  Idle: 0.4, Walk: 0.3, Run: 0.22, Grab: 0.08, Eat: 0.08, Stunned: 0.12, SitIdle: 0.5, SitWalk: 0.5,
};

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** One grinner, driven by its MonsterState from the simulation. */
export class GrinnerRenderer {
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
  /** Shown rise (0 = squatting, head out of the water, 1 = standing waist deep), eased toward the simulation's */
  private rise = 0;
  /** Height of the mouth above the figure's feet in the current pose (smoothed) */
  private mouthHeight = GRINNER_SCALE * 1.4;
  private lastEatK = 0;
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();

  constructor() {
    this.root.rotation.order = 'YXZ';
    this.unsubscribe = GrinnerAssets.onReady((t) => this.build(t));
    void GrinnerAssets.load();
  }

  private build(t: TallManTemplate): void {
    const figure = SkeletonUtils.clone(t.scene) as THREE.Group;
    figure.scale.setScalar(GRINNER_HEIGHT);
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
    this.play('SitIdle', 0);
    const idle = this.actions.get('SitIdle');
    if (idle) idle.time = Math.random() * idle.getClip().duration;
  }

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

  private progress(m: MonsterState): number {
    const total = m.mode === 'grabbing' ? GRINNER_GRAB_TIME : GRINNER_HOLD_TIME;
    return THREE.MathUtils.clamp(1 - Math.max(0, m.actionTimer) / total, 0, 1);
  }

  public sync(m: MonsterState, dt: number, camera?: { x: number; z: number }): void {
    this.time += dt;
    const targetRise = m.rise ?? 0;
    if (!this.placed) {
      this.root.position.set(m.x, GRINNER_FLOOR_Y, m.z);
      this.root.rotation.y = m.yaw;
      this.rise = targetRise;
      this.placed = true;
    }
    // Stands up fast, sinks a little slower
    const rate = targetRise > this.rise ? 12 : 3.5;
    this.rise += (targetRise - this.rise) * Math.min(1, dt * rate);

    this.root.position.x += (m.x - this.root.position.x) * Math.min(1, dt * 16);
    this.root.position.z += (m.z - this.root.position.z) * Math.min(1, dt * 16);
    let dy = m.yaw - this.root.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.root.rotation.y += dy * Math.min(1, dt * 12);

    const busy = m.mode === 'grabbing' || m.mode === 'devouring';
    const visible = busy || !camera || (m.x - camera.x) ** 2 + (m.z - camera.z) ** 2 < DRAW_RANGE * DRAW_RANGE;
    this.root.visible = visible && !!this.figure;
    if (!this.root.visible || !this.mixer) {
      this.root.position.y = GRINNER_FLOOR_Y;
      return;
    }

    const speed = m.patrolSpeed;
    if (busy) {
      const action = this.play(m.mode === 'grabbing' ? 'Grab' : 'Eat');
      if (action) {
        action.timeScale = 0;
        action.time = this.progress(m) * action.getClip().duration;
      }
    } else if (m.mode === 'stunned') {
      const a = this.play('Stunned');
      if (a) a.timeScale = 1;
    } else if (m.mode === 'hunting') {
      // Stood up out of the squat, running it down
      const a = this.play('Run');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / 18, 0.7, 2.2);
    } else if (m.mode === 'staring') {
      const a = this.play('Idle');
      if (a) a.timeScale = 1;
    } else if (speed > 0.3) {
      // Squatting on the lake floor, creeping after its player with only the top of its head out
      const a = this.play('SitWalk');
      if (a) a.timeScale = THREE.MathUtils.clamp(speed / 2, 0.35, 1);
    } else {
      const a = this.play('SitIdle');
      if (a) a.timeScale = 1;
    }
    this.mixer.update(dt);

    // Squatting, the water stays at its neck whatever the pose; standing, its feet are on the lake floor
    if (this.mouthSocket) {
      this.root.updateMatrixWorld(true);
      const h = this.mouthSocket.getWorldPosition(this.va).y - this.root.position.y;
      this.mouthHeight += (h - this.mouthHeight) * Math.min(1, dt * 6);
    }
    const bob = Math.sin(this.time * 1.7) * 0.12 * (1 - this.rise);
    const lurkY = LURK_MOUTH_Y - this.mouthHeight + bob;
    this.root.position.y = lurkY + (GRINNER_FLOOR_Y - lurkY) * smooth(this.rise);
  }

  /**
   * Where the caught player should be drawn this frame: snatched into its claws, pulled up to
   * the mouth and eaten in three bites. Same contract as TallManRenderer.placePrey.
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

    const mouthPos = mouth.getWorldPosition(this.vb);
    mouthPos.y -= PREY_DROP;
    out.copy(grip).lerp(mouthPos, smooth((k - EAT_TO_MOUTH.from) / (EAT_TO_MOUTH.to - EAT_TO_MOUTH.from)));
    let scale = 1;
    let bite = false;
    for (let i = 0; i < BITES.length; i++) {
      if (k >= BITES[i]) {
        // Each bite takes a chunk: shrink over a few frames
        const from = i === 0 ? 1 : AFTER_BITE[i - 1];
        scale = THREE.MathUtils.lerp(from, AFTER_BITE[i], Math.min(1, (k - BITES[i]) / 0.03));
      }
      if (this.lastEatK < BITES[i] && k >= BITES[i]) bite = true;
    }
    this.lastEatK = k;
    return { scale, bite };
  }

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
