import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WeaponId } from '@shared/weapons';

/**
 * Detailed toy-like weapon models (chunky, to sit with the clay characters).
 *
 * Built once per weapon type from bevelled silhouettes (stocks, grips, receivers), turned parts
 * (barrels, scopes, reels) and small details (barbs, bands, shells, rails), then merged into one
 * geometry per material: every copy shares them, so a weapon costs only a few draw calls.
 * Each model points along +Z with the grip near the origin, and has a child named "muzzle" at
 * the barrel tip, where shots and muzzle flashes start.
 */

type MatKey = 'wood' | 'woodDark' | 'metal' | 'gunmetal' | 'black' | 'brass' | 'orange' | 'red' | 'rubber' | 'lens' | 'rope' | 'lureGreen';

let mats: Record<MatKey, THREE.Material> | null = null;

function materials(): Record<MatKey, THREE.Material> {
  mats ??= {
    wood: new THREE.MeshStandardMaterial({ color: '#9a6233', roughness: 0.62 }),
    woodDark: new THREE.MeshStandardMaterial({ color: '#5e3a1e', roughness: 0.7 }),
    metal: new THREE.MeshStandardMaterial({ color: '#c3ccd3', metalness: 0.85, roughness: 0.28 }),
    gunmetal: new THREE.MeshStandardMaterial({ color: '#4a5058', metalness: 0.7, roughness: 0.38 }),
    black: new THREE.MeshStandardMaterial({ color: '#1d2024', metalness: 0.35, roughness: 0.55 }),
    brass: new THREE.MeshStandardMaterial({ color: '#d9b25e', metalness: 0.9, roughness: 0.22 }),
    orange: new THREE.MeshStandardMaterial({ color: '#ff8a1f', roughness: 0.42 }),
    red: new THREE.MeshStandardMaterial({ color: '#e0303d', roughness: 0.38, emissive: '#5a0008', emissiveIntensity: 0.4 }),
    rubber: new THREE.MeshStandardMaterial({ color: '#ff5a2a', roughness: 0.75 }),
    lens: new THREE.MeshStandardMaterial({ color: '#3fd8ff', emissive: '#1a9fd0', emissiveIntensity: 1.2, metalness: 0.2, roughness: 0.1 }),
    rope: new THREE.MeshStandardMaterial({ color: '#e8dcc0', roughness: 0.9 }),
    lureGreen: new THREE.MeshStandardMaterial({ color: '#4cd964', roughness: 0.35, metalness: 0.3 }),
  };
  return mats;
}

/** Collects parts per material, then merges them */
class Builder {
  private readonly parts = new Map<MatKey, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  add(mat: MatKey, geo: THREE.BufferGeometry, pos: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]): this {
    this.q.setFromEuler(this.e.set(rot[0], rot[1], rot[2]));
    this.m.compose(new THREE.Vector3(...pos), this.q, new THREE.Vector3(...scale));
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(this.m);
    // every part needs the same attributes to merge
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((g.getAttribute('position').count) * 2), 2));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    geo.dispose();
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(g);
    return this;
  }

  build(): Array<{ mat: MatKey; geo: THREE.BufferGeometry }> {
    const out: Array<{ mat: MatKey; geo: THREE.BufferGeometry }> = [];
    for (const [mat, list] of this.parts) {
      const geo = mergeGeometries(list, false)!;
      geo.computeBoundingSphere();
      for (const g of list) g.dispose();
      out.push({ mat, geo });
    }
    return out;
  }
}

// --- part helpers (all along +Z unless rotated) -------------------------------------

/** Cylinder along Z */
const tube = (r: number, len: number, r2 = r, seg = 14) => new THREE.CylinderGeometry(r2, r, len, seg).rotateX(Math.PI / 2);
const cone = (r: number, len: number, seg = 10) => new THREE.ConeGeometry(r, len, seg).rotateX(Math.PI / 2);
const ring = (r: number, t: number, seg = 18) => new THREE.TorusGeometry(r, t, 6, seg);
const ball = (r: number, w = 14, h = 10) => new THREE.SphereGeometry(r, w, h);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

/**
 * A flat silhouette (drawn in the Y-Z side view: x = forward along Z, y = up) extruded sideways
 * across X with a soft bevel: stocks, grips, receivers.
 */
