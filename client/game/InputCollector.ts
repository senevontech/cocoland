import type { PlayerInput } from '@shared/types';

export class InputCollector {
  private readonly keys = new Set<string>();
  private jumpQueued = false;
  private shoveQueued = false;
  private seq = 0;
  private cleanupFns: Array<() => void> = [];

  public scoreboardVisible = false;

  public attach(canvas: HTMLElement): () => void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = true;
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
      this.keys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = false;
      }
      this.keys.delete(e.code);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && document.pointerLockElement === canvas) {
        this.shoveQueued = true;
      }
    };

    const onBlur = () => {
      this.keys.clear();
      this.scoreboardVisible = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('mousedown', onMouseDown);

    this.cleanupFns = [
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
      () => canvas.removeEventListener('mousedown', onMouseDown),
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

    const jump = this.jumpQueued || this.keys.has('Space');
    const shove = this.shoveQueued;
    this.jumpQueued = false;
    this.shoveQueued = false;

    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    return {
      seq: this.seq,
      moveX,
      moveZ,
      yaw,
      jump,
      sprint,
      shove,
    };
  }
}
