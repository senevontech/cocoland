//! Port of the web game's course composer (shared/maps.ts) restricted to the
//! Poolrooms skin. Kept call-for-call identical so the RNG stream matches and
//! both builds produce the same 200m x 200m flooded archipelago.

use crate::rng::SeededRng;
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SlabType {
    Solid,
    Moving,
    Sinking,
    Checkpoint,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    X,
    Y,
    Z,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Tile,
    Float,
    Tide,
}

#[derive(Clone, Debug)]
pub struct SlabDef {
    pub id: String,
    pub kind: SlabType,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub width: f64,
    pub height: f64,
    pub depth: f64,
    pub axis: Option<Axis>,
    pub move_range: f64,
    pub move_speed: f64,
    pub move_phase: f64,
    pub checkpoint_index: u32,
    pub style: Style,
}

#[derive(Clone, Debug)]
pub struct MapDef {
    pub name: String,
    pub seed: u32,
    pub lake_width: f64,
    pub course_length: f64,
    pub start_shore_depth: f64,
    pub finish_shore_depth: f64,
    pub shore_height: f64,
    pub ceiling_y: f64,
    pub monster_count: u32,
    pub strike_interval: f64,
    pub strike_windup: f64,
    pub slabs: Vec<SlabDef>,
}

// --- piece builders (mirror maps.ts) -----------------------------------------

fn solid(id: String, x: f64, z: f64, width: f64, depth: f64, y: f64) -> SlabDef {
    SlabDef {
        id,
        kind: SlabType::Solid,
        x,
        y,
        z,
        width,
        height: 0.95,
        depth,
        axis: None,
        move_range: 0.0,
        move_speed: 0.0,
        move_phase: 0.0,
        checkpoint_index: 0,
        style: Style::Tile,
    }
}

fn pillar(id: String, x: f64, z: f64, width: f64, depth: f64, y: f64) -> SlabDef {
    SlabDef { height: 1.0, ..solid(id, x, z, width, depth, y) }
}

fn sinker(id: String, x: f64, z: f64, width: f64, depth: f64, y: f64) -> SlabDef {
    SlabDef { kind: SlabType::Sinking, height: 0.85, ..solid(id, x, z, width, depth, y) }
}

#[allow(clippy::too_many_arguments)]
fn raft(id: String, x: f64, z: f64, width: f64, depth: f64, axis: Axis, range: f64, speed: f64, phase: f64) -> SlabDef {
    SlabDef {
        id,
        kind: SlabType::Moving,
        x,
        y: 0.5,
        z,
        width,
        height: 0.65,
        depth,
        axis: Some(axis),
        move_range: range,
        move_speed: speed,
        move_phase: phase,
        checkpoint_index: 0,
        style: Style::Float,
    }
}

fn tide(id: String, x: f64, z: f64, width: f64, depth: f64, speed: f64, phase: f64) -> SlabDef {
    SlabDef {
        id,
        kind: SlabType::Moving,
        x,
        y: 0.38,
        z,
        width,
        height: 2.2,
        depth,
        axis: Some(Axis::Y),
        move_range: 2.0,
        move_speed: speed,
        move_phase: phase,
        checkpoint_index: 0,
        style: Style::Tide,
    }
}

fn checkpoint(id: String, x: f64, z: f64, width: f64, depth: f64, index: u32) -> SlabDef {
    SlabDef {
        kind: SlabType::Checkpoint,
        height: 1.1,
        checkpoint_index: index,
        ..solid(id, x, z, width, depth, 0.65)
    }
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

// --- acts ------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Piece {
    Solid,
    Pillar,
    Sinker,
    RaftX,
    RaftZ,
    Tide,
    Vent,
}

/// Same insertion order as the TS object literal (Object.keys order matters for the RNG).
const PIECES: [Piece; 7] = [Piece::Solid, Piece::Pillar, Piece::Sinker, Piece::RaftX, Piece::RaftZ, Piece::Tide, Piece::Vent];

struct Act {
    weights: [f64; 7],
    width: (f64, f64),
    gap: (f64, f64),
    raft_speed: (f64, f64),
    tide_speed: (f64, f64),
}

