import { Howl, Howler } from 'howler';
import type { MapTheme } from '@shared/types';

/**
 * Game audio: recorded CC0 sound effects (see client/public/audio/CREDITS.md)
 * played through howler.js. Sounds load lazily on first use; each one-shot
 * picks a random variant with a touch of pitch variation so repeats don't
 * sound robotic. Ambient beds loop per map theme and crossfade between maps.
 */

const BASE = '/audio/';

interface SfxDef {
  files: string[];
  volume: number;
  /** +/- random playback-rate spread */
  pitch?: number;
}

const SFX = {
  jump: { files: ['jump-1', 'jump-2', 'jump-3'], volume: 0.35, pitch: 0.08 },
  land: { files: ['land-1', 'land-2', 'land-3'], volume: 0.45, pitch: 0.1 },
  splash: { files: ['splash-1', 'splash-2', 'splash-3'], volume: 0.75, pitch: 0.06 },
  splashSmall: { files: ['splash-small'], volume: 0.45, pitch: 0.12 },
  growl: { files: ['growl-1', 'growl-2'], volume: 0.7, pitch: 0.08 },
  roar: { files: ['roar-1', 'roar-2'], volume: 0.75, pitch: 0.06 },
  snap: { files: ['snap'], volume: 0.7, pitch: 0.1 },
  hit: { files: ['hit-1', 'hit-2'], volume: 0.55, pitch: 0.08 },
  checkpoint: { files: ['checkpoint'], volume: 0.5 },
  victory: { files: ['victory'], volume: 0.6 },
  thunder: { files: ['thunder'], volume: 0.85, pitch: 0.12 },
  gust: { files: ['gust'], volume: 0.55 },
  howl: { files: ['howl'], volume: 0.35, pitch: 0.1 },
  ventErupt: { files: ['vent-erupt'], volume: 0.6, pitch: 0.15 },
  bubble: { files: ['bubble-1', 'bubble-2'], volume: 0.5, pitch: 0.15 },
  switch: { files: ['switch'], volume: 0.5 },
  uiClick: { files: ['ui-click'], volume: 0.35 },
  uiSelect: { files: ['ui-select'], volume: 0.4 },
} satisfies Record<string, SfxDef>;

type SfxName = keyof typeof SFX;

/** Ambient beds per theme: [file, volume] layers */
const AMBIENCE: Record<MapTheme, Array<[string, number]>> = {
  tropical: [['amb-water', 0.22]],
  atoll: [['amb-water', 0.24]],
  ruins: [['amb-water', 0.2]],
  rapids: [['amb-water', 0.32]],
  storm: [
    ['amb-storm', 0.45],
    ['amb-water', 0.18],
  ],
  volcanic: [['amb-lava', 0.3]],
  frozen: [['amb-water', 0.14]],
  poolrooms: [
    ['amb-hum', 0.16],
    ['amb-water', 0.08],
  ],
};

class SoundEngineImpl {
  private readonly howls = new Map<string, Howl>();
  private ambient: Array<{ howl: Howl; volume: number; file: string }> = [];
  private ambientTheme: MapTheme | null = null;
  private _muted = false;

  public get muted(): boolean {
    return this._muted;
  }

  public set muted(value: boolean) {
    this._muted = value;
    Howler.mute(value);
  }

