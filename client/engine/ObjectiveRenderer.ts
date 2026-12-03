import * as THREE from 'three';
import type { GameMode, MapDefinition, MonsterState, PlayerState } from '@shared/types';
import { BOSS_RISE_DELAY, bossZAt, gateOpen, relicsRequired, tideAt, type TideSample } from '@shared/simulation';
import { TallManRenderer } from './TallManRenderer';

const LIME = new THREE.Color('#95ff00');
const GATE_SHUT = new THREE.Color('#ff3b4e');
const BOSS_SCALE = 2.4;

/** Canvas texture helper (drawn once) */
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** The same view of the match the simulation has, for the parts drawn here */
interface ViewState {
  map: MapDefinition;
  mode: GameMode;
  elapsed: number;
  bossSince: number | null;
}

/**
 * Everything the objectives and lake events add to the scene: relics and their light beams,
 * your finish gate, the tidal wave wall, whirlpool swirls, current streaks and the leviathan.
 * Driven every frame from match time, so guests need no extra network state.
 */
export class ObjectiveRenderer {
  public readonly root = new THREE.Group();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly relics: Array<{ group: THREE.Group; gem: THREE.Mesh; beam: THREE.Mesh }> = [];
  private gate: THREE.Mesh | null = null;
  private gateMat: THREE.MeshBasicMaterial | null = null;
  private gateTex: THREE.CanvasTexture | null = null;
  private gateOpenK = 0;
  private tide: THREE.Group | null = null;
  private tideMat: THREE.MeshStandardMaterial | null = null;
  private readonly swirls: Array<{ mesh: THREE.Mesh; spin: number }> = [];
  private readonly streaks: Array<{ tex: THREE.CanvasTexture; speed: number; width: number }> = [];
  private boss: TallManRenderer | null = null;
  private bossRig: THREE.Group | null = null;
  private bossLine: THREE.Mesh | null = null;
  private bossWall: THREE.Mesh | null = null;
  private bossX = 0;
  private time = 0;
  private readonly fakeBoss: MonsterState;

