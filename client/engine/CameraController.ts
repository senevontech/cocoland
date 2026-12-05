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

  /** Aim mode (hold right mouse / AIM button): over-the-shoulder, zoomed, crosshair shown */
  public aiming = false;
  /** 0 = normal view, 1 = fully in aim mode (eased) */
  private aimK = 0;
  private baseFov = 68;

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
    // ease in and out of aim mode, zooming a little
    const wantAim = this.aiming && localPlayer?.status === 'alive' ? 1 : 0;
    this.aimK += (wantAim - this.aimK) * Math.min(1, dt * 12);
    const fov = this.baseFov * (1 - this.aimK * 0.22);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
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
      let desiredX = target.x - fwdX * dist * cosP;
      let desiredZ = target.z - fwdZ * dist * cosP;
      let desiredY = Math.max(0.55, target.y + 1.85 - Math.sin(this.pitch) * 2.6);
      let lookX = target.x;
      let lookY = target.y + 1.15;
      let lookZ = target.z;

      // Aim mode: pivot over the right shoulder, pull in close and look straight ahead past the
      // player, so the crosshair (screen centre) sits beside them instead of on their back
      const k = this.aimK;
      if (k > 0.001) {
        // the player's right is (-cos yaw, sin yaw): facing +Z, that's -X
        const px = target.x - Math.cos(this.yaw) * 0.75;
        const pz = target.z + Math.sin(this.yaw) * 0.75;
        const py = target.y + 1.6;
        const cosA = Math.cos(this.pitch);
        const aimDist = 2.2;
        const ax = px - fwdX * aimDist * cosA;
        const az = pz - fwdZ * aimDist * cosA;
        const ay = Math.max(0.55, py - Math.sin(this.pitch) * aimDist);
        const lx = px + fwdX * cosA * 14;
        const ly = py + Math.sin(this.pitch) * 14;
        const lz = pz + fwdZ * cosA * 14;
        desiredX += (ax - desiredX) * k;
        desiredY += (ay - desiredY) * k;
        desiredZ += (az - desiredZ) * k;
        lookX += (lx - lookX) * k;
        lookY += (ly - lookY) * k;
        lookZ += (lz - lookZ) * k;
      }

      this.currentPos.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), Math.min(1, dt * (15 + k * 15)));
      this.targetLook.lerp(new THREE.Vector3(lookX, lookY, lookZ), Math.min(1, dt * (18 + k * 30)));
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
    this.baseFov = aspect < 1 ? 82 : 68;
    this.camera.fov = this.baseFov * (1 - this.aimK * 0.22);
    this.camera.updateProjectionMatrix();
  }
}
