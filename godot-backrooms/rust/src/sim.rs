//! Single-player Poolrooms simulation. Engine-agnostic (no Godot types) and
//! tuned with the same constants as the web game's shared/simulation.ts.

use crate::course::{Axis, MapDef, SlabType, Style};

pub const FIXED_DT: f64 = 1.0 / 60.0;
pub const GRAVITY: f64 = 24.0;
pub const JUMP_SPEED: f64 = 9.8;
pub const WALK_SPEED: f64 = 6.2;
pub const SPRINT_SPEED: f64 = 8.4;
pub const PLAYER_RADIUS: f64 = 0.36;
pub const PLAYER_HEIGHT: f64 = 1.75;
pub const WATER_CATCH_Y: f64 = 0.04;
pub const COYOTE_TIME: f64 = 0.11;
pub const JUMP_BUFFER: f64 = 0.12;
pub const CATCH_DURATION: f64 = 0.55;
pub const RESPAWN_DURATION: f64 = 1.6;
pub const SINK_HOLD_TIME: f64 = 0.95;
pub const SINK_DOWN_TIME: f64 = 0.45;
pub const SINK_RESURFACE_DELAY: f64 = 3.2;
pub const GROUND_GRIP: f64 = 16.0;
pub const TILE_GRIP: f64 = 6.5;
pub const STRIKE_RADIUS: f64 = 1.45;
pub const STRIKE_LOCK_TIME: f64 = 0.5;
pub const STRIKE_HUNT_RANGE: f64 = 9.5;
pub const STRIKE_KNOCKBACK: f64 = 7.8;
pub const STRIKE_LIFT: f64 = 5.2;
pub const STRIKE_DODGE_HEIGHT: f64 = 0.85;
pub const COUNTDOWN: f64 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SinkPhase {
    Idle,
    Warning,
    Sunk,
    Rising,
}