function profile(points: Array<[number, number]>, width: number, bevel = 0.012): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  // shape x -> model z (forward), shape y -> y, extrusion -> x (centred)
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/** A trigger and its guard under a receiver at z, y */
function trigger(b: Builder, z: number, y: number, mat: MatKey = 'black'): void {
  b.add(mat, new THREE.TorusGeometry(0.045, 0.009, 6, 14, Math.PI), [0, y - 0.005, z], [0, Math.PI / 2, Math.PI]);
  b.add(mat, box(0.012, 0.05, 0.014), [0, y - 0.025, z + 0.005], [0.35, 0, 0]);
}

// --- the weapons ----------------------------------------------------------------------

function harpoon(b: Builder): number {
  // curved wooden stock with a dark butt pad
  b.add('wood', profile([[-0.36, -0.07], [-0.36, 0.05], [-0.06, 0.06], [0.08, 0.05], [0.1, -0.01], [0.02, -0.03], [-0.12, -0.06]], 0.075));
  b.add('woodDark', box(0.08, 0.13, 0.03), [0, -0.01, -0.37]);
  // pistol grip
  b.add('wood', profile([[0.0, -0.02], [0.05, -0.02], [0.03, -0.16], [-0.03, -0.16]], 0.06), [0, 0, 0]);
  trigger(b, 0.06, -0.03);
  // barrel with clamp rings
  b.add('metal', tube(0.034, 0.56), [0, 0.035, 0.35]);
  b.add('gunmetal', tube(0.042, 0.04), [0, 0.035, 0.12]);
  b.add('gunmetal', tube(0.042, 0.04), [0, 0.035, 0.6]);
  b.add('gunmetal', tube(0.04, 0.05, 0.036), [0, 0.035, 0.65]);
  // the loaded harpoon on top: brass shaft, barbed head
  b.add('brass', tube(0.012, 0.6), [0, 0.095, 0.38]);
  b.add('brass', cone(0.03, 0.12), [0, 0.095, 0.73]);
  b.add('brass', box(0.006, 0.05, 0.03), [0, 0.115, 0.66], [-0.6, 0, 0]);
  b.add('brass', box(0.006, 0.05, 0.03), [0, 0.075, 0.66], [0.6, 0, 0]);
  // rope reel on the side
  b.add('gunmetal', tube(0.055, 0.02), [0.05, -0.01, -0.06], [0, Math.PI / 2, 0]);
  b.add('rope', ring(0.04, 0.014), [0.05, -0.01, -0.06], [0, Math.PI / 2, 0]);
  return 0.79;
}

function spear(b: Builder): number {
  // long aluminium barrel and muzzle head
  b.add('metal', tube(0.026, 0.86), [0, 0.03, 0.4]);
  b.add('black', profile([[0.78, -0.02], [0.86, -0.02], [0.88, 0.07], [0.78, 0.07]], 0.07));
  // two orange rubber bands looped from the muzzle back to the shaft notch
  for (const s of [-1, 1]) {
    b.add('rubber', tube(0.011, 0.5), [s * 0.04, 0.06, 0.6], [0, s * 0.06, 0]);
    b.add('rubber', ball(0.016, 8, 6), [s * 0.04, 0.06, 0.36]);
  }
  // pistol grip and handle body
  b.add('black', profile([[-0.12, 0.0], [0.08, 0.0], [0.08, 0.06], [-0.12, 0.05]], 0.06));
  b.add('black', profile([[-0.02, 0.0], [0.04, 0.0], [0.03, -0.15], [-0.04, -0.15]], 0.055));
  trigger(b, 0.05, -0.01);
  // the spear: thin shaft, fins at the back, flopper and tip
  b.add('metal', tube(0.008, 0.95), [0, 0.085, 0.5]);
  b.add('metal', cone(0.016, 0.07), [0, 0.085, 1.0]);
  b.add('brass', box(0.004, 0.035, 0.05), [0, 0.1, 0.92], [-0.4, 0, 0]);
  b.add('orange', box(0.004, 0.04, 0.06), [0, 0.105, 0.05]);
  b.add('orange', box(0.04, 0.004, 0.06), [0, 0.085, 0.05]);
  return 1.04;
}

