import * as THREE from 'three';
import type { SimEvent } from '@shared/types';
import { weaponOf } from '@shared/weapons';
import type { ParticleSystem } from './ParticleSystem';
import { makeProjectileModel } from './WeaponModels';

/**
 * Everything a shot looks like, pooled so firing allocates nothing:
 *   harpoon   a barbed brass harpoon on an arc, trailing its rope back to the gun
 *   spear     a finned steel spear, nearly flat and fast
 *   shotgun   six glowing pellets in a spread
 *   assault   one bright tracer per round
 *   flare     a burning ball arcing up, shedding sparks
 *   bait      a spinning lure lobbed onto the water
 * plus star-shaped muzzle flashes, spent casings flicked out of the guns and sparks on a hit.
 * Lights are never used (each would cost every lit material a shader recompile).
 */

interface Flight {
  obj: THREE.Object3D;
  key: string;
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** negative: waiting to fire */
  t: number;
  dur: number;
  arc: number;
  hit: boolean;
  weapon: string;
  spin: number;
  sparkT: number;
  rope: THREE.Line | null;
}

interface Casing {
  obj: THREE.Object3D;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
}

interface Flash {
  sprite: THREE.Sprite;
  t: number;
  life: number;
  size: number;
  /** a muzzle star from the pool (a flare burst has its own glow sprite) */
  pooled: boolean;
}

const BULLETS = new Set(['shotgun', 'assault']);
const UP = new THREE.Vector3(0, 1, 0);