#[derive(Clone, Debug)]
pub struct SlabRt {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub vx: f64,
    pub vy: f64,
    pub vz: f64,
    pub tilt_x: f64,
    pub tilt_z: f64,
    pub phase: SinkPhase,
    pub timer: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Surface {
    StartShore,
    FinishShore,
    Slab(usize),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status {
    Alive,
    Caught { timer: f64 },
    Respawning { timer: f64 },
    Finished,
}

#[derive(Clone, Debug)]
pub struct Player {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub vx: f64,
    pub vy: f64,
    pub vz: f64,
    pub yaw: f64,
    pub grounded: bool,
    pub surface: Option<Surface>,
    pub coyote: f64,
    pub jump_buffer: f64,
    pub stun: f64,
    pub status: Status,
    pub checkpoint: u32,
    pub checkpoint_pos: (f64, f64, f64),
    pub deaths: u32,
    pub max_z: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MonsterMode {
    Patrol,
    Stalking { timer: f64 },
    Lunging { timer: f64 },
    Surging { timer: f64 },
}

#[derive(Clone, Debug)]
pub struct Monster {
    pub home_x: f64,
    pub home_z: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub yaw: f64,
    pub radius_x: f64,
    pub radius_z: f64,
    pub speed: f64,
    pub phase: f64,
    pub mode: MonsterMode,
    pub cooldown: f64,
    pub strike: (f64, f64, f64),
    pub windup: f64,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Input {
    pub move_x: f64,
    pub move_z: f64,
    pub yaw: f64,
    pub jump: bool,
    pub sprint: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Event {
    Jump,
    Land,
    Splash { x: f64, z: f64 },
    Caught,
    Respawn,
    Checkpoint(u32),
    Finish,
    SlabWarn(usize),
    SlabSink(usize),
    MonsterWarn(usize),
    MonsterStrike(usize),
    MonsterHit,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Phase {
    Countdown(f64),
    Playing,
    Finished,
}

pub struct Sim {
    pub map: MapDef,
    pub slabs: Vec<SlabRt>,
    pub player: Player,
    pub monsters: Vec<Monster>,
    pub elapsed: f64,
    pub phase: Phase,
    pub events: Vec<Event>,
    tick: u64,
}

fn hash01(n: f64) -> f64 {
    let s = (n * 12.9898 + 78.233).sin() * 43_758.545_3;
    s - s.floor()
}

impl Sim {
    pub fn new(map: MapDef) -> Self {
        let slabs = map
            .slabs
            .iter()
            .map(|d| SlabRt {
                x: d.x,
                y: d.y,
                z: d.z,
                vx: 0.0,
                vy: 0.0,
                vz: 0.0,
                tilt_x: 0.0,
                tilt_z: 0.0,
                phase: SinkPhase::Idle,
                timer: 0.0,
            })
            .collect();

        let mut rng = crate::rng::SeededRng::new(map.seed + 99);
        let n = map.monster_count as usize;
        // Haunt the routes: home each monster beside an evenly-spaced lake slab
        let anchors: Vec<&crate::course::SlabDef> = map.slabs.iter().filter(|s| s.kind != SlabType::Checkpoint).collect();
        let half_w = map.lake_width * 0.5 - 3.0;
        let monsters = (0..n)
            .map(|i| {
                let a = anchors[((i as f64 + 0.5) / n as f64 * anchors.len() as f64) as usize];
                let side = if rng.next() < 0.5 { -1.0 } else { 1.0 };
                let home_x = (a.x + side * (a.width * 0.5 + rng.range(1.5, 3.5))).clamp(-half_w, half_w);
                let home_z = (a.z + rng.range(-2.0, 2.0)).clamp(6.0, map.course_length - 6.0);
                Monster {
                    home_x,
                    home_z,
                    x: home_x,
                    y: -0.6,
                    z: home_z,
                    yaw: rng.range(0.0, std::f64::consts::TAU),
                    radius_x: rng.range(4.5, 8.0),
                    radius_z: rng.range(1.6, 2.8),
                    speed: rng.range(0.55, 0.95),
                    phase: rng.range(0.0, std::f64::consts::TAU),
                    mode: MonsterMode::Patrol,
                    cooldown: 3.5 + rng.range(0.0, map.strike_interval * 1.4),
                    strike: (home_x, 0.0, home_z),
                    windup: map.strike_windup,
                }
            })
            .collect();

        let player = Player {
            x: 0.0,
            y: map.shore_height,
            z: -2.0,
            vx: 0.0,
            vy: 0.0,
            vz: 0.0,
            yaw: 0.0,
            grounded: true,
            surface: Some(Surface::StartShore),
            coyote: 0.0,
            jump_buffer: 0.0,
            stun: 0.0,
            status: Status::Alive,
            checkpoint: 0,
            checkpoint_pos: (0.0, map.shore_height, -2.0),
            deaths: 0,
            max_z: 0.0,
        };

        Self { map, slabs, player, monsters, elapsed: 0.0, phase: Phase::Countdown(COUNTDOWN), events: Vec::new(), tick: 0 }
    }

    pub fn progress(&self) -> f64 {
        (self.player.max_z / self.map.course_length).clamp(0.0, 1.0)
    }

    pub fn step(&mut self, input: &Input, dt: f64) {
        self.events.clear();
        self.tick += 1;
        match self.phase {
            Phase::Countdown(t) => {
                let t = t - dt;
                self.phase = if t <= 0.0 { Phase::Playing } else { Phase::Countdown(t) };
                self.player.yaw = input.yaw;
                self.update_slabs(dt);
                self.update_monsters(dt);
                return;
            }
            Phase::Finished => {
                self.update_slabs(dt);
                self.update_monsters(dt);
                return;
            }
            Phase::Playing => {}
        }

        self.elapsed += dt;
        self.update_slabs(dt);

        match self.player.status {
            Status::Alive => self.update_player(input, dt),
            Status::Caught { timer } => {
                let t = timer - dt;
                self.player.y = (self.player.y - dt * 0.85).max(-0.55);
                self.player.status = if t <= 0.0 { Status::Respawning { timer: RESPAWN_DURATION } } else { Status::Caught { timer: t } };
            }
            Status::Respawning { timer } => {
                let t = timer - dt;
                if t <= 0.0 {
                    self.respawn();
                } else {
                    self.player.status = Status::Respawning { timer: t };
                }
            }
            Status::Finished => {}
        }

        self.update_monsters(dt);
    }

    /// Manual reset to the last checkpoint (counts as a death).
    pub fn give_up(&mut self) {
        if self.player.status == Status::Alive && self.phase == Phase::Playing {
            self.player.deaths += 1;
            self.respawn();
        }
    }

    fn respawn(&mut self) {
        let p = &mut self.player;
        let (x, y, z) = p.checkpoint_pos;
        p.x = x;
        p.y = y + 0.05;
        p.z = z;
        p.vx = 0.0;
        p.vy = 0.0;
        p.vz = 0.0;
        p.stun = 0.0;
        p.grounded = false;
        p.surface = None;
        p.status = Status::Alive;
        self.events.push(Event::Respawn);
    }

    fn update_slabs(&mut self, dt: f64) {
        let t = self.elapsed;
        for (i, (def, rt)) in self.map.slabs.iter().zip(self.slabs.iter_mut()).enumerate() {
            let (px, py, pz) = (rt.x, rt.y, rt.z);
            if def.kind == SlabType::Moving {
                let off = (t * def.move_speed + def.move_phase).sin() * def.move_range;
                match def.axis {
                    Some(Axis::X) => rt.x = def.x + off,
                    Some(Axis::Z) => rt.z = def.z + off,
                    Some(Axis::Y) => rt.y = def.y + off * 0.4,
                    None => {}
                }
            }
            match rt.phase {
                SinkPhase::Warning => {
                    rt.timer -= dt;
                    rt.tilt_x = (t * 36.0).sin() * 0.055;
                    rt.tilt_z = (t * 29.0).cos() * 0.055;
                    if rt.timer <= 0.0 {
                        rt.phase = SinkPhase::Sunk;
                        rt.timer = SINK_DOWN_TIME + SINK_RESURFACE_DELAY;
                        self.events.push(Event::SlabSink(i));
                    }
                }
                SinkPhase::Sunk => {
                    rt.timer -= dt;
                    rt.y += (def.y - 2.3 - rt.y) * (dt * 6.0).min(1.0);
                    rt.tilt_x *= 0.9;
                    rt.tilt_z *= 0.9;
                    if rt.timer <= 0.0 {
                        rt.phase = SinkPhase::Rising;
                        rt.timer = 0.6;
                    }
                }
                SinkPhase::Rising => {
                    rt.timer -= dt;
                    rt.y += (def.y - rt.y) * (dt * 7.0).min(1.0);
                    if rt.timer <= 0.0 {
                        rt.y = def.y;
                        rt.phase = SinkPhase::Idle;
                        rt.tilt_x = 0.0;
                        rt.tilt_z = 0.0;
                    }
                }
                SinkPhase::Idle => {
                    rt.tilt_x *= 0.85;
                    rt.tilt_z *= 0.85;
                }
            }
            rt.vx = (rt.x - px) / dt;
            rt.vy = (rt.y - py) / dt;
            rt.vz = (rt.z - pz) / dt;
        }
    }

    fn update_player(&mut self, input: &Input, dt: f64) {
        let map = &self.map;
        let p = &mut self.player;
        p.stun = (p.stun - dt).max(0.0);
        p.coyote = if p.grounded { COYOTE_TIME } else { (p.coyote - dt).max(0.0) };
        p.jump_buffer = if input.jump { JUMP_BUFFER } else { (p.jump_buffer - dt).max(0.0) };

        // Ride moving slabs
        if p.grounded {
            if let Some(Surface::Slab(i)) = p.surface {
                let rt = &self.slabs[i];
                p.x += rt.vx * dt;
                p.z += rt.vz * dt;
                if rt.phase == SinkPhase::Sunk {
                    p.grounded = false;
                    p.surface = None;
                } else {
                    p.y = rt.y;
                }
            }
        }

        p.yaw = input.yaw;
        let (mx, mz) = (input.move_x.clamp(-1.0, 1.0), input.move_z.clamp(-1.0, 1.0));
        let len = (mx * mx + mz * mz).sqrt();
        let (nx, nz) = if len > 1.0 { (mx / len, mz / len) } else { (mx, mz) };
        let (s, c) = p.yaw.sin_cos();
        let dir_x = nz * s - nx * c;
        let dir_z = nz * c + nx * s;
        let speed = if input.sprint { SPRINT_SPEED } else { WALK_SPEED };

        let mut grip = GROUND_GRIP;
        if p.grounded {
            if let Some(Surface::Slab(i)) = p.surface {
                if matches!(map.slabs[i].style, Style::Tile | Style::Float) {
                    grip = TILE_GRIP;
                }
            }
        }
        let accel = if p.stun > 0.0 { 3.5 } else if p.grounded { grip } else { 7.5 };
        let blend = (accel * dt).min(1.0);
        p.vx += (dir_x * speed - p.vx) * blend;
        p.vz += (dir_z * speed - p.vz) * blend;

        if p.jump_buffer > 0.0 && p.coyote > 0.0 && p.stun <= 0.0 {
            p.vy = JUMP_SPEED;
            p.grounded = false;
            p.surface = None;
            p.coyote = 0.0;
            p.jump_buffer = 0.0;
            self.events.push(Event::Jump);
        }

        if !p.grounded {
            p.vy -= GRAVITY * dt;
        }
        let prev_y = p.y;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;

        // Side walls & end walls
        let half = map.lake_width * 0.5 - PLAYER_RADIUS;
        if p.x.abs() > half {
            p.x = p.x.clamp(-half, half);
            p.vx = 0.0;
        }
        let (min_z, max_z) = (-map.start_shore_depth + 1.0, map.course_length + map.finish_shore_depth - 1.0);
        if p.z < min_z || p.z > max_z {
            p.z = p.z.clamp(min_z, max_z);
            p.vz = 0.0;
        }

        match self.find_support(prev_y) {
            Some((surface, top_y)) => {
                let p = &mut self.player;
                let was = p.grounded;
                p.y = top_y;
                if p.vy < 0.0 {
                    p.vy = 0.0;
                }
                p.grounded = true;
                p.surface = Some(surface);
                if !was {
                    self.events.push(Event::Land);
                }
                if let Surface::Slab(i) = surface {
                    let def = &self.map.slabs[i];
                    let rt = &mut self.slabs[i];
                    if def.kind == SlabType::Sinking && rt.phase == SinkPhase::Idle {
                        rt.phase = SinkPhase::Warning;
                        rt.timer = SINK_HOLD_TIME;
                        self.events.push(Event::SlabWarn(i));
                    }
                    if def.kind == SlabType::Checkpoint && def.checkpoint_index > self.player.checkpoint {
                        self.player.checkpoint = def.checkpoint_index;
                        self.player.checkpoint_pos = (rt.x, rt.y, rt.z);
                        self.events.push(Event::Checkpoint(def.checkpoint_index));
                    }
                }
                if surface == Surface::FinishShore {
                    self.player.status = Status::Finished;
                    self.player.max_z = self.map.course_length;
                    self.phase = Phase::Finished;
                    self.events.push(Event::Finish);
                }
            }
            None => {
                self.player.grounded = false;
                self.player.surface = None;
                self.resolve_side_walls();
            }
        }

        let p = &mut self.player;
        p.max_z = p.max_z.max(p.z.clamp(0.0, self.map.course_length));

        if p.status == Status::Alive && !p.grounded && p.y <= WATER_CATCH_Y {
            p.status = Status::Caught { timer: CATCH_DURATION };
            p.deaths += 1;
            p.vx = 0.0;
            p.vz = 0.0;
            p.vy = 0.0;
            self.events.push(Event::Splash { x: p.x, z: p.z });
            self.events.push(Event::Caught);
        }
    }

    fn find_support(&self, prev_y: f64) -> Option<(Surface, f64)> {
        let p = &self.player;
        let m = &self.map;
        let foot = PLAYER_RADIUS * 0.72;
        let snap = 0.24;
        let in_lake = p.x.abs() <= m.lake_width * 0.5;
        let top = m.shore_height;
        let lands = |top_y: f64, vy_max: f64, slack: f64| p.vy <= vy_max && prev_y >= top_y - snap && p.y <= top_y + slack;

        if in_lake && p.z >= -m.start_shore_depth && p.z <= 2.2 + foot && lands(top, 0.1, 0.12) {
            return Some((Surface::StartShore, top));
        }
        if in_lake && p.z >= m.course_length - 2.2 - foot && p.z <= m.course_length + m.finish_shore_depth && lands(top, 0.1, 0.12) {
            return Some((Surface::FinishShore, top));
        }
        let mut best: Option<(Surface, f64)> = None;
        for (i, (def, rt)) in m.slabs.iter().zip(&self.slabs).enumerate() {
            if rt.phase == SinkPhase::Sunk || rt.y <= 0.08 {
                continue;
            }
            if (p.x - rt.x).abs() <= def.width * 0.5 + foot && (p.z - rt.z).abs() <= def.depth * 0.5 + foot && lands(rt.y, 0.5, 0.16)
                && best.is_none_or(|(_, y)| rt.y > y) {
                    best = Some((Surface::Slab(i), rt.y));
                }
        }
        best
    }

    fn resolve_side_walls(&mut self) {
        let r = PLAYER_RADIUS * 0.85;
        let p = &mut self.player;
        for (def, rt) in self.map.slabs.iter().zip(&self.slabs) {
            if rt.phase == SinkPhase::Sunk || rt.y <= 0.15 {
                continue;
            }
            if p.y >= rt.y - 0.24 || p.y + PLAYER_HEIGHT <= rt.y - def.height {
                continue;
            }
            let (hw, hd) = (def.width * 0.5 + r, def.depth * 0.5 + r);
            let (dx, dz) = (p.x - rt.x, p.z - rt.z);
            if dx.abs() < hw && dz.abs() < hd {
                let (pen_x, pen_z) = (hw - dx.abs(), hd - dz.abs());
                if pen_x < pen_z {
                    p.x += if dx >= 0.0 { pen_x } else { -pen_x };
                    p.vx = 0.0;
                } else {
                    p.z += if dz >= 0.0 { pen_z } else { -pen_z };
                    p.vz = 0.0;
                }
            }
        }
    }

    fn strikeable(&self) -> Option<usize> {
        let p = &self.player;
        if p.status != Status::Alive || !p.grounded || self.phase != Phase::Playing {
            return None;
        }
        match p.surface {
            Some(Surface::Slab(i)) if self.map.slabs[i].kind != SlabType::Checkpoint => Some(i),
            _ => None,
        }
    }

    fn update_monsters(&mut self, dt: f64) {
        let t = self.elapsed;
        let clock = self.tick as f64 * FIXED_DT;
        let victim = self.strikeable();
        let hunted = self.monsters.iter().any(|m| matches!(m.mode, MonsterMode::Stalking { .. } | MonsterMode::Lunging { .. }));
        let (px, py, pz) = (self.player.x, self.player.y, self.player.z);
        let caught = matches!(self.player.status, Status::Caught { .. });

        for idx in 0..self.monsters.len() {
            let interval = self.map.strike_interval;
            let m = &mut self.monsters[idx];
            match m.mode {
                MonsterMode::Patrol => {
                    let a = clock * m.speed + m.phase;
                    let tx = m.home_x + a.cos() * m.radius_x;
                    let tz = m.home_z + (a * 1.3).sin() * m.radius_z;
                    let k = (dt * 1.5).min(1.0);
                    let (ox, oz) = (m.x, m.z);
                    m.x += (tx - m.x) * k;
                    m.z += (tz - m.z) * k;
                    m.y += (-0.6 - m.y) * k;
                    if (m.x - ox).abs() + (m.z - oz).abs() > 1e-4 {
                        m.yaw = (m.x - ox).atan2(m.z - oz);
                    }
                    m.cooldown -= dt;

                    // Rush a player who fell in
                    if caught && ((m.x - px).powi(2) + (m.z - pz).powi(2)).sqrt() < 12.0 {
                        m.mode = MonsterMode::Surging { timer: 0.9 };
                        continue;
                    }
                    if m.cooldown <= 0.0 && !hunted && victim.is_some() {
                        let d = ((m.x - px).powi(2) + (m.z - pz).powi(2)).sqrt();
                        if d < STRIKE_HUNT_RANGE {
                            m.mode = MonsterMode::Stalking { timer: m.windup };
                            m.strike = (px, py, pz);
                            self.events.push(Event::MonsterWarn(idx));
                            break;
                        }
                    }
                }
                MonsterMode::Stalking { timer } => {
                    let timer = timer - dt;
                    if timer > STRIKE_LOCK_TIME && victim.is_some() {
                        m.strike = (px, py, pz);
                    }
                    let k = (dt * 3.0).min(1.0);
                    m.x += (m.strike.0 - m.x) * k * 0.6;
                    m.z += (m.strike.2 - 1.6 - m.z) * k * 0.6;
                    m.y += (-0.35 - m.y) * k;
                    if timer <= 0.0 {
                        m.mode = MonsterMode::Lunging { timer: 0.42 };
                        self.events.push(Event::MonsterStrike(idx));
                        // Resolve the hit
                        let p = &mut self.player;
                        let d = ((p.x - m.strike.0).powi(2) + (p.z - m.strike.2).powi(2)).sqrt();
                        if p.status == Status::Alive && d < STRIKE_RADIUS && p.y - m.strike.1 < STRIKE_DODGE_HEIGHT {
                            let (mut dx, mut dz) = (p.x - m.strike.0, p.z - m.strike.2);
                            let l = (dx * dx + dz * dz).sqrt();
                            if l < 0.1 {
                                let a = hash01(idx as f64 + t) * std::f64::consts::TAU;
                                dx = a.cos();
                                dz = a.sin();
                            } else {
                                dx /= l;
                                dz /= l;
                            }
                            p.vx = dx * STRIKE_KNOCKBACK;
                            p.vz = dz * STRIKE_KNOCKBACK;
                            p.vy = STRIKE_LIFT;
                            p.grounded = false;
                            p.surface = None;
                            p.stun = 0.55;
                            self.events.push(Event::MonsterHit);
                        }
                    } else {
                        m.mode = MonsterMode::Stalking { timer };
                    }
                }
                MonsterMode::Lunging { timer } => {
                    let timer = timer - dt;
                    let k = 1.0 - (timer / 0.42).clamp(0.0, 1.0);
                    m.x += (m.strike.0 - m.x) * (dt * 10.0).min(1.0);
                    m.z += (m.strike.2 - m.z) * (dt * 10.0).min(1.0);
                    m.y = m.strike.1 - 0.4 + (k * std::f64::consts::PI).sin() * 1.6;
                    if timer <= 0.0 {
                        m.mode = MonsterMode::Patrol;
                        m.cooldown = interval * (0.6 + hash01(idx as f64 * 7.1 + t) * 0.8);
                    } else {
                        m.mode = MonsterMode::Lunging { timer };
                    }
                }
                MonsterMode::Surging { timer } => {
                    let timer = timer - dt;
                    let k = (dt * 5.0).min(1.0);
                    m.x += (px - m.x) * k;
                    m.z += (pz - m.z) * k;
                    m.y += (0.1 - m.y) * k;
                    m.mode = if timer <= 0.0 { MonsterMode::Patrol } else { MonsterMode::Surging { timer } };
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::course::create_poolrooms;

    #[test]
    fn standing_still_on_start_shore_is_safe() {
        let mut sim = Sim::new(create_poolrooms());
        let input = Input::default();
        for _ in 0..600 {
            sim.step(&input, FIXED_DT);
        }
        assert_eq!(sim.player.status, Status::Alive);
        assert!(sim.player.grounded);
    }

    #[test]
    fn walking_into_the_pool_gets_you_caught_then_respawned() {
        let mut sim = Sim::new(create_poolrooms());
        let walk = Input { move_z: 1.0, ..Default::default() };
        let mut caught = false;
        for _ in 0..60 * 8 {
            sim.step(&walk, FIXED_DT);
            if sim.events.contains(&Event::Caught) {
                caught = true;
                break;
            }
        }
        assert!(caught);
        for _ in 0..60 * 3 {
            sim.step(&Input::default(), FIXED_DT);
        }
        assert_eq!(sim.player.status, Status::Alive);
        assert_eq!(sim.player.deaths, 1);
    }
}
