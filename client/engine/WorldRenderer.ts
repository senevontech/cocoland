import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { GameMode, MapDefinition, SlabDefinition, SlabRuntimeState } from '@shared/types';
import { TextureFactory } from './TextureFactory';
import { WaterSystem } from './WaterSystem';

interface SlabMeshEntry {
  def: SlabDefinition;
  group: THREE.Group;
  mainMat: THREE.MeshStandardMaterial;
  beaconMat?: THREE.MeshStandardMaterial;
  beaconLight?: THREE.PointLight;
  flagMesh?: THREE.Mesh;
  runeMat?: THREE.MeshStandardMaterial;
}

function pseudoNoise3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 2.1 + seed) * Math.cos(z * 1.9 - seed * 0.7) + Math.sin((x + z) * 3.7 + y * 2.3 + seed * 1.3) * 0.5;
  return n / 1.5;
}

/**
 * Generates an organic flat-topped rocky boulder slab whose walkable upper plateau
 * matches the simulation's width x depth footprint while featuring craggy natural sides.
 */
function createSculptedSlabGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number,
  isRuin: boolean
): THREE.BufferGeometry {
  const radialSegs = isRuin ? 16 : 24;
  const heightSegs = 6;
  const geo = new THREE.CylinderGeometry(1, 1.08, height, radialSegs, heightSegs, false);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i); // -height/2 .. +height/2
    let vz = pos.getZ(i);

    const angle = Math.atan2(vz, vx);
    const radius = Math.hypot(vx, vz);
    const normY = (vy + height * 0.5) / height; // 0 bottom .. 1 top

    // Squircle shaping so corners fill out rectangular collision footprint cleanly
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const p = isRuin ? 5.0 : 3.2;
    const squircle = Math.pow(Math.pow(Math.abs(cosA), p) + Math.pow(Math.abs(sinA), p), -1 / p);

    let sx = vx * squircle * halfW;
    let sz = vz * squircle * halfD;

    if (radius > 0.05) {
      const sideNoise = pseudoNoise3(sx * 0.9, vy * 1.7, sz * 0.9, seed);
      const crag = isRuin ? 0.05 : 0.14;
      const sideFactor = Math.sin(normY * Math.PI); // strongest around waist, clean at top rim
      sx += cosA * sideNoise * crag * halfW * (0.35 + sideFactor);
      sz += sinA * sideNoise * crag * halfD * (0.35 + sideFactor);

      // Subtle bevelled rock rim at top
      if (normY > 0.88) {
        sx *= 0.97;
        sz *= 0.97;
      }
    }

    // Keep walkable top flat with tiny natural micro-relief
    if (normY > 0.95) {
      vy = height * 0.5 + pseudoNoise3(sx * 0.8, 0, sz * 0.8, seed + 5) * 0.015;
    }
    // Shift so top surface sits at y = 0 in local space
    vy -= height * 0.5;

    pos.setXYZ(i, sx, vy, sz);

    // Wet dark rock tint near waterline, warmer mossy/sunlit stone on top
    const wetness = Math.max(0, Math.min(1, 1 - normY * 0.85));
    const shade = 1.0 - wetness * 0.42;
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade * (1.0 - wetness * 0.04);
    colors[i * 3 + 2] = shade * (1.0 - wetness * 0.08);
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

export class WorldRenderer {
  public readonly root = new THREE.Group();
  public readonly water: WaterSystem;
  public readonly sunDirection = new THREE.Vector3(0.45, 0.52, 0.72).normalize();

