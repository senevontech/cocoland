import * as THREE from 'three';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

const POOL_SIZE = 180;

export class ParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly particles: Particle[] = [];
  private readonly dummy = new THREE.Object3D();
  private cursor = 0;

  constructor() {
    const geo = new THREE.IcosahedronGeometry(0.12, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: 0.88,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroColor = new THREE.Color(0xffffff);
    for (let i = 0; i < POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, zeroColor);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  emitSplash(x: number, y: number, z: number, count = 26, power = 1.0): void {
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % POOL_SIZE;

      const angle = Math.random() * Math.PI * 2;
      const speed = (1.4 + Math.random() * 3.8) * power;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.5;
      p.y = y + 0.08;
      p.z = z + (Math.random() - 0.5) * 0.5;
      p.vx = Math.cos(angle) * speed;
      p.vy = (3.4 + Math.random() * 4.5) * power;
      p.vz = Math.sin(angle) * speed;
      p.maxLife = 0.45 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.scale = (0.7 + Math.random() * 1.1) * power;
      p.color.setHex(Math.random() > 0.35 ? 0xe8f9ff : 0x8be2eb);
    }
  }

  emitDust(x: number, y: number, z: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.cursor];
      this.cursor = (this.cursor + 1) % POOL_SIZE;

      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 1.6;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.35;
      p.y = y + 0.06;
      p.z = z + (Math.random() - 0.5) * 0.35;
      p.vx = Math.cos(angle) * speed;
      p.vy = 0.7 + Math.random() * 1.1;
      p.vz = Math.sin(angle) * speed;
      p.maxLife = 0.28 + Math.random() * 0.18;
      p.life = p.maxLife;
      p.scale = 0.55 + Math.random() * 0.45;
      p.color.setHex(0xdcd3bd);
    }
  }

  update(dt: number): void {
    let dirtyMatrix = false;
    let dirtyColor = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        dirtyMatrix = true;
        continue;
      }

      p.vy -= 14.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const lifePct = p.life / p.maxLife;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(Math.max(0.01, p.scale * lifePct));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, p.color);
      dirtyMatrix = true;
      dirtyColor = true;
    }

    if (dirtyMatrix) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyColor && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