function canvasTex(draw: (g: CanvasRenderingContext2D, s: number) => void, size = 64): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ProjectileFx {
  private readonly pool = new Map<string, THREE.Object3D[]>();
  private readonly ropes: THREE.Line[] = [];
  private readonly flights: Flight[] = [];
  private readonly casings: Casing[] = [];
  private readonly casingPool: THREE.Object3D[] = [];
  private readonly flashes: Flash[] = [];
  private readonly flashPool: THREE.Sprite[] = [];
  private readonly tracerGeo = new THREE.CylinderGeometry(0.035, 0.012, 1.6, 6).rotateX(Math.PI / 2);
  private readonly pelletGeo = new THREE.CylinderGeometry(0.03, 0.01, 0.7, 5).rotateX(Math.PI / 2);
  private readonly flareGeo = new THREE.SphereGeometry(0.14, 10, 8);
  private readonly ropeMat = new THREE.LineBasicMaterial({ color: '#e8dcc0', transparent: true, opacity: 0.85 });
  private readonly tracerMats = new Map<string, THREE.MeshBasicMaterial>();
  private readonly flareMat = new THREE.MeshBasicMaterial({ color: '#ffd0c0', toneMapped: false });
  private readonly starTex = canvasTex((g, s) => {
    // a six-pointed muzzle star with a hot core
    g.translate(s / 2, s / 2);
    const core = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.25, 'rgba(255,255,255,0.8)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = core;
    g.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = i % 2 ? s * 0.12 : s * 0.5;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  });
  private readonly glowTex = canvasTex((g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  });
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly particles: ParticleSystem,
    private readonly ripple: (x: number, z: number, strength: number) => void
  ) {}

  // --- pools --------------------------------------------------------------------

  private take(key: string, weapon: string): THREE.Object3D {
    const free = this.pool.get(key);
    const obj = free?.pop() ?? this.build(key, weapon);
    obj.visible = true;
    this.scene.add(obj);
    return obj;
  }

  private give(key: string, obj: THREE.Object3D): void {
    this.scene.remove(obj);
    let free = this.pool.get(key);
    if (!free) this.pool.set(key, (free = []));
    free.push(obj);
  }

  private tracerMat(weapon: string): THREE.MeshBasicMaterial {
    let m = this.tracerMats.get(weapon);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: weaponOf(weapon).color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
      this.tracerMats.set(weapon, m);
    }
    return m;
  }

  private glowSprite(color: string, size: number): THREE.Sprite {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    s.scale.setScalar(size);
    return s;
  }

  private build(key: string, weapon: string): THREE.Object3D {
    if (key === 'pellet' || key === 'tracer') {
      // a hot streak with a soft glowing head
      const g = new THREE.Group();
      g.add(new THREE.Mesh(key === 'pellet' ? this.pelletGeo : this.tracerGeo, this.tracerMat(weapon)));
      const head = this.glowSprite(weaponOf(weapon).color, key === 'pellet' ? 0.35 : 0.55);
      head.position.z = key === 'pellet' ? 0.35 : 0.8;
      g.add(head);
      return g;
    }
    if (key === 'flare') {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(this.flareGeo, this.flareMat));
      g.add(this.glowSprite('#ff4d57', 2.4));
      return g;
    }
    return makeProjectileModel(weapon);
  }

  // --- firing -------------------------------------------------------------------

  /** A shot event: launch its projectile(s). */
  fire(ev: SimEvent): void {
    const weapon = ev.weapon ?? 'harpoon';
    const from = new THREE.Vector3(ev.x, ev.y, ev.z);
    const to = new THREE.Vector3(ev.tx ?? ev.x, ev.ty ?? 0, ev.tz ?? ev.z);
    const pellets = weapon === 'shotgun' ? 6 : 1;
    for (let k = 0; k < pellets; k++) {
      const dest = to.clone();
      if (weapon === 'shotgun') dest.add(this.tmp.set((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1.4));
      if (weapon === 'assault') dest.add(this.tmp.set((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4));
      const key = weapon === 'shotgun' ? 'pellet' : weapon === 'assault' ? 'tracer' : weapon === 'flare' ? 'flare' : weapon;
      const obj = this.take(key, weapon);
      obj.position.copy(from);
      obj.lookAt(dest);
      const speed = BULLETS.has(weapon) ? 140 : weapon === 'spear' ? 70 : weapon === 'flare' ? 30 : weapon === 'bait' ? 22 : 48;
      const arc = BULLETS.has(weapon) ? 0 : weapon === 'flare' ? 4 : weapon === 'bait' ? 3 : weapon === 'spear' ? 0.25 : 0.6;
      let rope: THREE.Line | null = null;
      if (weapon === 'harpoon') {
        rope = this.ropes.pop() ?? new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, from]), this.ropeMat);
        rope.frustumCulled = false;
        this.scene.add(rope);
      }
      this.flights.push({ obj, key, from, to: dest, t: 0, dur: Math.max(0.05, from.distanceTo(dest) / speed), arc, hit: !!ev.monsterId, weapon, spin: 0, sparkT: 0, rope });
    }
  }

  /** Star-shaped flash at the barrel (no light: just an additive sprite for a few frames) */
  muzzleFlash(pos: THREE.Vector3, weapon: string, size: number): void {
    const sprite =
      this.flashPool.pop() ??
      new THREE.Sprite(new THREE.SpriteMaterial({ map: this.starTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    const mat = sprite.material as THREE.SpriteMaterial;
    mat.color.set(weaponOf(weapon).color).lerp(new THREE.Color('#ffffff'), 0.4);
    mat.rotation = Math.random() * Math.PI;
    sprite.position.copy(pos);
    sprite.scale.setScalar(size);
    this.scene.add(sprite);
    this.flashes.push({ sprite, t: 0, life: 0.07, size, pooled: true });
    if (BULLETS.has(weapon) || weapon === 'flare') this.particles.emitDust(pos.x, pos.y, pos.z, 3);
  }

  /** A spent casing flicked out to the shooter's right (`yaw`: the shooter's facing) */
  eject(pos: THREE.Vector3, yaw: number, weapon: string, camera: THREE.Vector3): void {
    if (!BULLETS.has(weapon) || pos.distanceToSquared(camera) > 30 * 30) return;
    const n = weapon === 'shotgun' ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const obj = this.casingPool.pop() ?? makeProjectileModel('casing');
      obj.visible = true;
      obj.position.copy(pos);
      this.scene.add(obj);
      const right = this.tmp.set(-Math.cos(yaw), 0, Math.sin(yaw));
      const v = right.clone().multiplyScalar(1.6 + Math.random()).addScaledVector(UP, 2.2 + Math.random()).add(this.tmp2.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(-0.6));
      this.casings.push({ obj, v, spin: new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20), life: 1 });
    }
  }

  // --- every frame ----------------------------------------------------------------

  update(dt: number): void {
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t += dt;
      if (f.t < 0) continue;
      const k = Math.min(1, f.t / f.dur);
      const pos = f.obj.position.lerpVectors(f.from, f.to, k);
      pos.y += Math.sin(k * Math.PI) * f.arc;
      // point along the arc
      const dir = this.tmp.subVectors(f.to, f.from).divideScalar(f.dur);
      dir.y += (f.arc * Math.PI * Math.cos(k * Math.PI)) / f.dur;
      f.obj.lookAt(this.tmp2.copy(pos).add(dir));
      if (f.weapon === 'bait') f.obj.rotateZ((f.spin += dt * 14));
      if (f.weapon === 'flare') {
        f.sparkT -= dt;
        if (f.sparkT <= 0) {
          f.sparkT = 0.035;
          this.particles.emitDust(pos.x, pos.y, pos.z, 2);
        }
      }
      if (f.rope) {
        // the rope pays out from the gun to the harpoon's tail
        const attr = f.rope.geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.setXYZ(0, f.from.x, f.from.y, f.from.z);
        attr.setXYZ(1, pos.x, pos.y, pos.z);
        attr.needsUpdate = true;
      }
      if (k >= 1) {
        this.land(f);
        this.give(f.key, f.obj);
        if (f.rope) {
          this.scene.remove(f.rope);
          this.ropes.push(f.rope);
        }
        this.flights.splice(i, 1);
      }
    }

    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.life -= dt;
      c.v.y -= 9.8 * dt;
      c.obj.position.addScaledVector(c.v, dt);
      c.obj.rotation.x += c.spin.x * dt;
      c.obj.rotation.y += c.spin.y * dt;
      c.obj.rotation.z += c.spin.z * dt;
      if (c.life <= 0 || c.obj.position.y < -0.5) {
        this.scene.remove(c.obj);
        this.casingPool.push(c.obj);
        this.casings.splice(i, 1);
      }
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const k = f.t / f.life;
      (f.sprite.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - k);
      f.sprite.scale.setScalar(f.size * (1 + k * 0.6));
      if (k >= 1) {
        this.scene.remove(f.sprite);
        if (f.pooled) this.flashPool.push(f.sprite);
        else (f.sprite.material as THREE.SpriteMaterial).dispose();
        this.flashes.splice(i, 1);
      }
    }
  }

  /** Where a shot ends: sparks on a hit, a splash in the water, a burst for a flare */
  private land(f: Flight): void {
    const p = f.to;
    if (f.weapon === 'flare') {
      // the flare bursts: a big red glow that lingers, and a shower of sparks
      const glow = this.glowSprite('#ff4d57', 9);
      glow.position.set(p.x, Math.max(2, p.y), p.z);
      this.scene.add(glow);
      this.flashes.push({ sprite: glow, t: 0, life: 2.2, size: 9, pooled: false });
      this.particles.emitDust(p.x, Math.max(2, p.y), p.z, 22);
      return;
    }
    if (f.weapon === 'bait') {
      this.particles.emitSplash(p.x, 0, p.z, 10, 0.5);
      return;
    }
    const bullet = BULLETS.has(f.weapon);
    if (f.hit) {
      this.particles.emitDust(p.x, p.y, p.z, bullet ? 5 : 12);
      this.muzzleFlash(p, f.weapon, bullet ? 0.5 : 0.9);
    }
    if (p.y < 0.6) {
      this.particles.emitSplash(p.x, Math.max(0, p.y), p.z, f.hit ? 14 : bullet ? 4 : 12, f.hit ? 1.0 : 0.7);
      if (!bullet || f.hit) this.ripple(p.x, p.z, f.hit ? 1.0 : 0.6);
    }
  }

  clear(): void {
    for (const f of this.flights) {
      this.give(f.key, f.obj);
      if (f.rope) {
        this.scene.remove(f.rope);
        this.ropes.push(f.rope);
      }
    }
    this.flights.length = 0;
    for (const c of this.casings) {
      this.scene.remove(c.obj);
      this.casingPool.push(c.obj);
    }
    this.casings.length = 0;
    for (const f of this.flashes) {
      this.scene.remove(f.sprite);
      if (f.pooled) this.flashPool.push(f.sprite);
      else (f.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.flashes.length = 0;
  }
}
