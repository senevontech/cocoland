import type { CameraController } from '../engine/CameraController';

/** True on phones / tablets (coarse primary pointer or touch-only devices). */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const finePointer = window.matchMedia?.('(any-pointer: fine)').matches ?? false;
  return coarse || (hasTouch && !finePointer);
}

/** Shared virtual-control state consumed by InputCollector.sample(). */
export const touchState = {
  active: false,
  moveX: 0,
  moveZ: 0,
  sprintToggle: false,
  jumpQueued: false,
  jumpHeld: false,
  shoveQueued: false,
  harpoonQueued: false,
  scoreboard: false,
  /** AIM button toggled on: over-the-shoulder view, crosshair, precise shots */
  aiming: false,
  /** Weapon button held down */
  fireHeld: false,
  /** Swap button taps not yet read (steps through the weapons you carry) */
  weaponStep: 0,
};

export function vibrate(pattern: number | number[]): void {
  if (!touchState.active) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

const STICK_RADIUS = 58;

const ICON = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">${body}</svg>`;
const LOOK_SENS_X = 0.0068;
const LOOK_SENS_Y = 0.0052;

/**
 * On-screen controls for touch devices:
 *  - Left half: floating analog joystick (push past ~90% to auto-sprint)
 *  - Right half: drag to look / steer camera
 *  - Buttons: Jump (big), Shove, Sprint toggle, Camera, Scores, Spectate-next
 */
export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly sprintBtn: HTMLButtonElement;
  private readonly shoveBtn: HTMLButtonElement;
  private readonly harpoonBtn: HTMLButtonElement;
  private readonly spectateBtn: HTMLButtonElement;
  private readonly actionButtons: HTMLDivElement;

  private stickId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private lookId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private visible = false;

  constructor(
    private readonly camera: CameraController,
    private readonly onToggleCamera: () => void
  ) {
    this.root = document.createElement('div');
    this.root.className = 'touch-layer';
    this.root.innerHTML = `
      <div class="touch-zone touch-zone-left" data-zone="stick"></div>
      <div class="touch-zone touch-zone-right" data-zone="look"></div>
      <div class="stick-base" data-hz="bl"><div class="stick-knob"></div></div>
      <div class="touch-buttons" data-hz="br">
        <button class="tbtn tbtn-shove tbtn-harpoon" data-btn="harpoon">${ICON('<path d="M4 20L18 6M13 5h6v6M9 15l-3-1M9 15l1 3"/>')}<span>HARPOON</span></button>
        <button class="tbtn tbtn-shove" data-btn="shove">${ICON('<path d="M4 12h12M12 6l6 6-6 6"/>')}<span>SHOVE</span></button>
        <button class="tbtn tbtn-swap" data-btn="swap">${ICON('<path d="M4 8h13l-3-3M20 16H7l3 3"/>')}<span>SWAP</span></button>
        <button class="tbtn tbtn-aim" data-btn="aim">${ICON('<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>')}<span>AIM</span></button>
        <button class="tbtn tbtn-sprint" data-btn="sprint">${ICON('<path d="M6 6l6 6-6 6M13 6l6 6-6 6"/>')}<span>RUN</span></button>
        <button class="tbtn tbtn-jump" data-btn="jump">${ICON('<path d="M5 15l7-7 7 7"/>')}<span>JUMP</span></button>
      </div>
      <div class="touch-top" data-hz="tr">
        <button class="tbtn-sm" data-btn="cam">CAM</button>
        <button class="tbtn-sm" data-btn="scores">SCORES</button>
        <button class="tbtn-sm tbtn-spectate" data-btn="spectate">NEXT ▶</button>
      </div>
    `;
    document.body.appendChild(this.root);

    this.stickBase = this.root.querySelector('.stick-base') as HTMLDivElement;
    this.stickKnob = this.root.querySelector('.stick-knob') as HTMLDivElement;
    this.sprintBtn = this.root.querySelector('[data-btn="sprint"]') as HTMLButtonElement;
    this.shoveBtn = this.root.querySelector('[data-btn="shove"]') as HTMLButtonElement;
    this.harpoonBtn = this.root.querySelector('[data-btn="harpoon"]') as HTMLButtonElement;
    this.spectateBtn = this.root.querySelector('[data-btn="spectate"]') as HTMLButtonElement;
    this.actionButtons = this.root.querySelector('.touch-buttons') as HTMLDivElement;

    this.bindZones();
    this.bindButtons();
    this.hide();
  }

  public get isVisible(): boolean {
    return this.visible;
  }

  public show(): void {
    this.visible = true;
    touchState.active = true;
    this.root.style.display = 'block';
  }

  public hide(): void {
    this.visible = false;
    this.resetStick();
    this.lookId = null;
    touchState.jumpHeld = false;
    touchState.scoreboard = false;
    touchState.aiming = false;
    touchState.fireHeld = false;
    this.root.querySelector('[data-btn="aim"]')?.classList.remove('on');
    this.root.style.display = 'none';
  }

  /** Drop every held stick / look / button (e.g. when the device rotates to portrait). */
  public releaseAll(): void {
    this.resetStick();
    this.lookId = null;
    touchState.jumpHeld = false;
    touchState.scoreboard = false;
    touchState.jumpQueued = false;
    touchState.shoveQueued = false;
    touchState.harpoonQueued = false;
    this.root.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
  }

  /** Per-frame HUD refresh for cooldown fill / contextual buttons. */
  public updateStatus(shoveCooldownFrac: number, shoveEnabled: boolean, spectating: boolean, harpoonCooldownFrac = 0, weaponName?: string): void {
    if (!this.visible) return;
    this.actionButtons.style.display = spectating ? 'none' : '';
    this.shoveBtn.style.display = shoveEnabled ? '' : 'none';
    const cd = Math.max(0, Math.min(1, shoveCooldownFrac));
    this.shoveBtn.style.setProperty('--cd', cd.toFixed(3));
    this.shoveBtn.classList.toggle('cooling', cd > 0.001);
    this.shoveBtn.classList.toggle('ready', cd <= 0.001);
    const hcd = Math.max(0, Math.min(1, harpoonCooldownFrac));
    this.harpoonBtn.style.setProperty('--cd', hcd.toFixed(3));
    this.harpoonBtn.classList.toggle('cooling', hcd > 0.001);
    this.harpoonBtn.classList.toggle('ready', hcd <= 0.001);
    this.spectateBtn.style.display = spectating ? '' : 'none';
    if (weaponName) {
      const label = this.harpoonBtn.querySelector('span');
      const text = weaponName.split(' ')[0].toUpperCase();
      if (label && label.textContent !== text) label.textContent = text;
    }
  }

  private bindZones(): void {
    const left = this.root.querySelector('[data-zone="stick"]') as HTMLDivElement;
    const right = this.root.querySelector('[data-zone="look"]') as HTMLDivElement;

    left.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.stickId !== null) return;
      const t = e.changedTouches[0];
      this.stickId = t.identifier;
      this.stickOriginX = t.clientX;
      this.stickOriginY = t.clientY;
      this.stickBase.style.left = `${t.clientX}px`;
      this.stickBase.style.top = `${t.clientY}px`;
      this.stickBase.classList.add('active');
      this.updateStick(t.clientX, t.clientY);
    }, { passive: false });

    right.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.lookId !== null) return;
      const t = e.changedTouches[0];
      this.lookId = t.identifier;
      this.lookLastX = t.clientX;
      this.lookLastY = t.clientY;
    }, { passive: false });

    const onMove = (e: TouchEvent) => {
      if (!this.visible) return;
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stickId) {
          e.preventDefault();
          this.updateStick(t.clientX, t.clientY);
        } else if (t.identifier === this.lookId) {
          e.preventDefault();
          const dx = t.clientX - this.lookLastX;
          const dy = t.clientY - this.lookLastY;
          this.lookLastX = t.clientX;
          this.lookLastY = t.clientY;
          this.camera.addLookDelta(dx * LOOK_SENS_X, dy * LOOK_SENS_Y);
        }
      }
    };

    const onEnd = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stickId) this.resetStick();
        if (t.identifier === this.lookId) this.lookId = null;
      }
    };

    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
  }

  private bindButtons(): void {
    const press = (btn: string, down: boolean) => {
      switch (btn) {
        case 'jump':
          if (down) {
            touchState.jumpQueued = true;
            vibrate(8);
          }
          touchState.jumpHeld = down;
          break;
        case 'shove':
          if (down) {
            touchState.shoveQueued = true;
            vibrate(12);
          }
          break;
        case 'swap':
          if (down) {
            touchState.weaponStep += 1;
            vibrate(8);
          }
          break;
        case 'aim':
          if (down) {
            touchState.aiming = !touchState.aiming;
            this.root.querySelector('[data-btn="aim"]')?.classList.toggle('on', touchState.aiming);
            vibrate(8);
          }
          break;
        case 'harpoon':
          if (down) {
            touchState.harpoonQueued = true;
            vibrate(14);
          }
          // held: keeps firing until the magazine runs dry
          touchState.fireHeld = down;
          break;
        case 'sprint':
          if (down) {
            touchState.sprintToggle = !touchState.sprintToggle;
            this.sprintBtn.classList.toggle('on', touchState.sprintToggle);
          }
          break;
        case 'cam':
          if (down) this.onToggleCamera();
          break;
        case 'scores':
          touchState.scoreboard = down;
          break;
        case 'spectate':
          if (down) this.camera.cycleSpectator(1);
          break;
      }
    };

    this.root.querySelectorAll<HTMLButtonElement>('[data-btn]').forEach((el) => {
      const name = el.dataset.btn!;
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add('pressed');
        press(name, true);
      }, { passive: false });
      const release = (e: Event) => {
        e.preventDefault();
        el.classList.remove('pressed');
        press(name, false);
      };
      el.addEventListener('touchend', release);
      el.addEventListener('touchcancel', release);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  private updateStick(x: number, y: number): void {
    let dx = x - this.stickOriginX;
    let dy = y - this.stickOriginY;
    const len = Math.hypot(dx, dy);
    // Let the base follow the thumb if it drags far beyond the ring
    if (len > STICK_RADIUS * 1.6) {
      const pull = len - STICK_RADIUS * 1.6;
      this.stickOriginX += (dx / len) * pull;
      this.stickOriginY += (dy / len) * pull;
      this.stickBase.style.left = `${this.stickOriginX}px`;
      this.stickBase.style.top = `${this.stickOriginY}px`;
      dx = x - this.stickOriginX;
      dy = y - this.stickOriginY;
    }
    const clampedLen = Math.min(STICK_RADIUS, Math.hypot(dx, dy));
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clampedLen;
    const ky = Math.sin(angle) * clampedLen;
    this.stickKnob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;

    // Small deadzone, then rescale to 0..1
    const mag = clampedLen / STICK_RADIUS;
    const dead = 0.12;
    const scaled = mag < dead ? 0 : (mag - dead) / (1 - dead);
    touchState.moveX = Math.cos(angle) * scaled;
    touchState.moveZ = -Math.sin(angle) * scaled;
    this.stickBase.classList.toggle('sprinting', mag > 0.92);
  }

  private resetStick(): void {
    this.stickId = null;
    touchState.moveX = 0;
    touchState.moveZ = 0;
    this.stickBase.classList.remove('active', 'sprinting');
    this.stickKnob.style.transform = 'translate(-50%, -50%)';
  }

  public dispose(): void {
    this.root.remove();
  }
}
