import * as THREE from 'three';
import type {
  GameMode,
  MapDefinition,
  MonsterState,
  PlayerState,
  SimEvent,
  SlabRuntimeState,
} from '@shared/types';
import { SoundEngine } from '../audio/SoundEngine';
import { AvatarMesh, setAvatarLite } from '../engine/AvatarMesh';
import { CameraController, type CameraViewMode } from '../engine/CameraController';
import { MonsterSystem } from '../engine/MonsterSystem';
import { ParticleSystem } from '../engine/ParticleSystem';
import { TextureFactory } from '../engine/TextureFactory';
import { makeWeaponModel } from '../engine/WeaponModels';
import { ProjectileFx } from '../engine/ProjectileFx';
import { creatureHitShape, isHuntable, rayToShape } from '@shared/simulation';
import { weaponOf } from '@shared/weapons';
import { ObjectiveRenderer } from '../engine/ObjectiveRenderer';
import { WorldRenderer } from '../engine/WorldRenderer';
import { isTouchDevice, vibrate } from './TouchControls';

interface StrikeMarker {
  group: THREE.Group;
  ring: THREE.Mesh;
  fill: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
}

const STRIKE_MARKER_RADIUS = 1.45;

/** A thrown harpoon in flight (purely visual; the hit is resolved in the simulation). */
/** Ghost recording rate (frames per second of match time) */
export const GHOST_HZ = 10;

/** A glow that lingers where a flare burst or bait landed */
interface GlowFx {
  sprite: THREE.Sprite;
  t: number;
  life: number;
  bob: boolean;
}

