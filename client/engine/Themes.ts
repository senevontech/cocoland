import type { MapTheme } from '@shared/types';

/**
 * Visual presets per map theme: sky, fog, light, water, terrain tints,
 * scenery and ambient particles. Gameplay never reads these.
 */
export interface ThemeSpec {
  /** 'atmo' = physical sky shader, 'gradient' = stylised dome, 'indoor' = enclosed room */
  sky: 'atmo' | 'gradient' | 'indoor';
  /** Sun elevation / azimuth in degrees (azimuth 0 = +Z) */
  sunElevation: number;
  sunAzimuth: number;
  sunColor: string;
  sunIntensity: number;
  skyParams?: { turbidity: number; rayleigh: number; mie: number; mieG: number };
  /** Gradient dome colours (top / horizon / below horizon) */
  dome?: { top: string; horizon: string; bottom: string };
  envIntensity: number;
  exposure: number;
  hemi: { sky: string; ground: string; intensity: number };
  fog: { color: string; near: number; far: number };
  water: {
    shallow: string;
    deep: string;
    scatter: string;
    skyZenith: string;
    skyHorizon: string;
    sun: string;
    caustic: string;
    foam: string;
    waveScale: number;
    /** Lower = more see-through (pool water) */
    clarity: number;
    /** 1 = molten lava surface */
    lava: number;
  };
  lakeBed: string;
  ridge: string;
  ridgeEmissive?: string;
  ground: 'sand' | 'snow' | 'ash' | 'tile';
  groundTint: string;
  foliage: 'palm' | 'pine' | 'dead' | 'spire' | 'none';
  bankRock: string;
  /** Tints for slab materials */
  stoneTint: string;
  ruinTint: string;
  tideTint: string;
  motes: {
    kind: 'pollen' | 'rain' | 'snow' | 'embers' | 'dust';
    color: string;
    count: number;
    size: number;
  };
  lightning?: boolean;
  flicker?: boolean;
  beacon: string;
  /**
   * Modelled map: the slabs and beaches come from the island kit (islands.glb) and the surroundings from
   * coco-atoll.glb instead of the code-built rocks, shores and trees.
   */
  modelled?: boolean;
}

