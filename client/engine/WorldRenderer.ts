import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { GameMode, MapDefinition, SlabDefinition, SlabRuntimeState } from '@shared/types';
import { ventPhaseAt, VENT_ERUPT_TIME, VENT_WARN_TIME } from '@shared/simulation';
import { TextureFactory, type PBRTextureSet } from './TextureFactory';
import { WaterSystem } from './WaterSystem';
import { THEMES, type ThemeSpec } from './Themes';
import { SoundEngine } from '../audio/SoundEngine';
import { StaticBatcher, mergeGroupInPlace } from './StaticBatcher';
import { IslandRenderer } from './IslandRenderer';
import { AtollSceneryRenderer } from './AtollScenery';

interface SlabMeshEntry {
  def: SlabDefinition;
  group: THREE.Group;
  mainMat: THREE.MeshStandardMaterial;
  beaconMat?: THREE.MeshStandardMaterial;
  flagMesh?: THREE.Mesh;
  runeMat?: THREE.MeshStandardMaterial;
  /** Lava vent core + eruption plume */
  ventCoreMat?: THREE.MeshStandardMaterial;
  ventPlume?: THREE.Mesh;
  ventPlumeMat?: THREE.MeshBasicMaterial;
}

function pseudoNoise3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 2.1 + seed) * Math.cos(z * 1.9 - seed * 0.7) + Math.sin((x + z) * 3.7 + y * 2.3 + seed * 1.3) * 0.5;
  return n / 1.5;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * Generates an organic flat-topped rocky boulder slab whose walkable upper plateau
 * matches the simulation's width x depth footprint while featuring craggy natural sides.
 * `cap` optionally whitens the top band (snow).
 */
function createSculptedSlabGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number,
  isRuin: boolean,
  cap?: [number, number, number]
): THREE.BufferGeometry {
  const radialSegs = isRuin ? 16 : 24;
  const heightSegs = 6;
  const geo = new THREE.CylinderGeometry(1, 1.08, height, radialSegs, heightSegs, false);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    let vy = pos.getY(i);
    const vz = pos.getZ(i);

    const angle = Math.atan2(vz, vx);
    const radius = Math.hypot(vx, vz);
    const normY = (vy + height * 0.5) / height;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const p = isRuin ? 5.0 : 3.2;
    const squircle = Math.pow(Math.pow(Math.abs(cosA), p) + Math.pow(Math.abs(sinA), p), -1 / p);

    let sx = vx * squircle * halfW;
    let sz = vz * squircle * halfD;

    if (radius > 0.05) {
      const sideNoise = pseudoNoise3(sx * 0.9, vy * 1.7, sz * 0.9, seed);
      const crag = isRuin ? 0.05 : 0.14;
      const sideFactor = Math.sin(normY * Math.PI);
      sx += cosA * sideNoise * crag * halfW * (0.35 + sideFactor);
      sz += sinA * sideNoise * crag * halfD * (0.35 + sideFactor);
      if (normY > 0.88) {
        sx *= 0.97;
        sz *= 0.97;
      }
    }

    if (normY > 0.95) {
      vy = height * 0.5 + pseudoNoise3(sx * 0.8, 0, sz * 0.8, seed + 5) * 0.015;
    }
    vy -= height * 0.5;
    pos.setXYZ(i, sx, vy, sz);

    const wetness = Math.max(0, Math.min(1, 1 - normY * 0.85));
    const shade = 1.0 - wetness * 0.42;
    let r = shade;
    let g = shade * (1.0 - wetness * 0.04);
    let b = shade * (1.0 - wetness * 0.08);
    if (cap) {
      const capT = Math.max(0, Math.min(1, (normY - 0.72) / 0.2 + pseudoNoise3(sx, 0, sz, seed + 9) * 0.4));
      r = r * (1 - capT) + cap[0] * capT;
      g = g * (1 - capT) + cap[1] * capT;
      b = b * (1 - capT) + cap[2] * capT;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function createSculptedBoulderGeometry(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 24, 18);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = pseudoNoise3(x * 0.65, y * 0.65, z * 0.65, seed);
    const n2 = pseudoNoise3(x * 1.4, y * 1.4, z * 1.4, seed + 19.1) * 0.35;
    const disp = 1 + (n + n2) * 0.22;
    pos.setXYZ(i, x * disp, y * disp * 0.72, z * disp);
  }
  geo.computeVertexNormals();
  return geo;
}

function pbrMaterial(tex: PBRTextureSet, params: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normalMap,
    roughnessMap: tex.roughnessMap,
    ...params,
  });
}

/** Stylised gradient sky dome for storm / volcanic themes. */
function createGradientDome(top: string, horizon: string, bottom: string): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(top) },
      uHorizon: { value: new THREE.Color(horizon) },
      uBottom: { value: new THREE.Color(bottom) },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uBottom;
      uniform float uFlash;
      varying vec3 vDir;
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float y = vDir.y;
        vec3 col = y > 0.0 ? mix(uHorizon, uTop, smoothstep(0.02, 0.75, y)) : mix(uHorizon, uBottom, pow(-y, 0.5));
        // Brooding cloud banks
        vec2 uv = vDir.xz / max(0.12, y + 0.25) * 1.6;
        float c = n(uv) * 0.6 + n(uv * 2.3) * 0.3 + n(uv * 5.1) * 0.1;
        col = mix(col, col * 1.5 + uHorizon * 0.15, smoothstep(0.45, 0.85, c) * smoothstep(-0.05, 0.25, y) * 0.55);
        col += vec3(0.75, 0.8, 1.0) * uFlash * smoothstep(-0.1, 0.4, y) * (0.4 + c);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  dome.frustumCulled = false;
  return dome;
}

export class WorldRenderer {
  public readonly root = new THREE.Group();
  public readonly water: WaterSystem;
  public readonly sunDirection = new THREE.Vector3(0.45, 0.52, 0.72).normalize();
  public readonly theme: ThemeSpec;

  private readonly slabEntries = new Map<string, SlabMeshEntry>();
  private sky: Sky | null = null;
  private haze: THREE.Mesh | null = null;
  private camX = 0;
  private camZ = 0;
  private focusX = 0;
  private startShoreGroup!: THREE.Group;
  private finishShoreGroup!: THREE.Group;
  private startShoreBaseY = 0;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private readonly map: MapDefinition;
  private readonly mode: GameMode;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private shadowHalfSize = 0;
  private focusZ = 0;
  private readonly disposables: Array<{ dispose(): void }> = [];

  // Ambient particles (pollen / rain / snow / embers / dust) kept around the focus point
  private motes: THREE.Points | THREE.LineSegments | null = null;
  private moteSeeds: Float32Array | null = null;
  private readonly moteBox = { w: 60, h: 14, d: 90 };

  // Storm lightning
  private dome: THREE.Mesh | null = null;
  private flashLight: THREE.DirectionalLight | null = null;
  private flash = 0;
  private nextLightning = 6;
  private thunderAt = -1;

  // Poolrooms fluorescent flicker
  private panelMat: THREE.MeshStandardMaterial | null = null;
  private flickerTimer = 4;
  private flickerLeft = 0;
  private blackoutLeft = 0;
  private nextBlackout = 28;

