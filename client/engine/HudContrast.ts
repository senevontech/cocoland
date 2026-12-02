import type * as THREE from 'three';

/** Screen areas the HUD occupies; each one flips between light and dark text on its own. */
export type HudZone = 'tl' | 'tc' | 'tr' | 'c' | 'bl' | 'br';
export type HudLuma = Record<HudZone, number>;

/** [x0, x1, y0, y1] as fractions of the viewport, y measured from the top. */
const ZONES: Record<HudZone, [number, number, number, number]> = {
  tl: [0.01, 0.24, 0.02, 0.2],
  tc: [0.32, 0.68, 0.02, 0.12],
  tr: [0.74, 0.99, 0.02, 0.18],
  c: [0.34, 0.66, 0.34, 0.52],
  bl: [0.01, 0.4, 0.66, 0.97],
  br: [0.6, 0.99, 0.66, 0.97],
};
const ROWS = 3; // 1px rows read per zone
const MAX_ROW_PX = 160; // each row is subsampled to at most this many pixels

/**
 * Measures how bright the rendered scene is behind each HUD area.
 *
 * It reads a few 1px rows from the default framebuffer right after a render, a couple
 * of times a second. That works without preserveDrawingBuffer because it runs in the
 * same task as the draw. The first readPixels per tick flushes the GPU; the rest are
 * tiny copies, so the cost is one short stall every ~0.5s.
 */
export class HudContrast {
  private last = 0;
  private buf = new Uint8Array(4 * 4096);

  constructor(private readonly intervalMs = 450) {}

  public sample(renderer: THREE.WebGLRenderer, now: number): HudLuma | null {
    if (now - this.last < this.intervalMs || document.hidden) return null;
    this.last = now;
    const gl = renderer.getContext();
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    if (W < 8 || H < 8) return null;

    const out = {} as HudLuma;
    for (const zone of Object.keys(ZONES) as HudZone[]) {
      const [fx0, fx1, fy0, fy1] = ZONES[zone];
      const x0 = Math.floor(fx0 * W);
      const w = Math.max(1, Math.floor((fx1 - fx0) * W));
      if (w * 4 > this.buf.length) this.buf = new Uint8Array(w * 4);
      const step = Math.max(1, Math.floor(w / MAX_ROW_PX));
      let sum = 0;
      let n = 0;
      for (let r = 0; r < ROWS; r++) {
        const fy = fy0 + ((fy1 - fy0) * (r + 0.5)) / ROWS;
        const glY = Math.min(H - 1, Math.max(0, Math.floor((1 - fy) * H)));
        gl.readPixels(x0, glY, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.buf);
        for (let i = 0; i < w; i += step) {
          const o = i * 4;
          sum += 0.2126 * this.buf[o] + 0.7152 * this.buf[o + 1] + 0.0722 * this.buf[o + 2];
          n++;
        }
      }
      out[zone] = n ? sum / n / 255 : 0;
    }
    return out;
  }
}
