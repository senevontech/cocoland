import * as THREE from 'three';
import type { GameMode, MapDefinition, SlabDefinition, SlabRuntimeState } from '@shared/types';
import { IslandKit, type IslandPiece, type ModelKit } from './EnvAssets';
import { getTerrainMaterial } from './TerrainMaterial';
import { CheckpointFlags } from './CheckpointFlags';

/** Which island-kit piece stands in for a slab, and how its height is scaled. */
interface Placement {
  def: SlabDefinition;
  piece: IslandPiece;
  /** Index into the map's slab list (runtime states share the order) */
  slabIndex: number;
  yaw: number;
  /** Y scale: slab height for unit pieces, 1 for pieces modelled in metres (rafts) */
  sy: number;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  list: Placement[];
}

const SHORE_MODULE = 24;
const WHITE = new THREE.Color(1, 1, 1);

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

function pieceFor(def: SlabDefinition): IslandPiece {
  if (def.type === 'checkpoint' || def.style === 'sandbar') return 'Sandbar';
  if (def.style === 'wood') return 'Raft';
  if (def.style === 'tide') return 'Tide';
  if (def.type === 'sinking') return 'Crumble';
  if (def.style === 'ruin') return 'Pillar';
  const h = hash01(def.id);
  return h < 0.35 ? 'IsleGrassA' : h < 0.65 ? 'IsleGrassB' : h < 0.85 ? 'IsleMoss' : 'IsleSand';
}

/**
 * Draws a modelled map's slabs and beaches from the island kit (islands.glb).
 * Mobile first: every piece type is ONE InstancedMesh sharing one vertex-coloured material, so the whole
 * lake costs about a dozen draw calls. Each frame only the slabs inside the fog are written (compacted),
 * crumbling stones flash through the instance colour, and the tide stones' rune rings are instanced too.
 */
export class IslandRenderer {
  public readonly root = new THREE.Group();
  /** The shared PBR terrain material (rock / sand / grass picked by the vertex colour) */
  private readonly material: THREE.Material;
  private readonly runeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  private readonly batches = new Map<IslandPiece, Batch>();
  private runes: THREE.InstancedMesh | null = null;
  private flags: CheckpointFlags | null = null;
  private readonly tides: Placement[] = [];
  private readonly placements: Placement[] = [];
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly unsubscribe: () => void;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor(
    private readonly map: MapDefinition,
    private readonly mode: GameMode,
    private readonly startShore: THREE.Group,
    private readonly finishShore: THREE.Group,
    private readonly highQuality: boolean,
    private readonly beacon: string
  ) {
    this.material = getTerrainMaterial(highQuality);
    this.disposables.push(this.runeMat);
    map.slabs.forEach((def, slabIndex) => {
      const piece = pieceFor(def);
      const pl: Placement = {
        def,
        piece,
        slabIndex,
        yaw: hash01(def.id + 'y') < 0.5 ? 0 : Math.PI,
        sy: piece === 'Raft' ? 1 : def.height,
      };
      this.placements.push(pl);
      if (piece === 'Tide') this.tides.push(pl);
    });
    this.unsubscribe = IslandKit.onReady((kit) => this.build(kit));
  }

  private build(kit: ModelKit): void {
    const byPiece = new Map<IslandPiece, Placement[]>();
    for (const pl of this.placements) {
      if (!byPiece.has(pl.piece)) byPiece.set(pl.piece, []);
      byPiece.get(pl.piece)!.push(pl);
    }
    for (const [piece, list] of byPiece) {
      const geo = kit.get(piece);
      if (!geo) continue;
      const mesh = new THREE.InstancedMesh(geo, this.material, list.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, WHITE);
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; // instances move; we cull them ourselves against the fog
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.count = 0;
      this.root.add(mesh);
      this.batches.set(piece, { mesh, list });
    }

    if (this.tides.length) {
      const ring = new THREE.TorusGeometry(1, 0.045, 5, 36);
      ring.rotateX(Math.PI / 2);
      this.disposables.push(ring);
      this.runes = new THREE.InstancedMesh(ring, this.runeMat, this.tides.length);
      this.runes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.runes.setColorAt(0, WHITE);
      this.runes.frustumCulled = false;
      this.runes.count = 0;
      this.root.add(this.runes);
    }

    this.buildPalms(kit);
    this.buildShores(kit);
    this.flags = new CheckpointFlags(
      kit,
      this.map.slabs.filter((d) => d.type === 'checkpoint'),
      this.material,
      this.beacon,
      this.highQuality
    );
    this.root.add(this.flags.root);
  }

  /** A palm on the back corner of every sandy key (checkpoints and relic islands). They never move. */
  private buildPalms(kit: ModelKit): void {
    const geo = kit.get('Palm');
    const keys = this.placements.filter((p) => p.piece === 'Sandbar');
    if (!geo || !keys.length) return;
    const palms = new THREE.InstancedMesh(geo, this.material, keys.length);
    keys.forEach((pl, i) => {
      const d = pl.def;
      const side = hash01(d.id + 'p') < 0.5 ? -1 : 1;
      this.p.set(d.x - d.width * 0.3, d.y - 0.05, d.z + side * d.depth * 0.22);
      this.e.set(0, hash01(d.id + 'r') * Math.PI * 2, 0);
      this.q.setFromEuler(this.e);
      this.s.setScalar(0.72 + 0.12 * hash01(d.id + 's'));
      palms.setMatrixAt(i, this.m4.compose(this.p, this.q, this.s));
    });
    palms.castShadow = true;
    this.root.add(palms);
  }

