import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Collapses many small static meshes into one mesh per material.
 * Draw calls (not triangles) were the bottleneck on long courses: a palm is
 * 14 meshes, a raft ~11, a Poolrooms wall run ~100.
 *
 * Usage: build objects detached (or under a temporary group at the origin),
 * `add()` them, then `flush(parent)` once.
 */
/** Batch chunk size (m). Big enough to keep draw calls low, small enough to cull. */
const CHUNK = 48;

export class StaticBatcher {
  private readonly buckets = new Map<
    string,
    { material: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }
  >();
  private readonly originals = new Set<THREE.BufferGeometry>();

  /** Bakes every (non-instanced) mesh under `obj` — world transform relative to `obj`'s parent space. */
  public add(obj: THREE.Object3D): void {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || Array.isArray(mesh.material)) return;
      const material = mesh.material as THREE.Material;
      this.originals.add(mesh.geometry);
      const useColor = (material as THREE.MeshStandardMaterial).vertexColors === true;

      let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const name of Object.keys(geo.attributes)) {
        if (name === 'position' || name === 'normal' || name === 'uv') continue;
        if (name === 'color' && useColor) continue;
        geo.deleteAttribute(name);
      }
      if (!geo.attributes.uv) {
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      }
      if (useColor && !geo.attributes.color) {
        const c = new Float32Array(geo.attributes.position.count * 3).fill(1);
        geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
      }
      geo.morphAttributes = {};
      geo.clearGroups();
      geo.applyMatrix4(mesh.matrixWorld);
      geo = geo.index ? geo.toNonIndexed() : geo;

      // Bucket by spatial chunk too, so merged batches can still be frustum-culled
      const wp = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      const chunk = `${Math.floor(wp.x / CHUNK)},${Math.floor(wp.z / CHUNK)}`;
      const key = `${material.uuid}|${chunk}|${Object.keys(geo.attributes).sort().join(',')}`;
      let b = this.buckets.get(key);
      if (!b) {
        b = { material, geos: [], cast: false, receive: false };
        this.buckets.set(key, b);
      }
      b.geos.push(geo);
      b.cast ||= mesh.castShadow;
      b.receive ||= mesh.receiveShadow;
    });
  }

  /** Merges each bucket and parents the results. Returns the created meshes. */
  public flush(parent: THREE.Object3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const b of this.buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) for (const g of b.geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      parent.add(mesh);
      out.push(mesh);
    }
    this.buckets.clear();
    // Source geometries are no longer referenced by anything we keep
    for (const g of this.originals) g.dispose();
    this.originals.clear();
    return out;
  }
}

/** Replaces a group's direct static children with one merged mesh per material (local space). */
export function mergeGroupInPlace(group: THREE.Group, keep: (o: THREE.Object3D) => boolean = () => false): void {
  const holder = new THREE.Group();
  for (const child of [...group.children]) {
    if (keep(child)) continue;
    group.remove(child);
    holder.add(child);
  }
  const batcher = new StaticBatcher();
  batcher.add(holder);
  batcher.flush(group);
}