  constructor(private readonly view: ViewState) {
    const { map, mode } = view;
    const hasRelics = mode !== 'last_survivor' && (map.relics?.length ?? 0) > 0;

    // --- Relics: a spinning gem and a light beam you can see from across the lake
    if (hasRelics) {
      const gemGeo = new THREE.OctahedronGeometry(0.42, 0);
      const gemMat = new THREE.MeshStandardMaterial({ color: '#ffe27a', emissive: '#ffb800', emissiveIntensity: 1.4, metalness: 0.3, roughness: 0.25 });
      const beamGeo = new THREE.CylinderGeometry(0.32, 0.55, 46, 10, 1, true);
      beamGeo.translate(0, 23, 0);
      const beamTex = canvasTexture(4, 128, (g) => {
        const grad = g.createLinearGradient(0, 128, 0, 0);
        grad.addColorStop(0, 'rgba(255,226,122,0.9)');
        grad.addColorStop(1, 'rgba(255,226,122,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
      });
      const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
      this.disposables.push(gemGeo, gemMat, beamGeo, beamTex, beamMat);
      for (const r of map.relics!) {
        const group = new THREE.Group();
        group.position.set(r.x, r.y, r.z);
        const gem = new THREE.Mesh(gemGeo, gemMat);
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.y = -0.6;
        group.add(gem, beam);
        this.root.add(group);
        this.relics.push({ group, gem, beam });
      }

      // --- Your finish gate: a shimmering curtain along the finish shore, red until it opens for you
      this.gateTex = canvasTexture(64, 64, (g) => {
        g.clearRect(0, 0, 64, 64);
        for (let i = 0; i < 8; i++) {
          g.fillStyle = `rgba(255,255,255,${i % 2 ? 0.35 : 0.12})`;
          g.fillRect(i * 8, 0, 8, 64);
        }
      });
      this.gateTex.wrapS = THREE.RepeatWrapping;
      this.gateTex.wrapT = THREE.RepeatWrapping;
      this.gateTex.repeat.set(map.lakeWidth / 4, 1);
      this.gateMat = new THREE.MeshBasicMaterial({ map: this.gateTex, color: GATE_SHUT, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
      const gateGeo = new THREE.PlaneGeometry(map.lakeWidth, 4.2);
      this.gate = new THREE.Mesh(gateGeo, this.gateMat);
      this.gate.position.set(0, map.shoreHeight + 2.1, map.courseLength - 0.6);
      this.root.add(this.gate);
      this.disposables.push(this.gateTex, this.gateMat, gateGeo);
    }

    // --- Tidal wave: a long wall of water along Z that travels across X
    if (map.tide) {
      const len = map.courseLength + 30;
      const bodyGeo = new THREE.BoxGeometry(1.6, 2.2, len);
      bodyGeo.translate(0, 1.0, map.courseLength * 0.5);
      this.tideMat = new THREE.MeshStandardMaterial({ color: '#bfefff', emissive: '#2a7a96', emissiveIntensity: 0.35, transparent: true, opacity: 0.62, roughness: 0.15, depthWrite: false });
      const foamGeo = new THREE.BoxGeometry(2.4, 0.35, len);
      foamGeo.translate(0, 2.15, map.courseLength * 0.5);
      const foamMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthWrite: false });
      this.tide = new THREE.Group();
      this.tide.add(new THREE.Mesh(bodyGeo, this.tideMat), new THREE.Mesh(foamGeo, foamMat));
      this.tide.visible = false;
      this.root.add(this.tide);
      this.disposables.push(bodyGeo, this.tideMat, foamGeo, foamMat);
    }

    // --- Whirlpools: a turning spiral on the water
    if (map.whirlpools?.length) {
      const tex = canvasTexture(256, 256, (g) => {
        g.translate(128, 128);
        for (let arm = 0; arm < 4; arm++) {
          g.rotate(Math.PI / 2);
          g.beginPath();
          for (let k = 0; k <= 60; k++) {
            const a = k * 0.09;
            const r = 6 + k * 2;
            g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          g.strokeStyle = 'rgba(235,255,255,0.75)';
          g.lineWidth = 7;
          g.stroke();
        }
        const dark = g.createRadialGradient(0, 0, 0, 0, 0, 40);
        dark.addColorStop(0, 'rgba(0,20,30,0.85)');
        dark.addColorStop(1, 'rgba(0,20,30,0)');
        g.fillStyle = dark;
        g.fillRect(-128, -128, 256, 256);
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.8 });
      this.disposables.push(tex, mat);
      for (const w of map.whirlpools) {
        const geo = new THREE.CircleGeometry(w.radius + 2, 40);
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(w.x, 0.05, w.z);
        this.root.add(mesh);
        this.swirls.push({ mesh, spin: w.spin });
        this.disposables.push(geo);
      }
    }

    // --- Currents: streaky bands of fast water
    for (const c of map.currents ?? []) {
      const tex = canvasTexture(128, 32, (g) => {
        g.clearRect(0, 0, 128, 32);
        for (let i = 0; i < 14; i++) {
          const y = (i * 37) % 32;
          const x = (i * 53) % 128;
          g.fillStyle = 'rgba(255,255,255,0.55)';
          g.fillRect(x, y, 26 + (i % 3) * 10, 2);
        }
      });
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(map.lakeWidth / 16, 2);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.45, depthWrite: false });
      const geo = new THREE.PlaneGeometry(map.lakeWidth, c.halfDepth * 2);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 0.04, c.z);
      this.root.add(mesh);
      this.streaks.push({ tex, speed: c.speed, width: map.lakeWidth });
      this.disposables.push(tex, mat, geo);
    }