export const THEMES: Record<MapTheme, ThemeSpec> = {
  tropical: {
    sky: 'atmo',
    sunElevation: 31,
    sunAzimuth: 32,
    sunColor: '#fff2d6',
    sunIntensity: 2.45,
    skyParams: { turbidity: 3.8, rayleigh: 1.45, mie: 0.005, mieG: 0.82 },
    envIntensity: 0.85,
    exposure: 1.05,
    hemi: { sky: '#b5e3ff', ground: '#1c443c', intensity: 0.65 },
    fog: { color: '#cfe6ee', near: 10, far: 80 },
    water: {
      shallow: '#189b96',
      deep: '#052533',
      scatter: '#2cd4bd',
      skyZenith: '#276ec2',
      skyHorizon: '#c7e6f5',
      sun: '#fff6dd',
      caustic: '#12382f',
      foam: '#ebf7fc',
      waveScale: 1,
      clarity: 1,
      lava: 0,
    },
    lakeBed: '#09272d',
    ridge: '#2a4a3e',
    ground: 'sand',
    groundTint: '#ffffff',
    foliage: 'palm',
    bankRock: '#737b74',
    stoneTint: '#ffffff',
    ruinTint: '#ffffff',
    tideTint: '#7fb3a4',
    motes: { kind: 'pollen', color: '#fff5c8', count: 420, size: 0.16 },
    beacon: '#38bdf8',
  },

  ruins: {
    sky: 'atmo',
    sunElevation: 12,
    sunAzimuth: -40,
    sunColor: '#ffc98a',
    sunIntensity: 2.6,
    skyParams: { turbidity: 7.5, rayleigh: 2.4, mie: 0.008, mieG: 0.86 },
    envIntensity: 0.7,
    exposure: 1.0,
    hemi: { sky: '#ffd9a8', ground: '#3a2a1c', intensity: 0.55 },
    fog: { color: '#e6c9a4', near: 8, far: 72 },
    water: {
      shallow: '#3f8f7a',
      deep: '#0b2a26',
      scatter: '#9fd8a0',
      skyZenith: '#5b7aa8',
      skyHorizon: '#f2c894',
      sun: '#ffd29a',
      caustic: '#2a3a20',
      foam: '#f4ead8',
      waveScale: 0.8,
      clarity: 1,
      lava: 0,
    },
    lakeBed: '#1a2a20',
    ridge: '#5a4a38',
    ground: 'sand',
    groundTint: '#f3dcc0',
    foliage: 'palm',
    bankRock: '#8a7a64',
    stoneTint: '#e8d8bf',
    ruinTint: '#f1dcc0',
    tideTint: '#8fb39a',
    motes: { kind: 'dust', color: '#ffd9a0', count: 360, size: 0.13 },
    beacon: '#fbbf24',
  },

  rapids: {
    sky: 'atmo',
    sunElevation: 42,
    sunAzimuth: 70,
    sunColor: '#f4f8ff',
    sunIntensity: 2.0,
    skyParams: { turbidity: 9, rayleigh: 0.9, mie: 0.012, mieG: 0.7 },
    envIntensity: 0.75,
    exposure: 1.02,
    hemi: { sky: '#cfe4f0', ground: '#1a3034', intensity: 0.75 },
    fog: { color: '#bccdd4', near: 8, far: 70 },
    water: {
      shallow: '#2a8f9a',
      deep: '#04202a',
      scatter: '#7fe3e0',
      skyZenith: '#7f9db2',
      skyHorizon: '#d4e2ea',
      sun: '#ffffff',
      caustic: '#103a3a',
      foam: '#f2fbff',
      waveScale: 1.45,
      clarity: 1,
      lava: 0,
    },
    lakeBed: '#06222a',
    ridge: '#34474a',
    ground: 'sand',
    groundTint: '#d8d4c8',
    foliage: 'pine',
    bankRock: '#6b7678',
    stoneTint: '#d9e0e2',
    ruinTint: '#d0d6d8',
    tideTint: '#7fa7b3',
    motes: { kind: 'dust', color: '#e6f4ff', count: 300, size: 0.12 },
    beacon: '#22d3ee',
  },

  storm: {
    sky: 'gradient',
    sunElevation: 55,
    sunAzimuth: 20,
    sunColor: '#a9b8d6',
    sunIntensity: 1.0,
    dome: { top: '#0b0f1a', horizon: '#3a4558', bottom: '#151a22' },
    envIntensity: 0.45,
    exposure: 1.15,
    hemi: { sky: '#6d7c99', ground: '#10161c', intensity: 0.9 },
    fog: { color: '#283141', near: 5, far: 58 },
    water: {
      shallow: '#2c4a55',
      deep: '#060c12',
      scatter: '#58808e',
      skyZenith: '#1a2130',
      skyHorizon: '#4c5a70',
      sun: '#c8d4f0',
      caustic: '#0a1418',
      foam: '#cfd8e2',
      waveScale: 2.1,
      clarity: 1,
      lava: 0,
    },
    lakeBed: '#05090c',
    ridge: '#1b232c',
    ground: 'sand',
    groundTint: '#9a958c',
    foliage: 'dead',
    bankRock: '#4e555c',
    stoneTint: '#a4aab0',
    ruinTint: '#a19c94',
    tideTint: '#6f8a92',
    motes: { kind: 'rain', color: '#b8c8e0', count: 1400, size: 0.05 },
    lightning: true,
    beacon: '#facc15',
  },

  volcanic: {
    sky: 'gradient',
    sunElevation: 25,
    sunAzimuth: -20,
    sunColor: '#ff9a5a',
    sunIntensity: 1.5,
    dome: { top: '#150606', horizon: '#6a1f0c', bottom: '#1c0703' },
    envIntensity: 0.5,
    exposure: 1.1,
    hemi: { sky: '#ff8a5a', ground: '#2a0a04', intensity: 0.6 },
    fog: { color: '#3c160b', near: 6, far: 64 },
    water: {
      shallow: '#ff7a1a',
      deep: '#5a0e02',
      scatter: '#ffd27a',
      skyZenith: '#2a0a06',
      skyHorizon: '#7a2a10',
      sun: '#ffb070',
      caustic: '#ff9a30',
      foam: '#ffdf9a',
      waveScale: 0.35,
      clarity: 1,
      lava: 1,
    },
    lakeBed: '#200602',
    ridge: '#1d1412',
    ridgeEmissive: '#3a0a02',
    ground: 'ash',
    groundTint: '#5b524e',
    foliage: 'spire',
    bankRock: '#2a2422',
    stoneTint: '#5a5250',
    ruinTint: '#6a5a52',
    tideTint: '#4d4440',
    motes: { kind: 'embers', color: '#ff8a3a', count: 520, size: 0.12 },
    beacon: '#fb923c',
  },

  frozen: {
    sky: 'atmo',
    sunElevation: 8,
    sunAzimuth: 50,
    sunColor: '#ffe0c8',
    sunIntensity: 2.2,
    skyParams: { turbidity: 2.2, rayleigh: 3.0, mie: 0.004, mieG: 0.8 },
    envIntensity: 1.0,
    exposure: 1.0,
    hemi: { sky: '#dbe9ff', ground: '#5a6a80', intensity: 0.8 },
    fog: { color: '#d4dfec', near: 8, far: 70 },
    water: {
      shallow: '#3a6e86',
      deep: '#08141f',
      scatter: '#9ad0e6',
      skyZenith: '#4a6c9c',
      skyHorizon: '#e0e8f4',
      sun: '#fff0e0',
      caustic: '#16303a',
      foam: '#f4faff',
      waveScale: 0.45,
      clarity: 1,
      lava: 0,
    },
    lakeBed: '#06121a',
    ridge: '#b8c6d6',
    ground: 'snow',
    groundTint: '#ffffff',
    foliage: 'pine',
    bankRock: '#c4ceda',
    stoneTint: '#c8d2de',
    ruinTint: '#c0cad6',
    tideTint: '#9ab4c8',
    motes: { kind: 'snow', color: '#ffffff', count: 900, size: 0.09 },
    beacon: '#60a5fa',
  },

  atoll: {
    sky: 'atmo',
    sunElevation: 38,
    sunAzimuth: 24,
    sunColor: '#fff0d2',
    sunIntensity: 2.5,
    skyParams: { turbidity: 3.2, rayleigh: 1.35, mie: 0.005, mieG: 0.82 },
    envIntensity: 0.8,
    exposure: 1.05,
    hemi: { sky: '#bfe6ff', ground: '#2a4a2c', intensity: 0.75 },
    fog: { color: '#cfe6ee', near: 22, far: 110 },
    water: {
      shallow: '#1aa69c',
      deep: '#06303d',
      scatter: '#33dcc4',
      skyZenith: '#2a72c4',
      skyHorizon: '#c7e6f5',
      sun: '#fff6dd',
      caustic: '#13403a',
      foam: '#eef9fb',
      waveScale: 0.9,
      clarity: 0.95,
      lava: 0,
    },
    lakeBed: '#0b3a3a',
    ridge: '#2a4a3e',
    ground: 'sand',
    groundTint: '#ffffff',
    foliage: 'none',
    bankRock: '#737b74',
    stoneTint: '#ffffff',
    ruinTint: '#ffffff',
    tideTint: '#7fb3a4',
    motes: { kind: 'pollen', color: '#fff5c8', count: 320, size: 0.15 },
    beacon: '#38bdf8',
    modelled: true,
  },

  poolrooms: {
    sky: 'indoor',
    sunElevation: 82,
    sunAzimuth: 10,
    sunColor: '#fff6e0',
    sunIntensity: 1.25,
    envIntensity: 0.9,
    exposure: 1.0,
    hemi: { sky: '#fff4d8', ground: '#7fb8c0', intensity: 1.05 },
    fog: { color: '#d2e2da', near: 5, far: 52 },
    water: {
      shallow: '#7fe3ea',
      deep: '#2a9aac',
      scatter: '#c8fbff',
      skyZenith: '#e8efe0',
      skyHorizon: '#f4f2e0',
      sun: '#fffbe8',
      caustic: '#3ab0b8',
      foam: '#ffffff',
      waveScale: 0.12,
      clarity: 0.45,
      lava: 0,
    },
    lakeBed: '#ffffff',
    ridge: '#000000',
    ground: 'tile',
    groundTint: '#ffffff',
    foliage: 'none',
    bankRock: '#ffffff',
    stoneTint: '#ffffff',
    ruinTint: '#ffffff',
    tideTint: '#e6f6f6',
    motes: { kind: 'dust', color: '#fff8e0', count: 260, size: 0.08 },
    flicker: true,
    beacon: '#4ade80',
  },
};