function bait(b: Builder): number {
  // woven pouch with a drawstring
  b.add('woodDark', ball(0.11, 12, 10), [0, 0, 0.02], [0, 0, 0], [1, 0.9, 1.05]);
  b.add('rope', ring(0.07, 0.012), [0, 0.08, 0.02], [Math.PI / 2, 0, 0]);
  // fishing line and a fat, shiny lure: body, fins, eye, hook
  b.add('rope', tube(0.004, 0.24), [0, 0.06, 0.2], [0.5, 0, 0]);
  b.add('lureGreen', ball(0.06, 12, 8), [0, 0.02, 0.35], [0, 0, 0], [0.75, 0.85, 1.4]);
  b.add('orange', cone(0.05, 0.08, 6), [0, 0.02, 0.26], [Math.PI, 0, 0], [0.3, 1, 1]);
  b.add('red', ball(0.015, 6, 4), [0.035, 0.04, 0.4]);
  b.add('metal', new THREE.TorusGeometry(0.025, 0.004, 4, 10, Math.PI * 1.4), [0, -0.05, 0.36], [0, Math.PI / 2, 0]);
  return 0.44;
}

function shotgun(b: Builder): number {
  // wooden stock and pump forend
  b.add('wood', profile([[-0.42, -0.1], [-0.42, 0.06], [-0.08, 0.06], [-0.02, 0.02], [-0.02, -0.04], [-0.16, -0.05]], 0.07));
  b.add('woodDark', box(0.075, 0.17, 0.025), [0, -0.02, -0.43]);
  b.add('wood', profile([[0.26, -0.015], [0.5, -0.015], [0.5, 0.045], [0.26, 0.045]], 0.08));
  // receiver with an engraved brass panel
  b.add('gunmetal', profile([[-0.04, -0.03], [0.2, -0.03], [0.2, 0.08], [-0.04, 0.08]], 0.075));
  b.add('brass', box(0.077, 0.04, 0.1), [0, 0.03, 0.08]);
  trigger(b, 0.04, -0.03);
  // side-by-side barrels with a rib, and a bead sight
  b.add('black', tube(0.025, 0.56), [-0.026, 0.06, 0.48]);
  b.add('black', tube(0.025, 0.56), [0.026, 0.06, 0.48]);
  b.add('gunmetal', box(0.016, 0.012, 0.56), [0, 0.088, 0.48]);
  b.add('brass', ball(0.008, 6, 4), [0, 0.098, 0.75]);
  // spare shells on the stock
  for (let i = 0; i < 4; i++) {
    b.add('red', tube(0.014, 0.06), [0.04, 0.0, -0.2 + i * 0.035], [Math.PI / 2, 0, 0]);
    b.add('brass', tube(0.015, 0.015), [0.04, -0.035, -0.2 + i * 0.035], [Math.PI / 2, 0, 0]);
  }
  return 0.77;
}

function flare(b: Builder): number {
  // chunky orange pistol: grip, frame, fat barrel with a hinge, a red cartridge peeking out
  b.add('orange', profile([[-0.05, 0.0], [0.04, 0.0], [0.03, -0.17], [-0.06, -0.17]], 0.065));
  b.add('orange', profile([[-0.08, -0.01], [0.08, -0.01], [0.08, 0.06], [-0.08, 0.06]], 0.07));
  b.add('orange', tube(0.058, 0.27, 0.062), [0, 0.04, 0.19]);
  b.add('black', tube(0.064, 0.025), [0, 0.04, 0.33]);
  b.add('black', tube(0.012, 0.09), [0, -0.01, 0.06], [0, Math.PI / 2, 0]);
  b.add('red', tube(0.045, 0.04), [0, 0.04, -0.06]);
  b.add('black', box(0.02, 0.03, 0.02), [0, 0.075, -0.07], [-0.4, 0, 0]); // hammer
  trigger(b, 0.03, -0.01);
  return 0.35;
}

function assault(b: Builder): number {
  // stock, receiver, handguard with cooling slots
  b.add('black', profile([[-0.42, -0.08], [-0.42, 0.04], [-0.16, 0.05], [-0.12, 0.02], [-0.12, -0.03], [-0.3, -0.06]], 0.06));
  b.add('gunmetal', profile([[-0.13, -0.03], [0.2, -0.03], [0.2, 0.07], [-0.13, 0.07]], 0.07));
  b.add('black', profile([[0.2, -0.02], [0.46, -0.02], [0.46, 0.06], [0.2, 0.06]], 0.065));
  for (let i = 0; i < 4; i++) b.add('gunmetal', box(0.067, 0.012, 0.03), [0, 0.02, 0.25 + i * 0.05]);
  // barrel and muzzle brake
  b.add('black', tube(0.018, 0.26), [0, 0.03, 0.58]);
  b.add('gunmetal', tube(0.026, 0.06), [0, 0.03, 0.72]);
  b.add('black', box(0.06, 0.01, 0.02), [0, 0.03, 0.73]);
  // pistol grip and curved magazine
  b.add('black', profile([[-0.06, -0.02], [0.0, -0.02], [-0.02, -0.16], [-0.08, -0.16]], 0.055));
  b.add('gunmetal', profile([[0.06, -0.03], [0.13, -0.03], [0.15, -0.12], [0.13, -0.21], [0.07, -0.2], [0.08, -0.12]], 0.05));
  trigger(b, 0.02, -0.03);
  // top rail and a scope with a glowing lens
  b.add('gunmetal', box(0.03, 0.015, 0.26), [0, 0.08, 0.04]);
  b.add('black', tube(0.025, 0.2), [0, 0.12, 0.04]);
  b.add('black', tube(0.032, 0.04, 0.025), [0, 0.12, 0.15]);
  b.add('lens', tube(0.026, 0.004), [0, 0.12, 0.172]);
  b.add('black', box(0.02, 0.03, 0.02), [0, 0.095, -0.02]);
  b.add('black', box(0.02, 0.03, 0.02), [0, 0.095, 0.1]);
  return 0.75;
}

