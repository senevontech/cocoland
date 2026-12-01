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
import { AvatarMesh } from '../engine/AvatarMesh';
import { CameraController, type CameraViewMode } from '../engine/CameraController';
import { MonsterSystem } from '../engine/MonsterSystem';
import { ParticleSystem } from '../engine/ParticleSystem';
import { TextureFactory } from '../engine/TextureFactory';
import { WorldRenderer } from '../engine/WorldRenderer';

export class GameEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene = new THREE.Scene();
  public readonly cameraController: CameraController;

  private world: WorldRenderer | null = null;
  private monsters: MonsterSystem | null = null;
  private particles: ParticleSystem;
  private avatars = new Map<string, AvatarMesh>();
  private localPlayerId: string | null = null;
  private highQuality = true;
  private detachCamera: (() => void) | null = null;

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

    this.particles = new ParticleSystem();
    this.scene.add(this.particles.mesh);

    window.addEventListener('resize', this.handleResize);
  }

  public applyQuality(high: boolean): void {
    this.highQuality = high;
    const maxDpr = high ? 2 : 1.25;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  }

  public attachCameraControls(onModeChanged?: (mode: CameraViewMode) => void): void {
    this.detachCamera?.();
    this.detachCamera = this.cameraController.attach(this.renderer.domElement, onModeChanged);
  }

  public requestPointerLock(): void {
    this.renderer.domElement.requestPointerLock?.();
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

    this.world = new WorldRenderer(this.scene, this.renderer, map, mode, this.highQuality);
    this.monsters = new MonsterSystem(monsters);
    this.scene.add(this.monsters.root);

    for (const p of players) {
      const isLocal = p.id === localPlayerId;
      const avatar = new AvatarMesh(p.name, p.color, isLocal);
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
      this.monsters = null;
    }
    for (const avatar of this.avatars.values()) {
      this.scene.remove(avatar.group);
    }
    this.avatars.clear();
  }

  public updateScene(
    players: PlayerState[],
    slabs: SlabRuntimeState[],
    monsters: MonsterState[],
    startShoreSubmerged: boolean,
    events: SimEvent[],
    dt: number
  ): void {
    let maxCheckpoint = 0;
    let localPlayer: PlayerState | undefined;

    for (const p of players) {
      if (p.checkpointIndex > maxCheckpoint) maxCheckpoint = p.checkpointIndex;
      if (p.id === this.localPlayerId) localPlayer = p;

      let avatar = this.avatars.get(p.id);
      if (!avatar) {
        avatar = new AvatarMesh(p.name, p.color, p.id === this.localPlayerId);
        this.scene.add(avatar.group);
        this.avatars.set(p.id, avatar);
      }
      if (p.id === this.localPlayerId) {
        avatar.setFirstPersonLocal(this.cameraController.viewMode === 'first');
      }
      avatar.updateFromState(p, dt, p.id === this.localPlayerId);
    }

    if (this.world) {
      this.world.water.update(dt);
      this.world.syncSlabs(slabs, startShoreSubmerged, maxCheckpoint, dt);
    }

    if (this.monsters) {
      this.monsters.sync(monsters, dt);
    }

    this.processVisualEvents(events);
    this.particles.update(dt);

    if (players.length > 0) {
      this.cameraController.update(localPlayer, players, dt);
    }

    this.renderFrame();
  }

  public renderIdleBackdrop(dt: number): void {
    if (this.world) {
      this.world.water.update(dt);
      const t = performance.now() * 0.00025;
      this.cameraController.camera.position.set(Math.sin(t) * 14, 7.5, 16 + Math.cos(t) * 6);
      this.cameraController.camera.lookAt(0, 0.5, 30);
    }
    this.particles.update(dt);
    this.renderFrame();
  }

  private renderFrame(): void {
    this.renderer.render(this.scene, this.cameraController.camera);
  }

  private processVisualEvents(events: SimEvent[]): void {
    for (const ev of events) {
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
          if (isLocal) this.cameraController.triggerShake(0.32);
          break;
        case 'chomp':
          SoundEngine.playMonsterChomp();
          this.world?.water.addSplashRipple(ev.x, ev.z, 1.1);
          this.particles.emitSplash(ev.x, 0.1, ev.z, 22, 1.0);
          if (isLocal) this.cameraController.triggerShake(0.48);
          break;
        case 'shove':
          SoundEngine.playShove();
          if (isLocal) this.cameraController.triggerShake(0.22);
          break;
        case 'checkpoint':
          if (isLocal) SoundEngine.playCheckpoint();
          break;
        case 'finish':
          if (isLocal) SoundEngine.playVictory();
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