  /** Call from a user gesture: resumes the audio context on mobile / autoplay-blocked browsers. */
  public unlock(): void {
    const ctx = Howler.ctx;
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  private howl(file: string, loop = false): Howl {
    let h = this.howls.get(file);
    if (!h) {
      h = new Howl({ src: [`${BASE}${file}.ogg`, `${BASE}${file}.mp3`], loop, preload: true, pool: loop ? 1 : 6 });
      this.howls.set(file, h);
    }
    return h;
  }

  /** Warm the cache so first plays aren't late (call after the first user gesture). */
  public preload(): void {
    for (const def of Object.values(SFX) as SfxDef[]) for (const f of def.files) this.howl(f);
  }

  private play(name: SfxName, gain = 1, rate = 1): void {
    if (this._muted) return;
    const def: SfxDef = SFX[name];
    const file = def.files[Math.floor(Math.random() * def.files.length)];
    const h = this.howl(file);
    const id = h.play();
    h.volume(Math.min(1, def.volume * gain), id);
    const jitter = def.pitch ? 1 + (Math.random() * 2 - 1) * def.pitch : 1;
    if (jitter !== 1 || rate !== 1) h.rate(rate * jitter, id);
  }

  // --- Ambience --------------------------------------------------------------------

  /** Crossfade the looping ambient bed to a theme (null = silence). */
  public setAmbience(theme: MapTheme | null): void {
    if (theme === this.ambientTheme) return;
    this.ambientTheme = theme;
    const outgoing = this.ambient;
    this.ambient = [];
    const keep = new Set(theme ? AMBIENCE[theme].map(([f]) => f) : []);
    for (const a of outgoing) {
      if (keep.has(a.file)) continue;
      const h = a.howl;
      h.fade(h.volume(), 0, 900);
      setTimeout(() => {
        if (!this.ambient.some((x) => x.howl === h)) h.stop();
      }, 950);
    }
    if (!theme) return;
    for (const [file, volume] of AMBIENCE[theme]) {
      const howl = this.howl(file, true);
      if (!howl.playing()) {
        howl.volume(0);
        howl.play();
      }
      howl.fade(howl.volume(), volume, 1400);
      this.ambient.push({ howl, volume, file });
    }
  }

  /** Temporarily scale one ambient layer (e.g. the Poolrooms hum dying in a blackout). */
  private duckAmbient(file: string, level: number, ms: number): void {
    const a = this.ambient.find((x) => x.file === file);
    if (!a) return;
    a.howl.fade(a.howl.volume(), a.volume * level, 120);
    setTimeout(() => {
      if (this.ambient.includes(a)) a.howl.fade(a.howl.volume(), a.volume, 600);
    }, ms);
  }

  // --- Game events (same API the game already calls) ---------------------------------

  public playJump(): void {
    this.play('jump');
  }

  public playLand(): void {
    this.play('land');
  }

  public playSplash(): void {
    this.play('splash');
  }

  /** Monster seizes someone who fell in */
  public playMonsterChomp(): void {
    this.play('roar');
    this.play('splashSmall', 0.8);
  }

  /** A monster starts stalking you */
  public playGrowl(): void {
    this.play('growl');
  }

  /** Monster breaches through the surface */
  public playStrike(): void {
    this.play('splash', 1.1);
    this.play('snap');
  }

  /** The Deep One surfaces: slow bubbling and a groan pitched far down */
  public playSerpentRise(gain = 1): void {
    this.play('bubble', gain, 0.55);
    this.play('roar', 0.8 * gain, 0.42);
  }

  /** Provoked: a roar like a building coming down, and the water exploding */
  public playSerpentStrike(): void {
    this.play('roar', 1, 0.55);
    this.play('splash', 1.2, 0.6);
    this.play('growl', 0.9, 0.5);
  }

  public playSerpentKill(): void {
    this.play('snap', 1, 0.6);
    this.play('roar', 0.7, 0.38);
  }

  public playHarpoon(): void {
    this.play('hit', 0.8, 1.7);
    this.play('splashSmall', 0.7, 1.3);
  }

  /** A lake monster bites and spits you out */
  public playBite(): void {
    this.play('snap', 0.9);
    this.play('splashSmall', 0.9);
  }

  public playShove(): void {
    this.play('hit');
  }

  public playCheckpoint(): void {
    this.play('checkpoint');
  }

  public playVictory(): void {
    this.play('victory');
  }

  public playThunder(): void {
    this.play('thunder');
  }

  /** Storm gust telegraph: rising wind + a distant howl */
  public playGust(): void {
    this.play('gust');
    this.play('howl', 0.8);
  }

  public playVent(): void {
    this.play('ventErupt');
    this.play('splashSmall', 0.6);
  }

  public playVentWarn(): void {
    this.play('bubble');
  }

  /** Poolrooms blackout: ballast switch clunk and the hum dies for a moment */
  public playPowerDown(): void {
    this.play('switch');
    this.duckAmbient('amb-hum', 0.05, 2200);
  }

  public playUiClick(): void {
    this.play('uiClick');
  }

  public playUiSelect(): void {
    this.play('uiSelect');
  }
}

export const SoundEngine = new SoundEngineImpl();