fn ramp_act(level: f64, tier: f64, raft_z_bias: f64, tide_bias: f64) -> Act {
    let l = level;
    let mut w = [
        (3.4 - 0.6 * l).max(0.6),
        1.8,
        1.8 + 0.4 * l + 0.3 * tier,
        1.6 + 0.3 * l,
        0.5 + 0.2 * l,
        0.9 + 0.4 * l + 0.3 * tier,
        1.4 + 0.25 * l,
    ];
    w[4] *= raft_z_bias;
    w[5] *= tide_bias;
    Act {
        weights: w,
        width: (2.35 - 0.1 * l, 2.95 - 0.12 * l),
        gap: ((3.2 + 0.1 * l + 0.05 * tier).min(3.85), (3.8 + 0.1 * l).min(4.25)),
        raft_speed: (1.05 + 0.1 * l, 1.4 + 0.1 * l),
        tide_speed: (0.9 + 0.1 * l, 1.2 + 0.1 * l),
    }
}

fn pick_piece(rng: &mut SeededRng, weights: &[f64; 7], safe_lane: bool) -> Piece {
    let allowed = |p: Piece| -> bool {
        if p == Piece::Vent {
            return false; // the Poolrooms skin has no vents
        }
        !(safe_lane && p == Piece::Tide)
    };
    let kinds: Vec<(Piece, f64)> = PIECES
        .iter()
        .zip(weights.iter())
        .filter(|(p, w)| allowed(**p) && **w > 0.0)
        .map(|(p, w)| (*p, *w))
        .collect();
    let total: f64 = kinds.iter().map(|(_, w)| w).sum();
    let mut r = rng.next() * total;
    for (p, w) in &kinds {
        r -= w;
        if r <= 0.0 {
            return *p;
        }
    }
    kinds.last().map(|(p, _)| *p).unwrap_or(Piece::Solid)
}

#[allow(clippy::too_many_arguments)]
fn build_piece(piece: Piece, id: String, x: f64, z: f64, width: f64, depth: f64, lane: usize, act: &Act, rng: &mut SeededRng) -> SlabDef {
    match piece {
        Piece::RaftX | Piece::RaftZ => {
            let axis = if piece == Piece::RaftX { Axis::X } else { Axis::Z };
            let speed = rng.range(act.raft_speed.0, act.raft_speed.1);
            let r = if axis == Axis::X { rng.range(2.4, 3.6) } else { rng.range(1.0, 1.4) };
            let range = r.min(5.6 / speed);
            let phase = lane as f64 * PI + rng.range(0.0, 1.2);
            raft(id, x, z, width + 0.3, depth, axis, range, speed, phase)
        }
        Piece::Sinker => {
            let y = rng.range(0.64, 0.78);
            sinker(id, x, z, width, depth, y)
        }
        Piece::Tide => {
            let speed = rng.range(act.tide_speed.0, act.tide_speed.1);
            let phase = rng.range(0.0, PI * 2.0);
            tide(id, x, z, width, depth, speed, phase)
        }
        Piece::Pillar => {
            let y = rng.range(0.78, 0.95);
            pillar(id, x, z, width - 0.3, depth - 0.2, y)
        }
        Piece::Solid | Piece::Vent => {
            let y = rng.range(0.62, 0.82);
            solid(id, x, z, width, depth, y)
        }
    }
}

// --- Square archipelago (mirrors buildArchipelago in shared/maps.ts) -------------

pub const LAKE_SIZE: f64 = 200.0;
const ACTS: usize = 6;
const ROUTE_TIER: [f64; 3] = [0.0, 0.8, -0.5];
const ROUTE_WANDER: [f64; 3] = [2.2, 1.4, 3.0];

struct ArchSpec<'a> {
    prefix: &'a str,
    seed: u32,
    levels: [f64; ACTS],
    tier: f64,
    raft_z_bias: f64,
    tide_bias: f64,
    routes: u32,
    size: f64,
}

