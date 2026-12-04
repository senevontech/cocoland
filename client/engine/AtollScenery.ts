import * as THREE from 'three';
import { AtollScenery, type ModelKit } from './EnvAssets';

/**
 * The world around Coco Atoll's lagoon from coco-atoll.glb: jungle cliffs and hills in 72 m chunks (each one
 * draw call, frustum culled, vertex coloured, no textures), waterfalls with a scrolling stripe texture, and a
 * ring of distant islands + volcano that travels with the camera just inside the fog, drawn unlit.
 */
export class AtollSceneryRenderer {
  public readonly root = new THREE.Group();
  private backdrop: THREE.Mesh | null = null;
  private fallTex: THREE.CanvasTexture | null = null;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly unsubscribe: () => void;

  constructor(
    private readonly fogFar: number,
    highQuality: boolean
  ) {
    const ground = highQuality
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    this.disposables.push(ground);
    this.unsubscribe = AtollScenery.onReady((kit) => this.build(kit, ground));
  }

  private build(kit: ModelKit, ground: THREE.Material): void {
    for (const [name, src] of kit.meshes) {
      if (name.startsWith('Terrain_')) {
        const m = new THREE.Mesh(src.geometry, ground);
        m.matrixAutoUpdate = false; // static: never recompute its matrix
        m.updateMatrix();
        this.root.add(m);
      }
    }

    const falls = kit.get('Waterfalls');
    if (falls) {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 64;
      const g = c.getContext('2d')!;
      g.fillStyle = '#bfe9f2';
      g.fillRect(0, 0, 16, 64);
      for (let i = 0; i < 14; i++) {
        g.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.95)' : 'rgba(140,205,225,0.7)';
        g.fillRect((i * 5) % 16, (i * 23) % 64, 2 + (i % 3), 10 + ((i * 7) % 14));
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 1);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.fallTex = tex;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(falls, mat);
      m.renderOrder = 1;
      this.root.add(m);
      this.disposables.push(tex, mat);
    }

    const ring = kit.get('Backdrop');
    if (ring) {
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
      const m = new THREE.Mesh(ring, mat);
      // just inside the fog: anything further away is hidden behind it, and it is already nearly fog coloured
      m.scale.setScalar(this.fogFar * 0.9);
      m.frustumCulled = false;
      this.backdrop = m;
      this.root.add(m);
      this.disposables.push(mat);
    }
  }

  public update(camera: THREE.Camera, nowSec: number): void {
    if (this.backdrop) {
      this.backdrop.position.set(camera.position.x, 0, camera.position.z);
    }
    if (this.fallTex) this.fallTex.offset.y = -nowSec * 1.4;
  }

  public dispose(): void {
    this.unsubscribe();
    for (const d of this.disposables) d.dispose();
    // the kit's geometries are cached by AtollScenery and reused next match
    this.root.clear();
  }
}
