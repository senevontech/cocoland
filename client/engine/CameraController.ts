import * as THREE from 'three';
import type { PlayerState } from '@shared/types';

export type CameraViewMode = 'third' | 'first';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public viewMode: CameraViewMode = 'third';
  public yaw = 0; // 0 looks toward +Z (Finish Shore)
  public pitch = -0.18;
  public pointerLocked = false;
  /** Indoor maps keep the camera under the ceiling */
  public ceilingY = Infinity;

  private shakeIntensity = 0;
  private spectatorIndex = 0;
  private readonly currentPos = new THREE.Vector3(0, 3, -5);
  private readonly targetLook = new THREE.Vector3(0, 1, 5);
  private mouseSensitivity = 0.0022;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(aspect < 1 ? 82 : 68, aspect, 0.1, 280);
  }

  public attach(domElement: HTMLElement, onModeChanged?: (mode: CameraViewMode) => void): () => void {
    // Chromium can report one huge jump on the first move after the lock engages: skip it, and clamp
    // single-event spikes so the camera never whips around.
    let skipMoves = 0;
    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== domElement) return;
      if (skipMoves > 0) {
        skipMoves--;
        return;
      }
      const mx = Math.max(-300, Math.min(300, e.movementX));
      const my = Math.max(-300, Math.min(300, e.movementY));
      this.yaw -= mx * this.mouseSensitivity;
      this.pitch = Math.max(-1.15, Math.min(1.05, this.pitch - my * this.mouseSensitivity));
    };

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === domElement;
      if (this.pointerLocked) skipMoves = 1;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyV' && !e.repeat) {
        this.viewMode = this.viewMode === 'third' ? 'first' : 'third';
        onModeChanged?.(this.viewMode);
      } else if (e.code === 'ArrowRight' && this.pointerLocked) {
        this.spectatorIndex += 1;
      } else if (e.code === 'ArrowLeft' && this.pointerLocked) {
        this.spectatorIndex = Math.max(0, this.spectatorIndex - 1);
      }
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }

  /** Touch-drag look input (radians). */
  public addLookDelta(dYaw: number, dPitch: number): void {
    this.yaw -= dYaw;
    this.pitch = Math.max(-1.15, Math.min(1.05, this.pitch - dPitch));
  }

  public cycleSpectator(dir: number): void {
    this.spectatorIndex = Math.max(0, this.spectatorIndex + dir);
  }

  public toggleViewMode(): CameraViewMode {
    this.viewMode = this.viewMode === 'third' ? 'first' : 'third';
    return this.viewMode;
  }

  public triggerShake(amount: number): void {
    this.shakeIntensity = Math.min(0.65, Math.max(this.shakeIntensity, amount));
  }

  public update(
    localPlayer: PlayerState | undefined,
    allPlayers: PlayerState[],
    dt: number
  ): void {
    let target = localPlayer;
    // out of the race (caught for good, or crossed and waiting): watch whoever is still going
    if (!target || target.status === 'eliminated' || target.status === 'finished') {
      const alive = allPlayers.filter((p) => p.status === 'alive' || p.status === 'catching');
      if (alive.length > 0) {
        target = alive[this.spectatorIndex % alive.length];
      }
    }

    if (!target) return;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);

    const forceThirdPerson = target.id !== localPlayer?.id || target.status === 'catching';
    const effectiveMode: CameraViewMode = forceThirdPerson ? 'third' : this.viewMode;

    if (effectiveMode === 'first') {
      const eyeY = target.y + 1.54;
      const desiredPos = new THREE.Vector3(target.x, eyeY, target.z);
      this.currentPos.lerp(desiredPos, Math.min(1, dt * 28));

      const cosP = Math.cos(this.pitch);
      const lookX = this.currentPos.x + fwdX * cosP * 12;
      const lookY = this.currentPos.y + Math.sin(this.pitch) * 12;
      const lookZ = this.currentPos.z + fwdZ * cosP * 12;
      this.targetLook.set(lookX, lookY, lookZ);
    } else {
      const dist = target.status === 'catching' ? 5.8 : 4.7;
      const cosP = Math.cos(this.pitch * 0.7);
      const desiredX = target.x - fwdX * dist * cosP;
      const desiredZ = target.z - fwdZ * dist * cosP;
      const desiredY = Math.max(0.55, target.y + 1.85 - Math.sin(this.pitch) * 2.6);

      this.currentPos.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), Math.min(1, dt * 15));
      this.targetLook.lerp(new THREE.Vector3(target.x, target.y + 1.15, target.z), Math.min(1, dt * 18));
    }

    this.camera.position.copy(this.currentPos);
    if (this.camera.position.y > this.ceilingY - 0.6) this.camera.position.y = this.ceilingY - 0.6;

    if (this.shakeIntensity > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.8);
    }

    this.camera.lookAt(this.targetLook);
  }

  public resize(aspect: number): void {
    this.camera.aspect = aspect;
    // Widen vertical FOV on portrait screens so the next slab stays in view
    this.camera.fov = aspect < 1 ? 82 : 68;
    this.camera.updateProjectionMatrix();
  }
}