  /** Beaches: 24 m modules along both shores, the finish gate and the start camp. */
  private buildShores(kit: ModelKit): void {
    const map = this.map;
    const count = Math.ceil((map.lakeWidth + 16) / SHORE_MODULE);
    const x0 = -((count - 1) * SHORE_MODULE) / 2;
    const shore = (parent: THREE.Group, z: number, yaw: number, flip: number) => {
      for (const [name, parity] of [['ShoreA', 0], ['ShoreB', 1]] as const) {
        const geo = kit.get(name);
        if (!geo) continue;
        const xs: number[] = [];
        for (let i = 0; i < count; i++) if ((i + flip) % 2 === parity) xs.push(x0 + i * SHORE_MODULE);
        const mesh = new THREE.InstancedMesh(geo, this.material, xs.length);
        this.e.set(0, yaw, 0);
        this.q.setFromEuler(this.e);
        this.s.set(1, 1, 1);
        xs.forEach((x, i) => {
          this.p.set(x, map.shoreHeight, z);
          mesh.setMatrixAt(i, this.m4.compose(this.p, this.q, this.s));
        });
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        parent.add(mesh);
      }
    };
    shore(this.startShore, 2.2, 0, 0);
    shore(this.finishShore, map.courseLength - 2.2, Math.PI, 1);

    const camp = kit.get('StartCamp');
    if (camp) {
      const m = new THREE.Mesh(camp, this.material);
      m.position.set(0, map.shoreHeight, 2.2);
      m.castShadow = true;
      m.receiveShadow = true;
      this.startShore.add(m);
    }
    const gate = kit.get('FinishGate');
    if (gate && this.mode !== 'last_survivor') {
      const m = new THREE.Mesh(gate, this.material);
      m.position.set(0, map.shoreHeight, map.courseLength - 0.6);
      m.rotation.y = Math.PI;
      m.castShadow = true;
      this.finishShore.add(m);
    }
  }

  /**
   * Per frame: writes the visible slabs (inside the fog, `cullR2` around the camera) into their batches.
   * Mirrors the old per-slab groups: moving slabs bob and roll, crumbling stones flash red while warning.
   */
  public sync(slabs: SlabRuntimeState[], camX: number, camZ: number, cullR2: number, nowSec: number, maxCheckpointReached = 0): void {
    this.flags?.update(nowSec, maxCheckpointReached);
    if (!this.batches.size) return;
    for (const b of this.batches.values()) b.mesh.count = 0;
    let runeN = 0;
    const pulse = 0.5 + 0.5 * Math.sin(nowSec * 18);
    for (const pl of this.placements) {
      const rt = slabs[pl.slabIndex];
      if (!rt) continue;
      const dx = rt.x - camX;
      const dz = rt.z - camZ;
      if (dx * dx + dz * dz > cullR2) continue;
      const batch = this.batches.get(pl.piece);
      if (!batch) continue;
      const def = pl.def;
      const i = pl.slabIndex;

      let bobY = 0;
      let rollX = rt.tiltX;
      let rollZ = rt.tiltZ;
      if (def.type === 'moving' && def.style !== 'tide' && rt.sinkPhase !== 'sunk') {
        bobY = Math.sin(nowSec * 2.4 + i) * 0.035;
        rollX += Math.sin(nowSec * 1.9 + i) * 0.025;
        rollZ += Math.cos(nowSec * 2.1 + i) * 0.025;
      }
      this.p.set(rt.x, rt.y + bobY, rt.z);
      this.e.set(rollX, pl.yaw, rollZ, 'XYZ');
      this.q.setFromEuler(this.e);
      this.s.set(def.width, pl.sy, def.depth);
      const n = batch.mesh.count++;
      batch.mesh.setMatrixAt(n, this.m4.compose(this.p, this.q, this.s));
      if (rt.sinkPhase === 'warning') this.c.setRGB(1 + 0.9 * pulse, 1 - 0.45 * pulse, 1 - 0.6 * pulse);
      else this.c.copy(WHITE);
      batch.mesh.setColorAt(n, this.c);

      if (pl.piece === 'Tide' && this.runes) {
        // the glowing ring on top: cyan, red while the stone dives, dim under the water
        const diving = rt.vy < -0.05 && rt.y < 0.75;
        if (diving) {
          const k = 0.5 + 0.5 * Math.sin(nowSec * 16);
          this.c.setRGB(1, 0.15 + 0.1 * k, 0.1);
        } else this.c.set('#22d3ee');
        if (rt.y <= 0.1) this.c.multiplyScalar(0.25);
        this.p.y += 0.02;
        this.s.set(Math.max(0.3, def.width * 0.46), 1, Math.max(0.3, def.depth * 0.46));
        this.runes.setMatrixAt(runeN, this.m4.compose(this.p, this.q, this.s));
        this.runes.setColorAt(runeN, this.c);
        runeN++;
      }
    }
    for (const b of this.batches.values()) {
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    }
    if (this.runes) {
      this.runes.count = runeN;
      this.runes.instanceMatrix.needsUpdate = true;
      if (this.runes.instanceColor) this.runes.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.unsubscribe();
    for (const b of this.batches.values()) b.mesh.dispose();
    this.runes?.dispose();
    this.flags?.dispose();
    for (const d of this.disposables) d.dispose();
    // kit geometries are shared and cached by IslandKit: never dispose them here
    this.root.clear();
  }
}
