import * as THREE from 'three';
import type { SlabDefinition } from '@shared/types';
import type { ModelKit } from './EnvAssets';

/** Flag cloth width along the pole-out axis in the island kit (FlagCloth spans x 0.09 .. 1.55 m). */
const CLOTH_W = 1.46;
const REACHED = new THREE.Color('#34d399');

/** A woven-cloth flag texture drawn once: weave, hems, stitching, grommets and a palm emblem (white-based,
 * so the per-checkpoint instance colour dyes it). */
function clothTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 160;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f1ea';
  g.fillRect(0, 0, W, H);
  // plain weave: alternating warp / weft threads
  for (let y = 0; y < H; y += 2) {
    g.fillStyle = y % 4 === 0 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)';
    g.fillRect(0, y, W, 1);
  }
  for (let x = 0; x < W; x += 2) {
    g.fillStyle = x % 4 === 0 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,255,0.04)';
    g.fillRect(x, 0, 1, H);
  }
  // weathering blotches
  for (let i = 0; i < 40; i++) {
    const x = (i * 97) % W;
    const y = (i * 53) % H;
    const r = 6 + ((i * 13) % 14);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(90,80,60,0.06)');
    grad.addColorStop(1, 'rgba(90,80,60,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // hems: a darker folded band on the fly end and along top and bottom, with stitching
  g.fillStyle = 'rgba(40,40,40,0.28)';
  g.fillRect(W - 14, 0, 14, H);
  g.fillRect(0, 0, W, 7);
  g.fillRect(0, H - 7, W, 7);
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.setLineDash([4, 3]);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(W - 17, 0);
  g.lineTo(W - 17, H);
  g.moveTo(0, 9.5);
  g.lineTo(W, 9.5);
  g.moveTo(0, H - 9.5);
  g.lineTo(W, H - 9.5);
  g.stroke();
  g.setLineDash([]);
  // sleeve along the pole with brass grommets
  g.fillStyle = 'rgba(30,30,30,0.3)';
  g.fillRect(0, 0, 12, H);
  for (const y of [18, H - 18]) {
    g.fillStyle = '#6b5a2e';
    g.beginPath();
    g.arc(6, y, 4.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#2a2a2a';
    g.beginPath();
    g.arc(6, y, 2, 0, Math.PI * 2);
    g.fill();
  }
  // emblem: a palm on an island inside a ring
  const cx = W * 0.5;
  const cy = H * 0.5;
  g.strokeStyle = 'rgba(20,30,40,0.55)';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(cx, cy, 46, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(20,30,40,0.55)';
  g.beginPath();
  g.ellipse(cx, cy + 30, 30, 9, 0, Math.PI, 0);
  g.fill();
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(cx - 4, cy + 24);
  g.quadraticCurveTo(cx - 2, cy - 4, cx + 8, cy - 22);
  g.stroke();
  for (const [dx, dy, sweep] of [[-30, -8, -1], [-26, -26, -1], [28, -12, 1], [26, -30, 1], [0, -38, 0.2]] as const) {
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(cx + 8, cy - 22);
    g.quadraticCurveTo(cx + 8 + dx * 0.5, cy - 22 + dy * 0.5 - 10, cx + 8 + dx, cy - 22 + dy + 12 * Math.abs(sweep));
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Checkpoint flags on Coco Atoll: the modelled flagpole (cairn, lashings, halyard, brass finial) and a cloth
 * flag that waves in the wind in the vertex shader. Two instanced draw calls for every checkpoint on the map.
 * The cloth is dyed in the theme's beacon colour and turns green once the local player has reached it.
 */
export class CheckpointFlags {
  public readonly root = new THREE.Group();
  private readonly cloth: THREE.InstancedMesh | null = null;
  private readonly clothMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  private readonly tex: THREE.CanvasTexture;
  private readonly time = { value: 0 };
  private readonly indices: number[] = [];
  private shownReached = -1;
  private readonly base: THREE.Color;

  constructor(kit: ModelKit, checkpoints: SlabDefinition[], poleMaterial: THREE.Material, beacon: string, highQuality: boolean) {
    this.base = new THREE.Color(beacon);
    this.tex = clothTexture();
    const params = { map: this.tex, side: THREE.DoubleSide };
    this.clothMat = highQuality
      ? new THREE.MeshStandardMaterial({ ...params, roughness: 0.82, metalness: 0 })
      : new THREE.MeshLambertMaterial(params);
    this.clothMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `#include <beginnormal_vertex>
          // wind: travelling waves that grow from the pole to the fly end, out of phase per flag
          float fw = uv.x;
          #ifdef USE_INSTANCING
            float fph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
          #else
            float fph = 0.0;
          #endif
          float fa = uv.x * 5.5 - uTime * 6.0 + fph;
          float fb = uv.x * 11.0 + uv.y * 2.5 - uTime * 9.5 + fph * 1.3;
          float fs = sin(fa) * 0.13 + sin(fb) * 0.035;
          float fwave = fs * fw;
          float fdz = ((cos(fa) * 0.715 + cos(fb) * 0.385) * fw + fs) / ${CLOTH_W.toFixed(2)};
          objectNormal = normalize(vec3(-fdz, 0.0, 1.0));`
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          transformed.z += fwave;
          transformed.x -= abs(fwave) * 0.3 * fw;
          transformed.y -= 0.05 * fw * fw;`
        );
    };
    this.clothMat.customProgramCacheKey = () => 'checkpoint-cloth';

    const poleGeo = kit.get('FlagPole');
    const clothGeo = kit.get('FlagCloth');
    if (!poleGeo || !clothGeo || !checkpoints.length) return;
    const poles = new THREE.InstancedMesh(poleGeo, poleMaterial, checkpoints.length);
    const cloth = new THREE.InstancedMesh(clothGeo, this.clothMat, checkpoints.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    checkpoints.forEach((d, i) => {
      // on the island's east end like the old marker; the wind blows every flag the same way
      p.set(d.x + d.width * 0.36, d.y - 0.02, d.z);
      e.set(0, ((i * 7) % 5 - 2) * 0.04, 0);
      q.setFromEuler(e);
      m.compose(p, q, one);
      poles.setMatrixAt(i, m);
      cloth.setMatrixAt(i, m);
      cloth.setColorAt(i, this.base);
      this.indices.push(d.checkpointIndex ?? 0);
    });
    poles.castShadow = true;
    poles.receiveShadow = true;
    cloth.castShadow = true;
    this.root.add(poles, cloth);
    this.cloth = cloth;
  }

  /** Per frame: advance the wind and dye reached checkpoints green. */
  public update(nowSec: number, maxCheckpointReached: number): void {
    this.time.value = nowSec;
    if (!this.cloth || maxCheckpointReached === this.shownReached) return;
    this.shownReached = maxCheckpointReached;
    this.indices.forEach((idx, i) => this.cloth!.setColorAt(i, idx > 0 && maxCheckpointReached >= idx ? REACHED : this.base));
    this.cloth.instanceColor!.needsUpdate = true;
  }

  public dispose(): void {
    this.clothMat.dispose();
    this.tex.dispose();
    this.root.clear();
  }
}
