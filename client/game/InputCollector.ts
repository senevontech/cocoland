import type { PlayerInput } from '@shared/types';
import { touchState } from './TouchControls';

export class InputCollector {
  private readonly keys = new Set<string>();
  private jumpQueued = false;
  private shoveQueued = false;
  private harpoonQueued = false;
  private seq = 0;
  private cleanupFns: Array<() => void> = [];

  private keyboardScoreboard = false;

  public get scoreboardVisible(): boolean {
    return this.keyboardScoreboard || touchState.scoreboard;
  }

  public attach(canvas: HTMLElement): () => void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.keyboardScoreboard = true;
        return;
      }
      if (e.code === 'Space') {
        if (document.pointerLockElement === canvas) {
          e.preventDefault();
        }
        if (!e.repeat) this.jumpQueued = true;
      }
      if (e.code === 'KeyE' && !e.repeat) {
        this.shoveQueued = true;
      }
      if ((e.code === 'KeyQ' || e.code === 'KeyF') && !e.repeat) {
        this.harpoonQueued = true;
      }
      this.keys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.keyboardScoreboard = false;
      }
      this.keys.delete(e.code);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (document.pointerLockElement !== canvas) return;
      if (e.button === 0) this.shoveQueued = true;
      if (e.button === 2) this.harpoonQueued = true;
    };
    const onContextMenu = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas) e.preventDefault();
    };

    const onBlur = () => {
      this.keys.clear();
      this.keyboardScoreboard = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('contextmenu', onContextMenu);

    this.cleanupFns = [
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
      () => canvas.removeEventListener('mousedown', onMouseDown),
      () => canvas.removeEventListener('contextmenu', onContextMenu),
    ];

    return () => {
      for (const fn of this.cleanupFns) fn();
      this.cleanupFns = [];
    };
  }

  public sample(yaw: number): PlayerInput {
    this.seq += 1;

    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
    if (this.keys.has('KeyD')) moveX += 1;
    if (this.keys.has('KeyA')) moveX -= 1;

    let touchSprint = false;
    if (touchState.active) {
      moveX += touchState.moveX;
      moveZ += touchState.moveZ;
      const mag = Math.hypot(touchState.moveX, touchState.moveZ);
      touchSprint = touchState.sprintToggle || mag > 0.92;
    }

    const jump = this.jumpQueued || this.keys.has('Space') || touchState.jumpQueued;
    const shove = this.shoveQueued || touchState.shoveQueued;
    const harpoon = this.harpoonQueued || touchState.harpoonQueued;
    this.jumpQueued = false;
    this.shoveQueued = false;
    this.harpoonQueued = false;
    touchState.harpoonQueued = false;
    touchState.jumpQueued = false;
    touchState.shoveQueued = false;

    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || touchSprint;

    return {
      seq: this.seq,
      moveX,
      moveZ,
      yaw,
      jump,
      sprint,
      shove,
      harpoon,
    };
  }
}
