import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

// Fast deterministic 2D value noise + FBM for organic textures
function hash2(ix: number, iy: number, seed: number): number {
  let n = ix * 374761393 + iy * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmTile(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise(u * freq, v * freq, freq, seed + i * 71) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function heightToNormalCanvas(height: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const l = sample(x - 1, y);
      const bl = sample(x - 1, y + 1);
      const tr = sample(x + 1, y - 1);
      const r = sample(x + 1, y);
      const br = sample(x + 1, y + 1);
      const t = sample(x, y - 1);
      const b = sample(x, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

class TextureFactoryImpl {
  private cache = new Map<string, PBRTextureSet>();
  private frondTex: THREE.CanvasTexture | null = null;
  private maxAnisotropy = 4;

  setMaxAnisotropy(aniso: number): void {
    this.maxAnisotropy = Math.min(8, Math.max(1, aniso));
  }

  private buildTexture(canvas: HTMLCanvasElement, isColor: boolean, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = this.maxAnisotropy;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createFromPixels(
    key: string,
    size: number,
    repeatX: number,
    repeatY: number,
    normalStrength: number,
    generator: (u: number, v: number) => { r: number; g: number; b: number; h: number; rough: number }
  ): PBRTextureSet {
    const existing = this.cache.get(key);
    if (existing) return existing;

    const diff = document.createElement('canvas');
    const rough = document.createElement('canvas');
    diff.width = rough.width = size;
    diff.height = rough.height = size;
    const diffCtx = diff.getContext('2d')!;
    const roughCtx = rough.getContext('2d')!;
    const diffImg = diffCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const heightBuf = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const p = generator(u, v);
        const idx = (y * size + x) * 4;
        diffImg.data[idx] = Math.max(0, Math.min(255, Math.round(p.r)));
        diffImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(p.g)));
        diffImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(p.b)));
        diffImg.data[idx + 3] = 255;

        const rv = Math.max(0, Math.min(255, Math.round(p.rough * 255)));
        roughImg.data[idx] = rv;
        roughImg.data[idx + 1] = rv;
        roughImg.data[idx + 2] = rv;
        roughImg.data[idx + 3] = 255;

        heightBuf[y * size + x] = p.h;
      }
    }

    diffCtx.putImageData(diffImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
    const normCanvas = heightToNormalCanvas(heightBuf, size, normalStrength);

    const set: PBRTextureSet = {
      map: this.buildTexture(diff, true, repeatX, repeatY),
      normalMap: this.buildTexture(normCanvas, false, repeatX, repeatY),
      roughnessMap: this.buildTexture(rough, false, repeatX, repeatY),
    };
    this.cache.set(key, set);
    return set;
  }

  /**
   * Hand-modelled plasticine: near-white albedo (tinted by the material colour) with
   * fingerprint whorls, soft thumb dents, sculpting-tool drags and fine grain in the relief.
   */
  getClaySet(): PBRTextureSet {
    // Thumbprints: a few elliptical whorl patches scattered over the tile (wrapped)
    const prints = Array.from({ length: 7 }, (_, i) => ({
      x: hash2(i, 1, 901),
      y: hash2(i, 2, 901),
      r: 0.07 + hash2(i, 3, 901) * 0.06,
      a: hash2(i, 4, 901) * Math.PI,
      f: 150 + hash2(i, 5, 901) * 60,
    }));
    const dents = Array.from({ length: 10 }, (_, i) => ({
      x: hash2(i, 6, 902),
      y: hash2(i, 7, 902),
      r: 0.06 + hash2(i, 8, 902) * 0.1,
    }));
    const wrapD = (a: number, b: number) => {
      const d = Math.abs(a - b);
      return Math.min(d, 1 - d);
    };
    return this.createFromPixels('clay-v1', 512, 1, 1, 2.2, (u, v) => {
      let h = 0;
      // Broad, uneven hand-pressed surface
      h += (fbmTile(u, v, 3, 3, 211) - 0.5) * 0.9;
      // Soft thumb dents
      for (const d of dents) {
        const dx = wrapD(u, d.x);
        const dy = wrapD(v, d.y);
        const r = Math.hypot(dx, dy) / d.r;
        if (r < 1) h -= (1 - r * r) ** 2 * 0.55;
      }
      // Fingerprint ridges, fading out at the print's edge
      for (const p of prints) {
        let dx = u - p.x;
        let dy = v - p.y;
        dx -= Math.round(dx);
        dy -= Math.round(dy);
        const ca = Math.cos(p.a);
        const sa = Math.sin(p.a);
        const ex = (dx * ca - dy * sa) / p.r;
        const ey = ((dx * sa + dy * ca) / p.r) * 1.35;
        const rr = Math.hypot(ex, ey);
        if (rr < 1) {
          const warp = fbmTile(u, v, 24, 2, 307) * 2.2;
          h += Math.sin(rr * p.f * p.r + warp) * 0.07 * (1 - rr) ** 0.7;
        }
      }
      // Sculpting-tool drags: long faint parallel grooves
      const drag = fbmTile(u * 0.25, v * 6, 4, 2, 419);
      h -= Math.max(0, drag - 0.62) * 0.9;
      // Fine grain / dust
      h += (fbmTile(u, v, 64, 2, 523) - 0.5) * 0.08;

      const shade = 236 + (fbmTile(u, v, 6, 3, 613) - 0.5) * 26 + h * 10;
      return { r: shade, g: shade, b: shade, h, rough: 0.62 + (fbmTile(u, v, 12, 2, 701) - 0.5) * 0.18 - Math.max(0, -h) * 0.05 };
    });
  }

  getStoneSet(): PBRTextureSet {
    return this.createFromPixels('stone-v2', 256, 1, 1, 3.8, (u, v) => {
      const base = fbmTile(u, v, 5, 5, 17);
      const detail = fbmTile(u, v, 20, 3, 53);
      const crackRaw = Math.abs(fbmTile(u, v, 6, 4, 91) - 0.5);
      const crack = crackRaw < 0.032 ? (0.032 - crackRaw) / 0.032 : 0;
      const mossMask = Math.max(0, (fbmTile(u + 0.2, v + 0.4, 4, 4, 211) - 0.56) * 2.6);
      const moss = Math.min(1, mossMask);

      let h = base * 0.65 + detail * 0.35 - crack * 0.38 + moss * 0.08;
      let r = 88 + base * 56 + detail * 24 - crack * 45;
      let g = 92 + base * 54 + detail * 22 - crack * 42;
      let b = 86 + base * 48 + detail * 18 - crack * 38;

      // Blend rich olive-emerald moss
      r = r * (1 - moss) + (46 + detail * 34) * moss;
      g = g * (1 - moss) + (88 + detail * 42) * moss;
      b = b * (1 - moss) + (38 + detail * 20) * moss;

      const rough = Math.min(0.95, 0.55 + moss * 0.35 + crack * 0.25 - detail * 0.12);
      return { r, g, b, h, rough };
    });
  }

  getWoodSet(): PBRTextureSet {
    return this.createFromPixels('wood-v2', 256, 1, 1, 3.2, (u, v) => {
      const grainWarp = fbmTile(u, v, 4, 3, 303) * 0.12;
      const ring = Math.sin((u * 18 + grainWarp * 16) * Math.PI * 2) * 0.5 + 0.5;
      const fiber = fbmTile(u * 2.5, v * 0.35, 8, 4, 409);
      const knot = Math.max(0, 1 - Math.hypot((u - 0.55) * 3.5, (v - 0.42) * 1.8) * 1.4);

      const h = ring * 0.22 + fiber * 0.55 + knot * 0.15;
      const shade = 0.72 + ring * 0.18 + fiber * 0.22 - knot * 0.28;
      const r = 132 * shade;
      const g = 92 * shade;
      const b = 56 * shade;
      const rough = 0.62 + fiber * 0.28;
      return { r, g, b, h, rough };
    });
  }

  getRuinSet(): PBRTextureSet {
    return this.createFromPixels('ruin-v2', 256, 1, 1, 4.2, (u, v) => {
      const stone = fbmTile(u, v, 6, 5, 521);
      const edgeDist = Math.min(u, 1 - u, v, 1 - v);
      const chiselGroove = Math.abs(edgeDist - 0.12) < 0.018 ? 1 : 0;
      const innerGroove = Math.abs(edgeDist - 0.26) < 0.012 ? 0.7 : 0;
      const lichen = Math.max(0, (fbmTile(u, v, 7, 3, 619) - 0.62) * 2.4);

      const h = stone * 0.7 - chiselGroove * 0.32 - innerGroove * 0.22;
      let r = 112 + stone * 48 - chiselGroove * 42;
      let g = 104 + stone * 44 - chiselGroove * 40;
      let b = 86 + stone * 36 - chiselGroove * 34;

      r = r * (1 - lichen * 0.6) + 74 * lichen * 0.6;
      g = g * (1 - lichen * 0.6) + 96 * lichen * 0.6;
      b = b * (1 - lichen * 0.6) + 52 * lichen * 0.6;

      return { r, g, b, h, rough: 0.72 + lichen * 0.2 };
    });
  }

  getSandSet(repeatX = 4, repeatY = 2): PBRTextureSet {
    return this.createFromPixels(`sand-v3-${repeatX}-${repeatY}`, 256, repeatX, repeatY, 1.2, (u, v) => {
      const dune = fbmTile(u, v, 3, 4, 733);
      const grain = fbmTile(u, v, 40, 2, 811);
      const speckle = hash2(Math.floor(u * 256), Math.floor(v * 256), 919);

      const h = dune * 0.35 + grain * 0.45 + speckle * 0.2;
      const tone = 0.88 + (dune - 0.5) * 0.1 + (grain - 0.5) * 0.08 + (speckle - 0.5) * 0.06;
      return {
        r: 222 * tone,
        g: 196 * tone,
        b: 146 * tone,
        h,
        rough: 0.9 - grain * 0.05,
      };
    });
  }

  getBarkSet(): PBRTextureSet {
    return this.createFromPixels('bark-v2', 256, 1, 4, 4.0, (u, v) => {
      const ring = Math.sin(v * 24 * Math.PI * 2 + fbmTile(u, v, 4, 2, 907) * 3.0) * 0.5 + 0.5;
      const fibrous = fbmTile(u * 2, v * 0.6, 8, 4, 971);
      const h = ring * 0.5 + fibrous * 0.4;
      const s = 0.68 + ring * 0.24 + fibrous * 0.2;
      return { r: 108 * s, g: 82 * s, b: 60 * s, h, rough: 0.92 };
    });
  }

  getMonsterScaleSet(): PBRTextureSet {
    return this.createFromPixels('scales-v2', 256, 2, 2, 4.8, (u, v) => {
      const cells = 10;
      const gx = u * cells;
      const gy = v * cells;
      const row = Math.floor(gy);
      const sx = gx + (row % 2) * 0.5;
      const fx = sx - Math.floor(sx) - 0.5;
      const fy = gy - row - 0.5;
      const dist = Math.hypot(fx * 1.15, fy * 0.95);
      const dome = Math.max(0, 1 - dist * 1.75);
      const bump = Math.pow(dome, 0.75);
      const micro = fbmTile(u, v, 16, 2, 1031);

      const h = bump * 0.85 + micro * 0.15;
      const r = 18 + bump * 24 + micro * 10;
      const g = 34 + bump * 42 + micro * 16;
      const b = 26 + bump * 26 + micro * 10;
      // Wet glossy scales on ridges, darker matte in crevices
      const rough = 0.22 + (1 - bump) * 0.45;
      return { r, g, b, h, rough };
    });
  }

  /** Glossy pale-cyan pool tiles with dark grout (Poolrooms). `tiles` per texture edge. */
  getPoolTileSet(repeatX = 1, repeatY = 1, tiles = 6): PBRTextureSet {
    return this.createFromPixels(`pooltile-v1-${repeatX}-${repeatY}-${tiles}`, 256, repeatX, repeatY, 2.4, (u, v) => {
      const gx = (u * tiles) % 1;
      const gy = (v * tiles) % 1;
      const edge = Math.min(gx, 1 - gx, gy, 1 - gy);
      const grout = edge < 0.045 ? 1 : 0;
      const bevel = Math.min(1, edge / 0.12);
      const cell = hash2(Math.floor(u * tiles), Math.floor(v * tiles), 1201);
      const grime = fbmTile(u, v, 6, 3, 1213);
      const tone = 0.93 + (cell - 0.5) * 0.06 - grime * 0.05;
      const r = grout ? 120 : 214 * tone;
      const g = grout ? 138 : 236 * tone;
      const b = grout ? 140 : 238 * tone;
      return { r, g, b, h: grout ? 0 : 0.6 + bevel * 0.4, rough: grout ? 0.85 : 0.08 + grime * 0.12 };
    });
  }

  /** Mono-yellow damp backrooms wallpaper with faint chevron stripes and water stains. */
  getWallpaperSet(): PBRTextureSet {
    return this.createFromPixels('wallpaper-v1', 256, 1, 1, 0.9, (u, v) => {
      const stripe = Math.abs(((u * 16) % 1) - 0.5) < 0.04 ? 1 : 0;
      const chev = Math.abs(((u * 16 + Math.abs(((v * 24) % 1) - 0.5) * 0.6) % 1) - 0.5) < 0.05 ? 1 : 0;
      const stain = Math.max(0, fbmTile(u, v, 3, 4, 1301) - 0.55) * 2.2;
      const drip = Math.max(0, fbmTile(u * 6, v * 0.4, 6, 3, 1307) - 0.62) * 1.6 * (1 - v);
      const dirt = Math.min(1, stain + drip);
      const base = 0.95 - stripe * 0.06 - chev * 0.04;
      const r = (226 - dirt * 60) * base;
      const g = (206 - dirt * 62) * base;
      const b = (122 - dirt * 40) * base;
      return { r, g, b, h: 0.5 + chev * 0.1, rough: 0.82 };
    });
  }

  /** Fluorescent ceiling: off-white acoustic tiles. */
  getCeilingSet(): PBRTextureSet {
    return this.createFromPixels('ceiling-v1', 128, 1, 1, 1.4, (u, v) => {
      const gx = (u * 2) % 1;
      const gy = (v * 2) % 1;
      const seam = Math.min(gx, 1 - gx, gy, 1 - gy) < 0.03 ? 1 : 0;
      const pores = hash2(Math.floor(u * 128), Math.floor(v * 128), 1409) > 0.86 ? 1 : 0;
      const stain = Math.max(0, fbmTile(u, v, 2, 3, 1423) - 0.6) * 1.8;
      const t = 0.9 - seam * 0.25 - pores * 0.08 - stain * 0.25;
      return { r: 214 * t, g: 208 * t, b: 186 * t, h: 1 - seam - pores * 0.3, rough: 0.95 };
    });
  }

  /** Clear blue glacial ice with internal fractures. */
  getIceSet(): PBRTextureSet {
    return this.createFromPixels('ice-v1', 256, 1, 1, 1.6, (u, v) => {
      const cloud = fbmTile(u, v, 4, 4, 1501);
      const crackRaw = Math.abs(fbmTile(u, v, 5, 4, 1511) - 0.5);
      const crack = crackRaw < 0.02 ? (0.02 - crackRaw) / 0.02 : 0;
      const frost = Math.max(0, fbmTile(u, v, 10, 3, 1523) - 0.5) * 1.4;
      const r = 150 + cloud * 50 + crack * 90 + frost * 60;
      const g = 196 + cloud * 36 + crack * 50 + frost * 40;
      const b = 228 + cloud * 20 + crack * 20 + frost * 20;
      return { r, g, b, h: 0.5 + cloud * 0.2 - crack * 0.4, rough: 0.04 + frost * 0.4 + crack * 0.2 };
    });
  }

  getSnowSet(repeatX = 4, repeatY = 2): PBRTextureSet {
    return this.createFromPixels(`snow-v1-${repeatX}-${repeatY}`, 256, repeatX, repeatY, 1.0, (u, v) => {
      const drift = fbmTile(u, v, 3, 4, 1601);
      const sparkle = hash2(Math.floor(u * 256), Math.floor(v * 256), 1607) > 0.97 ? 1 : 0;
      const t = 0.9 + drift * 0.1;
      return { r: 232 * t + sparkle * 20, g: 240 * t + sparkle * 15, b: 250 * t, h: drift, rough: 0.7 - sparkle * 0.4 };
    });
  }

  /** Porous black basalt with faint ember-lit fissures. */
  getBasaltSet(): PBRTextureSet {
    return this.createFromPixels('basalt-v1', 256, 1, 1, 4.2, (u, v) => {
      const base = fbmTile(u, v, 6, 5, 1701);
      const pores = hash2(Math.floor(u * 128), Math.floor(v * 128), 1709) > 0.9 ? 1 : 0;
      const crackRaw = Math.abs(fbmTile(u, v, 5, 4, 1721) - 0.5);
      const crack = crackRaw < 0.025 ? (0.025 - crackRaw) / 0.025 : 0;
      const r = 34 + base * 30 + crack * 150;
      const g = 30 + base * 26 + crack * 50;
      const b = 30 + base * 24 + crack * 10;
      return { r, g, b, h: base - pores * 0.3 - crack * 0.4, rough: 0.88 - crack * 0.3 };
    });
  }

  getPalmFrondTexture(): THREE.CanvasTexture {
    if (this.frondTex) return this.frondTex;
    const w = 256;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Central stem rib
    const stemGrad = ctx.createLinearGradient(w / 2 - 4, 0, w / 2 + 4, 0);
    stemGrad.addColorStop(0, '#3a6224');
    stemGrad.addColorStop(0.5, '#689338');
    stemGrad.addColorStop(1, '#2f511c');
    ctx.fillStyle = stemGrad;
    ctx.fillRect(w / 2 - 3, 18, 6, h - 24);

    // Feathery leaflets along both sides
    const leafletCount = 34;
    for (let i = 0; i < leafletCount; i++) {
      const t = i / (leafletCount - 1);
      const y = 32 + t * (h - 54);
      const span = Math.sin(t * Math.PI) * 115 + 14;
      const droop = 16 + t * 28;
      const hueShift = ((i * 19) % 18) - 9;

      for (const side of [-1, 1]) {
        ctx.fillStyle = `rgb(${42 + hueShift}, ${98 + hueShift}, ${32})`;
        ctx.beginPath();
        ctx.moveTo(w / 2, y);
        ctx.quadraticCurveTo(w / 2 + side * span * 0.55, y - 6, w / 2 + side * span, y + droop);
        ctx.quadraticCurveTo(w / 2 + side * span * 0.5, y + 7, w / 2, y + 6);
        ctx.closePath();
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.frondTex = tex;
    return tex;
  }
}

export const TextureFactory = new TextureFactoryImpl();