  private readonly slabEntries = new Map<string, SlabMeshEntry>();
  private startShoreGroup!: THREE.Group;
  private finishShoreGroup!: THREE.Group;
  private startShoreBaseY = 0;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private map!: MapDefinition;
  private mode!: GameMode;
  private sun!: THREE.DirectionalLight;
  private shadowHalfSize = 0;
  private motes: THREE.Points | null = null;
  private moteBase: Float32Array | null = null;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    map: MapDefinition,
    mode: GameMode,
    highQuality = true
  ) {
    this.map = map;
    this.mode = mode;

    scene.fog = new THREE.Fog('#c5e3f2', 48, 165);
    this.buildSkyAndEnvironment(scene, renderer);
    this.buildLighting(map, highQuality);

    this.water = new WaterSystem(map.lakeWidth, map.courseLength, this.sunDirection, highQuality);
    this.root.add(this.water.mesh);

    this.buildLakeBed(map);
    this.buildDistantRidges(map);
    this.buildShores(map, mode);
    this.buildPerimeterFoliage(map);
    this.buildSlabs(map.slabs);
    this.buildAmbientMotes(map, highQuality);

    scene.add(this.root);
  }

  /**
   * Keeps the sun's shadow frustum tightly centred on the action so shadows
   * stay crisp on long courses instead of being smeared over the whole lake.
   */
  public followFocus(x: number, z: number, halfSize = 20): void {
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

  /** Sun-lit pollen / spray motes drifting over the lake for depth & atmosphere. */
  private buildAmbientMotes(map: MapDefinition, highQuality: boolean): void {
    const count = highQuality ? 420 : 160;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * (map.lakeWidth + 10);
      positions[i * 3 + 1] = 0.4 + Math.random() * 5.5;
      positions[i * 3 + 2] = -8 + Math.random() * (map.courseLength + 16);
    }
    this.moteBase = positions.slice();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,240,1)');
    grad.addColorStop(0.4, 'rgba(255,245,200,0.5)');
    grad.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(c);

    const mat = new THREE.PointsMaterial({
      size: 0.16,
      map: tex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.75,
      sizeAttenuation: true,
    });
    this.motes = new THREE.Points(geo, mat);
    this.motes.frustumCulled = false;
    this.root.add(this.motes);
  }

  private updateMotes(t: number): void {
    if (!this.motes || !this.moteBase) return;
    const attr = this.motes.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const base = this.moteBase;
    for (let i = 0; i < arr.length; i += 3) {
      const k = i * 0.37;
      arr[i] = base[i] + Math.sin(t * 0.35 + k) * 0.9;
      arr[i + 1] = base[i + 1] + Math.sin(t * 0.6 + k * 1.7) * 0.35;
      arr[i + 2] = base[i + 2] + Math.cos(t * 0.28 + k) * 0.9;
    }
    attr.needsUpdate = true;
  }

  private buildSkyAndEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const sky = new Sky();
    sky.scale.setScalar(450);
    const uniforms = sky.material.uniforms;
    uniforms['turbidity'].value = 3.8;
    uniforms['rayleigh'].value = 1.45;
    uniforms['mieCoefficient'].value = 0.005;
    uniforms['mieDirectionalG'].value = 0.82;
    uniforms['sunPosition'].value.copy(this.sunDirection);
    this.root.add(sky);

    // Bake PMREM environment cubemap from sky for realistic PBR specular reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyScene = new THREE.Scene();
    const skyClone = new Sky();
    skyClone.scale.setScalar(100);
    Object.assign(skyClone.material.uniforms, {
      turbidity: { value: 3.8 },
      rayleigh: { value: 1.45 },
      mieCoefficient: { value: 0.005 },
      mieDirectionalG: { value: 0.82 },
      sunPosition: { value: this.sunDirection.clone() },
    });
    skyScene.add(skyClone);
    this.envRT = pmrem.fromScene(skyScene, 0.03);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.85;
    pmrem.dispose();
    renderer.setRenderTarget(null);
  }

  private buildLighting(map: MapDefinition, highQuality: boolean): void {
    const hemi = new THREE.HemisphereLight('#b5e3ff', '#1c443c', 0.65);
    this.root.add(hemi);

    const sun = new THREE.DirectionalLight('#fff2d6', 2.45);
    this.sun = sun;
    const centerZ = map.courseLength * 0.5;
    sun.position.set(
      this.sunDirection.x * 75,
      this.sunDirection.y * 75,
      centerZ + this.sunDirection.z * 45
    );
    sun.target.position.set(0, 0, centerZ);
    sun.castShadow = true;
    const shadowSize = highQuality ? 2048 : 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 165;
    const span = Math.max(42, map.courseLength * 0.68);
    sun.shadow.camera.left = -28;
    sun.shadow.camera.right = 28;
    sun.shadow.camera.top = span;
    sun.shadow.camera.bottom = -span;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;

    this.root.add(sun);
    this.root.add(sun.target);
  }

  private buildLakeBed(map: MapDefinition): void {
    const bedGeo = new THREE.PlaneGeometry(map.lakeWidth + 140, map.courseLength + 160);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshStandardMaterial({
      color: '#09272d',
      roughness: 0.96,
    });
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.position.set(0, -3.5, map.courseLength * 0.5);
    this.root.add(bed);
  }

  private buildDistantRidges(map: MapDefinition): void {
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: '#2a4a3e',
      roughness: 0.92,
      flatShading: false,
    });
    const centerZ = map.courseLength * 0.5;
    const ringCount = 14;
    for (let i = 0; i < ringCount; i++) {
      const angle = (i / ringCount) * Math.PI * 2;
      const dist = 92 + (i % 3) * 14;
      const rx = Math.cos(angle) * dist;
      const rz = centerZ + Math.sin(angle) * (dist * 1.15);
      const radius = 22 + (i % 4) * 7;
      const geo = createSculptedBoulderGeometry(radius, i * 17.3);
      const m = new THREE.Mesh(geo, ridgeMat);
      m.position.set(rx, -1.5, rz);
      m.scale.set(1.4, 0.75 + (i % 3) * 0.28, 1.2);
      this.root.add(m);
    }
  }

  private buildTerrainShoreMesh(
    width: number,
    depth: number,
    shoreHeight: number,
    slopeForward: boolean,
    sandMat: THREE.MeshStandardMaterial
  ): THREE.Mesh {
    const segX = 28;
    const segZ = 18;
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i); // -depth/2 .. +depth/2
      const t = (z + depth * 0.5) / depth; // 0 .. 1
      const edgeT = slopeForward ? t : 1 - t;

      // Keep walkable landing plateau flat near shoreHeight, then slope naturally into water
      let y = shoreHeight;
      if (edgeT > 0.72) {
        const slope = (edgeT - 0.72) / 0.28;
        y = shoreHeight - slope * slope * 1.45;
      } else {
        // Gentle inland dune rise away from the water
        const inland = Math.max(0, 0.45 - edgeT) * 2.2;
        y += inland * inland * 0.75 + pseudoNoise3(x * 0.18, 0, z * 0.22, 42) * 0.16;
      }

      pos.setY(i, y);

      // Wet sand darkening near water, lush grassy tint far inland
      const wetness = Math.max(0, Math.min(1, (0.35 - y) * 1.6));
      const grassiness = Math.max(0, Math.min(1, (y - (shoreHeight + 0.35)) * 1.1));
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
    return mesh;
  }

  private buildShores(map: MapDefinition, mode: GameMode): void {
    const sandTex = TextureFactory.getSandSet(7, 4);
    const woodTex = TextureFactory.getWoodSet();

    const sandMat = new THREE.MeshStandardMaterial({
      map: sandTex.map,
      normalMap: sandTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: sandTex.roughnessMap,
      roughness: 0.88,
      vertexColors: true,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodTex.map,
      normalMap: woodTex.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: woodTex.roughnessMap,
      roughness: 0.78,
    });

    // --- Start Shore ---
    this.startShoreGroup = new THREE.Group();
    const startMesh = this.buildTerrainShoreMesh(
      map.lakeWidth + 16,
      map.startShoreDepth + 6.5,
      map.shoreHeight,
      true,
      sandMat
    );
    startMesh.position.set(0, 0, 2.2 - (map.startShoreDepth + 6.5) * 0.5 + 1.8);
    this.startShoreGroup.add(startMesh);

    // Wooden dock planks & pilings at launch edge
    this.addTimberPierEdge(this.startShoreGroup, map.lakeWidth - 4, map.shoreHeight, 1.95, woodMat);
    this.startShoreBaseY = 0;
    this.root.add(this.startShoreGroup);

    // --- Finish Shore ---
    this.finishShoreGroup = new THREE.Group();
    const finishMesh = this.buildTerrainShoreMesh(
      map.lakeWidth + 16,
      map.finishShoreDepth + 6.5,
      map.shoreHeight,
      false,
      sandMat
    );
    finishMesh.position.set(0, 0, map.courseLength - 2.2 + (map.finishShoreDepth + 6.5) * 0.5 - 1.8);
    this.finishShoreGroup.add(finishMesh);

    this.addTimberPierEdge(this.finishShoreGroup, map.lakeWidth - 4, map.shoreHeight, map.courseLength - 1.95, woodMat);

    if (mode !== 'last_survivor') {
      // Natural driftwood & woven banner finish arch
      const postMat = woodMat;
      const postGeo = new THREE.CylinderGeometry(0.18, 0.25, 4.4, 10);
      const leftP = new THREE.Mesh(postGeo, postMat);
      leftP.position.set(-5.4, map.shoreHeight + 2.0, map.courseLength - 0.6);
      leftP.rotation.z = -0.05;
      leftP.castShadow = true;

      const rightP = new THREE.Mesh(postGeo, postMat);
      rightP.position.set(5.4, map.shoreHeight + 2.0, map.courseLength - 0.6);
      rightP.rotation.z = 0.05;
      rightP.castShadow = true;

      const crossBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 11.4, 10), postMat);
      crossBeam.rotation.z = Math.PI / 2;
      crossBeam.position.set(0, map.shoreHeight + 4.05, map.courseLength - 0.6);
      crossBeam.castShadow = true;

      const bannerMat = new THREE.MeshStandardMaterial({
        color: '#d97706',
        roughness: 0.72,
        side: THREE.DoubleSide,
      });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 0.95, 16, 2), bannerMat);
      const bPos = banner.geometry.attributes.position;
      for (let i = 0; i < bPos.count; i++) {
        bPos.setZ(i, Math.sin(bPos.getX(i) * 0.9) * 0.12);
      }
      banner.geometry.computeVertexNormals();
      banner.position.set(0, map.shoreHeight + 3.45, map.courseLength - 0.58);

      // Warm tiki torches on finish posts
      const flameMat = new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f97316',
        emissiveIntensity: 2.2,
      });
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
      dummy.rotation.set(0, ((i * 7) % 3 - 1) * 0.02, 0);
      dummy.updateMatrix();
      planks.setMatrixAt(i, dummy.matrix);
    }
    parent.add(planks);

    // Mooring pilings
    const pilingGeo = new THREE.CylinderGeometry(0.17, 0.2, 1.75, 8);
    for (let px = -spanWidth * 0.45; px <= spanWidth * 0.45; px += 6.5) {
      const piling = new THREE.Mesh(pilingGeo, woodMat);
      piling.position.set(px, shoreHeight - 0.1, zPos);
      piling.castShadow = true;
      parent.add(piling);
    }
  }

  private createRealisticPalmTree(seed: number, scale: number): THREE.Group {
    const tree = new THREE.Group();
    const bark = TextureFactory.getBarkSet();
    const barkMat = new THREE.MeshStandardMaterial({
      map: bark.map,
      normalMap: bark.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: bark.roughnessMap,
      roughness: 0.9,
    });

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
    // Taper trunk upward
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

    // Crown of curved feathery fronds
    const frondTex = TextureFactory.getPalmFrondTexture();
    const frondMat = new THREE.MeshStandardMaterial({
      map: frondTex,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.72,
    });

    const frondGeo = new THREE.PlaneGeometry(1.45 * scale, 3.3 * scale, 3, 10);
    frondGeo.translate(0, 1.65 * scale, 0);
    const fPos = frondGeo.attributes.position;
    for (let i = 0; i < fPos.count; i++) {
      const y = fPos.getY(i);
      // Clamp: the base row can land at -1e-16 after translate, and pow(negative, 1.6) is NaN
      const t = Math.max(0, y / (3.3 * scale));
      // Graceful outward arch & gravity droop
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
      frond.rotation.x = (i % 2 === 0 ? -0.18 : 0.08);
      frond.castShadow = true;
      crownGroup.add(frond);
    }

    // Coconut cluster under crown
    const cocoMat = new THREE.MeshStandardMaterial({ color: '#4d3219', roughness: 0.85 });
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

  private buildPerimeterFoliage(map: MapDefinition): void {
    const halfW = map.lakeWidth * 0.5;
    // Realistic curved palm trees behind shorelines & rocky banks
    const palmSpots: Array<{ x: number; y: number; z: number; s: number; seed: number }> = [
      { x: -11.5, y: map.shoreHeight + 0.15, z: -6.2, s: 1.05, seed: 1.1 },
      { x: -5.2, y: map.shoreHeight + 0.2, z: -8.0, s: 0.92, seed: 2.4 },
      { x: 6.4, y: map.shoreHeight + 0.2, z: -7.5, s: 1.12, seed: 3.7 },
      { x: 12.2, y: map.shoreHeight + 0.15, z: -5.8, s: 0.96, seed: 4.5 },
      { x: -12.0, y: map.shoreHeight + 0.15, z: map.courseLength + 6.5, s: 1.08, seed: 5.2 },
      { x: -4.8, y: map.shoreHeight + 0.2, z: map.courseLength + 8.2, s: 0.95, seed: 6.1 },
      { x: 5.5, y: map.shoreHeight + 0.2, z: map.courseLength + 7.8, s: 1.14, seed: 7.3 },
      { x: 12.5, y: map.shoreHeight + 0.15, z: map.courseLength + 6.0, s: 0.98, seed: 8.6 },
    ];

    for (let z = 12; z < map.courseLength - 10; z += 18) {
      palmSpots.push({ x: -(halfW + 6.5), y: 0.9, z, s: 1.1, seed: z * 0.31 });
      palmSpots.push({ x: halfW + 6.5, y: 0.9, z: z + 7, s: 1.05, seed: z * 0.47 });
    }

    for (const p of palmSpots) {
      const palm = this.createRealisticPalmTree(p.seed, p.s);
      palm.position.set(p.x, p.y, p.z);
      this.root.add(palm);
    }

    // Craggy coastal rock cliffs lining the sides of the lake
    const stoneTex = TextureFactory.getStoneSet();
    const rockMat = new THREE.MeshStandardMaterial({
      map: stoneTex.map,
      normalMap: stoneTex.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: stoneTex.roughnessMap,
      roughness: 0.82,
      color: '#737b74',
    });

    const rockGeoA = createSculptedBoulderGeometry(2.1, 11.4);
    const rockGeoB = createSculptedBoulderGeometry(2.6, 29.7);

    const bankSpecs: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number; alt: boolean }> = [];
    for (let z = -6; z <= map.courseLength + 8; z += 6.2) {
      for (const side of [-1, 1]) {
        const jitter = Math.sin(z * 0.7 + side) * 1.4;
        bankSpecs.push({
          x: side * (halfW + 3.8 + Math.abs(jitter)),
          y: 0.15,
          z,
          sx: 1.4 + (Math.abs(Math.cos(z)) * 0.7),
          sy: 0.95 + (Math.abs(Math.sin(z * 0.5)) * 0.8),
          sz: 1.7 + (Math.abs(Math.sin(z)) * 0.6),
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
    rocksA.forEach((r, idx) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(0.1 * Math.sin(r.rot), r.rot, 0.1 * Math.cos(r.rot));
      dummy.scale.set(r.sx, r.sy, r.sz);
      dummy.updateMatrix();
      meshA.setMatrixAt(idx, dummy.matrix);
    });
    rocksB.forEach((r, idx) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(0.1 * Math.sin(r.rot), r.rot, 0.1 * Math.cos(r.rot));
      dummy.scale.set(r.sx, r.sy, r.sz);
      dummy.updateMatrix();
      meshB.setMatrixAt(idx, dummy.matrix);
    });
    this.root.add(meshA, meshB);
  }

  private buildSlabs(slabs: SlabDefinition[]): void {
    const stoneTex = TextureFactory.getStoneSet();
    const woodTex = TextureFactory.getWoodSet();
    const ruinTex = TextureFactory.getRuinSet();
    const sandTex = TextureFactory.getSandSet(2, 1);

    const ropeMat = new THREE.MeshStandardMaterial({ color: '#8a6f47', roughness: 0.95 });

    for (let idx = 0; idx < slabs.length; idx++) {
      const def = slabs[idx];
      const group = new THREE.Group();
      group.position.set(def.x, def.y, def.z);

      let mainMat: THREE.MeshStandardMaterial;

      if (def.style === 'wood' || (def.type === 'moving' && def.style !== 'tide')) {
        // Lashed round timber driftwood raft (no box!)
        mainMat = new THREE.MeshStandardMaterial({
          map: woodTex.map,
          normalMap: woodTex.normalMap,
          normalScale: new THREE.Vector2(1.0, 1.0),
          roughnessMap: woodTex.roughnessMap,
          roughness: 0.78,
        });

        const logCount = Math.max(4, Math.round(def.width / 0.68));
        const logRadius = Math.min(0.32, (def.width / logCount) * 0.52);
        const logGeo = new THREE.CylinderGeometry(logRadius, logRadius * 0.96, def.depth, 10);
        logGeo.rotateX(Math.PI / 2);

        for (let l = 0; l < logCount; l++) {
          const lx = -def.width * 0.5 + (l + 0.5) * (def.width / logCount);
          const log = new THREE.Mesh(logGeo, mainMat);
          log.position.set(lx, -logRadius * 0.72, 0);
          log.rotation.z = ((l * 13) % 5 - 2) * 0.04;
          log.castShadow = true;
          log.receiveShadow = true;
          group.add(log);
        }

        // Cross-beams + rope lashings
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

        this.root.add(group);
        this.slabEntries.set(def.id, { def, group, mainMat });
        continue;
      }

      if (def.type === 'checkpoint' || def.style === 'sandbar') {
        mainMat = new THREE.MeshStandardMaterial({
          map: sandTex.map,
          normalMap: sandTex.normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: sandTex.roughnessMap,
          roughness: 0.9,
          vertexColors: true,
        });
        const sandGeo = createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 7.3, false);
        const island = new THREE.Mesh(sandGeo, mainMat);
        island.castShadow = true;
        island.receiveShadow = true;
        group.add(island);

        // Weathered timber brazier + glowing beacon crystal + cloth pennant
        const postMat = new THREE.MeshStandardMaterial({
          map: woodTex.map,
          normalMap: woodTex.normalMap,
          roughness: 0.88,
        });
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 2.35, 10), postMat);
        post.position.set(def.width * 0.36, 1.1, 0);
        post.castShadow = true;

        const beaconMat = new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0284c7',
          emissiveIntensity: 1.4,
          roughness: 0.2,
        });
        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), beaconMat);
        flame.position.set(def.width * 0.36, 2.45, 0);

        const flagMat = new THREE.MeshStandardMaterial({
          color: '#0ea5e9',
          roughness: 0.8,
          side: THREE.DoubleSide,
        });
        const flagMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.55, 8, 2), flagMat);
        flagMesh.position.set(def.width * 0.36 + 0.56, 2.05, 0);

        group.add(post, flame, flagMesh);
        this.root.add(group);
        this.slabEntries.set(def.id, { def, group, mainMat, beaconMat, flagMesh });
        continue;
      }

      if (def.style === 'tide') {
        // Barnacled, algae-slick tide column with a glowing rune band that warns when it dives
        mainMat = new THREE.MeshStandardMaterial({
          map: stoneTex.map,
          normalMap: stoneTex.normalMap,
          normalScale: new THREE.Vector2(1.3, 1.3),
          roughnessMap: stoneTex.roughnessMap,
          roughness: 0.38,
          color: '#7fb3a4',
          vertexColors: true,
        });
        const colGeo = createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 9.1, false);
        const col = new THREE.Mesh(colGeo, mainMat);
        col.castShadow = true;
        col.receiveShadow = true;
        group.add(col);

        const runeMat = new THREE.MeshStandardMaterial({
          color: '#22d3ee',
          emissive: '#06b6d4',
          emissiveIntensity: 1.6,
          roughness: 0.3,
        });
        const ringR = Math.min(def.width, def.depth) * 0.5 * 0.92;
        const rune = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.05, 6, 40), runeMat);
        rune.rotation.x = Math.PI / 2;
        rune.scale.set(def.width / Math.min(def.width, def.depth), def.depth / Math.min(def.width, def.depth), 1);
        rune.position.y = 0.02;
        group.add(rune);

        this.root.add(group);
        this.slabEntries.set(def.id, { def, group, mainMat, runeMat });
        continue;
      }

      // Solid stone or Ancient Ruin sculpted boulders
      const isRuin = def.type === 'sinking' || def.style === 'ruin';
      const tex = isRuin ? ruinTex : stoneTex;
      mainMat = new THREE.MeshStandardMaterial({
        map: tex.map,
        normalMap: tex.normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: tex.roughnessMap,
        roughness: isRuin ? 0.72 : 0.65,
        vertexColors: true,
      });

      const slabGeo = createSculptedSlabGeometry(def.width, def.height, def.depth, idx * 13.7, isRuin);
      const slabMesh = new THREE.Mesh(slabGeo, mainMat);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;
      group.add(slabMesh);

      this.root.add(group);
      this.slabEntries.set(def.id, { def, group, mainMat });
    }
  }

  public syncSlabs(
    slabs: SlabRuntimeState[],
    startShoreSubmerged: boolean,
    maxCheckpointReached: number,
    dt: number
  ): void {
    const targetStartY = startShoreSubmerged ? -2.6 : this.startShoreBaseY;
    this.startShoreGroup.position.y += (targetStartY - this.startShoreGroup.position.y) * Math.min(1, dt * 4);

    const nowSec = performance.now() * 0.001;
    const defs = this.map.slabs;
    this.water.updateSlabFoam(defs, slabs);

    for (let i = 0; i < slabs.length; i++) {
      const rt = slabs[i];
      const entry = this.slabEntries.get(rt.id);
      if (!entry) continue;

      let bobY = 0;
      let rollX = rt.tiltX;
      let rollZ = rt.tiltZ;

      if (entry.def.type === 'moving' && entry.def.style !== 'tide' && rt.sinkPhase !== 'sunk') {
        bobY = Math.sin(nowSec * 2.4 + i) * 0.035;
        rollX += Math.sin(nowSec * 1.9 + i) * 0.025;
        rollZ += Math.cos(nowSec * 2.1 + i) * 0.025;
      }

      entry.group.position.set(rt.x, rt.y + bobY, rt.z);
      entry.group.rotation.set(rollX, 0, rollZ);

      if (rt.sinkPhase === 'warning') {
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 18);
        entry.mainMat.emissive.setRGB(0.45 * pulse, 0.1 * pulse, 0.02);
        entry.mainMat.emissiveIntensity = 1.0;
      } else {
        entry.mainMat.emissive.setHex(0x000000);
        entry.mainMat.emissiveIntensity = 0;
      }

      if (entry.runeMat) {
        // Teal when safe, flashing red while diving toward the waterline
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

      if (entry.beaconMat && entry.def.checkpointIndex) {
        if (maxCheckpointReached >= entry.def.checkpointIndex) {
          entry.beaconMat.color.set('#34d399');
          entry.beaconMat.emissive.set('#10b981');
          entry.beaconMat.emissiveIntensity = 1.8;
        }
      }

      if (entry.flagMesh) {
        entry.flagMesh.rotation.y = Math.sin(nowSec * 4.5 + i) * 0.18;
      }
    }

    this.updateMotes(nowSec);
    void this.mode;
  }

  public dispose(): void {
    if (this.motes) {
      this.motes.geometry.dispose();
      (this.motes.material as THREE.PointsMaterial).map?.dispose();
      (this.motes.material as THREE.Material).dispose();
    }
    this.water.dispose();
    this.envRT?.dispose();
  }
}
