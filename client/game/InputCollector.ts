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
  /** Right mouse held: aim mode */
  private mouseAim = false;
  /** Left mouse held while aiming: keep firing */
  private mouseFire = false;
  /** Weapon switch asked for since the last read: a slot (1-6) or a step through the list */
  private switchSlot: number | null = null;
  private switchStep = 0;
  private lastWheel = 0;

  /** Read (and clear) a pending weapon switch: slot number 1-6, or a step of +1 / -1 */
  public takeWeaponSwitch(): { slot: number | null; step: number } {
    const out = { slot: this.switchSlot, step: this.switchStep + touchState.weaponStep };
    this.switchSlot = null;
    this.switchStep = 0;
    touchState.weaponStep = 0;
    return out;
  }

  /** Aim mode: right mouse held, or the AIM button toggled on a touch screen */
  public get aiming(): boolean {
    return this.mouseAim || touchState.aiming;
  }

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
      // number keys pick a weapon from what you carry
      const digit = /^Digit([1-6])$/.exec(e.code);
      if (digit && !e.repeat) this.switchSlot = Number(digit[1]);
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
      // left button: fire while aiming, shove otherwise; right button (held): aim
      if (e.button === 0) {
        if (this.mouseAim) {
          this.harpoonQueued = true;
          this.mouseFire = true;
        } else this.shoveQueued = true;
      }
      if (e.button === 2) this.mouseAim = true;
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 2) this.mouseAim = false;
      if (e.button === 0) this.mouseFire = false;
    };
    // mouse wheel steps through your weapons (one step per notch, not a flood from a trackpad)
    const onWheel = (e: WheelEvent) => {
      if (document.pointerLockElement !== canvas || Math.abs(e.deltaY) < 4) return;
      const now = performance.now();
      if (now - this.lastWheel < 140) return;
      this.lastWheel = now;
      this.switchStep += e.deltaY > 0 ? 1 : -1;
    };
    const onContextMenu = (e: MouseEvent) => {
      if (document.pointerLockElement === canvas) e.preventDefault();
    };

    const onBlur = () => {
      this.keys.clear();
      this.keyboardScoreboard = false;
      this.mouseAim = false;
      this.mouseFire = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('contextmenu', onContextMenu);

    this.cleanupFns = [
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
      () => canvas.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => window.removeEventListener('wheel', onWheel),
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
    // a tap fires once; holding the trigger keeps firing (the weapon's rate, until the magazine is empty)
    const held = this.keys.has('KeyQ') || this.keys.has('KeyF') || (this.mouseFire && this.mouseAim) || touchState.fireHeld;
    const harpoon = this.harpoonQueued || touchState.harpoonQueued || held;
    this.jumpQueued = false;
    this.shoveQueued = false;
    this.harpoonQueued = false;
    touchState.harpoonQueued = false;
    touchState.jumpQueued = false;
    touchState.shoveQueued = false;

    let sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || touchSprint;
    // aiming: careful steps, no sprinting
    if (this.aiming) {
      moveX *= 0.55;
      moveZ *= 0.55;
      sprint = false;
    }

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