    // --- The leviathan: a giant wading after the runners, and its sweep line on the water
    if (hasRelics) {
      this.bossRig = new THREE.Group();
      this.bossRig.visible = false;
      this.boss = new TallManRenderer();
      this.boss.root.scale.setScalar(BOSS_SCALE);
      this.bossRig.add(this.boss.root);
      this.root.add(this.bossRig);

      const lineGeo = new THREE.PlaneGeometry(map.lakeWidth, 1.4);
      lineGeo.rotateX(-Math.PI / 2);
      const lineMat = new THREE.MeshBasicMaterial({ color: '#ff2a3d', transparent: true, opacity: 0.75, depthWrite: false, fog: false });
      this.bossLine = new THREE.Mesh(lineGeo, lineMat);
      this.bossLine.position.y = 0.08;
      this.bossLine.visible = false;
      const wallTex = canvasTexture(4, 128, (g) => {
        const grad = g.createLinearGradient(0, 128, 0, 0);
        grad.addColorStop(0, 'rgba(20,0,4,0.85)');
        grad.addColorStop(1, 'rgba(20,0,4,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
      });
      const wallMat = new THREE.MeshBasicMaterial({ map: wallTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const wallGeo = new THREE.PlaneGeometry(map.lakeWidth, 26);
      wallGeo.translate(0, 13, 0);
      this.bossWall = new THREE.Mesh(wallGeo, wallMat);
      this.bossWall.visible = false;
      this.root.add(this.bossLine, this.bossWall);
      this.disposables.push(lineGeo, lineMat, wallTex, wallMat, wallGeo);
    }

    this.fakeBoss = {
      id: 'leviathan', kind: 'tallman', homeX: 0, homeZ: 0, x: 0, y: 0, z: 0, yaw: 0,
      patrolRadiusX: 0, patrolRadiusZ: 0, patrolSpeed: 0, patrolPhase: 0, mode: 'hunting',
      targetPlayerId: null, actionTimer: 0, jawOpen: 0, strikeX: 0, strikeY: 0, strikeZ: 0,
      strikeWindup: 0, strikeCooldown: 0,
    };
  }

  public update(
    dt: number,
    elapsed: number,
    bossSince: number | null,
    local: PlayerState | undefined,
    players: PlayerState[],
    camera: { x: number; z: number }
  ): void {
    this.time += dt;
    const v = this.view;
    v.elapsed = elapsed;
    v.bossSince = bossSince;
    const sim = v as unknown as Parameters<typeof bossZAt>[0];

    // Relics: hidden once you have them; bob and spin otherwise
    this.relics.forEach((r, i) => {
      const mine = !!local && (local.relicMask & (1 << i)) !== 0;
      r.group.visible = !mine;
      if (mine) return;
      r.gem.position.y = Math.sin(this.time * 2 + i) * 0.15;
      r.gem.rotation.y += dt * 1.6;
      (r.beam.material as THREE.MeshBasicMaterial).opacity = 0.55 + Math.sin(this.time * 3) * 0.15;
    });

    // Gate: red and shut until you carry enough relics, then it fades away
    if (this.gate && this.gateMat && this.gateTex) {
      const open = !!local && relicsRequired(sim) > 0 && gateOpen(sim, local);
      this.gateOpenK += ((open ? 1 : 0) - this.gateOpenK) * Math.min(1, dt * 2);
      this.gateMat.color.copy(GATE_SHUT).lerp(LIME, this.gateOpenK);
      this.gateMat.opacity = 0.55 * (1 - this.gateOpenK) + 0.05;
      this.gateTex.offset.x = (this.gateTex.offset.x + dt * 0.4) % 1;
      this.gate.visible = this.gateOpenK < 0.97;
    }

    // Tidal wave
    if (this.tide && this.tideMat) {
      const s: TideSample = tideAt(v.map, elapsed);
      if (s.phase === 'sweep') {
        this.tide.visible = true;
        this.tide.position.x = s.front;
        this.tide.scale.y = 1;
        this.tideMat.opacity = 0.62;
      } else if (s.phase === 'warn') {
        // gathering at the lake's edge
        this.tide.visible = true;
        this.tide.position.x = s.front;
        this.tide.scale.y = 0.3 + s.progress * 0.7;
        this.tideMat.opacity = 0.35 + 0.25 * Math.sin(this.time * 10) ** 2;
      } else {
        this.tide.visible = false;
      }
    }

    for (const w of this.swirls) w.mesh.rotation.y -= w.spin * dt * 1.6;
    for (const c of this.streaks) c.tex.offset.x = (c.tex.offset.x - (c.speed * dt) / 16) % 1;

    // The leviathan rises at the start shore, then wades after whoever is last
    if (this.bossRig && this.boss && this.bossLine && this.bossWall) {
      const z = bossZAt(sim);
      const awake = z !== null;
      this.bossRig.visible = awake;
      this.bossLine.visible = awake;
      this.bossWall.visible = awake;
      if (awake) {
        // follow the nearest runner ahead of the line, sideways
        let targetX = this.bossX;
        let best = Infinity;
        for (const p of players) {
          if (p.status !== 'alive' || p.z < z!) continue;
          if (p.z - z! < best) {
            best = p.z - z!;
            targetX = p.x;
          }
        }
        this.bossX += (targetX - this.bossX) * Math.min(1, dt * 0.6);
        const rise = Math.min(1, (elapsed - (bossSince ?? elapsed)) / BOSS_RISE_DELAY);
        this.bossRig.position.set(0, (1 - rise) * -30, 0);
        this.fakeBoss.x = this.bossX;
        this.fakeBoss.z = z! - 5;
        this.fakeBoss.yaw = 0;
        this.fakeBoss.patrolSpeed = rise < 1 ? 0 : 5;
        this.fakeBoss.mode = rise < 1 ? 'staring' : 'hunting';
        this.boss.sync(this.fakeBoss, dt, camera);
        this.boss.root.visible = true;
        this.bossLine.position.z = z!;
        (this.bossLine.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.3 * Math.sin(this.time * 6) ** 2;
        this.bossWall.position.z = z! - 3;
      }
    }
  }

  public dispose(): void {
    this.boss?.dispose?.();
    for (const d of this.disposables) d.dispose();
  }
}
