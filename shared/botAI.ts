import type {
  BotDifficulty,
  PlayerInput,
  PlayerState,
  SimulationState,
} from './types.js';

interface BotMemory {
  seq: number;
  targetSlabId: string | null;
  rethinkTimer: number;
  wobblePhase: number;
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

    // Choose target point (either Finish Shore or best next safe slab)
    // Mid-air: commit to the slab chosen at takeoff instead of retargeting further ahead
    const target =
      (!bot.grounded && this.lockedTarget(state, mem)) ||
      this.pickTargetPoint(state, bot, mem, maxJumpReach, difficulty);
    const dx = target.x - bot.x;
    const dz = target.z - bot.z;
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
              } else {
                // Hold near center of slab until moving raft comes closer
                return {
                  seq: mem.seq,
                  moveX: 0,
                  moveZ: 0,
                  yaw: desiredYaw,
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

    // In camera-relative space where yaw = desiredYaw, moveZ=1 drives directly toward target
    const moveZ = distToTarget > 0.25 && !overTarget ? 1 : 0;

    return {
      seq: mem.seq,
      moveX: 0,
      moveZ,
      yaw: desiredYaw,
      jump: shouldJump,
      sprint,
      shove,
    };
  }

  private lockedTarget(
    state: SimulationState,
    mem: BotMemory
  ): { id: string; x: number; z: number; halfW: number; halfD: number } | null {
    if (!mem.targetSlabId) return null;
    const idx = state.slabs.findIndex((s) => s.id === mem.targetSlabId);
    if (idx < 0) return null;
    const rt = state.slabs[idx];
    if (rt.sinkPhase === 'sunk' || rt.y < 0.12) return null;
    const def = state.map.slabs[idx];
    return { id: rt.id, x: rt.x, z: rt.z, halfW: def.width * 0.5, halfD: def.depth * 0.5 };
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
    // If near finish shore in non-last-survivor modes, go straight to finish!
    if (state.mode !== 'last_survivor' && bot.z >= state.map.courseLength - 8.2) {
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

    // Crossing modes: find best forward slab within reachable distance
    let best: { id: string; x: number; z: number; halfW: number; halfD: number; score: number } | null = null;
    const minForwardZ = bot.z + 1.0;

    for (let i = 0; i < state.slabs.length; i++) {
      const rt = state.slabs[i];
      const def = state.map.slabs[i];
      if (rt.sinkPhase === 'sunk' || rt.y < 0.15) continue;
      if (rt.id === bot.standingSlabId) continue;
      if (rt.z < minForwardZ && bot.standingSlabId !== null) continue;

      const edgeDist = this.estimateGapToTarget(bot, {
        x: rt.x,
        z: rt.z,
        halfW: def.width * 0.5,
        halfD: def.depth * 0.5,
      });

      if (edgeDist > maxJumpReach + 2.4) continue;

      let score = (rt.z - bot.z) * 1.4 - edgeDist * 1.15;
      if (def.type === 'checkpoint') score += 6.0;
      if (def.type === 'solid') score += 1.5;
      if (rt.sinkPhase === 'warning') score -= 18;
      if (def.moveAxis === 'y') {
        // Tide stones: only worth it while high and rising
        if (rt.y < 0.45) score -= 25;
        else if (rt.vy < 0 && difficulty !== 'easy') score -= 8;
      }
      if (difficulty === 'easy') {
        score += Math.sin(mem.wobblePhase + i) * 1.5;
      }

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