  private readonly scene: THREE.Scene;
  /** Static scenery is merged into one mesh per material after construction */
  private readonly batcher = new StaticBatcher();
  private readonly baseHemi: number;
  private readonly baseSun: number;
  /** Modelled maps (theme.modelled): instanced island kit + the modelled surroundings */
  private islands: IslandRenderer | null = null;
  private scenery: AtollSceneryRenderer | null = null;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    map: MapDefinition,
    mode: GameMode,
    highQuality = true
  ) {
    this.map = map;
    this.mode = mode;
    this.scene = scene;
    this.theme = THEMES[map.theme ?? 'tropical'];
    const th = this.theme;

    const el = THREE.MathUtils.degToRad(th.sunElevation);
    const az = THREE.MathUtils.degToRad(th.sunAzimuth);
    this.sunDirection.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();

    renderer.toneMappingExposure = th.exposure;
    scene.fog = new THREE.Fog(th.fog.color, th.fog.near, th.fog.far);
    scene.background = th.sky === 'indoor' ? new THREE.Color(th.fog.color) : null;

    this.buildSkyAndEnvironment(scene, renderer);
    this.buildLighting(map, highQuality);
    this.baseHemi = th.hemi.intensity;
    this.baseSun = th.sunIntensity;

    this.water = new WaterSystem(map.lakeWidth, map.courseLength, this.sunDirection, highQuality, th);
    this.root.add(this.water.mesh);

    this.buildLakeBed(map);
    if (th.sky === 'indoor') {
      this.buildPoolroomsInterior(map);
    } else if (!th.modelled) {
      this.buildHorizonHaze();
    }
    if (th.modelled) {
      this.buildModelledWorld(map, mode, highQuality);
    } else {
      this.buildShores(map, mode);
      if (th.sky !== 'indoor') this.buildPerimeter(map);
      this.buildSlabs(map.slabs);
    }
    this.buildAmbientMotes(highQuality);
    this.batcher.flush(this.root);

    scene.add(this.root);
  }

  /**
   * Keeps the sun's shadow frustum tightly centred on the action so shadows
   * stay crisp on long courses instead of being smeared over the whole lake.
   */
  public followFocus(x: number, z: number, halfSize = 20): void {
    this.focusZ = z;
    this.focusX = x;
    const dist = 60;
    this.sun.position.set(x + this.sunDirection.x * dist, this.sunDirection.y * dist, z + this.sunDirection.z * dist);
    this.sun.target.position.set(x, 0, z);
    this.sun.target.updateMatrixWorld();
    if (this.shadowHalfSize !== halfSize) {
      this.shadowHalfSize = halfSize;
      const cam = this.sun.shadow.camera;
      cam.left = -halfSize;
      cam.right = halfSize;
      cam.top = halfSize;
      cam.bottom = -halfSize;
      cam.near = 15;
      cam.far = 120;
      cam.updateProjectionMatrix();
    }
  }

  private addStatic(obj: THREE.Object3D): void {
    this.batcher.add(obj);
  }

  /** Camera far plane for this theme: just past the fog, so nothing beyond it is ever drawn. */
  public get viewDistance(): number {
    return this.theme.fog.far + 25;
  }

  private skyRadius(): number {
    return this.viewDistance * 0.9;
  }

  /**
   * A soft wall of haze at the edge of visibility: fog colour at the waterline
   * fading out a few degrees above the horizon, so the far shore, distant
   * scenery and the sky all melt into the same murk.
   */
  private buildHorizonHaze(): void {
    const r = this.theme.fog.far * 0.92;
    const h = r * 0.45;
    const geo = new THREE.CylinderGeometry(r, r, h, 48, 1, true);
    geo.translate(0, h * 0.5 - 6, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
      uniforms: { uColor: { value: new THREE.Color(this.theme.fog.color) }, uH: { value: h }, uBase: { value: -6 } },
      vertexShader: /* glsl */ `
        varying float vY;
        void main() {
          vY = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uH;
        uniform float uBase;
        varying float vY;
        void main() {
          float t = clamp((vY - uBase) / uH, 0.0, 1.0);
          float a = 1.0 - smoothstep(0.12, 0.85, t);
          gl_FragColor = vec4(uColor, a);
        }
      `,
    });
    this.haze = new THREE.Mesh(geo, mat);
    this.haze.renderOrder = -1;
    this.haze.frustumCulled = false;
    this.root.add(this.haze);
    this.disposables.push(geo, mat);
  }

  /** Per-frame: keep sky, haze band and the water tile centred on the camera; drives culling. */
  public updateCamera(camera: THREE.Camera): void {
    const p = camera.position;
    this.camX = p.x;
    this.camZ = p.z;
    this.sky?.position.set(p.x, 0, p.z);
    this.dome?.position.set(p.x, 0, p.z);
    this.haze?.position.set(p.x, 0, p.z);
    this.water.follow(p.x, p.z);
    this.scenery?.update(camera, performance.now() * 0.001);
  }

  // ---------------------------------------------------------------------------
  // Modelled maps: island kit + modelled surroundings (Coco Atoll)
  // ---------------------------------------------------------------------------

  private buildModelledWorld(map: MapDefinition, mode: GameMode, highQuality: boolean): void {
    this.startShoreGroup = new THREE.Group();
    this.finishShoreGroup = new THREE.Group();
    this.startShoreBaseY = 0;
    this.root.add(this.startShoreGroup, this.finishShoreGroup);
    if (mode === 'last_survivor') this.finishShoreGroup.position.y = -2.8;
    else {
      // flames for the finish gate's torch bowls (the gate itself is in the island kit)
      const flameMat = new THREE.MeshStandardMaterial({ color: '#fde047', emissive: '#f97316', emissiveIntensity: 2.2 });
      const flameGeo = new THREE.SphereGeometry(0.24, 8, 6);
      for (const sx of [-5.4, 5.4]) {
        const torch = new THREE.Mesh(flameGeo, flameMat);
        torch.position.set(sx, map.shoreHeight + 4.5, map.courseLength - 0.6);
        this.finishShoreGroup.add(torch);
      }
      this.disposables.push(flameMat, flameGeo);
    }

    this.islands = new IslandRenderer(map, mode, this.startShoreGroup, this.finishShoreGroup, highQuality);
    this.root.add(this.islands.root);
    this.scenery = new AtollSceneryRenderer(this.theme.fog.far, highQuality);
    this.root.add(this.scenery.root);
    this.buildCheckpointMarkers(map.slabs);
  }

  /** Post, beacon and flag on each checkpoint key (the island itself is instanced by IslandRenderer). */
  private buildCheckpointMarkers(slabs: SlabDefinition[]): void {
    const th = this.theme;
    const postMat = new THREE.MeshStandardMaterial({ color: '#6a4c32', roughness: 0.9 });
    const postGeo = new THREE.CylinderGeometry(0.12, 0.18, 2.35, 6);
    const flameGeo = new THREE.OctahedronGeometry(0.28, 0);
    const flagGeo = new THREE.PlaneGeometry(1.1, 0.55, 4, 1);
    const flagMat = new THREE.MeshStandardMaterial({ color: th.beacon, roughness: 0.8, side: THREE.DoubleSide });
    this.disposables.push(postGeo, flameGeo, flagGeo, flagMat);
    for (const def of slabs) {
      if (def.type !== 'checkpoint') continue;
      const group = new THREE.Group();
      group.position.set(def.x, def.y, def.z);
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(def.width * 0.36, 1.1, 0);
      post.castShadow = true;
      const beaconMat = new THREE.MeshStandardMaterial({ color: th.beacon, emissive: th.beacon, emissiveIntensity: 1.4, roughness: 0.2 });
      const flame = new THREE.Mesh(flameGeo, beaconMat);
      flame.position.set(def.width * 0.36, 2.45, 0);
      const flagMesh = new THREE.Mesh(flagGeo, flagMat);
      flagMesh.position.set(def.width * 0.36 + 0.56, 2.05, 0);
      group.add(post, flame, flagMesh);
      this.root.add(group);
      // shared post material as mainMat: checkpoints never crumble, so it is never flashed
      this.slabEntries.set(def.id, { def, group, mainMat: postMat, beaconMat, flagMesh });
    }
    this.disposables.push(postMat);
  }

  // ---------------------------------------------------------------------------
  // Sky, light, atmosphere
  // ---------------------------------------------------------------------------

  private buildSkyAndEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const th = this.theme;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();

    if (th.sky === 'atmo') {
      const p = th.skyParams!;
      const sky = new Sky();
      sky.scale.setScalar(this.skyRadius());
      this.sky = sky;
      const u = sky.material.uniforms;
      u['turbidity'].value = p.turbidity;
      u['rayleigh'].value = p.rayleigh;
      u['mieCoefficient'].value = p.mie;
      u['mieDirectionalG'].value = p.mieG;
      u['sunPosition'].value.copy(this.sunDirection);
      this.root.add(sky);

      const skyClone = new Sky();
      skyClone.scale.setScalar(100);
      Object.assign(skyClone.material.uniforms, {
        turbidity: { value: p.turbidity },
        rayleigh: { value: p.rayleigh },
        mieCoefficient: { value: p.mie },
        mieDirectionalG: { value: p.mieG },
        sunPosition: { value: this.sunDirection.clone() },
      });
      envScene.add(skyClone);
      this.envRT = pmrem.fromScene(envScene, 0.03);
    } else if (th.sky === 'gradient') {
      const d = th.dome!;
      this.dome = createGradientDome(d.top, d.horizon, d.bottom);
      this.dome.scale.setScalar(this.skyRadius());
      this.root.add(this.dome);
      const envDome = createGradientDome(d.top, d.horizon, d.bottom);
      envDome.scale.setScalar(80);
      envScene.add(envDome);
      this.envRT = pmrem.fromScene(envScene, 0.04);
    } else {
      const room = new RoomEnvironment();
      this.envRT = pmrem.fromScene(room, 0.04);
      room.dispose?.();
    }

    scene.environment = this.envRT.texture;
    scene.environmentIntensity = th.envIntensity;
    pmrem.dispose();
    renderer.setRenderTarget(null);
  }

  private buildLighting(map: MapDefinition, highQuality: boolean): void {
    const th = this.theme;
    this.hemi = new THREE.HemisphereLight(th.hemi.sky, th.hemi.ground, th.hemi.intensity);
    this.root.add(this.hemi);

    const sun = new THREE.DirectionalLight(th.sunColor, th.sunIntensity);
    this.sun = sun;
    const centerZ = map.courseLength * 0.5;
    sun.position.set(this.sunDirection.x * 75, this.sunDirection.y * 75, centerZ + this.sunDirection.z * 45);
    sun.target.position.set(0, 0, centerZ);
    sun.castShadow = true;
    const shadowSize = highQuality ? 2048 : 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.root.add(sun);
    this.root.add(sun.target);

    if (th.lightning) {
      this.flashLight = new THREE.DirectionalLight('#dfe8ff', 0);
      this.flashLight.position.set(-30, 80, 40);
      this.root.add(this.flashLight);
    }
  }

  // ---------------------------------------------------------------------------
  // Terrain & scenery
  // ---------------------------------------------------------------------------

  private buildLakeBed(map: MapDefinition): void {
    const th = this.theme;
    const bedGeo = new THREE.PlaneGeometry(map.lakeWidth + 140, map.courseLength + 160);
    bedGeo.rotateX(-Math.PI / 2);
    let bedMat: THREE.MeshStandardMaterial;
    let depth = -3.5;
    if (th.ground === 'tile') {
      // Visible pool floor through the clear water
      const tile = TextureFactory.getPoolTileSet(Math.round((map.lakeWidth + 140) / 3), Math.round((map.courseLength + 160) / 3), 6);
      bedMat = pbrMaterial(tile, { color: '#d8f2f2', roughness: 0.3 });
      depth = -2.4;
    } else {
      bedMat = new THREE.MeshStandardMaterial({ color: th.lakeBed, roughness: 0.96 });
    }
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.set(0, depth, map.courseLength * 0.5);
    bed.receiveShadow = th.ground === 'tile';
    this.root.add(bed);
    this.disposables.push(bedGeo, bedMat);
  }

  private groundSet(repeatX: number, repeatY: number): PBRTextureSet {
    const g = this.theme.ground;
    if (g === 'snow') return TextureFactory.getSnowSet(repeatX, repeatY);
    return TextureFactory.getSandSet(repeatX, repeatY);
  }

  private buildTerrainShoreMesh(
    width: number,
    depth: number,
    shoreHeight: number,
    slopeForward: boolean,
    sandMat: THREE.MeshStandardMaterial
  ): THREE.Mesh {
    const lush = this.theme.foliage === 'palm';
    const segX = 28;
    const segZ = 18;
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const t = (z + depth * 0.5) / depth;
      const edgeT = slopeForward ? t : 1 - t;

      let y = shoreHeight;
      if (edgeT > 0.72) {
        const slope = (edgeT - 0.72) / 0.28;
        y = shoreHeight - slope * slope * 1.45;
      } else {
        const inland = Math.max(0, 0.45 - edgeT) * 2.2;
        y += inland * inland * 0.75 + pseudoNoise3(x * 0.18, 0, z * 0.22, 42) * 0.16;
      }
      pos.setY(i, y);

      const wetness = Math.max(0, Math.min(1, (0.35 - y) * 1.6));
      const grassiness = lush ? Math.max(0, Math.min(1, (y - (shoreHeight + 0.35)) * 1.1)) : 0;
      let r = 1.0 - wetness * 0.36;
      let g = 1.0 - wetness * 0.38;
      let b = 1.0 - wetness * 0.42;
      r = r * (1 - grassiness * 0.65) + 0.35 * grassiness * 0.65;
      g = g * (1 - grassiness * 0.65) + 0.62 * grassiness * 0.65;
      b = b * (1 - grassiness * 0.65) + 0.24 * grassiness * 0.65;
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, sandMat);
    mesh.receiveShadow = true;
    this.disposables.push(geo);
    return mesh;
  }

  private buildShores(map: MapDefinition, mode: GameMode): void {
    const th = this.theme;
    if (th.ground === 'tile') {
      this.buildPoolDecks(map, mode);
      return;
    }

    const groundTex = this.groundSet(7, 4);
    const woodTex = TextureFactory.getWoodSet();
    const sandMat = pbrMaterial(groundTex, {
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.88,
      vertexColors: true,
      color: th.groundTint,
    });
    const woodMat = pbrMaterial(woodTex, {
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 0.78,
      color: th.ground === 'ash' ? '#5a4a40' : th.ground === 'snow' ? '#c9c4bd' : '#ffffff',
    });
    this.disposables.push(sandMat, woodMat);

    this.startShoreGroup = new THREE.Group();
    const startMesh = this.buildTerrainShoreMesh(map.lakeWidth + 16, map.startShoreDepth + 6.5, map.shoreHeight, true, sandMat);
    startMesh.position.set(0, 0, 2.2 - (map.startShoreDepth + 6.5) * 0.5 + 1.8);
    this.startShoreGroup.add(startMesh);
    this.addTimberPierEdge(this.startShoreGroup, map.lakeWidth - 4, map.shoreHeight, 1.95, woodMat);
    this.startShoreBaseY = 0;
    this.root.add(this.startShoreGroup);

    this.finishShoreGroup = new THREE.Group();
    const finishMesh = this.buildTerrainShoreMesh(map.lakeWidth + 16, map.finishShoreDepth + 6.5, map.shoreHeight, false, sandMat);
    finishMesh.position.set(0, 0, map.courseLength - 2.2 + (map.finishShoreDepth + 6.5) * 0.5 - 1.8);
    this.finishShoreGroup.add(finishMesh);
    this.addTimberPierEdge(this.finishShoreGroup, map.lakeWidth - 4, map.shoreHeight, map.courseLength - 1.95, woodMat);

    if (mode !== 'last_survivor') {
      const postGeo = new THREE.CylinderGeometry(0.18, 0.25, 4.4, 10);
      const leftP = new THREE.Mesh(postGeo, woodMat);
      leftP.position.set(-5.4, map.shoreHeight + 2.0, map.courseLength - 0.6);
      leftP.rotation.z = -0.05;
      leftP.castShadow = true;
      const rightP = new THREE.Mesh(postGeo, woodMat);
      rightP.position.set(5.4, map.shoreHeight + 2.0, map.courseLength - 0.6);
      rightP.rotation.z = 0.05;
      rightP.castShadow = true;
      const crossBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 11.4, 10), woodMat);
      crossBeam.rotation.z = Math.PI / 2;
      crossBeam.position.set(0, map.shoreHeight + 4.05, map.courseLength - 0.6);
      crossBeam.castShadow = true;

      const bannerMat = new THREE.MeshStandardMaterial({ color: th.beacon, roughness: 0.72, side: THREE.DoubleSide });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 0.95, 16, 2), bannerMat);
      const bPos = banner.geometry.attributes.position;
      for (let i = 0; i < bPos.count; i++) bPos.setZ(i, Math.sin(bPos.getX(i) * 0.9) * 0.12);
      banner.geometry.computeVertexNormals();
      banner.position.set(0, map.shoreHeight + 3.45, map.courseLength - 0.58);

      const flameMat = new THREE.MeshStandardMaterial({ color: '#fde047', emissive: '#f97316', emissiveIntensity: 2.2 });
      for (const sx of [-5.4, 5.4]) {
        const torch = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), flameMat);
        torch.position.set(sx, map.shoreHeight + 4.35, map.courseLength - 0.6);
        this.finishShoreGroup.add(torch);
      }
      this.finishShoreGroup.add(leftP, rightP, crossBeam, banner);
    } else {
      this.finishShoreGroup.position.y = -2.8;
    }
    this.root.add(this.finishShoreGroup);
  }

  private addTimberPierEdge(
    parent: THREE.Group,
    spanWidth: number,
    shoreHeight: number,
    zPos: number,
    woodMat: THREE.MeshStandardMaterial
  ): void {
    const logCount = Math.floor(spanWidth / 0.55);
    const plankGeo = new THREE.CylinderGeometry(0.14, 0.15, 1.35, 8);
    plankGeo.rotateX(Math.PI / 2);
    const planks = new THREE.InstancedMesh(plankGeo, woodMat, logCount);
    planks.castShadow = true;
    planks.receiveShadow = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < logCount; i++) {
      const x = -spanWidth * 0.5 + (i + 0.5) * (spanWidth / logCount);
      dummy.position.set(x, shoreHeight - 0.07, zPos);
      dummy.rotation.set(0, (((i * 7) % 3) - 1) * 0.02, 0);
      dummy.updateMatrix();
      planks.setMatrixAt(i, dummy.matrix);
    }
    parent.add(planks);

    const pilingGeo = new THREE.CylinderGeometry(0.17, 0.2, 1.75, 8);
    const pilingXs: number[] = [];
    for (let px = -spanWidth * 0.45; px <= spanWidth * 0.45; px += 6.5) pilingXs.push(px);
    const pilings = new THREE.InstancedMesh(pilingGeo, woodMat, pilingXs.length);
    pilingXs.forEach((px, i) => {
      dummy.position.set(px, shoreHeight - 0.1, zPos);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pilings.setMatrixAt(i, dummy.matrix);
    });
    pilings.castShadow = true;
    parent.add(pilings);
    this.disposables.push(plankGeo, pilingGeo);
  }

  // --- Vegetation / scenery per theme ------------------------------------------

  private palmMats: { bark: THREE.MeshStandardMaterial; frond: THREE.MeshStandardMaterial; coco: THREE.MeshStandardMaterial } | null = null;

  private createRealisticPalmTree(seed: number, scale: number): THREE.Group {
    if (!this.palmMats) {
      const bark = TextureFactory.getBarkSet();
      this.palmMats = {
        bark: pbrMaterial(bark, { roughness: 0.9 }),
        frond: new THREE.MeshStandardMaterial({
          map: TextureFactory.getPalmFrondTexture(),
          alphaTest: 0.32,
          side: THREE.DoubleSide,
          roughness: 0.72,
          color: this.theme.ground === 'sand' && this.theme.groundTint !== '#ffffff' ? '#d8c890' : '#ffffff',
        }),
        coco: new THREE.MeshStandardMaterial({ color: '#4d3219', roughness: 0.85 }),
      };
      this.disposables.push(this.palmMats.bark, this.palmMats.frond, this.palmMats.coco);
    }
    const { bark: barkMat, frond: frondMat, coco: cocoMat } = this.palmMats;
    const tree = new THREE.Group();

    const leanX = Math.sin(seed * 1.7) * 1.1;
    const leanZ = Math.cos(seed * 2.3) * 0.9;
    const height = 5.6 * scale;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(leanX * 0.25, height * 0.35, leanZ * 0.25),
      new THREE.Vector3(leanX * 0.65, height * 0.72, leanZ * 0.65),
      new THREE.Vector3(leanX, height, leanZ),
    ]);

    const trunkGeo = new THREE.TubeGeometry(curve, 12, 0.22 * scale, 8, false);
    const tPos = trunkGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const y = tPos.getY(i);
      const frac = Math.max(0, Math.min(1, y / height));
      const spine = curve.getPoint(frac);
      const taper = 1.18 - frac * 0.55;
      tPos.setX(i, spine.x + (tPos.getX(i) - spine.x) * taper);
      tPos.setZ(i, spine.z + (tPos.getZ(i) - spine.z) * taper);
    }
    trunkGeo.computeVertexNormals();
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    const frondGeo = new THREE.PlaneGeometry(1.45 * scale, 3.3 * scale, 3, 10);
    frondGeo.translate(0, 1.65 * scale, 0);
    const fPos = frondGeo.attributes.position;
    for (let i = 0; i < fPos.count; i++) {
      const y = fPos.getY(i);
      // Clamp: the base row can land at -1e-16 after translate, and pow(negative, 1.6) is NaN
      const t = Math.max(0, y / (3.3 * scale));
      const zArch = Math.pow(t, 1.6) * 1.45 * scale;
      const yDrop = -Math.pow(Math.max(0, t - 0.35), 2) * 2.2 * scale;
      fPos.setZ(i, fPos.getZ(i) + zArch);
      fPos.setY(i, y + yDrop);
    }
    frondGeo.rotateX(Math.PI * 0.34);
    frondGeo.computeVertexNormals();

    const crownGroup = new THREE.Group();
    crownGroup.position.set(leanX, height - 0.08 * scale, leanZ);
    const frondCount = 10;
    for (let i = 0; i < frondCount; i++) {
      const frond = new THREE.Mesh(frondGeo, frondMat);
      frond.rotation.y = (i / frondCount) * Math.PI * 2 + (seed % 1);
      frond.rotation.x = i % 2 === 0 ? -0.18 : 0.08;
      frond.castShadow = true;
      crownGroup.add(frond);
    }
    const cocoGeo = new THREE.SphereGeometry(0.17 * scale, 8, 8);
    for (let c = 0; c < 3; c++) {
      const coco = new THREE.Mesh(cocoGeo, cocoMat);
      const ca = (c / 3) * Math.PI * 2 + seed;
      coco.position.set(Math.cos(ca) * 0.24 * scale, -0.18 * scale, Math.sin(ca) * 0.24 * scale);
      crownGroup.add(coco);
    }
    tree.add(crownGroup);
    return tree;
  }

  /** Instanced conifers (snow-dusted on frozen maps). */
  private buildPines(spots: Array<{ x: number; y: number; z: number; s: number }>): void {
    const snowy = this.theme.ground === 'snow';
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.6, 7);
    trunkGeo.translate(0, 0.8, 0);
    const coneGeos = [0, 1, 2].map((k) => {
      const g = new THREE.ConeGeometry(1.7 - k * 0.42, 2.2, 9, 1);
      g.translate(0, 1.6 + k * 1.15, 0);
      return g;
    });
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#4a3424', roughness: 0.95 });
    const needleMat = new THREE.MeshStandardMaterial({ color: snowy ? '#d6e2ea' : '#1f4a35', roughness: 0.85 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
    const cones = coneGeos.map((g) => new THREE.InstancedMesh(g, needleMat, spots.length));
    const dummy = new THREE.Object3D();
    spots.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.x * 0.7 + p.z, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      for (const c of cones) c.setMatrixAt(i, dummy.matrix);
    });
    trunks.castShadow = true;
    for (const c of cones) c.castShadow = true;
    this.root.add(trunks, ...cones);
    this.disposables.push(trunkGeo, ...coneGeos, trunkMat, needleMat);
  }

  /** Storm-blasted bare trees. */
  private buildDeadTrees(spots: Array<{ x: number; y: number; z: number; s: number }>): void {
    const mat = new THREE.MeshStandardMaterial({ color: '#3a3532', roughness: 0.95 });
    this.disposables.push(mat);
    for (const p of spots) {
      const tree = new THREE.Group();
      const seed = p.x * 1.3 + p.z * 0.7;
      const trunkCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.sin(seed) * 0.4, 2.2, Math.cos(seed) * 0.3),
        new THREE.Vector3(Math.sin(seed * 2) * 0.9, 4.6, Math.cos(seed * 1.5) * 0.6),
      ]);
      const trunkGeo = new THREE.TubeGeometry(trunkCurve, 8, 0.22, 6, false);
      tree.add(new THREE.Mesh(trunkGeo, mat));
      for (let b = 0; b < 4; b++) {
        const t = 0.45 + b * 0.14;
        const base = trunkCurve.getPoint(t);
        const a = seed + b * 1.9;
        const tip = base.clone().add(new THREE.Vector3(Math.cos(a) * 1.6, 0.9 + b * 0.2, Math.sin(a) * 1.6));
        const branchGeo = new THREE.TubeGeometry(new THREE.LineCurve3(base, tip), 2, 0.07, 5, false);
        tree.add(new THREE.Mesh(branchGeo, mat));
        this.disposables.push(branchGeo);
      }
      tree.traverse((o) => ((o as THREE.Mesh).castShadow = true));
      tree.position.set(p.x, p.y, p.z);
      tree.scale.setScalar(p.s);
      this.addStatic(tree);
      this.disposables.push(trunkGeo);
    }
  }

  /** Obsidian spires with glowing magma seams. */
  private buildSpires(spots: Array<{ x: number; y: number; z: number; s: number }>): void {
    const geo = new THREE.ConeGeometry(1.1, 6.5, 5, 3);
    geo.translate(0, 3.0, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      pos.setX(i, pos.getX(i) * (1 + Math.sin(y * 2.1 + i) * 0.12));
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: '#141010', roughness: 0.25, metalness: 0.2, emissive: '#5a1404', emissiveIntensity: 0.5 });
    const inst = new THREE.InstancedMesh(geo, mat, spots.length);
    const dummy = new THREE.Object3D();
    spots.forEach((p, i) => {
      dummy.position.set(p.x, p.y - 0.3, p.z);
      dummy.rotation.set(Math.sin(p.z) * 0.18, p.z, Math.cos(p.x) * 0.18);
      dummy.scale.set(p.s, p.s * (0.8 + (Math.abs(Math.sin(p.z * 0.37)) * 0.9)), p.s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.castShadow = true;
    this.root.add(inst);
    this.disposables.push(geo, mat);
  }

  private buildPerimeter(map: MapDefinition): void {
    const th = this.theme;
    const halfW = map.lakeWidth * 0.5;
    const spots: Array<{ x: number; y: number; z: number; s: number }> = [
      { x: -11.5, y: map.shoreHeight + 0.15, z: -6.2, s: 1.05 },
      { x: -5.2, y: map.shoreHeight + 0.2, z: -8.0, s: 0.92 },
      { x: 6.4, y: map.shoreHeight + 0.2, z: -7.5, s: 1.12 },
      { x: 12.2, y: map.shoreHeight + 0.15, z: -5.8, s: 0.96 },
      { x: -12.0, y: map.shoreHeight + 0.15, z: map.courseLength + 6.5, s: 1.08 },
      { x: -4.8, y: map.shoreHeight + 0.2, z: map.courseLength + 8.2, s: 0.95 },
      { x: 5.5, y: map.shoreHeight + 0.2, z: map.courseLength + 7.8, s: 1.14 },
      { x: 12.5, y: map.shoreHeight + 0.15, z: map.courseLength + 6.0, s: 0.98 },
    ];
    for (let z = 12; z < map.courseLength - 10; z += 18) {
      spots.push({ x: -(halfW + 6.5), y: 0.9, z, s: 1.1 });
      spots.push({ x: halfW + 6.5, y: 0.9, z: z + 7, s: 1.05 });
    }
    // Groves along both (now very wide) shores
    for (let x = -halfW + 6; x < halfW - 6; x += 21) {
      if (Math.abs(x) < 16) continue;
      const j = Math.sin(x * 1.7) * 2.5;
      spots.push({ x: x + j, y: map.shoreHeight + 0.2, z: -6.5 - Math.abs(j), s: 0.95 + Math.abs(Math.cos(x)) * 0.2 });
      spots.push({ x: x - j, y: map.shoreHeight + 0.2, z: map.courseLength + 6.5 + Math.abs(j), s: 0.95 + Math.abs(Math.sin(x)) * 0.2 });
    }

    switch (th.foliage) {
      case 'palm':
        spots.forEach((p, i) => {
          const palm = this.createRealisticPalmTree(p.z * 0.31 + i * 1.1, p.s);
          palm.position.set(p.x, p.y, p.z);
          this.addStatic(palm);
        });
        break;
      case 'pine': {
        const extra = spots.flatMap((p) => [p, { x: p.x + Math.sign(p.x || 1) * 3.2, y: p.y, z: p.z + 3.5, s: p.s * 1.2 }]);
        this.buildPines(extra);
        break;
      }
      case 'dead':
        this.buildDeadTrees(spots);
        break;
      case 'spire':
        this.buildSpires(spots.flatMap((p) => [p, { x: p.x + Math.sign(p.x || 1) * 2.6, y: p.y, z: p.z - 4, s: p.s * 0.7 }]));
        break;
    }

    // Craggy rock banks lining the sides of the lake
    const rockTex = th.ground === 'ash' ? TextureFactory.getBasaltSet() : TextureFactory.getStoneSet();
    const rockMat = pbrMaterial(rockTex, {
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.82,
      color: th.bankRock,
    });
    const rockGeoA = createSculptedBoulderGeometry(2.1, 11.4);
    const rockGeoB = createSculptedBoulderGeometry(2.6, 29.7);
    this.disposables.push(rockMat, rockGeoA, rockGeoB);

    const bankSpecs: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number; alt: boolean }> = [];
    for (let z = -6; z <= map.courseLength + 8; z += 6.2) {
      for (const side of [-1, 1]) {
        const jitter = Math.sin(z * 0.7 + side) * 1.4;
        bankSpecs.push({
          x: side * (halfW + 3.8 + Math.abs(jitter)),
          y: 0.15,
          z,
          sx: 1.4 + Math.abs(Math.cos(z)) * 0.7,
          sy: 0.95 + Math.abs(Math.sin(z * 0.5)) * 0.8,
          sz: 1.7 + Math.abs(Math.sin(z)) * 0.6,
          rot: z * 0.53 + side,
          alt: Math.round(z) % 2 === 0,
        });
      }
    }
    const rocksA = bankSpecs.filter((b) => !b.alt);
    const rocksB = bankSpecs.filter((b) => b.alt);
    const meshA = new THREE.InstancedMesh(rockGeoA, rockMat, rocksA.length);
    const meshB = new THREE.InstancedMesh(rockGeoB, rockMat, rocksB.length);
    meshA.castShadow = meshB.castShadow = true;
    meshA.receiveShadow = meshB.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const place = (mesh: THREE.InstancedMesh, list: typeof bankSpecs) =>
      list.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.rotation.set(0.1 * Math.sin(r.rot), r.rot, 0.1 * Math.cos(r.rot));
        dummy.scale.set(r.sx, r.sy, r.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
      });
    place(meshA, rocksA);
    place(meshB, rocksB);
    this.root.add(meshA, meshB);
  }

  // ---------------------------------------------------------------------------
  // The Poolrooms: an endless tiled backroom, flooded
  // ---------------------------------------------------------------------------

  private buildPoolroomsInterior(map: MapDefinition): void {
    const halfW = map.lakeWidth * 0.5;
    const ceilY = map.ceilingY ?? 9.5;
    const z0 = -map.startShoreDepth - 4;
    const z1 = map.courseLength + map.finishShoreDepth + 4;
    const len = z1 - z0;
    const midZ = (z0 + z1) * 0.5;

    const wallTile = TextureFactory.getPoolTileSet(Math.round(len / 2.5), Math.round((ceilY + 3) / 2.5), 6);
    const wallMat = pbrMaterial(wallTile, { color: '#e4f4f2', roughness: 0.25 });
    const paper = TextureFactory.getWallpaperSet();
    const paperMat = pbrMaterial(paper, { roughness: 0.85 });
    paperMat.map = paper.map.clone();
    paperMat.map.repeat.set(3, 1.5);
    paperMat.map.needsUpdate = true;
    const ceilTex = TextureFactory.getCeilingSet();
    const ceilMat = pbrMaterial(ceilTex, { roughness: 0.95, color: '#e8e2cc' });
    ceilMat.map = ceilTex.map.clone();
    ceilMat.map.repeat.set(Math.round((map.lakeWidth + 2) / 2.4), Math.round(len / 2.4));
    ceilMat.map.needsUpdate = true;
    this.disposables.push(wallMat, paperMat, ceilMat, paperMat.map, ceilMat.map);

    const carpetMat = new THREE.MeshStandardMaterial({ color: '#8a7a3a', roughness: 1 });
    const lampMat = new THREE.MeshBasicMaterial({ color: '#fff6c8' });
    this.disposables.push(carpetMat, lampMat);

    // Side walls with doorways that open into dim yellow wallpaper corridors (Level 0 bleeding through)
    const segLen = 8;
    const doorW = 2.6;
    const doorH = 3.4;
    for (const side of [-1, 1]) {
      for (let z = z0; z < z1; z += segLen) {
        const segIdx = Math.round((z - z0) / segLen);
        const hasDoor = (segIdx + (side > 0 ? 1 : 0)) % 3 === 0 && z > 4 && z < map.courseLength - 6;
        const x = side * (halfW + 0.25);
        const addWall = (zc: number, l: number, y0: number, h: number) => {
          const g = new THREE.BoxGeometry(0.5, h, l);
          const m = new THREE.Mesh(g, wallMat);
          m.position.set(x, y0 + h * 0.5, zc);
          m.receiveShadow = true;
          this.addStatic(m);
          this.disposables.push(g);
        };
        const bottom = -2.4;
        if (!hasDoor) {
          addWall(z + segLen * 0.5, segLen, bottom, ceilY - bottom);
        } else {
          const sideLen = (segLen - doorW) * 0.5;
          addWall(z + sideLen * 0.5, sideLen, bottom, ceilY - bottom);
          addWall(z + segLen - sideLen * 0.5, sideLen, bottom, ceilY - bottom);
          addWall(z + segLen * 0.5, doorW, bottom, 0.4 - bottom); // sill below the waterline
          addWall(z + segLen * 0.5, doorW, doorH, ceilY - doorH); // lintel

          // Corridor beyond: wallpaper walls, carpet-dark floor, single sickly light
          const cx = side * (halfW + 4.2);
          const corridor = new THREE.Group();
          const cw = new THREE.BoxGeometry(7.5, doorH + 0.6, 0.2);
          for (const dz of [-1.5, 1.5]) {
            const w = new THREE.Mesh(cw, paperMat);
            w.position.set(0, (doorH + 0.6) * 0.5, dz);
            corridor.add(w);
          }
          const back = new THREE.Mesh(new THREE.BoxGeometry(0.2, doorH + 0.6, 3.2), paperMat);
          back.position.set(side * 3.7, (doorH + 0.6) * 0.5, 0);
          const floor = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.2, 3.2), carpetMat);
          floor.position.y = 0.3;
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.06, 0.4), lampMat);
          lamp.position.set(side * 1.6, doorH + 0.5, 0);
          corridor.add(back, floor, lamp);
          corridor.position.set(cx, 0, z + segLen * 0.5);
          this.addStatic(corridor);
          this.disposables.push(cw);
        }
      }
    }

    // End walls (behind both decks) — the finish wall gets an EXIT door
    for (const [ez, isFinish] of [
      [z0, false],
      [z1, true],
    ] as Array<[number, boolean]>) {
      const g = new THREE.BoxGeometry(map.lakeWidth + 1, ceilY + 2.4, 0.5);
      const m = new THREE.Mesh(g, wallMat);
      m.position.set(0, (ceilY - 2.4) * 0.5, ez);
      this.addStatic(m);
      if (isFinish && this.mode !== 'last_survivor') this.buildExitDoor(ez - 0.3, map.shoreHeight);
    }

    // Ceiling + recessed fluorescent panels
    const ceilGeo = new THREE.PlaneGeometry(map.lakeWidth + 1, len);
    ceilGeo.rotateX(Math.PI / 2);
    const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
    ceiling.position.set(0, ceilY, midZ);
    this.addStatic(ceiling);

    this.panelMat = new THREE.MeshStandardMaterial({ color: '#fffbea', emissive: '#fff4d0', emissiveIntensity: 2.4, roughness: 0.4 });
    const panelGeo = new THREE.BoxGeometry(1.2, 0.06, 2.4);
    const xs: number[] = [];
    for (let x = -halfW + 6; x <= halfW - 6; x += 9) xs.push(x);
    const rows = Math.ceil(len / 6);
    const panels = new THREE.InstancedMesh(panelGeo, this.panelMat, xs.length * rows);
    const dummy = new THREE.Object3D();
    let k = 0;
    for (let r = 0; r < rows; r++) {
      for (const x of xs) {
        dummy.position.set(x, ceilY - 0.04, z0 + 3 + r * 6);
        dummy.updateMatrix();
        panels.setMatrixAt(k++, dummy.matrix);
      }
    }
    this.root.add(panels);
    this.disposables.push(panelGeo, this.panelMat);

    // A forest of square tiled columns rising out of the pool, kept clear of every route
    const colGeo = new THREE.BoxGeometry(1.4, ceilY + 2.4, 1.4);
    const colTex = TextureFactory.getPoolTileSet(1, Math.round((ceilY + 2.4) / 1.4), 6);
    const colMat = pbrMaterial(colTex, { color: '#e8f6f4', roughness: 0.2 });
    const colSpots: Array<[number, number]> = [];
    const clear = (x: number, z: number) =>
      map.slabs.every((sl) => {
        const reachX = sl.width * 0.5 + (sl.moveAxis === 'x' ? sl.moveRange ?? 0 : 0) + 2.2;
        const reachZ = sl.depth * 0.5 + (sl.moveAxis === 'z' ? sl.moveRange ?? 0 : 0) + 2.2;
        return Math.abs(sl.x - x) > reachX || Math.abs(sl.z - z) > reachZ;
      });
    for (let z = 9; z < map.courseLength - 6; z += 13) {
      for (let x = -halfW + 4; x <= halfW - 4; x += 13) {
        const jx = x + Math.sin(z * 0.7 + x) * 2;
        if (clear(jx, z)) colSpots.push([jx, z]);
      }
    }
    const cols = new THREE.InstancedMesh(colGeo, colMat, Math.max(1, colSpots.length));
    colSpots.forEach(([x, z], c) => {
      dummy.position.set(x, (ceilY - 2.4) * 0.5, z);
      dummy.updateMatrix();
      cols.setMatrixAt(c, dummy.matrix);
    });
    cols.count = colSpots.length;
    cols.castShadow = true;
    cols.receiveShadow = true;
    this.root.add(cols);
    this.disposables.push(colGeo, colMat);
  }

  private buildExitDoor(z: number, floorY: number): void {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#d9d3c2', roughness: 0.6 });
    const doorMat = new THREE.MeshStandardMaterial({ color: '#2b2a26', roughness: 0.4, metalness: 0.3 });
    const group = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, 0.2), frameMat);
    frame.position.set(0, floorY + 1.6, z);
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.9, 0.22), doorMat);
    door.position.set(0, floorY + 1.45, z - 0.02);

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#0a3a1a';
    g.fillRect(0, 0, 256, 96);
    g.fillStyle = '#7dffa8';
    g.font = '700 64px Inter, "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('EXIT', 128, 52);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.52), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    sign.position.set(0, floorY + 3.55, z - 0.12);
    sign.rotation.y = Math.PI;
    const glow = new THREE.PointLight('#4ade80', 2.2, 9, 1.6);
    glow.position.set(0, floorY + 3.4, z - 1);
    group.add(frame, door, sign, glow);
    this.root.add(group);
    this.disposables.push(frameMat, doorMat, tex);
  }

  /** Tiled pool decks instead of sandy shores. */
  private buildPoolDecks(map: MapDefinition, mode: GameMode): void {
    const deckW = map.lakeWidth;
    const make = (depth: number): THREE.Mesh => {
      const tile = TextureFactory.getPoolTileSet(Math.round(deckW / 2.5), Math.max(1, Math.round(depth / 2.5)), 6);
      const mat = pbrMaterial(tile, { color: '#eef8f6', roughness: 0.15 });
      const geo = new RoundedBoxGeometry(deckW, 3.0, depth, 2, 0.08);
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      this.disposables.push(mat, geo);
      return m;
    };
    const railMat = new THREE.MeshStandardMaterial({ color: '#d8dde2', metalness: 1, roughness: 0.18 });
    this.disposables.push(railMat);
    const addLadder = (group: THREE.Group, x: number, z: number, facing: number) => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -1.2, facing * 0.45),
        new THREE.Vector3(0, 0.1, facing * 0.35),
        new THREE.Vector3(0, 1.05, 0),
        new THREE.Vector3(0, 0.95, -facing * 0.4),
        new THREE.Vector3(0, 0.0, -facing * 0.55),
      ]);
      for (const dx of [-0.35, 0.35]) {
        const rail = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.04, 6, false), railMat);
        rail.position.set(x + dx, map.shoreHeight, z);
        rail.castShadow = true;
        group.add(rail);
      }
    };

    this.startShoreGroup = new THREE.Group();
    const sDepth = map.startShoreDepth + 4.2;
    const start = make(sDepth);
    start.position.set(0, map.shoreHeight - 1.5, 2.2 - sDepth * 0.5);
    this.startShoreGroup.add(start);
    addLadder(this.startShoreGroup, -8, 2.0, 1);
    addLadder(this.startShoreGroup, 8, 2.0, 1);
    this.startShoreBaseY = 0;
    this.root.add(this.startShoreGroup);

    this.finishShoreGroup = new THREE.Group();
    const fDepth = map.finishShoreDepth + 4.2;
    const finish = make(fDepth);
    finish.position.set(0, map.shoreHeight - 1.5, map.courseLength - 2.2 + fDepth * 0.5);
    this.finishShoreGroup.add(finish);
    addLadder(this.finishShoreGroup, -6, map.courseLength - 2.0, -1);
    addLadder(this.finishShoreGroup, 6, map.courseLength - 2.0, -1);
    if (mode === 'last_survivor') this.finishShoreGroup.position.y = -2.8;
    this.root.add(this.finishShoreGroup);
  }

  // ---------------------------------------------------------------------------
  // Slabs
  // ---------------------------------------------------------------------------

  private buildSlabs(slabs: SlabDefinition[]): void {
    const th = this.theme;
    const volcanic = th.ground === 'ash';
    const snowy = th.ground === 'snow';
    const stoneTex = volcanic ? TextureFactory.getBasaltSet() : TextureFactory.getStoneSet();
    const woodTex = TextureFactory.getWoodSet();
    const ruinTex = volcanic ? TextureFactory.getBasaltSet() : TextureFactory.getRuinSet();
    const sandTex = snowy ? TextureFactory.getSnowSet(2, 1) : TextureFactory.getSandSet(2, 1);
    const iceTex = TextureFactory.getIceSet();
    const ropeMat = new THREE.MeshStandardMaterial({ color: '#8a6f47', roughness: 0.95 });
    this.disposables.push(ropeMat);
    const snowCap: [number, number, number] | undefined = snowy ? [1.25, 1.3, 1.38] : undefined;

    for (let idx = 0; idx < slabs.length; idx++) {
      const def = slabs[idx];
      const group = new THREE.Group();
      group.position.set(def.x, def.y, def.z);
      const add = (entry: Omit<SlabMeshEntry, 'def' | 'group'>) => {
        this.root.add(group);
        this.slabEntries.set(def.id, { def, group, ...entry });
      };

      // --- Checkpoints -------------------------------------------------------
      if (def.type === 'checkpoint') {
        let mainMat: THREE.MeshStandardMaterial;
        if (def.style === 'tile') {
          mainMat = this.makeTileBlock(group, def, '#eef8f6');
        } else {
          mainMat = pbrMaterial(sandTex, {
            normalScale: new THREE.Vector2(0.85, 0.85),
            roughness: 0.9,
            vertexColors: true,
            color: volcanic ? '#6a5a52' : th.groundTint,
          });
          const island = new THREE.Mesh(createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 7.3, false), mainMat);
          island.castShadow = true;
          island.receiveShadow = true;
          group.add(island);
        }

        const postMat = pbrMaterial(woodTex, { roughness: 0.88, color: def.style === 'tile' ? '#cfd6da' : '#ffffff', metalness: def.style === 'tile' ? 0.8 : 0 });
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 2.35, 10), postMat);
        post.position.set(def.width * 0.36, 1.1, 0);
        post.castShadow = true;
        const beaconMat = new THREE.MeshStandardMaterial({ color: th.beacon, emissive: th.beacon, emissiveIntensity: 1.4, roughness: 0.2 });
        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), beaconMat);
        flame.position.set(def.width * 0.36, 2.45, 0);
        const flagMat = new THREE.MeshStandardMaterial({ color: th.beacon, roughness: 0.8, side: THREE.DoubleSide });
        const flagMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.55, 8, 2), flagMat);
        flagMesh.position.set(def.width * 0.36 + 0.56, 2.05, 0);
        group.add(post, flame, flagMesh);
        add({ mainMat, beaconMat, flagMesh });
        continue;
      }

      // --- Pool tiles & floats --------------------------------------------------
      if (def.style === 'tile') {
        const mainMat = this.makeTileBlock(group, def, def.type === 'sinking' ? '#f4ece0' : '#eef8f6');
        add({ mainMat });
        continue;
      }
      if (def.style === 'float') {
        add({ mainMat: this.makePoolFloat(group, def) });
        continue;
      }

      // --- Wooden rafts ------------------------------------------------------------
      if (def.style === 'wood') {
        const mainMat = pbrMaterial(woodTex, {
          roughness: 0.78,
          color: volcanic ? '#4a3a30' : snowy ? '#c9c2b8' : '#ffffff',
        });
        const logCount = Math.max(4, Math.round(def.width / 0.68));
        const logRadius = Math.min(0.32, (def.width / logCount) * 0.52);
        const logGeo = new THREE.CylinderGeometry(logRadius, logRadius * 0.96, def.depth, 10);
        logGeo.rotateX(Math.PI / 2);
        for (let l = 0; l < logCount; l++) {
          const lx = -def.width * 0.5 + (l + 0.5) * (def.width / logCount);
          const log = new THREE.Mesh(logGeo, mainMat);
          log.position.set(lx, -logRadius * 0.72, 0);
          log.rotation.z = (((l * 13) % 5) - 2) * 0.04;
          log.castShadow = true;
          log.receiveShadow = true;
          group.add(log);
        }
        const beamGeo = new THREE.CylinderGeometry(0.11, 0.11, def.width * 0.96, 8);
        beamGeo.rotateZ(Math.PI / 2);
        for (const bz of [-def.depth * 0.34, def.depth * 0.34]) {
          const beam = new THREE.Mesh(beamGeo, mainMat);
          beam.position.set(0, -0.05, bz);
          beam.castShadow = true;
          group.add(beam);
          for (const rx of [-def.width * 0.36, def.width * 0.36]) {
            const rope = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.038, 6, 12), ropeMat);
            rope.position.set(rx, -0.09, bz);
            group.add(rope);
          }
        }
        mergeGroupInPlace(group);
        add({ mainMat });
        continue;
      }

      // --- Ice: floes, glassy blocks and thin ice ----------------------------------
      if (def.style === 'ice') {
        const thin = def.type === 'sinking';
        const mainMat = pbrMaterial(iceTex, {
          color: thin ? '#e6f4ff' : '#cfe8ff',
          roughness: 0.08,
          metalness: 0.05,
          transparent: true,
          opacity: thin ? 0.78 : 0.92,
          envMapIntensity: 1.6,
          vertexColors: true,
        });
        const h = thin ? Math.min(0.5, def.height) : def.height;
        const geo = createSculptedSlabGeometry(def.width, h, def.depth, idx * 11.1, true, [1.4, 1.45, 1.5]);
        const mesh = new THREE.Mesh(geo, mainMat);
        mesh.castShadow = !thin;
        mesh.receiveShadow = true;
        group.add(mesh);
        add({ mainMat });
        continue;
      }

      // --- Tide stones -------------------------------------------------------------
      if (def.style === 'tide') {
        const isPool = th.ground === 'tile';
        const mainMat = isPool
          ? pbrMaterial(TextureFactory.getPoolTileSet(1, 1, 3), { color: th.tideTint, roughness: 0.15 })
          : pbrMaterial(stoneTex, { normalScale: new THREE.Vector2(1.3, 1.3), roughness: 0.38, color: th.tideTint, vertexColors: true });
        const colGeo = isPool
          ? new RoundedBoxGeometry(def.width, def.height, def.depth, 2, 0.1).translate(0, -def.height * 0.5, 0)
          : createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 9.1, false, snowCap);
        const col = new THREE.Mesh(colGeo, mainMat);
        col.castShadow = true;
        col.receiveShadow = true;
        group.add(col);

        const runeMat = new THREE.MeshStandardMaterial({ color: '#22d3ee', emissive: '#06b6d4', emissiveIntensity: 1.6, roughness: 0.3 });
        const ringR = Math.min(def.width, def.depth) * 0.5 * 0.92;
        const rune = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.05, 6, 40), runeMat);
        rune.rotation.x = Math.PI / 2;
        rune.scale.set(def.width / Math.min(def.width, def.depth), def.depth / Math.min(def.width, def.depth), 1);
        rune.position.y = 0.02;
        group.add(rune);
        add({ mainMat, runeMat });
        continue;
      }

      // --- Lava vents ----------------------------------------------------------------
      if (def.style === 'vent') {
        const mainMat = pbrMaterial(TextureFactory.getBasaltSet(), { roughness: 0.85, vertexColors: true, color: '#6a5a55' });
        const slab = new THREE.Mesh(createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 5.3, false), mainMat);
        slab.castShadow = true;
        slab.receiveShadow = true;
        group.add(slab);
        const coreR = Math.min(def.width, def.depth) * 0.3;
        const ventCoreMat = new THREE.MeshStandardMaterial({ color: '#ff7a1a', emissive: '#ff4a00', emissiveIntensity: 0.6, roughness: 0.6 });
        const core = new THREE.Mesh(new THREE.CircleGeometry(coreR, 20), ventCoreMat);
        core.rotation.x = -Math.PI / 2;
        core.position.y = 0.025;
        const rim = new THREE.Mesh(new THREE.TorusGeometry(coreR * 1.05, 0.09, 6, 24), mainMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.y = 0.04;
        const ventPlumeMat = new THREE.MeshBasicMaterial({
          color: '#ffb04a',
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const ventPlume = new THREE.Mesh(new THREE.CylinderGeometry(coreR * 0.5, coreR * 1.25, 6.5, 16, 1, true), ventPlumeMat);
        ventPlume.position.y = 3.25;
        ventPlume.visible = false;
        group.add(core, rim, ventPlume);
        add({ mainMat, ventCoreMat, ventPlume, ventPlumeMat });
        continue;
      }

      // --- Solid stone / ruin / moving rock -----------------------------------------
      const isRuin = def.type === 'sinking' || def.style === 'ruin';
      const tex = isRuin ? ruinTex : stoneTex;
      const mainMat = pbrMaterial(tex, {
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughness: isRuin ? 0.72 : 0.65,
        vertexColors: true,
        color: isRuin ? th.ruinTint : th.stoneTint,
      });
      const slabMesh = new THREE.Mesh(createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 13.7, isRuin, snowCap), mainMat);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;
      group.add(slabMesh);
      add({ mainMat });
    }
  }

  private trimMat: THREE.MeshStandardMaterial | null = null;

  /** Bevelled block clad in glossy pool tile. */
  private makeTileBlock(group: THREE.Group, def: SlabDefinition, tint: string): THREE.MeshStandardMaterial {
    const tile = TextureFactory.getPoolTileSet(1, 1, 4);
    const mat = pbrMaterial(tile, { color: tint, roughness: 0.12 });
    const geo = new RoundedBoxGeometry(def.width, def.height + 1.2, def.depth, 2, 0.08);
    geo.translate(0, -(def.height + 1.2) * 0.5, 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    // Dark grout trim around the top edge
    if (!this.trimMat) {
      this.trimMat = new THREE.MeshStandardMaterial({ color: '#5a8a8e', roughness: 0.5 });
      this.disposables.push(this.trimMat);
    }
    const trim = new THREE.Mesh(new THREE.BoxGeometry(def.width + 0.02, 0.06, def.depth + 0.02), this.trimMat);
    trim.position.y = -0.12;
    group.add(trim);
    return mat;
  }

  /** Inflatable pool mattress with candy stripes. */
  private makePoolFloat(group: THREE.Group, def: SlabDefinition): THREE.MeshStandardMaterial {
    const palettes = [
      ['#ff6b9a', '#ffe1ea'],
      ['#ffd23f', '#fff6cf'],
      ['#4fd1e0', '#e2fbff'],
      ['#ff8a4c', '#ffe8d8'],
    ];
    const [a, b] = palettes[Math.floor(hashStr(def.id) * palettes.length)];
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? a : b;
      g.fillRect(i * 8, 0, 8, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0 });
    const geo = new RoundedBoxGeometry(def.width, 0.5, def.depth, 4, 0.22);
    geo.translate(0, -0.25, 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Pillow bump at one end
    const pillow = new THREE.Mesh(new RoundedBoxGeometry(def.width * 0.9, 0.22, def.depth * 0.22, 3, 0.1), mat);
    pillow.position.set(0, 0.04, def.depth * 0.34);
    group.add(mesh, pillow);
    mergeGroupInPlace(group);
    this.disposables.push(tex);
    return mat;
  }

  // ---------------------------------------------------------------------------
  // Ambient particles
  // ---------------------------------------------------------------------------

  private buildAmbientMotes(highQuality: boolean): void {
    const m = this.theme.motes;
    const count = Math.round(m.count * (highQuality ? 1 : 0.4));
    const box = this.moteBox;
    if (this.theme.sky === 'indoor') box.h = (this.map.ceilingY ?? 9.5) - 0.5;
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      seeds[i * 3] = Math.random();
      seeds[i * 3 + 1] = Math.random();
      seeds[i * 3 + 2] = Math.random();
    }
    this.moteSeeds = seeds;

    if (m.kind === 'rain') {
      const pos = new Float32Array(count * 6);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({ color: m.color, transparent: true, opacity: 0.38, depthWrite: false });
      this.motes = new THREE.LineSegments(geo, mat);
    } else {
      const pos = new Float32Array(count * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
      const tex = new THREE.CanvasTexture(c);
      const additive = m.kind !== 'snow';
      const mat = new THREE.PointsMaterial({
        size: m.size,
        map: tex,
        color: m.color,
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        opacity: m.kind === 'embers' ? 1 : 0.8,
        sizeAttenuation: true,
      });
      this.motes = new THREE.Points(geo, mat);
      this.disposables.push(tex);
    }
    this.motes.frustumCulled = false;
    this.root.add(this.motes);
  }

  private updateMotes(t: number): void {
    if (!this.motes || !this.moteSeeds) return;
    const kind = this.theme.motes.kind;
    const box = this.moteBox;
    const attr = this.motes.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const seeds = this.moteSeeds;
    const n = seeds.length / 3;
    const zBase = this.focusZ - box.d * 0.35;
    const wrap = (v: number) => v - Math.floor(v);

    for (let i = 0; i < n; i++) {
      const sx = seeds[i * 3];
      const sy = seeds[i * 3 + 1];
      const sz = seeds[i * 3 + 2];
      let x = this.focusX + (sx - 0.5) * box.w;
      let y: number;
      // Wrap Z into a window that travels with the camera focus
      let z = zBase + wrap((sz * box.d - zBase) / box.d) * box.d;

      switch (kind) {
        case 'rain': {
          y = wrap(sy - t * 2.2 * (0.8 + sx * 0.4)) * 18;
          x += Math.sin(t * 0.7) * 2;
          const k = i * 6;
          arr[k] = x;
          arr[k + 1] = y;
          arr[k + 2] = z;
          arr[k + 3] = x + 0.12;
          arr[k + 4] = y + 0.55;
          arr[k + 5] = z + 0.05;
          continue;
        }
        case 'snow':
          y = wrap(sy - t * 0.05 * (0.6 + sx * 0.6)) * box.h;
          x += Math.sin(t * 0.8 + i) * 0.6;
          z += Math.cos(t * 0.6 + i * 1.3) * 0.6;
          break;
        case 'embers':
          y = wrap(sy + t * 0.06 * (0.5 + sz)) * box.h;
          x += Math.sin(t * 1.3 + i) * 0.5;
          break;
        default:
          y = 0.4 + sy * (box.h - 0.6) + Math.sin(t * 0.6 + i * 0.7) * 0.35;
          x += Math.sin(t * 0.35 + i * 0.37) * 0.9;
          z += Math.cos(t * 0.28 + i * 0.37) * 0.9;
      }
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    attr.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Weather & lighting events
  // ---------------------------------------------------------------------------

  private updateWeather(dt: number, now: number): void {
    const th = this.theme;
    if (th.lightning) {
      this.nextLightning -= dt;
      if (this.nextLightning <= 0) {
        this.flash = 1;
        this.nextLightning = 5 + Math.random() * 9;
        this.thunderAt = now + 0.4 + Math.random() * 1.6;
      }
      if (this.thunderAt > 0 && now >= this.thunderAt) {
        this.thunderAt = -1;
        SoundEngine.playThunder();
      }
      // Double-strobe then decay
      const f = this.flash;
      const strobe = f > 0.75 ? 1 : f > 0.55 ? 0.2 : f > 0.35 ? 0.85 : f;
      this.flash = Math.max(0, this.flash - dt * 2.4);
      if (this.flashLight) this.flashLight.intensity = strobe * 3.2;
      this.hemi.intensity = this.baseHemi + strobe * 1.4;
      if (this.dome) (this.dome.material as THREE.ShaderMaterial).uniforms.uFlash.value = strobe;
    }

    if (th.flicker && this.panelMat) {
      this.flickerTimer -= dt;
      this.nextBlackout -= dt;
      if (this.flickerTimer <= 0) {
        this.flickerLeft = 0.25 + Math.random() * 0.6;
        this.flickerTimer = 5 + Math.random() * 9;
      }
      if (this.nextBlackout <= 0) {
        this.blackoutLeft = 1.6 + Math.random() * 1.2;
        this.nextBlackout = 30 + Math.random() * 25;
        SoundEngine.playPowerDown();
      }
      let level = 1;
      if (this.blackoutLeft > 0) {
        this.blackoutLeft -= dt;
        level = 0.18 + (Math.random() < 0.06 ? 0.5 : 0);
      } else if (this.flickerLeft > 0) {
        this.flickerLeft -= dt;
        level = Math.random() < 0.5 ? 0.35 : 1;
      }
      this.panelMat.emissiveIntensity = 2.4 * level;
      this.hemi.intensity = this.baseHemi * (0.25 + 0.75 * level);
      this.sun.intensity = this.baseSun * level;
    }
  }

  // ---------------------------------------------------------------------------
  // Per-frame sync
  // ---------------------------------------------------------------------------

  public syncSlabs(
    slabs: SlabRuntimeState[],
    startShoreSubmerged: boolean,
    maxCheckpointReached: number,
    dt: number,
    simElapsed = 0
  ): void {
    const targetStartY = startShoreSubmerged ? -2.6 : this.startShoreBaseY;
    this.startShoreGroup.position.y += (targetStartY - this.startShoreGroup.position.y) * Math.min(1, dt * 4);

    const nowSec = performance.now() * 0.001;
    const defs = this.map.slabs;
    this.water.updateSlabFoam(defs, slabs, this.focusZ);

    // Cull slabs lost in the fog (radial: the map is square now)
    const cullR = this.theme.fog.far + 6;
    const cullR2 = cullR * cullR;
    for (let i = 0; i < slabs.length; i++) {
      const rt = slabs[i];
      const entry = this.slabEntries.get(rt.id);
      if (!entry) continue;
      const def = entry.def;
      const dx = rt.x - this.camX;
      const dz = rt.z - this.camZ;
      const visible = dx * dx + dz * dz < cullR2;
      entry.group.visible = visible;
      if (!visible) continue;

      let bobY = 0;
      let rollX = rt.tiltX;
      let rollZ = rt.tiltZ;
      if (def.type === 'moving' && def.style !== 'tide' && rt.sinkPhase !== 'sunk') {
        const soft = def.style === 'float' ? 1.8 : 1;
        bobY = Math.sin(nowSec * 2.4 + i) * 0.035 * soft;
        rollX += Math.sin(nowSec * 1.9 + i) * 0.025 * soft;
        rollZ += Math.cos(nowSec * 2.1 + i) * 0.025 * soft;
      }
      entry.group.position.set(rt.x, rt.y + bobY, rt.z);
      entry.group.rotation.set(rollX, 0, rollZ);

      if (rt.sinkPhase === 'warning') {
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 18);
        if (def.style === 'ice') entry.mainMat.emissive.setRGB(0.1 * pulse, 0.25 * pulse, 0.45 * pulse);
        else entry.mainMat.emissive.setRGB(0.45 * pulse, 0.1 * pulse, 0.02);
        entry.mainMat.emissiveIntensity = 1.0;
      } else if (entry.mainMat.emissiveIntensity !== 0) {
        entry.mainMat.emissive.setHex(0x000000);
        entry.mainMat.emissiveIntensity = 0;
      }

      if (entry.runeMat) {
        const diving = rt.vy < -0.05 && rt.y < 0.75;
        if (diving) {
          const pulse = 0.5 + 0.5 * Math.sin(nowSec * 16);
          entry.runeMat.color.setRGB(1, 0.25, 0.2);
          entry.runeMat.emissive.setRGB(0.9 * pulse + 0.2, 0.08, 0.04);
        } else {
          entry.runeMat.color.set('#22d3ee');
          entry.runeMat.emissive.set('#06b6d4');
        }
        entry.runeMat.emissiveIntensity = rt.y > 0.1 ? 1.6 : 0.3;
      }

      if (entry.ventCoreMat && entry.ventPlume && entry.ventPlumeMat) {
        const phase = ventPhaseAt(def, simElapsed);
        const period = def.ventPeriod ?? 6;
        const t = (((simElapsed + (def.ventPhase ?? 0)) % period) + period) % period;
        if (phase === 'erupt') {
          const k = (t - (period - VENT_ERUPT_TIME)) / VENT_ERUPT_TIME;
          entry.ventCoreMat.emissiveIntensity = 4;
          entry.ventPlume.visible = true;
          entry.ventPlume.scale.set(1, 0.3 + k * 0.9, 1);
          entry.ventPlume.position.y = 3.25 * (0.3 + k * 0.9);
          entry.ventPlumeMat.opacity = 0.75 * (1 - k * 0.6);
        } else if (phase === 'warn') {
          const k = (t - (period - VENT_ERUPT_TIME - VENT_WARN_TIME)) / VENT_WARN_TIME;
          const pulse = 0.5 + 0.5 * Math.sin(nowSec * (8 + k * 22));
          entry.ventCoreMat.emissiveIntensity = 0.8 + k * 2.4 * pulse;
          entry.ventPlume.visible = false;
        } else {
          entry.ventCoreMat.emissiveIntensity = 0.5 + Math.sin(nowSec * 1.5 + i) * 0.15;
          entry.ventPlume.visible = false;
        }
      }

      if (entry.beaconMat && def.checkpointIndex && maxCheckpointReached >= def.checkpointIndex) {
        entry.beaconMat.color.set('#34d399');
        entry.beaconMat.emissive.set('#10b981');
        entry.beaconMat.emissiveIntensity = 1.8;
      }
      if (entry.flagMesh) entry.flagMesh.rotation.y = Math.sin(nowSec * 4.5 + i) * 0.18;
    }
    this.islands?.sync(slabs, this.camX, this.camZ, cullR2, nowSec);

    this.updateMotes(nowSec);
    this.updateWeather(dt, nowSec);
  }

  public dispose(): void {
    if (this.motes) {
      this.motes.geometry.dispose();
      (this.motes.material as THREE.Material).dispose();
    }
    for (const d of this.disposables) d.dispose();
    for (const e of this.slabEntries.values()) {
      e.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      e.mainMat.dispose();
      e.beaconMat?.dispose();
      e.runeMat?.dispose();
      e.ventCoreMat?.dispose();
      e.ventPlumeMat?.dispose();
    }
    this.islands?.dispose();
    this.scenery?.dispose();
    if (this.scene.background instanceof THREE.Color) this.scene.background = null;
    this.water.dispose();
    this.envRT?.dispose();
  }
}
