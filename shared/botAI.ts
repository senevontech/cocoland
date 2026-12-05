import type {
  BotDifficulty,
  PlayerInput,
  PlayerState,
  SimulationState,
} from './types.js';
import { bossZAt, creatureHitShape, gateOpen, gustAt, relicsRequired, tideAt, ventPhaseAt, VENT_ERUPT_TIME } from './simulation.js';
import type { SlabDefinition } from './types.js';
import { getBotNav } from './botNav.js';
import { weaponOf } from './weapons.js';

/** How human each skill level is */
const SKILL: Record<BotDifficulty, {
  /** chance per second of a hesitation, and how long it lasts */
  pauseRate: number;
  pause: [number, number];
  /** chance a jump is mis-aimed, and by how much (radians) */
  misjump: number;
  misAim: [number, number];
  /** random weight on route choices (higher = more wrong turns) */
  routeNoise: number;
  /** chance of not reacting to a tidal wave */
  tideMiss: number;
  /** chance per frame to harpoon a tall man that is hunting this bot */
  harpoon: number;
}> = {
  easy: { pauseRate: 0.1, pause: [0.5, 1.4], misjump: 0.12, misAim: [0.16, 0.3], routeNoise: 4, tideMiss: 0.45, harpoon: 0.015 },
  normal: { pauseRate: 0.04, pause: [0.3, 0.8], misjump: 0.05, misAim: [0.14, 0.24], routeNoise: 1.6, tideMiss: 0.15, harpoon: 0.06 },
  hard: { pauseRate: 0.012, pause: [0.2, 0.4], misjump: 0.015, misAim: [0.1, 0.18], routeNoise: 0.5, tideMiss: 0.03, harpoon: 0.2 },
};