fn build_archipelago(spec: &ArchSpec) -> Vec<SlabDef> {
    let size = spec.size;
    let half_w = size * 0.5;
    let finish_lip = size - 2.2;
    let act_len = (finish_lip - 2.2) / ACTS as f64;
    let spread = half_w - 16.0;
    let x_limit = half_w - 8.0;
    let clamp_x = |v: f64| v.clamp(-x_limit, x_limit);
    let mut slabs = Vec::new();

    for r in 0..spec.routes {
        let mut rng = SeededRng::new(spec.seed.wrapping_add(r * 7919));
        let lane = -spread + (2.0 * spread * (r as f64 + 0.5)) / spec.routes as f64 + rng.range(-4.0, 4.0);
        let route_tier = spec.tier + ROUTE_TIER[(r % 3) as usize];
        let wander = ROUTE_WANDER[(r % 3) as usize];
        let mut x = lane;
        let mut back = 2.2_f64;
        let mut cp = 1_u32;
        let mut row = 0_u32;

        // Same call order as the TS pushRow (argument evaluation order included)
        let push_row = |rng: &mut SeededRng, slabs: &mut Vec<SlabDef>, x: f64, z: f64, depth: f64, act: &Act, allow_side: bool, row: &mut u32| -> f64 {
            let id = format!("{}-r{}-{}", spec.prefix, r, row);
            let width = rng.range(act.width.0, act.width.1);
            let main_kind = pick_piece(rng, &act.weights, true);
            let mz = z + rng.range(-0.12, 0.12);
            let main = build_piece(main_kind, format!("{id}-m"), x, mz, width, depth, 0, act, rng);
            let mut row_back = main.z + main.depth * 0.5;
            slabs.push(main);
            if allow_side && rng.next() < 0.45 {
                let side = if rng.next() < 0.5 { -1.0 } else { 1.0 };
                let sx = clamp_x(x + side * rng.range(5.4, 6.2));
                let s_kind = pick_piece(rng, &act.weights, false);
                let sz = z + rng.range(-0.12, 0.12);
                let sw = rng.range(act.width.0, act.width.1);
                let alt = build_piece(s_kind, format!("{id}-s"), sx, sz, sw, depth, 1, act, rng);
                row_back = row_back.max(alt.z + alt.depth * 0.5);
                slabs.push(alt);
            }
            *row += 1;
            row_back
        };

        while finish_lip - back > 8.0 {
            let act_idx = (((back - 2.2) / act_len).floor() as usize).min(ACTS - 1);
            if act_idx as u32 >= cp && (cp as usize) < ACTS {
                let depth = rng.range(3.6, 4.0);
                let z = back + rng.range(3.4, 3.8) + depth * 0.5;
                x = clamp_x(x + rng.range(-1.0, 1.0));
                let width = rng.range(5.6, 7.0);
                slabs.push(checkpoint(format!("{}-r{}-cp{}", spec.prefix, r, cp), x, z, width, depth, cp));
                cp += 1;
                back = z + depth * 0.5;
                continue;
            }
            let act = ramp_act(spec.levels[act_idx], route_tier, spec.raft_z_bias, spec.tide_bias);
            let depth = rng.range(2.3, 2.7);
            let z = back + rng.range(act.gap.0, act.gap.1) + depth * 0.5;
            x += rng.range(-wander, wander) + (lane - x) * 0.25;
            x = clamp_x(x);
            back = push_row(&mut rng, &mut slabs, x, z, depth, &act, true, &mut row);
        }

        let remaining = finish_lip - back;
        if remaining > 4.2 {
            let act = ramp_act(spec.levels[ACTS - 1], route_tier, spec.raft_z_bias, spec.tide_bias);
            push_row(&mut rng, &mut slabs, x, back + remaining * 0.5, 2.4, &act, false, &mut row);
        }
    }
    slabs
}

/// The Poolrooms: identical to `createPoolrooms()` in shared/maps.ts.
pub fn create_poolrooms() -> MapDef {
    let spec = ArchSpec {
        prefix: "pr",
        seed: 7701,
        levels: [2.0, 2.0, 3.0, 4.0, 4.0, 5.0],
        tier: 2.0,
        raft_z_bias: 1.4,
        tide_bias: 1.15,
        routes: 6,
        size: LAKE_SIZE,
    };
    let slabs = build_archipelago(&spec);
    let lake_slabs = slabs.iter().filter(|s| s.kind != SlabType::Checkpoint).count() as f64;
    MapDef {
        name: "The Poolrooms".into(),
        seed: 707,
        lake_width: spec.size,
        course_length: spec.size,
        start_shore_depth: 10.0,
        finish_shore_depth: 10.0,
        shore_height: 0.58,
        ceiling_y: 9.5,
        monster_count: (js_round(lake_slabs / 6.5) as u32).max(8),
        strike_interval: 5.6,
        strike_windup: 1.05,
        slabs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn square_with_six_routes_and_five_checkpoints_each() {
        let m = create_poolrooms();
        assert_eq!(m.lake_width, m.course_length);
        assert_eq!(m.slabs.iter().filter(|s| s.kind == SlabType::Checkpoint).count(), 30);
    }
}