export class GameEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene = new THREE.Scene();
  public readonly cameraController: CameraController;

  private world: WorldRenderer | null = null;
  private objectives: ObjectiveRenderer | null = null;
  /** First person: your weapon at the bottom right of the view */
  private readonly viewModel = new THREE.Group();
  private viewWeaponId = '';
  private viewKick = 0;
  private readonly tmpMuzzle = new THREE.Vector3();
  /** Your own shot left the barrel (hit: it struck a creature) — for the HUD hit marker */
  public onLocalShot: ((hit: boolean) => void) | null = null;
  /** Creatures as last drawn: what the crosshair ray is tested against */
  private lastMonsters: MonsterState[] = [];
  private readonly aimO = new THREE.Vector3();
  private readonly aimD = new THREE.Vector3();
  /** Personal-best ghost: a see-through runner replaying your best time on this course */
  private ghost: { avatar: AvatarMesh; frames: number[]; state: PlayerState } | null = null;
  private monsters: MonsterSystem | null = null;
  private readonly wadeTimers = new Map<string, number>();
  /** Players currently drawn in a tall man's hands (their avatar is posed by him) */
  private readonly heldPrey = new Set<string>();
  private readonly preyPos = new THREE.Vector3();
  private particles: ParticleSystem;
  private avatars = new Map<string, AvatarMesh>();
  private localPlayerId: string | null = null;
  private highQuality = true;
  private detachCamera: (() => void) | null = null;
  private map: MapDefinition | null = null;
  private mode: GameMode = 'race_survival';
  private readonly strikeMarkers = new Map<string, StrikeMarker>();
  private readonly markerRoot = new THREE.Group();
  private landingRing!: THREE.Mesh;
  private landingMat!: THREE.MeshBasicMaterial;
  private readonly tmpDir = new THREE.Vector3();
  /** Shots in flight, muzzle flashes, casings, sparks (pooled) */
  private fx!: ProjectileFx;
  private readonly glows: GlowFx[] = [];
  private glowTex: THREE.CanvasTexture | null = null;
  private serpentRippleTimer = 0;
  public readonly isTouch = isTouchDevice();
  /** Runs right after each frame is drawn, while the framebuffer can still be read. */
  public onAfterRender: ((renderer: THREE.WebGLRenderer) => void) | null = null;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.applyQuality(true);

    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    TextureFactory.setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.cameraController = new CameraController(
      container.clientWidth / Math.max(1, container.clientHeight)
    );
    this.scene.add(this.cameraController.camera);
    this.viewModel.position.set(0.26, -0.27, -0.52);
    this.cameraController.camera.add(this.viewModel);

    this.particles = new ParticleSystem();
    this.fx = new ProjectileFx(this.scene, this.particles, (x, z, s) => this.world?.water.addSplashRipple(x, z, s));
    this.scene.add(this.particles.mesh);

    this.scene.add(this.markerRoot);
    this.landingMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    const landingGeo = new THREE.RingGeometry(0.22, 0.34, 32);
    landingGeo.rotateX(-Math.PI / 2);
    this.landingRing = new THREE.Mesh(landingGeo, this.landingMat);
    this.landingRing.renderOrder = 5;
    this.landingRing.visible = false;
    this.scene.add(this.landingRing);

    window.addEventListener('resize', this.handleResize);
  }

  public applyQuality(high: boolean): void {
    this.highQuality = high;
    setAvatarLite(!high); // players built from now on (next match) use the cheaper clay
    // 2x DPR quadruples full-screen water shading on hi-dpi desktops for little visible gain
    const maxDpr = high ? 1.5 : 1.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  }

  public attachCameraControls(onModeChanged?: (mode: CameraViewMode) => void): void {
    this.detachCamera?.();
    this.detachCamera = this.cameraController.attach(this.renderer.domElement, onModeChanged);
  }

  /** True while a pointer-lock request is in flight (a second request meanwhile would be rejected). */
  private lockPending = false;

  /**
   * Grab the mouse for camera panning. Must run inside a user click (browsers refuse it otherwise, and for
   * about a second after the player pressed Esc); when it is refused the HUD keeps its lock prompt and the
   * next click on the game view tries again (see main.ts).
   */
  public requestPointerLock(): void {
    if (this.isTouch) return;
    const el = this.renderer.domElement;
    if (document.pointerLockElement === el || this.lockPending || !el.requestPointerLock) return;
    this.lockPending = true;
    const settle = () => {
      this.lockPending = false;
      document.removeEventListener('pointerlockchange', settle);
      document.removeEventListener('pointerlockerror', settle);
    };
    document.addEventListener('pointerlockchange', settle);
    document.addEventListener('pointerlockerror', settle);
    try {
      // Newer browsers return a Promise that rejects if the lock isn't allowed right now
      const result = el.requestPointerLock() as unknown as Promise<void> | undefined;
      result?.then?.(settle, settle);
    } catch {
      settle();
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  public loadMatchScene(
    map: MapDefinition,
    mode: GameMode,
    players: PlayerState[],
    monsters: MonsterState[],
    localPlayerId: string | null
  ): void {
    this.clearMatchScene();
    this.localPlayerId = localPlayerId;
    this.map = map;
    this.mode = mode;

    this.world = new WorldRenderer(this.scene, this.renderer, map, mode, this.highQuality);
    this.cameraController.ceilingY = map.ceilingY ?? Infinity;
    SoundEngine.setAmbience(map.theme ?? 'tropical');
    // Nothing past the fog is visible: clip the camera there (big win on huge square maps)
    const cam = this.cameraController.camera;
    cam.far = this.world.viewDistance;
    cam.updateProjectionMatrix();
    this.monsters = new MonsterSystem(monsters);
    this.scene.add(this.monsters.root);
    this.objectives = new ObjectiveRenderer({ map, mode, elapsed: 0, bossSince: null });
    this.scene.add(this.objectives.root);

    for (const p of players) {
      const isLocal = p.id === localPlayerId;
      const avatar = new AvatarMesh(p.name, p.color, isLocal, p.id);
      if (isLocal) {
        avatar.setFirstPersonLocal(this.cameraController.viewMode === 'first');
      }
      this.scene.add(avatar.group);
      this.avatars.set(p.id, avatar);
    }

    this.cameraController.yaw = 0;
    this.cameraController.pitch = -0.18;
  }

  public clearMatchScene(): void {
    if (this.world) {
      this.scene.remove(this.world.root);
      this.world.dispose();
      this.world = null;
    }
    if (this.monsters) {
      this.scene.remove(this.monsters.root);
      this.monsters.dispose();
      this.monsters = null;
    }
    if (this.objectives) {
      this.scene.remove(this.objectives.root);
      this.objectives.dispose();
      this.objectives = null;
    }
    this.setGhost(null);
    this.wadeTimers.clear();
    this.heldPrey.clear();
    for (const avatar of this.avatars.values()) {
      this.scene.remove(avatar.group);
      avatar.dispose();
    }
    this.avatars.clear();
    for (const mk of this.strikeMarkers.values()) {
      this.markerRoot.remove(mk.group);
      mk.ring.geometry.dispose();
      mk.fill.geometry.dispose();
      mk.ringMat.dispose();
      mk.fillMat.dispose();
    }
    this.strikeMarkers.clear();
    this.fx.clear();
    for (const g of this.glows) {
      this.scene.remove(g.sprite);
      (g.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.glows.length = 0;
    this.landingRing.visible = false;
  }

  public updateScene(
    players: PlayerState[],
    slabs: SlabRuntimeState[],
    monsters: MonsterState[],
    startShoreSubmerged: boolean,
    events: SimEvent[],
    dt: number,
    simElapsed = 0,
    bossSince: number | null = null
  ): void {
    let maxCheckpoint = 0;
    let localPlayer: PlayerState | undefined;

    for (const p of players) {
      if (p.checkpointIndex > maxCheckpoint) maxCheckpoint = p.checkpointIndex;
      if (p.id === this.localPlayerId) localPlayer = p;

      let avatar = this.avatars.get(p.id);
      if (!avatar) {
        avatar = new AvatarMesh(p.name, p.color, p.id === this.localPlayerId, p.id);
        this.scene.add(avatar.group);
        this.avatars.set(p.id, avatar);
      }
      if (p.id === this.localPlayerId) {
        avatar.setFirstPersonLocal(this.cameraController.viewMode === 'first');
      }
      avatar.setWeapon(p.weapon);
      avatar.updateFromState(p, dt, p.id === this.localPlayerId);
    }

    if (this.world) {
      this.world.water.update(dt);
      this.world.syncSlabs(slabs, startShoreSubmerged, maxCheckpoint, dt, simElapsed);
    }

    if (this.monsters) {
      this.monsters.sync(monsters, dt, this.cameraController.camera.position);
      this.placeTallManPrey(monsters, players);
    }

    this.lastMonsters = monsters;
    this.objectives?.update(dt, simElapsed, bossSince, localPlayer, players, this.cameraController.camera.position);
    this.updateTallManWake(monsters, dt);
    this.syncStrikeMarkers(monsters);
    this.updateSerpentWake(monsters, dt);
    this.updateHarpoons(dt);
    this.updateLandingIndicator(localPlayer, slabs, startShoreSubmerged);

    this.processVisualEvents(events);
    this.particles.update(dt);

    if (players.length > 0) {
      this.cameraController.update(localPlayer, players, dt);
      this.updateViewModel(localPlayer, dt);
    }

    if (this.world) {
      const cam = this.cameraController.camera;
      cam.getWorldDirection(this.tmpDir);
      this.world.followFocus(cam.position.x + this.tmpDir.x * 9, cam.position.z + this.tmpDir.z * 9, 20);
      this.world.updateCamera(cam);
    }

    this.renderFrame();
  }

  /**
   * Where the crosshair (centre of the screen) points: the first creature the camera ray passes
   * through (same body shapes the simulation hits), else the spot on the water, else the sky.
   */
  public aimPoint(): [number, number, number] {
    const cam = this.cameraController.camera;
    cam.getWorldPosition(this.aimO);
    cam.getWorldDirection(this.aimD);
    const o: [number, number, number] = [this.aimO.x, this.aimO.y, this.aimO.z];
    const d: [number, number, number] = [this.aimD.x, this.aimD.y, this.aimD.z];
    let bestT = Infinity;
    for (const m of this.lastMonsters) {
      if (!isHuntable(m)) continue;
      const s = creatureHitShape(m);
      const hit = rayToShape(o, d, 220, s);
      if (hit.dist <= s.r && hit.t < bestT) bestT = hit.t;
    }
    if (!Number.isFinite(bestT) && d[1] < -0.01) {
      const tw = -o[1] / d[1];
      if (tw > 0 && tw < 260) bestT = tw;
    }
    if (!Number.isFinite(bestT)) bestT = 120;
    return [o[0] + d[0] * bestT, o[1] + d[1] * bestT, o[2] + d[2] * bestT];
  }

  private updateViewModel(local: PlayerState | undefined, dt: number): void {
    const show = !!local && local.status === 'alive' && this.cameraController.viewMode === 'first';
    this.viewModel.visible = show;
    if (!local) return;
    const id = weaponOf(local.weapon).id;
    if (id !== this.viewWeaponId) {
      this.viewModel.clear();
      const model = makeWeaponModel(id);
      model.scale.setScalar(0.75);
      model.traverse((o) => {
        // drawn after the world, no shadow of its own
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = false;
          mesh.renderOrder = 10;
        }
      });
      this.viewModel.add(model);
      this.viewWeaponId = id;
    }
    this.viewKick = Math.max(0, this.viewKick - dt * 7);
    const sway = Math.sin(performance.now() * 0.004) * 0.006;
    this.viewModel.position.set(0.26, -0.27 + sway, -0.52 + this.viewKick * 0.12);
    this.viewModel.rotation.set(this.viewKick * 0.35, 0, 0);
  }

  /** Show a ghost replaying `frames` ([x, y, z, yaw] at GHOST_HZ), or remove it with null */
  public setGhost(frames: number[] | null, template?: PlayerState): void {
    if (this.ghost) {
      this.scene.remove(this.ghost.avatar.group);
      this.ghost.avatar.dispose();
      this.ghost = null;
    }
    if (!frames || frames.length < 8 || !template) return;
    const avatar = new AvatarMesh('Your best', '#ffffff', false, 'ghost');
    avatar.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const ghosted = mats.map((m) => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = 0.32;
        c.depthWrite = false;
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? ghosted : ghosted[0];
    });
    this.scene.add(avatar.group);
    this.ghost = { avatar, frames, state: { ...template, id: 'ghost', name: 'Your best', isBot: true } };
  }

  /** Move the ghost to where your best run was at this point in the match */
  public updateGhost(elapsed: number, dt: number): void {
    const g = this.ghost;
    if (!g) return;
    const n = g.frames.length / 4;
    const f = Math.min(n - 1, Math.max(0, elapsed * GHOST_HZ));
    const i = Math.floor(f);
    const j = Math.min(n - 1, i + 1);
    const k = f - i;
    const at = (o: number) => g.frames[i * 4 + o] + (g.frames[j * 4 + o] - g.frames[i * 4 + o]) * k;
    const s = g.state;
    const px = s.x;
    const pz = s.z;
    const py = s.y;
    s.x = at(0);
    s.y = at(1);
    s.z = at(2);
    s.yaw = g.frames[i * 4 + 3];
    s.vx = dt > 0 ? (s.x - px) / dt : 0;
    s.vz = dt > 0 ? (s.z - pz) / dt : 0;
    s.vy = dt > 0 ? (s.y - py) / dt : 0;
    s.grounded = Math.abs(s.vy) < 0.5;
    s.status = 'alive';
    g.avatar.group.visible = i < n - 1;
    g.avatar.updateFromState(s, dt, false);
  }

  public renderIdleBackdrop(dt: number): void {
    if (this.world) {
      this.world.water.update(dt);
      const t = performance.now() * 0.00025;
      this.cameraController.camera.position.set(Math.sin(t) * 14, 7.5, 16 + Math.cos(t) * 6);
      this.cameraController.camera.lookAt(0, 0.5, 30);
      this.world.followFocus(0, 26, 34);
      this.world.updateCamera(this.cameraController.camera);
    }
    this.particles.update(dt);
    this.renderFrame();
  }

  /** Draws each caught player in their tall man's hands, then in his mouth, then gone. */
  private placeTallManPrey(monsters: MonsterState[], players: PlayerState[]): void {
    const held = new Set<string>();
    for (const m of monsters) {
      if ((m.kind !== 'tallman' && m.kind !== 'grinner') || !m.targetPlayerId) continue;
      if (m.mode !== 'grabbing' && m.mode !== 'devouring') continue;
      const avatar = this.avatars.get(m.targetPlayerId);
      const tm = this.monsters?.getTallMan(m.id);
      if (!avatar || !tm) continue;
      held.add(m.targetPlayerId);
      const place = tm.placePrey(m, avatar.group.position, this.preyPos);
      avatar.group.position.copy(this.preyPos);
      avatar.group.scale.setScalar(Math.max(0.0001, place.scale));
      if (place.bite) {
        const isLocal = m.targetPlayerId === this.localPlayerId;
        const mouth = tm.mouthPosition(this.preyPos);
        SoundEngine.playMonsterChomp();
        SoundEngine.playBite();
        this.particles.emitSplash(mouth.x, mouth.y, mouth.z, 30, 0.9);
        if (isLocal) {
          this.cameraController.triggerShake(0.9);
          vibrate([120, 40, 220]);
        }
      }
    }
    // Swallowed players stay hidden until they are back in play (respawn), then return to normal size
    for (const id of this.heldPrey) {
      if (held.has(id)) continue;
      const p = players.find((pl) => pl.id === id);
      if (p && p.status === 'catching') {
        held.add(id);
        continue;
      }
      this.avatars.get(id)?.group.scale.setScalar(1);
    }
    this.heldPrey.clear();
    for (const id of held) this.heldPrey.add(id);
  }

  /** Ripples and spray around the tall men's legs as they wade (more when they run). */
  private updateTallManWake(monsters: MonsterState[], dt: number): void {
    if (!this.world) return;
    for (const m of monsters) {
      if (m.kind === 'grinner') {
        this.updateGrinnerWake(m, dt);
        continue;
      }
      if (m.kind !== 'tallman') continue;
      const moving = m.patrolSpeed > 0.25;
      let t = (this.wadeTimers.get(m.id) ?? 0) - dt;
      if (t <= 0) {
        t = moving ? Math.max(0.12, 0.55 - m.patrolSpeed * 0.06) : 1.4;
        // Alternate legs, roughly shoulder width apart
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = m.x + Math.cos(m.yaw) * side * 1.1;
        const z = m.z - Math.sin(m.yaw) * side * 1.1;
        this.world.water.addSplashRipple(x, z, moving ? 0.6 + m.patrolSpeed * 0.08 : 0.35);
        if (m.patrolSpeed > 3) this.particles.emitSplash(x, 0, z, 8, 0.8);
      }
      this.wadeTimers.set(m.id, t);
    }
  }

  /** Grinners: rings round the neck while it squats and waddles, churning water round its legs when it stands and runs. */
  private updateGrinnerWake(m: MonsterState, dt: number): void {
    if (!this.world) return;
    const standing = (m.rise ?? 0) > 0.5;
    const moving = m.patrolSpeed > 0.6;
    let t = (this.wadeTimers.get(m.id) ?? 0) - dt;
    if (t <= 0) {
      t = standing ? (moving ? Math.max(0.1, 0.5 - m.patrolSpeed * 0.01) : 1.2) : moving ? 0.5 : 1.6;
      // Standing: alternate legs; squatting: around the neck
      const side = Math.random() < 0.5 ? -1 : 1;
      const off = standing ? 1.1 : 0;
      const x = m.x + Math.cos(m.yaw) * side * off;
      const z = m.z - Math.sin(m.yaw) * side * off;
      this.world.water.addSplashRipple(x, z, standing ? 0.6 + m.patrolSpeed * 0.03 : moving ? 0.55 : 0.35);
      if (standing && m.patrolSpeed > 3) this.particles.emitSplash(x, 0, z, 10, 1.0);
    }
    this.wadeTimers.set(m.id, t);
  }

  /** Water churning around the serpent while it hauls itself out or slides back under. */
  private updateSerpentWake(monsters: MonsterState[], dt: number): void {
    const s = monsters.find((m) => m.kind === 'serpent');
    if (!s || !this.world) return;
    const breaching = s.mode === 'rising' || s.mode === 'sinking' || s.mode === 'striking' || s.mode === 'devouring';
    const watching = s.mode === 'watching';
    if (!breaching && !watching) return;
    this.serpentRippleTimer -= dt;
    if (this.serpentRippleTimer > 0) return;
    this.serpentRippleTimer = breaching ? 0.18 : 0.7;
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 2.2;
    const x = s.x + Math.cos(a) * r;
    const z = s.z + Math.sin(a) * r;
    this.world.water.addSplashRipple(x, z, breaching ? 0.9 : 0.4);
    if (breaching && s.y > -3.5) this.particles.emitSplash(x, 0, z, 10, 0.9);
  }

  private updateHarpoons(dt: number): void {
    this.fx.update(dt);
    for (let i = this.glows.length - 1; i >= 0; i--) {
      const g = this.glows[i];
      g.t += dt;
      const k = g.t / g.life;
      const mat = g.sprite.material as THREE.SpriteMaterial;
      mat.opacity = g.bob ? 0.65 + Math.sin(g.t * 6) * 0.25 : Math.max(0, 1 - k);
      if (g.bob) g.sprite.position.y = 0.35 + Math.sin(g.t * 3) * 0.12;
      if (k >= 1) {
        this.scene.remove(g.sprite);
        mat.dispose();
        this.glows.splice(i, 1);
      }
    }
  }

  private addGlow(x: number, y: number, z: number, color: string, size: number, life: number, bob: boolean): void {
    if (!this.glowTex) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      this.glowTex = new THREE.CanvasTexture(c);
    }
    const mat = new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    this.scene.add(sprite);
    this.glows.push({ sprite, t: 0, life, bob });
  }

  /** Pulsing red danger zones under telegraphed monster strikes. */
  private syncStrikeMarkers(monsters: MonsterState[]): void {
    const now = performance.now() * 0.001;
    for (const m of monsters) {
      let mk = this.strikeMarkers.get(m.id);
      const active = m.mode === 'stalking' || m.mode === 'lunging';
      if (!active) {
        if (mk) mk.group.visible = false;
        continue;
      }
      if (!mk) {
        const ringMat = new THREE.MeshBasicMaterial({
          color: '#ff3b30',
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
          fog: false,
        });
        const fillMat = new THREE.MeshBasicMaterial({
          color: '#ff6b4a',
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
          fog: false,
        });
        const ringGeo = new THREE.RingGeometry(STRIKE_MARKER_RADIUS * 0.9, STRIKE_MARKER_RADIUS, 48);
        ringGeo.rotateX(-Math.PI / 2);
        const fillGeo = new THREE.CircleGeometry(STRIKE_MARKER_RADIUS * 0.9, 40);
        fillGeo.rotateX(-Math.PI / 2);
        const ring = new THREE.Mesh(ringGeo, ringMat);
        const fill = new THREE.Mesh(fillGeo, fillMat);
        ring.renderOrder = 6;
        fill.renderOrder = 6;
        const group = new THREE.Group();
        group.add(ring, fill);
        this.markerRoot.add(group);
        mk = { group, ring, fill, ringMat, fillMat };
        this.strikeMarkers.set(m.id, mk);
      }
      mk.group.visible = true;
      mk.group.position.set(m.strikeX, m.strikeY + 0.04, m.strikeZ);
      if (m.mode === 'stalking') {
        const progress = 1 - Math.max(0, m.actionTimer) / Math.max(0.01, m.strikeWindup);
        const locked = m.actionTimer < 0.5;
        mk.fill.scale.setScalar(0.05 + progress * 0.95);
        const pulse = 0.5 + 0.5 * Math.sin(now * (locked ? 30 : 12));
        mk.ringMat.opacity = 0.55 + pulse * 0.45;
        mk.fillMat.opacity = 0.22 + progress * 0.3;
        mk.ringMat.color.set(locked ? '#ff1f1f' : '#ff8a3d');
        mk.group.scale.setScalar(1 + (1 - progress) * 0.12);
      } else {
        mk.fill.scale.setScalar(1);
        mk.ringMat.opacity *= 0.85;
        mk.fillMat.opacity *= 0.85;
      }
    }
  }

  /** Blob marker under the local player while airborne: white over ground, red over water. */
  private updateLandingIndicator(
    local: PlayerState | undefined,
    slabs: SlabRuntimeState[],
    startShoreSubmerged: boolean
  ): void {
    const map = this.map;
    if (!map || !local || local.status !== 'alive' || local.grounded) {
      this.landingRing.visible = false;
      return;
    }
    let surfaceY = -Infinity;
    if (!startShoreSubmerged && local.z >= -map.startShoreDepth && local.z <= 2.2) {
      surfaceY = map.shoreHeight;
    }
    if (this.mode !== 'last_survivor' && local.z >= map.courseLength - 2.2) {
      surfaceY = Math.max(surfaceY, map.shoreHeight);
    }
    for (let i = 0; i < slabs.length; i++) {
      const rt = slabs[i];
      const def = map.slabs[i];
      if (!def || rt.sinkPhase === 'sunk' || rt.y <= 0.08) continue;
      if (Math.abs(local.x - rt.x) <= def.width * 0.5 + 0.1 && Math.abs(local.z - rt.z) <= def.depth * 0.5 + 0.1) {
        if (rt.y <= local.y + 0.2) surfaceY = Math.max(surfaceY, rt.y);
      }
    }
    const overWater = surfaceY === -Infinity;
    const y = overWater ? 0.03 : surfaceY + 0.03;
    const height = Math.max(0, local.y - y);
    this.landingRing.visible = true;
    this.landingRing.position.set(local.x, y, local.z);
    this.landingRing.scale.setScalar(1 + Math.min(2.2, height * 0.9));
    this.landingMat.color.set(overWater ? '#ff4d4d' : '#ffffff');
    this.landingMat.opacity = overWater ? 0.85 : 0.6;
  }

  private renderFrame(): void {
    this.renderer.render(this.scene, this.cameraController.camera);
    this.onAfterRender?.(this.renderer);
  }

  private processVisualEvents(events: SimEvent[]): void {
    const shotsThisFrame = new Set<string>();
    for (let ev of events) {
      const isLocal = ev.playerId === this.localPlayerId || ev.targetId === this.localPlayerId;
      switch (ev.type) {
        case 'jump':
          if (isLocal) SoundEngine.playJump();
          this.particles.emitDust(ev.x, ev.y, ev.z, 6);
          break;
        case 'land':
          if (isLocal) SoundEngine.playLand();
          this.particles.emitDust(ev.x, ev.y, ev.z, 7);
          break;
        case 'water_catch':
          SoundEngine.playSplash();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.35);
          this.particles.emitSplash(ev.x, 0, ev.z, 34, 1.25);
          if (isLocal) {
            this.cameraController.triggerShake(0.32);
            vibrate([60, 40, 140]);
          }
          break;
        case 'monster_warn':
          this.world?.water.addSplashRipple(ev.x, ev.z, 0.55);
          if (ev.playerId === this.localPlayerId) {
            SoundEngine.playGrowl();
            vibrate(25);
          }
          break;
        case 'monster_strike': {
          const cam = this.cameraController.camera.position;
          if (Math.hypot(cam.x - ev.x, cam.z - ev.z) < 22) SoundEngine.playStrike();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.5);
          this.particles.emitSplash(ev.x, Math.max(0, ev.y - 0.2), ev.z, 40, 1.4);
          break;
        }
        case 'monster_hit':
          if (ev.targetId === this.localPlayerId) {
            this.cameraController.triggerShake(0.5);
            vibrate([90, 30, 60]);
          }
          break;
        case 'chomp':
          SoundEngine.playMonsterChomp();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.1);
          this.particles.emitSplash(ev.x, 0.1, ev.z, 22, 1.0);
          if (isLocal) this.cameraController.triggerShake(0.48);
          break;
        case 'monster_bite':
          SoundEngine.playBite();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.2);
          this.particles.emitSplash(ev.x, 0, ev.z, 30, 1.2);
          if (ev.tx !== undefined) this.particles.emitDust(ev.tx, ev.ty ?? 0, ev.tz ?? 0, 10);
          if (isLocal) {
            this.cameraController.triggerShake(0.45);
            vibrate([70, 40, 90]);
          }
          break;
        case 'harpoon': {
          const mine = ev.playerId === this.localPlayerId;
          const weapon = ev.weapon ?? 'harpoon';
          // one sound / flash / kick per trigger pull (a burst or a cone sends several shot events)
          const first = !shotsThisFrame.has(ev.playerId ?? '');
          shotsThisFrame.add(ev.playerId ?? '');
          if (first) {
            if (weapon === 'shotgun' || weapon === 'assault') SoundEngine.playStrike();
            else if (weapon === 'flare') SoundEngine.playVentWarn();
            else SoundEngine.playHarpoon();
          }
          const shooter = ev.playerId ? this.avatars.get(ev.playerId) : undefined;
          const firstPerson = mine && this.cameraController.viewMode === 'first';
          let fromMuzzle = false;
          if (firstPerson && this.viewModel.visible) {
            const m = this.viewModel.getObjectByName('muzzle');
            if (m) {
              m.getWorldPosition(this.tmpMuzzle);
              fromMuzzle = true;
            }
            if (first) this.viewKick = 1;
          } else if (shooter) {
            fromMuzzle = shooter.muzzleWorld(this.tmpMuzzle);
            if (first) shooter.fireKick();
          }
          if (fromMuzzle) {
            ev = { ...ev, x: this.tmpMuzzle.x, y: this.tmpMuzzle.y, z: this.tmpMuzzle.z };
            if (first) {
              const big = weapon === 'shotgun' || weapon === 'flare';
              this.fx.muzzleFlash(this.tmpMuzzle, weapon, firstPerson ? 0.5 : big ? 1.5 : 1.0);
              const yaw = firstPerson ? this.cameraController.yaw : shooter?.group.rotation.y ?? 0;
              this.fx.eject(this.tmpMuzzle, yaw, weapon, this.cameraController.camera.position);
            }
          }
          if (mine && first) {
            if (weapon === 'shotgun' || weapon === 'assault') this.cameraController.triggerShake(weapon === 'shotgun' ? 0.16 : 0.08);
            this.onLocalShot?.(!!ev.monsterId);
          }
          this.fx.fire(ev);
          break;
        }
        case 'bait':
          this.addGlow(ev.x, 0.35, ev.z, '#ff9a3c', 2.4, ev.dir ?? 6, true);
          break;
        case 'takedown':
          SoundEngine.playVictory();
          this.particles.emitSplash(ev.x, 0, ev.z, 60, 2.2);
          this.world?.water.addSplashRipple(ev.x, ev.z, 3);
          if (isLocal) this.cameraController.triggerShake(0.4);
          break;
        case 'creature':
          this.particles.emitSplash(ev.x, 0, ev.z, 14, 0.8);
          break;
        case 'close_call':
          if (isLocal) {
            SoundEngine.playUiSelect();
            this.cameraController.triggerShake(0.18);
          }
          this.particles.emitDust(ev.x, ev.y + 0.5, ev.z, 10);
          break;
        case 'combo':
          if (isLocal) SoundEngine.playCheckpoint();
          break;
        case 'reload':
          if (isLocal) SoundEngine.playPowerDown();
          break;
        case 'weapon_switch':
          if (isLocal) SoundEngine.playUiClick();
          break;
        case 'beast_rise':
          SoundEngine.playSerpentRise(1.3);
          this.particles.emitSplash(ev.x, 0, ev.z, 80, 2.6);
          this.world?.water.addSplashRipple(ev.x, ev.z, 4);
          break;
        case 'beast_down':
          SoundEngine.playVictory();
          this.particles.emitSplash(ev.x, 0, ev.z, 90, 2.8);
          break;
        case 'boss_hit':
          if (isLocal) SoundEngine.playStrike();
          break;
        case 'boss_repelled':
          SoundEngine.playSerpentKill();
          SoundEngine.playVictory();
          this.cameraController.triggerShake(0.6);
          break;
        case 'serpent_rise': {
          const cam = this.cameraController.camera.position;
          const d = Math.hypot(cam.x - ev.x, cam.z - ev.z);
          if (d < 45) SoundEngine.playSerpentRise(Math.max(0.35, 1 - d / 45));
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.6);
          if (ev.playerId === this.localPlayerId) {
            this.cameraController.triggerShake(0.12);
            vibrate([20, 60, 20]);
          }
          break;
        }
        case 'serpent_sink':
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.2);
          break;
        case 'serpent_strike': {
          SoundEngine.playSerpentStrike();
          this.world?.water.addSplashRipple(ev.tx ?? ev.x, ev.tz ?? ev.z, 2.2);
          this.particles.emitSplash(ev.tx ?? ev.x, 0, ev.tz ?? ev.z, 60, 2.2);
          this.particles.emitSplash(ev.x, Math.max(0, ev.y), ev.z, 40, 1.6);
          const cam = this.cameraController.camera.position;
          if (isLocal) {
            this.cameraController.triggerShake(0.9);
            vibrate([200, 60, 300]);
          } else if (Math.hypot(cam.x - ev.x, cam.z - ev.z) < 30) {
            this.cameraController.triggerShake(0.35);
          }
          break;
        }
        case 'swim_start':
          SoundEngine.playSplash();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.0);
          this.particles.emitSplash(ev.x, 0, ev.z, 24, 1.0);
          if (isLocal) this.cameraController.triggerShake(0.18);
          break;
        case 'tallman_hunt': {
          const cam = this.cameraController.camera.position;
          const d = Math.hypot(cam.x - ev.x, cam.z - ev.z);
          if (isLocal || d < 60) SoundEngine.playSerpentRise(isLocal ? 1 : Math.max(0.3, 1 - d / 60));
          if (isLocal) vibrate([30, 50, 30]);
          break;
        }
        case 'tallman_grab': {
          SoundEngine.playSerpentStrike();
          this.world?.water.addSplashRipple(ev.x, ev.z, 2.0);
          this.particles.emitSplash(ev.x, 0, ev.z, 50, 1.8);
          const cam = this.cameraController.camera.position;
          if (isLocal) {
            this.cameraController.triggerShake(0.8);
            vibrate([200, 60, 300]);
          } else if (Math.hypot(cam.x - ev.x, cam.z - ev.z) < 30) {
            this.cameraController.triggerShake(0.3);
          }
          break;
        }
        case 'tallman_kill':
          SoundEngine.playSerpentKill();
          if (isLocal) this.cameraController.triggerShake(0.6);
          break;
        case 'grinner_hunt': {
          // It stands up out of the water: a burst of spray where the face was
          SoundEngine.playSplash();
          this.world?.water.addSplashRipple(ev.x, ev.z, 2.4);
          this.particles.emitSplash(ev.x, 0, ev.z, 60, 2.0);
          const cam = this.cameraController.camera.position;
          const d = Math.hypot(cam.x - ev.x, cam.z - ev.z);
          if (isLocal || d < 60) SoundEngine.playSerpentRise(isLocal ? 1 : Math.max(0.3, 1 - d / 60));
          if (isLocal) {
            this.cameraController.triggerShake(0.25);
            vibrate([40, 30, 40, 30, 40]);
          }
          break;
        }
        case 'grinner_grab': {
          SoundEngine.playSerpentStrike();
          this.world?.water.addSplashRipple(ev.x, ev.z, 2.0);
          this.particles.emitSplash(ev.x, 0, ev.z, 50, 1.8);
          if (isLocal) {
            this.cameraController.triggerShake(0.8);
            vibrate([200, 60, 300]);
          }
          break;
        }
        case 'grinner_kill':
          SoundEngine.playSerpentKill();
          if (isLocal) this.cameraController.triggerShake(0.6);
          break;
        case 'serpent_kill':
          SoundEngine.playSerpentKill();
          this.particles.emitSplash(ev.x, Math.max(0, ev.y), ev.z, 50, 1.8);
          this.world?.water.addSplashRipple(ev.x, ev.z, 2.0);
          if (isLocal) this.cameraController.triggerShake(0.7);
          break;
        case 'shove':
          SoundEngine.playShove();
          if (isLocal) this.cameraController.triggerShake(0.22);
          break;
        case 'checkpoint':
          if (isLocal) SoundEngine.playCheckpoint();
          break;
        case 'relic':
          if (isLocal) SoundEngine.playCheckpoint();
          this.particles.emitDust(ev.x, ev.y, ev.z, 14);
          break;
        case 'gate_open':
          if (isLocal) SoundEngine.playUiSelect();
          break;
        case 'boss_rise':
          SoundEngine.playSerpentRise(1.6);
          SoundEngine.playThunder();
          this.cameraController.triggerShake(0.5);
          break;
        case 'boss_catch':
          if (isLocal) SoundEngine.playSerpentKill();
          this.particles.emitSplash(ev.x, 0, ev.z, 40, 1.6);
          break;
        case 'tide_warn':
          SoundEngine.playGust();
          break;
        case 'tide':
          SoundEngine.playThunder();
          break;
        case 'tide_hit':
          if (isLocal) {
            SoundEngine.playSplash();
            this.cameraController.triggerShake(0.35);
          }
          this.particles.emitSplash(ev.x, Math.max(0, ev.y), ev.z, 20, 1.2);
          break;
        case 'whirl_drown':
          SoundEngine.playSplash();
          this.particles.emitSplash(ev.x, 0, ev.z, 30, 1.3);
          break;
        case 'bounty':
          if (isLocal) SoundEngine.playUiSelect();
          break;
        case 'finish':
          if (isLocal) SoundEngine.playVictory();
          break;
        case 'vent_erupt': {
          if (ev.playerId) {
            if (isLocal) {
              this.cameraController.triggerShake(0.45);
              vibrate([40, 30, 80]);
            }
            break;
          }
          const cam = this.cameraController.camera.position;
          if (Math.hypot(cam.x - ev.x, cam.z - ev.z) < 26) SoundEngine.playVent();
          this.particles.emitSplash(ev.x, ev.y + 0.1, ev.z, 36, 1.6);
          this.particles.emitDust(ev.x, ev.y + 0.2, ev.z, 14);
          break;
        }
        case 'vent_warn': {
          const cam = this.cameraController.camera.position;
          if (Math.hypot(cam.x - ev.x, cam.z - ev.z) < 14) SoundEngine.playVentWarn();
          this.particles.emitDust(ev.x, ev.y + 0.1, ev.z, 6);
          break;
        }
        case 'gust_warn':
          SoundEngine.playGust();
          break;
        case 'gust':
          this.cameraController.triggerShake(0.12);
          break;
        case 'slab_sink':
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.0);
          this.particles.emitSplash(ev.x, 0, ev.z, 16, 0.85);
          break;
      }
    }
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.cameraController.resize(w / h);
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.detachCamera?.();
    this.clearMatchScene();
    this.particles.dispose();
    this.renderer.dispose();
  }
}