/** Stable pseudo-random [0,1) from a number */
function hash01(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Seconds until a vent next erupts (0 while erupting). */
function timeToEruption(def: SlabDefinition, elapsed: number): number {
  if (def.style !== 'vent') return Infinity;
  if (ventPhaseAt(def, elapsed) === 'erupt') return 0;
  const period = def.ventPeriod ?? 6;
  const t = (((elapsed + (def.ventPhase ?? 0)) % period) + period) % period;
  return period - VENT_ERUPT_TIME - t; // time until the erupt window starts
}

interface BotMemory {
  seq: number;
  targetSlabId: string | null;
  rethinkTimer: number;
  wobblePhase: number;
  /** relic being chased (-1: heading for the finish) */
  goalRelic: number;
  pauseTimer: number;
  /** yaw error held through a mis-aimed jump */
  aimErr: number;
  /** route-noise epoch: changes every few seconds so wrong turns aren't constant */
  epoch: number;
  epochTimer: number;
}

export class BotController {
  private readonly memoryById = new Map<string, BotMemory>();

  public computeInput(
    state: SimulationState,
    bot: PlayerState,
    dt: number
  ): PlayerInput {
    let mem = this.memoryById.get(bot.id);
    if (!mem) {
      mem = {
        seq: 0,
        targetSlabId: null,
        rethinkTimer: 0,
        wobblePhase: (bot.id.charCodeAt(bot.id.length - 1) || 1) * 1.37,
        goalRelic: -1,
        pauseTimer: 0,
        aimErr: 0,
        epoch: 0,
        epochTimer: 0,
      };
      this.memoryById.set(bot.id, mem);
    }

    mem.seq += 1;
    mem.rethinkTimer -= dt;
    mem.wobblePhase += dt * 1.8;

    const difficulty: BotDifficulty = bot.botDifficulty ?? 'normal';
    const maxJumpReach = difficulty === 'hard' ? 6.5 : difficulty === 'normal' ? 6.1 : 5.7;

    if (bot.status !== 'alive') {
      return {
        seq: mem.seq,
        moveX: 0,
        moveZ: 0,
        yaw: bot.yaw,
        jump: false,
        sprint: false,
        shove: false,
      };
    }

    const skill = SKILL[difficulty];
    mem.epochTimer -= dt;
    if (mem.epochTimer <= 0) {
      mem.epoch += 1;
      mem.epochTimer = 3 + hash01(mem.epoch + mem.wobblePhase) * 2;
    }
    this.chooseGoal(state, bot, mem);

    // Use the weapon: on a giant hunting us, on the beast marking us, on the leviathan at our heels
    if (bot.harpoonCooldown <= 0 && bot.stunTimer <= 0) {
      const w = weaponOf(bot.weapon);
      // bots aim at the middle of the body, like a player putting the crosshair on it
      const fire = (x: number, y: number, z: number): PlayerInput => ({
        seq: mem.seq, moveX: 0, moveZ: 0, yaw: Math.atan2(x - bot.x, z - bot.z), jump: false, sprint: false, shove: false, harpoon: true,
        aim: [x, y, z],
      });
      for (const m of state.monsters) {
        const d = Math.hypot(m.x - bot.x, m.z - bot.z);
        const giantOnUs = (m.kind === 'tallman' || m.kind === 'grinner') && m.targetPlayerId === bot.id && (m.mode === 'hunting' || m.mode === 'grabbing');
        const beastOnUs = m.kind === 'beast' && m.mode === 'stalking' && m.targetPlayerId === bot.id;
        if (!giantOnUs && !beastOnUs) continue;
        if (d > (w.pattern === 'throw' ? w.range * 2 : w.range * 0.9)) continue;
        if (Math.random() < skill.harpoon) {
          const s = creatureHitShape(m);
          return fire(m.x, (s.y0 + s.y1) * 0.5, m.z);
        }
      }
      const bz = bossZAt(state);
      if (bz !== null && bot.z - bz < Math.min(14, w.range) && w.pattern !== 'throw' && Math.random() < skill.harpoon * 0.5) {
        return fire(bot.x, 6, bz - 4);
      }
    }

    // In the water: swim hard for the nearest footing and kick up onto it
    if (bot.swimming) return this.swimToSafety(state, bot, mem);

    // Standing on the island of the relic we came for: walk to it
    if (bot.grounded && mem.goalRelic >= 0 && bot.standingSlabId === state.map.relics?.[mem.goalRelic]?.slabId) {
      const r = state.map.relics![mem.goalRelic];
      return { seq: mem.seq, moveX: 0, moveZ: 1, yaw: Math.atan2(r.x - bot.x, r.z - bot.z), jump: false, sprint: false, shove: false };
    }

    // Human hesitation: now and then a bot stops to think (never on failing footing)
    if (bot.grounded) {
      if (mem.pauseTimer > 0) {
        mem.pauseTimer -= dt;
        const footing = state.slabs.find((s) => s.id === bot.standingSlabId);
        if (!footing || footing.sinkPhase === 'idle') {
          return { seq: mem.seq, moveX: 0, moveZ: 0, yaw: bot.yaw, jump: false, sprint: false, shove: false };
        }
      } else if (Math.random() < skill.pauseRate * dt) {
        mem.pauseTimer = skill.pause[0] + Math.random() * (skill.pause[1] - skill.pause[0]);
      }
    }

    // Choose target point (either Finish Shore or best next safe slab)
    // Mid-air: commit to the slab chosen at takeoff instead of retargeting further ahead
    const target =
      (!bot.grounded && this.lockedTarget(state, bot, mem)) ||
      this.pickTargetPoint(state, bot, mem, maxJumpReach, difficulty);
    let dx = target.x - bot.x;
    const dz = target.z - bot.z;
    // Lean into storm gusts so the wind carries us back onto the line
    const gust = gustAt(state.map, state.elapsed);
    if (gust.phase === 'blow' || (gust.phase === 'warn' && gust.progress > 0.7 && !bot.grounded)) {
      dx -= gust.dir * (difficulty === 'easy' ? 0.6 : 1.4);
    }
    const distToTarget = Math.hypot(dx, dz);

    const desiredYaw = Math.atan2(dx, dz);
    // Sprint only when the leap actually needs it; otherwise we overshoot small slabs
    const sprint = bot.grounded
      ? distToTarget > (difficulty === 'easy' ? 5.6 : 5.2)
      : distToTarget > 2.6;
    const overTarget =
      !bot.grounded &&
      Math.abs(dx) < Math.max(0.2, target.halfW - 0.35) &&
      Math.abs(dz) < Math.max(0.2, target.halfD - 0.35);

    // Determine whether bot needs to jump now
    let shouldJump = false;

    // Dodge telegraphed monster strikes by hopping over the breach
    if (bot.grounded) {
      const reaction = difficulty === 'hard' ? 0.55 : difficulty === 'normal' ? 0.42 : 0.26;
      for (const m of state.monsters) {
        if (m.mode !== 'stalking') continue;
        if (Math.hypot(bot.x - m.strikeX, bot.z - m.strikeZ) > 1.9) continue;
        if (m.actionTimer < reaction && m.actionTimer > 0.08) {
          // Easy bots sometimes freeze up
          if (difficulty !== 'easy' || Math.sin(mem.wobblePhase * 5.1) > -0.3) shouldJump = true;
        }
      }
    }

    if (bot.grounded) {
      if (bot.standingSlabId === 'start_shore') {
        // Near front lip of start shore (z ~ 1.8..2.2)
        if (bot.z >= 1.45 && dz > 1.2) {
          shouldJump = true;
        }
      } else if (bot.standingSlabId && bot.standingSlabId !== 'finish_shore') {
        const currentIdx = state.slabs.findIndex((s) => s.id === bot.standingSlabId);
        if (currentIdx >= 0) {
          const curRt = state.slabs[currentIdx];
          const curDef = state.map.slabs[currentIdx];

          // Panic-jump if standing on a warning sinking slab!
          if (curRt.sinkPhase === 'warning' && curRt.sinkTimer < 0.55) {
            shouldJump = true;
          }
          // Tide stone dipping toward the waterline — bail out
          if (curDef.moveAxis === 'y' && curRt.vy < 0 && curRt.y < 0.42) {
            shouldJump = true;
          }
          // Vent about to blow — hop off toward the next target
          if (curDef.style === 'vent' && timeToEruption(curDef, state.elapsed) < (difficulty === 'easy' ? 0.35 : 0.7) && target.id !== curRt.id) {
            shouldJump = true;
          }
          const onIce = curDef.style === 'ice';

          // Jump when approaching the edge toward our next target
          if (target.id !== curRt.id && distToTarget > 1.8) {
            const halfW = curDef.width * 0.5;
            const halfD = curDef.depth * 0.5;
            const dirX = dx / Math.max(0.01, distToTarget);
            const dirZ = dz / Math.max(0.01, distToTarget);
            const aheadX = bot.x + dirX * 0.55;
            const aheadZ = bot.z + dirZ * 0.55;
            const nearEdge =
              Math.abs(aheadX - curRt.x) >= halfW - 0.18 ||
              Math.abs(aheadZ - curRt.z) >= halfD - 0.18;

            if (nearEdge) {
              // For moving targets, wait briefly if target is currently out of jump reach
              const edgeGap = this.estimateGapToTarget(bot, target);
              if (edgeGap <= maxJumpReach) {
                shouldJump = true;
              } else if (shouldJump || curRt.sinkPhase === 'warning') {
                // Our footing is failing and the planned target is out of reach:
                // run for the nearest safe slab in any direction and leap at the edge.
                const escape = this.findEscapeSlab(state, bot, curRt.id, maxJumpReach);
                if (escape) {
                  mem.targetSlabId = escape.id;
                  const ex = escape.x - bot.x;
                  const ez = escape.z - bot.z;
                  const ed = Math.max(0.01, Math.hypot(ex, ez));
                  const atEdge =
                    Math.abs(bot.x + (ex / ed) * 0.55 - curRt.x) >= halfW - 0.18 ||
                    Math.abs(bot.z + (ez / ed) * 0.55 - curRt.z) >= halfD - 0.18;
                  const lastChance = curRt.sinkPhase === 'warning' ? curRt.sinkTimer < 0.2 : shouldJump;
                  return {
                    seq: mem.seq,
                    moveX: 0,
                    moveZ: 1,
                    yaw: Math.atan2(ex, ez),
                    jump: atEdge || lastChance,
                    sprint: ed > 4.6,
                    shove: false,
                  };
                }
              } else {
                // Hold near center of slab until moving raft comes closer.
                // On ice we can't just stop: actively steer back to the middle.
                const cx = curRt.x - bot.x;
                const cz = curRt.z - bot.z;
                const toCenter = Math.hypot(cx, cz);
                return {
                  seq: mem.seq,
                  moveX: 0,
                  moveZ: onIce && toCenter > 0.3 ? 1 : 0,
                  yaw: onIce && toCenter > 0.3 ? Math.atan2(cx, cz) : desiredYaw,
                  jump: false,
                  sprint: false,
                  shove: false,
                };
              }
            }
          }
        }
      }
    }

    // Opportunistic shove on Normal / Hard
    let shove = false;
    if (state.mode !== 'coop' && bot.shoveCooldown <= 0 && difficulty !== 'easy') {
      const fwdX = Math.sin(desiredYaw);
      const fwdZ = Math.cos(desiredYaw);
      for (const other of state.players) {
        if (other.id === bot.id || other.status !== 'alive') continue;
        const odx = other.x - bot.x;
        const odz = other.z - bot.z;
        const od = Math.hypot(odx, odz);
        if (od > 0.2 && od < 1.85) {
          const dot = (odx / od) * fwdX + (odz / od) * fwdZ;
          if (dot > 0.55 && (difficulty === 'hard' || Math.sin(mem.wobblePhase * 3) > 0.7)) {
            shove = true;
            break;
          }
        }
      }
    }

    // Tidal wave coming: hop as the wall arrives (some bots don't see it in time)
    if (bot.grounded && state.map.tide) {
      const tide = tideAt(state.map, state.elapsed);
      if (tide.phase === 'sweep' && bot.tideHit !== tide.index) {
        const ahead = (bot.x - tide.front) * tide.dir;
        const tta = ahead / state.map.tide.speed;
        const missed = hash01(tide.index * 31.7 + mem.wobblePhase * 7.3) < skill.tideMiss;
        if (!missed && tta > 0 && tta < 0.42) shouldJump = true;
      }
    }

    // A mis-judged jump: the aim drifts off by a little for the whole leap
    if (bot.grounded) {
      mem.aimErr = shouldJump && Math.random() < skill.misjump
        ? (Math.random() < 0.5 ? -1 : 1) * (skill.misAim[0] + Math.random() * (skill.misAim[1] - skill.misAim[0]))
        : 0;
    }

    // In camera-relative space where yaw = desiredYaw, moveZ=1 drives directly toward target
    const moveZ = distToTarget > 0.25 && !overTarget ? 1 : 0;

    return {
      seq: mem.seq,
      moveX: 0,
      moveZ,
      yaw: desiredYaw + mem.aimErr,
      jump: shouldJump,
      sprint,
      shove,
    };
  }

  /** Which relic to chase next (nearest along the jump graph), or the finish once the gate is open. */
  private chooseGoal(state: SimulationState, bot: PlayerState, mem: BotMemory): void {
    const need = relicsRequired(state);
    if (need === 0 || gateOpen(state, bot)) {
      mem.goalRelic = -1;
      return;
    }
    if (mem.goalRelic >= 0 && !(bot.relicMask & (1 << mem.goalRelic)) && !bot.grounded) return;
    const nav = getBotNav(state.map);
    const cur = bot.standingSlabId ? state.map.slabs.findIndex((s) => s.id === bot.standingSlabId) : -1;
    const relics = state.map.relics!;
    const bossZ = bossZAt(state);
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < relics.length; i++) {
      if (bot.relicMask & (1 << i)) continue;
      // the leviathan has that one: don't run back into it
      if (bossZ !== null && relics[i].z < bossZ + 6) continue;
      const d = cur >= 0 ? nav.relic[i][cur] : Math.hypot(relics[i].x - bot.x, relics[i].z - bot.z) + 20;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    mem.goalRelic = best;
  }

  /** Distance field for this bot's current goal */
  private goalField(state: SimulationState, mem: BotMemory): Float32Array {
    const nav = getBotNav(state.map);
    return mem.goalRelic >= 0 ? nav.relic[mem.goalRelic] : nav.finish;
  }

  /** Nearest climbable edge (slab or shore), preferring footing that is further along the course. */
  private swimToSafety(state: SimulationState, bot: PlayerState, mem: BotMemory): PlayerInput {
    let bestX = bot.x;
    let bestZ = bot.z + 1;
    let bestScore = Infinity;
    let bestEdge = Infinity;
    const consider = (cx: number, cz: number, hw: number, hd: number) => {
      // Closest point on the footprint, pulled slightly inside so we land on it
      const px = Math.max(cx - hw + 0.5, Math.min(cx + hw - 0.5, bot.x));
      const pz = Math.max(cz - hd + 0.5, Math.min(cz + hd - 0.5, bot.z));
      const ex = Math.max(0, Math.abs(bot.x - cx) - hw);
      const ez = Math.max(0, Math.abs(bot.z - cz) - hd);
      const edge = Math.hypot(ex, ez);
      const score = edge - (cz > bot.z ? 0.6 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestEdge = edge;
        bestX = px;
        bestZ = pz;
      }
    };
    for (let i = 0; i < state.slabs.length; i++) {
      const rt = state.slabs[i];
      const def = state.map.slabs[i];
      if (rt.sinkPhase !== 'idle' || rt.permanentlySunk || rt.y <= 0.08) continue;
      consider(rt.x, rt.z, def.width * 0.5, def.depth * 0.5);
    }
    const halfLake = state.map.lakeWidth * 0.5;
    if (!state.startShoreSubmerged) consider(0, -state.map.startShoreDepth * 0.5 + 1.1, halfLake, state.map.startShoreDepth * 0.5 + 1.1);
    if (state.mode !== 'last_survivor') {
      consider(0, state.map.courseLength + state.map.finishShoreDepth * 0.5 - 1.1, halfLake, state.map.finishShoreDepth * 0.5 + 1.1);
    }
    mem.targetSlabId = null;
    return {
      seq: mem.seq,
      moveX: 0,
      moveZ: 1,
      yaw: Math.atan2(bestX - bot.x, bestZ - bot.z),
      jump: bestEdge < 0.95,
      sprint: true,
      shove: false,
    };
  }

  private lockedTarget(
    state: SimulationState,
    bot: PlayerState,
    mem: BotMemory
  ): { id: string; x: number; z: number; halfW: number; halfD: number } | null {
    if (!mem.targetSlabId) return null;
    if (mem.targetSlabId === 'start_shore') {
      return { id: 'start_shore', x: bot.x, z: -1.5, halfW: state.map.lakeWidth * 0.5, halfD: 3 };
    }
    const idx = state.slabs.findIndex((s) => s.id === mem.targetSlabId);
    if (idx < 0) return null;
    const rt = state.slabs[idx];
    if (rt.sinkPhase === 'sunk' || rt.y < 0.12) return null;
    const def = state.map.slabs[idx];
    return { id: rt.id, x: rt.x, z: rt.z, halfW: def.width * 0.5, halfD: def.depth * 0.5 };
  }

  private findEscapeSlab(
    state: SimulationState,
    bot: PlayerState,
    currentId: string,
    maxJumpReach: number
  ): { id: string; x: number; z: number } | null {
    let best: { id: string; x: number; z: number; score: number } | null = null;
    for (let i = 0; i < state.slabs.length; i++) {
      const rt = state.slabs[i];
      const def = state.map.slabs[i];
      if (rt.id === currentId || rt.sinkPhase !== 'idle' || rt.y < 0.4) continue;
      if (def.moveAxis === 'y' && rt.vy < 0) continue;
      if (def.style === 'vent' && timeToEruption(def, state.elapsed) < 1.2) continue;
      const gap = this.estimateGapToTarget(bot, { x: rt.x, z: rt.z, halfW: def.width * 0.5, halfD: def.depth * 0.5 });
      if (gap > maxJumpReach - 0.4) continue;
      const score = -gap + (rt.z - bot.z) * 0.3;
      if (!best || score > best.score) best = { id: rt.id, x: rt.x, z: rt.z, score };
    }
    if (best) return best;
    // Back to the start shore if it's close
    if (!state.startShoreSubmerged && bot.z < 8) return { id: 'start_shore', x: bot.x, z: 0 };
    return null;
  }

  private estimateGapToTarget(
    bot: PlayerState,
    target: { x: number; z: number; halfW: number; halfD: number }
  ): number {
    const clampedX = Math.max(target.x - target.halfW, Math.min(target.x + target.halfW, bot.x));
    const clampedZ = Math.max(target.z - target.halfD, Math.min(target.z + target.halfD, bot.z));
    return Math.hypot(clampedX - bot.x, clampedZ - bot.z);
  }

  private pickTargetPoint(
    state: SimulationState,
    bot: PlayerState,
    mem: BotMemory,
    maxJumpReach: number,
    difficulty: BotDifficulty
  ): { id: string; x: number; z: number; halfW: number; halfD: number } {
    // If near finish shore (gate open) in non-last-survivor modes, go straight to finish!
    if (state.mode !== 'last_survivor' && bot.z >= state.map.courseLength - 8.2 && gateOpen(state, bot)) {
      mem.targetSlabId = null;
      return {
        id: 'finish_shore',
        x: Math.max(-6, Math.min(6, bot.x)),
        z: state.map.courseLength + 1.5,
        halfW: state.map.lakeWidth * 0.5,
        halfD: 2.2,
      };
    }

    // In Last Survivor, stay on safest central non-sinking slab
    if (state.mode === 'last_survivor') {
      let bestSlab: { id: string; x: number; z: number; halfW: number; halfD: number; score: number } | null = null;
      for (let i = 0; i < state.slabs.length; i++) {
        const rt = state.slabs[i];
        const def = state.map.slabs[i];
        if (rt.sinkPhase === 'sunk' || rt.permanentlySunk || rt.y < 0.15) continue;
        if (rt.sinkPhase === 'warning' && rt.id === bot.standingSlabId) continue;

        const dist = Math.hypot(rt.x - bot.x, rt.z - bot.z);
        if (dist > maxJumpReach + def.width * 0.5 + 1.5) continue;

        let score = def.z * 0.35 - Math.abs(rt.x) * 0.25 - dist * 0.4;
        if (rt.sinkPhase === 'warning') score -= 40;
        if (rt.id === bot.standingSlabId && rt.sinkPhase === 'idle') score += 6;
        if (!bestSlab || score > bestSlab.score) {
          bestSlab = {
            id: rt.id,
            x: rt.x,
            z: rt.z,
            halfW: def.width * 0.5,
            halfD: def.depth * 0.5,
            score,
          };
        }
      }
      if (bestSlab) {
        mem.targetSlabId = bestSlab.id;
        return bestSlab;
      }
    }

    // Crossing modes: find best forward slab within reachable distance.
    // Count crowding so bots fan out instead of piling onto one small slab.
    const crowd = new Map<string, number>();
    for (const p of state.players) {
      if (p.id === bot.id || p.status !== 'alive') continue;
      if (p.standingSlabId) crowd.set(p.standingSlabId, (crowd.get(p.standingSlabId) ?? 0) + 1);
      const m = this.memoryById.get(p.id);
      if (m?.targetSlabId) crowd.set(m.targetSlabId, (crowd.get(m.targetSlabId) ?? 0) + 0.7);
    }
    let best: { id: string; x: number; z: number; halfW: number; halfD: number; score: number } | null = null;
    // Distance-to-goal along the jump graph: relic detours go sideways (or back), not only north
    const field = this.goalField(state, mem);
    const curIdx = bot.standingSlabId ? state.slabs.findIndex((s) => s.id === bot.standingSlabId) : -1;
    const curField = curIdx >= 0 ? field[curIdx] : Infinity;
    const noise = SKILL[difficulty].routeNoise;

    for (let i = 0; i < state.slabs.length; i++) {
      const rt = state.slabs[i];
      const def = state.map.slabs[i];
      if (rt.sinkPhase === 'sunk' || rt.y < 0.15) continue;
      if (rt.id === bot.standingSlabId) continue;
      const candField = field[i];
      if (!Number.isFinite(candField)) continue;
      // must bring us closer to the goal (from a shore, anything with a route to it will do)
      if (curIdx >= 0 && Number.isFinite(curField) && candField > curField - 0.3) continue;

      const edgeDist = this.estimateGapToTarget(bot, {
        x: rt.x,
        z: rt.z,
        halfW: def.width * 0.5,
        halfD: def.depth * 0.5,
      });

      if (edgeDist > maxJumpReach + 2.4) continue;

      const progress = Number.isFinite(curField) ? curField - candField : -candField * 0.5;
      let score = progress * 1.4 - edgeDist * 1.15;
      // wrong turns: a little per-slab randomness that changes every few seconds
      score += (hash01(i * 13.7 + mem.epoch * 3.1 + mem.wobblePhase) - 0.5) * noise;
      if (def.type !== 'checkpoint') score -= (crowd.get(rt.id) ?? 0) * (def.width < 3 ? 3.2 : 1.5);
      if (def.type === 'checkpoint') score += 6.0;
      if (def.type === 'solid') score += 1.5;
      if (rt.sinkPhase === 'warning') score -= 18;
      if (def.moveAxis === 'y') {
        // Tide stones: only worth it while high and rising
        if (rt.y < 0.45) score -= 25;
        else if (rt.vy < 0 && difficulty !== 'easy') score -= 8;
      }
      if (def.style === 'vent') {
        // Don't land on a vent that's about to erupt
        const tte = timeToEruption(def, state.elapsed);
        if (tte < 1.6 && difficulty !== 'easy') score -= 22;
        else if (tte < 0.6) score -= 22;
      }
      if (def.style === 'ice' && difficulty !== 'easy') score -= 1.2;

      if (!best || score > best.score) {
        // Lead moving rafts by roughly half a jump's airtime
        const lead = difficulty === 'easy' ? 0.25 : 0.5;
        best = {
          id: rt.id,
          x: rt.x + rt.vx * lead,
          z: rt.z + rt.vz * lead,
          halfW: def.width * 0.5,
          halfD: def.depth * 0.5,
          score,
        };
      }
    }

    if (best) {
      mem.targetSlabId = best.id;
      return best;
    }

    // On a wide shore with no route in jump range: walk along the shore to the route start
    // that leads best to our goal
    if (bot.standingSlabId === 'start_shore' || (bot.grounded && bot.z < 2.3)) {
      let nearest: { x: number; d: number } | null = null;
      for (let i = 0; i < state.slabs.length; i++) {
        const rt = state.slabs[i];
        if (rt.z > 12 || rt.y < 0.3 || rt.sinkPhase !== 'idle' || !Number.isFinite(field[i])) continue;
        const d = field[i] + Math.abs(rt.x - bot.x) * 0.4 + (this.memoryById.size > 1 ? Math.sin(i + mem.wobblePhase * 0.01) * 0.2 : 0);
        if (!nearest || d < nearest.d) nearest = { x: rt.x, d };
      }
      if (nearest) {
        return { id: 'start_shore', x: nearest.x, z: 1.0, halfW: 1, halfD: 1 };
      }
    }

    // Fallback: aim straight toward finish shore
    return {
      id: 'finish_shore',
      x: 0,
      z: state.map.courseLength,
      halfW: state.map.lakeWidth * 0.5,
      halfD: 2.2,
    };
  }
}