const BUILDERS: Record<WeaponId, (b: Builder) => number> = { harpoon, spear, bait, shotgun, flare, assault };
const built = new Map<WeaponId, { parts: Array<{ mat: MatKey; geo: THREE.BufferGeometry }>; muzzleZ: number }>();

export function makeWeaponModel(id: WeaponId): THREE.Group {
  let w = built.get(id);
  if (!w) {
    const b = new Builder();
    const muzzleZ = BUILDERS[id](b);
    w = { parts: b.build(), muzzleZ };
    built.set(id, w);
  }
  const m = materials();
  const g = new THREE.Group();
  for (const p of w.parts) {
    const mesh = new THREE.Mesh(p.geo, m[p.mat]);
    mesh.castShadow = true;
    g.add(mesh);
  }
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, id === 'bait' ? 0.02 : id === 'spear' ? 0.06 : id === 'harpoon' ? 0.06 : 0.05, w.muzzleZ);
  g.add(muzzle);
  return g;
}

// --- projectiles (shared geometry, built once) -----------------------------------------

let projectiles: Record<string, Array<{ mat: MatKey; geo: THREE.BufferGeometry }>> | null = null;

/** Meshes for a projectile in flight (pointing along +Z); shared, so clone the Group only */
export function makeProjectileModel(weapon: string): THREE.Group {
  if (!projectiles) {
    const make = (fn: (b: Builder) => void) => {
      const b = new Builder();
      fn(b);
      return b.build();
    };
    projectiles = {
      // brass harpoon: shaft, barbed head, a tail ring for the rope
      harpoon: make((b) => {
        b.add('brass', tube(0.018, 1.2), [0, 0, -0.3]);
        b.add('brass', cone(0.045, 0.2), [0, 0, 0.4]);
        b.add('brass', box(0.008, 0.07, 0.05), [0, 0.03, 0.27], [-0.6, 0, 0]);
        b.add('brass', box(0.008, 0.07, 0.05), [0, -0.03, 0.27], [0.6, 0, 0]);
        b.add('gunmetal', ring(0.03, 0.008, 10), [0, 0, -0.9]);
      }),
      // steel spear with fins and a flopper
      spear: make((b) => {
        b.add('metal', tube(0.011, 1.2), [0, 0, -0.3]);
        b.add('metal', cone(0.022, 0.1), [0, 0, 0.35]);
        b.add('orange', box(0.005, 0.05, 0.08), [0, 0, -0.85]);
        b.add('orange', box(0.05, 0.005, 0.08), [0, 0, -0.85]);
      }),
      bait: make((b) => {
        b.add('lureGreen', ball(0.08, 10, 8), [0, 0, 0], [0, 0, 0], [0.75, 0.85, 1.4]);
        b.add('orange', cone(0.06, 0.1, 6), [0, 0, -0.12], [Math.PI, 0, 0], [0.3, 1, 1]);
        b.add('red', ball(0.02, 6, 4), [0.045, 0.03, 0.06]);
      }),
      // a spent casing (ejected from the shotgun / assault gun)
      casing: make((b) => {
        b.add('brass', tube(0.012, 0.045));
        b.add('red', tube(0.0125, 0.03), [0, 0, 0.035]);
      }),
    };
  }
  const list = projectiles[weapon] ?? projectiles.harpoon;
  const m = materials();
  const g = new THREE.Group();
  for (const p of list) g.add(new THREE.Mesh(p.geo, m[p.mat]));
  return g;
}
