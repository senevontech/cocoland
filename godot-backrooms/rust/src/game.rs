//! `PoolroomsGame`: a single Node3D that builds the whole flooded backroom,
//! runs the simulation at a fixed 60 Hz and renders + HUDs it.

use godot::classes::base_material_3d::{Feature, Flags, ShadingMode, TextureParam, Transparency};
use godot::classes::environment::{AmbientSource, BgMode, ToneMapper};
use godot::classes::file_access::ModeFlags;
use godot::classes::geometry_instance_3d::ShadowCastingSetting;
use godot::classes::input::MouseMode;
use godot::classes::{
    AnimationPlayer, BoxMesh, Camera3D, CanvasLayer, CapsuleMesh, ColorRect, DirectionalLight3D, Environment, FileAccess, INode3D, Input,
    InputEvent, InputEventKey, InputEventMouseButton, InputEventMouseMotion, Label, Label3D, MeshInstance3D, Node3D,
    OmniLight3D, PlaneMesh, Shader, ShaderMaterial, SphereMesh, StandardMaterial3D, TorusMesh, WorldEnvironment,
};
use godot::global::{Key, MouseButton};
use godot::prelude::*;

use crate::course::{create_poolrooms, Axis, MapDef, SlabType, Style};
use crate::shaders;
use crate::sim::{Event, Input as SimInput, MonsterMode, Phase, SinkPhase, Sim, Status, FIXED_DT};
use crate::textures;

const BEST_FILE: &str = "user://poolrooms_best.txt";

fn v3(x: f64, y: f64, z: f64) -> Vector3 {
    Vector3::new(x as f32, y as f32, z as f32)
}

fn triplanar(m: &mut Gd<StandardMaterial3D>) {
    m.set_flag(Flags::UV1_USE_TRIPLANAR, true);
    m.set_flag(Flags::UV1_USE_WORLD_TRIPLANAR, true);
}

fn rgb(hex: &str) -> Color {
    Color::from_html(hex).unwrap_or(Color::WHITE)
}

struct SlabView {
    node: Gd<Node3D>,
    mat: Gd<StandardMaterial3D>,
    rune: Option<Gd<StandardMaterial3D>>,
    beacon: Option<Gd<StandardMaterial3D>>,
}

struct MonsterView {
    node: Gd<Node3D>,
    marker: Gd<MeshInstance3D>,
    marker_mat: Gd<StandardMaterial3D>,
    /** Animation player inside the instanced anglerfish (if the model loaded) */
    anim: Option<Gd<AnimationPlayer>>,
    /** Animation names by role, resolved from the imported clip list */
    clips: MonsterClips,
    current: &'static str,
    lure_mat: Option<Gd<StandardMaterial3D>>,
}

#[derive(Default, Clone)]
struct MonsterClips {
    normal: String,
    fast: String,
    impulse: String,
    attack: String,
}

const MONSTER_MODEL: &str = "res://models/anglerfish.glb";
/** The anglerfish GLB is ~5 units nose to tail */
const MONSTER_MODEL_LENGTH: f64 = 5.0;

fn collect_meshes(node: &Gd<Node>, out: &mut Vec<Gd<MeshInstance3D>>) {
    for child in node.get_children().iter_shared() {
        if let Ok(mi) = child.clone().try_cast::<MeshInstance3D>() {
            out.push(mi);
        }
        collect_meshes(&child, out);
    }
}

fn find_anim_player(node: &Gd<Node>) -> Option<Gd<AnimationPlayer>> {
    for child in node.get_children().iter_shared() {
        if let Ok(ap) = child.clone().try_cast::<AnimationPlayer>() {
            return Some(ap);
        }
        if let Some(ap) = find_anim_player(&child) {
            return Some(ap);
        }
    }
    None
}

struct Hud {
    timer: Gd<Label>,
    info: Gd<Label>,
    banner: Gd<Label>,
    danger: Gd<Label>,
    progress: Gd<ColorRect>,
    progress_w: f32,
}

#[derive(GodotClass)]
#[class(base = Node3D)]
pub struct PoolroomsGame {
    base: Base<Node3D>,
    sim: Sim,
    accumulator: f64,
    yaw: f64,
    pitch: f64,
    cam_pos: Vector3,
    camera: Option<Gd<Camera3D>>,
    player: Option<Gd<Node3D>>,
    slabs: Vec<SlabView>,
    monsters: Vec<MonsterView>,
    hud: Option<Hud>,
    env: Option<Gd<Environment>>,
    panel_mat: Option<Gd<StandardMaterial3D>>,
    sun: Option<Gd<DirectionalLight3D>>,
    jump_latch: bool,
    banner_text: String,
    banner_left: f64,
    best: Option<f64>,
    // Fluorescent flicker / blackout (visual only)
    flicker_timer: f64,
    flicker_left: f64,
    blackout_timer: f64,
    blackout_left: f64,
    noise: u32,
}

#[godot_api]
impl INode3D for PoolroomsGame {
    fn init(base: Base<Node3D>) -> Self {
        Self {
            base,
            sim: Sim::new(create_poolrooms()),
            accumulator: 0.0,
            yaw: 0.0,
            pitch: -0.18,
            cam_pos: Vector3::new(0.0, 3.0, -7.0),
            camera: None,
            player: None,
            slabs: Vec::new(),
            monsters: Vec::new(),
            hud: None,
            env: None,
            panel_mat: None,
            sun: None,
            jump_latch: false,
            banner_text: String::new(),
            banner_left: 0.0,
            best: None,
            flicker_timer: 4.0,
            flicker_left: 0.0,
            blackout_timer: 28.0,
            blackout_left: 0.0,
            noise: 0x1234_5678,
        }
    }

    fn ready(&mut self) {
        let map = self.sim.map.clone();
        self.best = FileAccess::get_file_as_string(BEST_FILE).to_string().trim().parse::<f64>().ok();
        self.build_environment();
        self.build_room(&map);
        self.build_slabs(&map);
        self.build_monsters();
        self.build_player();
        self.build_hud();
        Input::singleton().set_mouse_mode(MouseMode::CAPTURED);
        self.show_banner("Reach the EXIT. Don't touch the water.", 4.0);
    }

    fn unhandled_input(&mut self, event: Gd<InputEvent>) {
        if let Ok(mm) = event.clone().try_cast::<InputEventMouseMotion>() {
            if Input::singleton().get_mouse_mode() == MouseMode::CAPTURED {
                let rel = mm.get_relative();
                self.yaw -= rel.x as f64 * 0.0025;
                self.pitch = (self.pitch - rel.y as f64 * 0.0022).clamp(-1.1, 0.55);
            }
            return;
        }
        if let Ok(mb) = event.clone().try_cast::<InputEventMouseButton>() {
            if mb.is_pressed() && mb.get_button_index() == MouseButton::LEFT {
                Input::singleton().set_mouse_mode(MouseMode::CAPTURED);
            }
            return;
        }
        if let Ok(k) = event.try_cast::<InputEventKey>() {
            if !k.is_pressed() || k.is_echo() {
                return;
            }
            match k.get_keycode() {
                Key::ESCAPE => Input::singleton().set_mouse_mode(MouseMode::VISIBLE),
                Key::R => self.sim.give_up(),
                Key::ENTER if self.sim.phase == Phase::Finished => self.restart(),
                _ => {}
            }
        }
    }

    fn process(&mut self, delta: f64) {
        let input = self.read_input();
        self.accumulator = (self.accumulator + delta).min(0.25);
        while self.accumulator >= FIXED_DT {
            self.accumulator -= FIXED_DT;
            self.sim.step(&input, FIXED_DT);
            let events = self.sim.events.clone();
            for ev in events {
                self.on_event(ev);
            }
        }
        self.sync_world(delta);
        self.update_camera(delta);
        self.update_lights(delta);
        self.update_hud(delta);
    }
}

impl PoolroomsGame {
    // ------------------------------------------------------------------ input

    fn read_input(&mut self) -> SimInput {
        let inp = Input::singleton();
        let key = |k: Key| inp.is_key_pressed(k);
        let mut mx = 0.0;
        let mut mz = 0.0;
        if key(Key::W) || key(Key::UP) {
            mz += 1.0;
        }
        if key(Key::S) || key(Key::DOWN) {
            mz -= 1.0;
        }
        if key(Key::D) || key(Key::RIGHT) {
            mx += 1.0;
        }
        if key(Key::A) || key(Key::LEFT) {
            mx -= 1.0;
        }
        let jump_down = key(Key::SPACE);
        let jump = jump_down && !self.jump_latch;
        self.jump_latch = jump_down;
        SimInput { move_x: mx, move_z: mz, yaw: self.yaw, jump, sprint: key(Key::SHIFT) }
    }

    fn restart(&mut self) {
        self.sim = Sim::new(create_poolrooms());
        self.accumulator = 0.0;
        self.yaw = 0.0;
        self.show_banner("Again. Reach the EXIT.", 2.5);
    }

    fn rand(&mut self) -> f64 {
        self.noise ^= self.noise << 13;
        self.noise ^= self.noise >> 17;
        self.noise ^= self.noise << 5;
        self.noise as f64 / u32::MAX as f64
    }

    // ------------------------------------------------------------------ helpers

    fn add(&mut self, node: &Gd<Node3D>) {
        self.base_mut().add_child(node);
    }

    fn material(color: &str, roughness: f32) -> Gd<StandardMaterial3D> {
        let mut m = StandardMaterial3D::new_gd();
        m.set_albedo(rgb(color));
        m.set_roughness(roughness);
        m
    }

    fn tiled_material(tiles: i32, scale: f32, tint: &str, roughness: f32) -> Gd<StandardMaterial3D> {
        let mut m = Self::material(tint, roughness);
        m.set_texture(TextureParam::ALBEDO, &textures::pool_tile(tiles));
        triplanar(&mut m);
        m.set_uv1_scale(Vector3::splat(scale));
        m.set_specular(0.8);
        m
    }

    fn mesh_node(mesh: &Gd<impl Inherits<godot::classes::Mesh>>, mat: &Gd<StandardMaterial3D>, pos: Vector3, shadows: bool) -> Gd<MeshInstance3D> {
        let mut mi = MeshInstance3D::new_alloc();
        mi.set_mesh(&mesh.clone().upcast::<godot::classes::Mesh>());
        mi.set_material_override(mat);
        mi.set_position(pos);
        mi.set_cast_shadows_setting(if shadows { ShadowCastingSetting::ON } else { ShadowCastingSetting::OFF });
        mi
    }

    fn box_mesh(w: f64, h: f64, d: f64) -> Gd<BoxMesh> {
        let mut b = BoxMesh::new_gd();
        b.set_size(v3(w, h, d));
        b
    }

    fn place_box(&mut self, w: f64, h: f64, d: f64, pos: Vector3, mat: &Gd<StandardMaterial3D>, shadows: bool) {
        let mi = Self::mesh_node(&Self::box_mesh(w, h, d), mat, pos, shadows);
        self.add(&mi.upcast());
    }

    // ------------------------------------------------------------------ world

    fn build_environment(&mut self) {
        let mut env = Environment::new_gd();
        env.set_background(BgMode::COLOR);
        env.set_bg_color(rgb("#cfe0d8"));
        env.set_ambient_source(AmbientSource::COLOR);
        env.set_ambient_light_color(rgb("#fff4d8"));
        env.set_ambient_light_energy(0.75);
        env.set_tonemapper(ToneMapper::ACES);
        env.set_tonemap_exposure(1.0);
        env.set_fog_enabled(true);
        env.set_fog_light_color(rgb("#d6e6de"));
        // Thick haze: the far side of the 200 m hall is never visible
        env.set_fog_density(0.042);
        env.set_fog_aerial_perspective(0.3);
        env.set_glow_enabled(true);
        env.set_glow_intensity(0.6);
        env.set_glow_bloom(0.08);
        env.set_ssao_enabled(true);
        env.set_ssao_radius(1.2);
        let mut we = WorldEnvironment::new_alloc();
        we.set_environment(&env);
        self.base_mut().add_child(&we);
        self.env = Some(env);

        let mut sun = DirectionalLight3D::new_alloc();
        sun.set_color(rgb("#fff6e0"));
        sun.set_param(godot::classes::light_3d::Param::ENERGY, 0.9);
        sun.set_shadow(true);
        sun.set_rotation(v3(-1.35, 0.15, 0.0));
        self.base_mut().add_child(&sun);
        self.sun = Some(sun);
    }

    fn build_room(&mut self, map: &MapDef) {
        let half_w = map.lake_width * 0.5;
        let ceil_y = map.ceiling_y;
        let z0 = -map.start_shore_depth - 4.0;
        let z1 = map.course_length + map.finish_shore_depth + 4.0;
        let len = z1 - z0;
        let mid = (z0 + z1) * 0.5;

        // Water + caustic pool floor
        let mut plane = PlaneMesh::new_gd();
        plane.set_size(Vector2::new(map.lake_width as f32, len as f32));
        plane.set_subdivide_width(120);
        plane.set_subdivide_depth(120);
        let mut water_shader = Shader::new_gd();
        water_shader.set_code(shaders::WATER);
        let mut water_mat = ShaderMaterial::new_gd();
        water_mat.set_shader(&water_shader);
        let mut water = MeshInstance3D::new_alloc();
        water.set_mesh(&plane);
        water.set_material_override(&water_mat);
        water.set_position(v3(0.0, 0.0, mid));
        water.set_cast_shadows_setting(ShadowCastingSetting::OFF);
        self.add(&water.upcast());

        let mut floor_shader = Shader::new_gd();
        floor_shader.set_code(shaders::POOL_FLOOR);
        let mut floor_mat = ShaderMaterial::new_gd();
        floor_mat.set_shader(&floor_shader);
        floor_mat.set_shader_parameter("tile_tex", &textures::pool_tile(6).to_variant());
        let mut floor_plane = PlaneMesh::new_gd();
        floor_plane.set_size(Vector2::new(map.lake_width as f32, len as f32));
        let mut floor = MeshInstance3D::new_alloc();
        floor.set_mesh(&floor_plane);
        floor.set_material_override(&floor_mat);
        floor.set_position(v3(0.0, -2.4, mid));
        self.add(&floor.upcast());

        // Walls with doorways into yellow wallpaper corridors
        let wall_mat = Self::tiled_material(6, 0.4, "#e4f4f2", 0.22);
        let mut paper_mat = Self::material("#ffffff", 0.85);
        paper_mat.set_texture(TextureParam::ALBEDO, &textures::wallpaper());
        triplanar(&mut paper_mat);
        paper_mat.set_uv1_scale(Vector3::splat(0.33));
        let carpet = Self::material("#8a7a3a", 1.0);
        let mut lamp_mat = Self::material("#fff6c8", 1.0);
        lamp_mat.set_shading_mode(ShadingMode::UNSHADED);

        let seg = 8.0;
        let (door_w, door_h, bottom) = (2.6, 3.4, -2.4);
        for side in [-1.0_f64, 1.0] {
            let x = side * (half_w + 0.25);
            let mut z = z0;
            let mut idx = 0;
            while z < z1 {
                let door = (idx + if side > 0.0 { 1 } else { 0 }) % 3 == 0 && z > 4.0 && z < map.course_length - 6.0;
                let full_h = ceil_y - bottom;
                if !door {
                    self.place_box(0.5, full_h, seg, v3(x, bottom + full_h * 0.5, z + seg * 0.5), &wall_mat, false);
                } else {
                    let side_len = (seg - door_w) * 0.5;
                    self.place_box(0.5, full_h, side_len, v3(x, bottom + full_h * 0.5, z + side_len * 0.5), &wall_mat, false);
                    self.place_box(0.5, full_h, side_len, v3(x, bottom + full_h * 0.5, z + seg - side_len * 0.5), &wall_mat, false);
                    self.place_box(0.5, 0.4 - bottom, door_w, v3(x, (0.4 + bottom) * 0.5, z + seg * 0.5), &wall_mat, false);
                    self.place_box(0.5, ceil_y - door_h, door_w, v3(x, (ceil_y + door_h) * 0.5, z + seg * 0.5), &wall_mat, false);
                    // Corridor beyond
                    let cx = side * (half_w + 4.2);
                    let cz = z + seg * 0.5;
                    for dz in [-1.5, 1.5] {
                        self.place_box(7.5, door_h + 0.6, 0.2, v3(cx, (door_h + 0.6) * 0.5, cz + dz), &paper_mat, false);
                    }
                    self.place_box(0.2, door_h + 0.6, 3.2, v3(cx + side * 3.7, (door_h + 0.6) * 0.5, cz), &paper_mat, false);
                    self.place_box(7.5, 0.2, 3.2, v3(cx, 0.3, cz), &carpet, false);
                    self.place_box(7.5, 0.2, 3.2, v3(cx, door_h + 0.7, cz), &paper_mat, false);
                    self.place_box(1.2, 0.06, 0.4, v3(cx + side * 1.6, door_h + 0.55, cz), &lamp_mat, false);
                }
                z += seg;
                idx += 1;
            }
        }

        // End walls
        for ez in [z0, z1] {
            self.place_box(map.lake_width + 1.0, ceil_y + 2.4, 0.5, v3(0.0, (ceil_y - 2.4) * 0.5, ez), &wall_mat, false);
        }

        // Ceiling + fluorescent panels
        let mut ceil_mat = Self::material("#e8e2cc", 0.95);
        ceil_mat.set_texture(TextureParam::ALBEDO, &textures::ceiling());
        triplanar(&mut ceil_mat);
        ceil_mat.set_uv1_scale(Vector3::splat(0.42));
        self.place_box(map.lake_width + 1.0, 0.2, len, v3(0.0, ceil_y + 0.1, mid), &ceil_mat, false);

        let mut panel = Self::material("#fffbea", 0.4);
        panel.set_feature(Feature::EMISSION, true);
        panel.set_emission(rgb("#fff4d0"));
        panel.set_emission_energy_multiplier(3.0);
        let panel_mesh = Self::box_mesh(1.2, 0.06, 2.4);
        let rows = (len / 6.0).ceil() as i32;
        let panel_xs: Vec<f64> = (0..).map(|k| -half_w + 6.0 + k as f64 * 9.0).take_while(|x| *x <= half_w - 6.0).collect();
        for r in 0..rows {
            for &x in &panel_xs {
                let mi = Self::mesh_node(&panel_mesh, &panel, v3(x, ceil_y - 0.04, z0 + 3.0 + r as f64 * 6.0), false);
                self.add(&mi.upcast());
            }
        }
        self.panel_mat = Some(panel);

        // A forest of tiled columns rising out of the pool, kept clear of every route
        let col_mat = Self::tiled_material(6, 0.7, "#e8f6f4", 0.2);
        let clear = |x: f64, z: f64| {
            map.slabs.iter().all(|s| {
                let rx = s.width * 0.5 + if s.axis == Some(Axis::X) { s.move_range } else { 0.0 } + 2.2;
                let rz = s.depth * 0.5 + if s.axis == Some(Axis::Z) { s.move_range } else { 0.0 } + 2.2;
                (s.x - x).abs() > rx || (s.z - z).abs() > rz
            })
        };
        let mut z = 9.0;
        while z < map.course_length - 6.0 {
            let mut x = -half_w + 4.0;
            while x <= half_w - 4.0 {
                let jx = x + (z * 0.7 + x).sin() * 2.0;
                if clear(jx, z) {
                    self.place_box(1.4, ceil_y + 2.4, 1.4, v3(jx, (ceil_y - 2.4) * 0.5, z), &col_mat, true);
                }
                x += 13.0;
            }
            z += 13.0;
        }

        // Pool decks (start / finish) and the EXIT door
        let deck = Self::tiled_material(6, 0.4, "#eef8f6", 0.15);
        let s_depth = map.start_shore_depth + 4.2;
        self.place_box(map.lake_width, 3.0, s_depth, v3(0.0, map.shore_height - 1.5, 2.2 - s_depth * 0.5), &deck, false);
        let f_depth = map.finish_shore_depth + 4.2;
        self.place_box(map.lake_width, 3.0, f_depth, v3(0.0, map.shore_height - 1.5, map.course_length - 2.2 + f_depth * 0.5), &deck, false);

        let exit_z = z1 - 0.3;
        let frame = Self::material("#d9d3c2", 0.6);
        let door = Self::material("#2b2a26", 0.4);
        self.place_box(2.6, 3.2, 0.2, v3(0.0, map.shore_height + 1.6, exit_z), &frame, false);
        self.place_box(2.1, 2.9, 0.22, v3(0.0, map.shore_height + 1.45, exit_z - 0.02), &door, false);
        let mut sign = Label3D::new_alloc();
        sign.set_text("EXIT");
        sign.set_font_size(96);
        sign.set_pixel_size(0.006);
        sign.set_modulate(rgb("#7dffa8"));
        sign.set_position(v3(0.0, map.shore_height + 3.55, exit_z - 0.15));
        sign.set_rotation(v3(0.0, std::f64::consts::PI, 0.0));
        self.add(&sign.upcast());
        let mut glow = OmniLight3D::new_alloc();
        glow.set_color(rgb("#4ade80"));
        glow.set_param(godot::classes::light_3d::Param::ENERGY, 2.5);
        glow.set_param(godot::classes::light_3d::Param::RANGE, 9.0);
        glow.set_position(v3(0.0, map.shore_height + 3.3, exit_z - 1.0));
        self.add(&glow.upcast());
    }

    fn build_slabs(&mut self, map: &MapDef) {
        let palettes = [("#ff6b9a", "#ffe1ea"), ("#ffd23f", "#fff6cf"), ("#4fd1e0", "#e2fbff"), ("#ff8a4c", "#ffe8d8")];
        for (i, def) in map.slabs.iter().enumerate() {
            let mut node = Node3D::new_alloc();
            node.set_position(v3(def.x, def.y, def.z));
            let mut rune = None;
            let mut beacon = None;
            let mat = match def.style {
                Style::Float => {
                    let (a, b) = palettes[i % palettes.len()];
                    let mut m = Self::material("#ffffff", 0.3);
                    m.set_texture(TextureParam::ALBEDO, &textures::stripes(rgb(a), rgb(b)));
                    let body = Self::mesh_node(&Self::box_mesh(def.width, 0.5, def.depth), &m, v3(0.0, -0.25, 0.0), true);
                    let pillow = Self::mesh_node(&Self::box_mesh(def.width * 0.9, 0.22, def.depth * 0.22), &m, v3(0.0, 0.05, def.depth * 0.34), true);
                    node.add_child(&body);
                    node.add_child(&pillow);
                    m
                }
                Style::Tide | Style::Tile => {
                    let tint = match (def.kind, def.style) {
                        (_, Style::Tide) => "#e6f6f6",
                        (SlabType::Sinking, _) => "#f4ece0",
                        _ => "#eef8f6",
                    };
                    let m = Self::tiled_material(4, 0.8, tint, 0.12);
                    let h = def.height + 1.2;
                    let body = Self::mesh_node(&Self::box_mesh(def.width, h, def.depth), &m, v3(0.0, -h * 0.5, 0.0), true);
                    node.add_child(&body);
                    let trim = Self::material("#5a8a8e", 0.5);
                    let trim_node = Self::mesh_node(&Self::box_mesh(def.width + 0.02, 0.06, def.depth + 0.02), &trim, v3(0.0, -0.12, 0.0), false);
                    node.add_child(&trim_node);

                    if def.style == Style::Tide {
                        let mut r = Self::material("#22d3ee", 0.3);
                        r.set_feature(Feature::EMISSION, true);
                        r.set_emission(rgb("#06b6d4"));
                        r.set_emission_energy_multiplier(2.0);
                        let mut torus = TorusMesh::new_gd();
                        let rad = (def.width.min(def.depth) * 0.46) as f32;
                        torus.set_inner_radius(rad - 0.06);
                        torus.set_outer_radius(rad);
                        let ring = Self::mesh_node(&torus, &r, v3(0.0, 0.02, 0.0), false);
                        node.add_child(&ring);
                        rune = Some(r);
                    }
                    if def.kind == SlabType::Checkpoint {
                        let mut b = Self::material("#4ade80", 0.2);
                        b.set_feature(Feature::EMISSION, true);
                        b.set_emission(rgb("#22c55e"));
                        b.set_emission_energy_multiplier(2.0);
                        let post = Self::material("#cfd6da", 0.2);
                        let px = def.width * 0.36;
                        let pole = Self::mesh_node(&Self::box_mesh(0.14, 2.35, 0.14), &post, v3(px, 1.1, 0.0), true);
                        let mut sphere = SphereMesh::new_gd();
                        sphere.set_radius(0.26);
                        sphere.set_height(0.52);
                        let lamp = Self::mesh_node(&sphere, &b, v3(px, 2.45, 0.0), false);
                        let mut light = OmniLight3D::new_alloc();
                        light.set_color(rgb("#4ade80"));
                        light.set_param(godot::classes::light_3d::Param::ENERGY, 1.2);
                        light.set_param(godot::classes::light_3d::Param::RANGE, 6.0);
                        light.set_position(v3(px, 2.45, 0.0));
                        node.add_child(&pole);
                        node.add_child(&lamp);
                        node.add_child(&light);
                        beacon = Some(b);
                    }
                    m
                }
            };
            fade_out(&node);
            self.add(&node);
            self.slabs.push(SlabView { node, mat, rune, beacon });
        }
    }

    /// Creepy re-materials for the anglerfish surfaces (keyed by GLB material name).
    fn monster_material(name: &str) -> Option<Gd<StandardMaterial3D>> {
        let mut m = StandardMaterial3D::new_gd();
        match name {
            "Anglerfish_Main" => {
                m.set_albedo(rgb("#0b0605"));
                m.set_roughness(0.6);
                m.set_feature(Feature::EMISSION, true);
                m.set_emission(rgb("#2a0503"));
                m.set_emission_energy_multiplier(0.25);
            }
            "Anglerfish_Light" => {
                m.set_albedo(rgb("#2a1410"));
                m.set_roughness(0.5);
            }
            "Anglerfish_Fins" => {
                m.set_albedo(Color::from_rgba(0.29, 0.23, 0.19, 0.88));
                m.set_transparency(Transparency::ALPHA);
                m.set_cull_mode(godot::classes::base_material_3d::CullMode::DISABLED);
                m.set_roughness(0.55);
            }
            "Anglerfish_Teeth" => {
                m.set_albedo(rgb("#e9e0c9"));
                m.set_roughness(0.32);
                m.set_feature(Feature::EMISSION, true);
                m.set_emission(rgb("#3d362a"));
                m.set_emission_energy_multiplier(0.6);
            }
            "Eyes" => {
                m.set_albedo(rgb("#020202"));
                m.set_roughness(0.04);
                m.set_metallic(0.6);
            }
            "Light" => {
                m.set_albedo(rgb("#2fd8ff"));
                m.set_feature(Feature::EMISSION, true);
                m.set_emission(rgb("#18c8ff"));
                m.set_emission_energy_multiplier(6.0);
            }
            _ => return None,
        }
        Some(m)
    }

    fn build_monsters(&mut self) {
        let model = godot::tools::try_load::<godot::classes::PackedScene>(MONSTER_MODEL).ok();
        if model.is_none() {
            godot_warn!("{MONSTER_MODEL} missing; using fallback monsters");
        }
        let body_mat = Self::material("#0b1a1c", 0.35);
        let mut eye = Self::material("#e8fff8", 0.2);
        eye.set_feature(Feature::EMISSION, true);
        eye.set_emission(rgb("#bfffee"));
        eye.set_emission_energy_multiplier(4.0);
        for i in 0..self.sim.monsters.len() {
            let mut node = Node3D::new_alloc();
            let mut anim = None;
            let mut clips = MonsterClips::default();
            let mut lure_mat = None;

            if let Some(instance) = model.as_ref().and_then(|scene| scene.instantiate()) {
                let mut fish = instance.cast::<Node3D>();
                // Size spread: some merely big, some horrifying
                let length = 2.6 + ((i as f64 * 0.618_034).fract()) * 1.6;
                fish.set_scale(Vector3::splat((length / MONSTER_MODEL_LENGTH) as f32));
                node.add_child(&fish);

                let mut meshes = Vec::new();
                collect_meshes(&fish.clone().upcast(), &mut meshes);
                for mut mi in meshes {
                    mi.set_visibility_range_end(90.0);
                    if let Some(mesh) = mi.get_mesh() {
                        for surf in 0..mesh.get_surface_count() {
                            let name = mesh.surface_get_material(surf).map(|m| m.get_name().to_string()).unwrap_or_default();
                            if let Some(mat) = Self::monster_material(&name) {
                                if name == "Light" {
                                    lure_mat = Some(mat.clone());
                                }
                                mi.set_surface_override_material(surf, &mat);
                            }
                        }
                    }
                }

                if let Some(mut ap) = find_anim_player(&fish.upcast()) {
                    let names: Vec<String> = ap.get_animation_list().as_slice().iter().map(|n| n.to_string()).collect();
                    let pick = |role: &str| names.iter().find(|n| n.ends_with(role)).cloned().unwrap_or_default();
                    clips = MonsterClips {
                        normal: pick("Swimming_Normal"),
                        fast: pick("Swimming_Fast"),
                        impulse: pick("Swimming_Impulse"),
                        attack: pick("Attack"),
                    };
                    for n in [&clips.normal, &clips.fast, &clips.impulse] {
                        if let Some(mut a) = ap.get_animation(n.as_str()) {
                            a.set_loop_mode(godot::classes::animation::LoopMode::LINEAR);
                        }
                    }
                    if !clips.normal.is_empty() {
                        ap.play_ex().name(clips.normal.as_str()).done();
                        ap.seek((i as f64 * 0.37).fract() * 2.0);
                    }
                    anim = Some(ap);
                }
            }

            if anim.is_some() {
                self.add(&node);
                let mut mm = Self::material("#ff8a3a", 1.0);
                mm.set_shading_mode(ShadingMode::UNSHADED);
                mm.set_transparency(Transparency::ALPHA);
                let mut torus = TorusMesh::new_gd();
                torus.set_inner_radius(1.3);
                torus.set_outer_radius(1.45);
                let mut marker = Self::mesh_node(&torus, &mm, Vector3::ZERO, false);
                marker.set_visible(false);
                self.add(&marker.clone().upcast());
                self.monsters.push(MonsterView { node, marker, marker_mat: mm, anim, clips, current: "normal", lure_mat });
                continue;
            }

            // Fallback: primitive stand-in if the model is missing
            let mut cap = CapsuleMesh::new_gd();
            cap.set_radius(0.55);
            cap.set_height(4.2);
            let mut body = Self::mesh_node(&cap, &body_mat, Vector3::ZERO, true);
            body.set_rotation(v3(std::f64::consts::FRAC_PI_2, 0.0, 0.0));
            node.add_child(&body);
            let mut eye_mesh = SphereMesh::new_gd();
            eye_mesh.set_radius(0.09);
            eye_mesh.set_height(0.18);
            for ex in [-0.25, 0.25] {
                let e = Self::mesh_node(&eye_mesh, &eye, v3(ex, 0.3, 1.8), false);
                node.add_child(&e);
            }
            let fin_mat = body_mat.clone();
            let mut fin = Self::mesh_node(&Self::box_mesh(0.08, 0.9, 1.4), &fin_mat, v3(0.0, 0.6, -0.2), true);
            fin.set_rotation(v3(-0.4, 0.0, 0.0));
            node.add_child(&fin);
            fade_out(&node);
            self.add(&node);

            let mut mm = Self::material("#ff8a3a", 1.0);
            mm.set_shading_mode(ShadingMode::UNSHADED);
            mm.set_transparency(Transparency::ALPHA);
            let mut torus = TorusMesh::new_gd();
            torus.set_inner_radius(1.3);
            torus.set_outer_radius(1.45);
            let mut marker = Self::mesh_node(&torus, &mm, Vector3::ZERO, false);
            marker.set_visible(false);
            self.add(&marker.clone().upcast());
            self.monsters.push(MonsterView { node, marker, marker_mat: mm, anim: None, clips, current: "normal", lure_mat });
        }
    }

    fn build_player(&mut self) {
        let mut node = Node3D::new_alloc();
        let suit = Self::material("#38bdf8", 0.55);
        let skin = Self::material("#f1c9a5", 0.6);
        let dark = Self::material("#1e293b", 0.7);
        let mut cap = CapsuleMesh::new_gd();
        cap.set_radius(0.3);
        cap.set_height(1.0);
        let torso = Self::mesh_node(&cap, &suit, v3(0.0, 0.95, 0.0), true);
        let mut head = SphereMesh::new_gd();
        head.set_radius(0.24);
        head.set_height(0.48);
        let h = Self::mesh_node(&head, &skin, v3(0.0, 1.6, 0.0), true);
        let legs = Self::mesh_node(&Self::box_mesh(0.42, 0.5, 0.24), &dark, v3(0.0, 0.25, 0.0), true);
        let visor = Self::mesh_node(&Self::box_mesh(0.3, 0.08, 0.05), &dark, v3(0.0, 1.62, 0.22), false);
        node.add_child(&torso);
        node.add_child(&h);
        node.add_child(&legs);
        node.add_child(&visor);
        self.add(&node);
        self.player = Some(node);

        let mut cam = Camera3D::new_alloc();
        cam.set_fov(70.0);
        cam.set_far(95.0);
        self.base_mut().add_child(&cam);
        cam.make_current();
        self.camera = Some(cam);
    }

    fn build_hud(&mut self) {
        let mut layer = CanvasLayer::new_alloc();
        let panel = |x: f32, y: f32, w: f32, h: f32, color: Color| {
            let mut r = ColorRect::new_alloc();
            r.set_color(color);
            r.set_position(Vector2::new(x, y));
            r.set_size(Vector2::new(w, h));
            r
        };
        let label = |text: &str, x: f32, y: f32, size: i32, color: Color| {
            let mut l = Label::new_alloc();
            l.set_text(text);
            l.set_position(Vector2::new(x, y));
            l.add_theme_font_size_override("font_size", size);
            l.add_theme_color_override("font_color", color);
            l
        };
        let ink = Color::from_rgba(0.03, 0.04, 0.05, 0.78);
        let white = Color::from_rgb(0.95, 0.96, 0.97);
        let muted = Color::from_rgb(0.6, 0.65, 0.7);

        layer.add_child(&panel(16.0, 16.0, 230.0, 58.0, ink));
        layer.add_child(&label("THE POOLROOMS", 28.0, 22.0, 12, muted));
        let info = label("", 28.0, 40.0, 16, white);
        layer.add_child(&info);

        layer.add_child(&panel(400.0, 16.0, 480.0, 58.0, ink));
        let timer = label("0:00.0", 590.0, 18.0, 26, white);
        layer.add_child(&timer);
        let progress_w = 452.0;
        layer.add_child(&panel(414.0, 60.0, progress_w, 3.0, Color::from_rgba(1.0, 1.0, 1.0, 0.18)));
        let progress = panel(414.0, 60.0, 0.0, 3.0, Color::from_rgb(0.24, 0.94, 0.78));
        layer.add_child(&progress);

        let mut banner = label("", 0.0, 250.0, 30, white);
        banner.set_size(Vector2::new(1280.0, 40.0));
        banner.set_horizontal_alignment(godot::global::HorizontalAlignment::CENTER);
        layer.add_child(&banner);
        let mut danger = label("", 0.0, 300.0, 22, Color::from_rgb(1.0, 0.36, 0.38));
        danger.set_size(Vector2::new(1280.0, 32.0));
        danger.set_horizontal_alignment(godot::global::HorizontalAlignment::CENTER);
        layer.add_child(&danger);

        layer.add_child(&panel(16.0, 662.0, 640.0, 42.0, ink));
        layer.add_child(&label(
            "WASD move  ·  SPACE jump  ·  SHIFT sprint  ·  R checkpoint  ·  ESC free mouse",
            28.0,
            673.0,
            14,
            muted,
        ));
        self.base_mut().add_child(&layer);
        self.hud = Some(Hud { timer, info, banner, danger, progress, progress_w });
    }

    // ------------------------------------------------------------------ per frame

    fn on_event(&mut self, ev: Event) {
        match ev {
            Event::Caught => self.show_banner("The water took you.", 1.6),
            Event::Checkpoint(n) => self.show_banner(&format!("Checkpoint {n} / 5"), 1.6),
            Event::MonsterHit => self.show_banner("Struck from below!", 1.2),
            Event::Finish => {
                let t = self.sim.elapsed;
                let record = self.best.is_none_or(|b| t < b);
                if record {
                    self.best = Some(t);
                    if let Some(mut f) = FileAccess::open(BEST_FILE, ModeFlags::WRITE) {
                        f.store_string(&format!("{t:.3}"));
                    }
                }
                let msg = format!("EXIT reached in {}{}  ·  ENTER to run again", fmt_time(t), if record { "  ·  new best" } else { "" });
                self.show_banner(&msg, 1.0e9);
                Input::singleton().set_mouse_mode(MouseMode::VISIBLE);
            }
            _ => {}
        }
    }

    fn show_banner(&mut self, text: &str, secs: f64) {
        self.banner_text = text.to_string();
        self.banner_left = secs;
    }

    fn sync_world(&mut self, _delta: f64) {
        let t = self.sim.elapsed;
        let now = godot::classes::Time::singleton().get_ticks_msec() as f64 / 1000.0;
        for (i, view) in self.slabs.iter_mut().enumerate() {
            let rt = &self.sim.slabs[i];
            let def = &self.sim.map.slabs[i];
            let bob = if def.style == Style::Float { (now * 2.4 + i as f64).sin() * 0.05 } else { 0.0 };
            view.node.set_position(v3(rt.x, rt.y + bob, rt.z));
            view.node.set_rotation(v3(rt.tilt_x, 0.0, rt.tilt_z));
            if rt.phase == SinkPhase::Warning {
                let pulse = 0.5 + 0.5 * (now * 18.0).sin();
                view.mat.set_feature(Feature::EMISSION, true);
                view.mat.set_emission(Color::from_rgb((0.45 * pulse) as f32, (0.1 * pulse) as f32, 0.02));
            } else if view.mat.get_feature(Feature::EMISSION) {
                view.mat.set_feature(Feature::EMISSION, false);
            }
            if let Some(r) = view.rune.as_mut() {
                let diving = rt.vy < -0.05 && rt.y < 0.75;
                r.set_emission(if diving && (now * 16.0).sin() > 0.0 { rgb("#ff3b30") } else { rgb("#06b6d4") });
            }
            if let Some(b) = view.beacon.as_mut() {
                if def.kind == SlabType::Checkpoint && self.sim.player.checkpoint >= def.checkpoint_index {
                    b.set_emission(rgb("#a7f3d0"));
                    b.set_emission_energy_multiplier(4.0);
                }
            }
            let _ = (t, def.axis == Some(Axis::Y));
        }

        for (i, view) in self.monsters.iter_mut().enumerate() {
            let m = &self.sim.monsters[i];
            view.node.set_position(v3(m.x, m.y, m.z));
            let pitch = if matches!(m.mode, MonsterMode::Lunging { .. }) { -0.6 } else { 0.0 };
            view.node.set_rotation(v3(pitch, m.yaw, 0.0));

            // Drive the model's animation from the monster's state
            let role: &'static str = match m.mode {
                MonsterMode::Stalking { .. } => "impulse",
                MonsterMode::Surging { .. } => "fast",
                MonsterMode::Lunging { .. } => "attack",
                MonsterMode::Patrol => "normal",
            };
            if role != view.current {
                if let Some(ap) = view.anim.as_mut() {
                    let name = match role {
                        "impulse" => &view.clips.impulse,
                        "fast" => &view.clips.fast,
                        "attack" => &view.clips.attack,
                        _ => &view.clips.normal,
                    };
                    if !name.is_empty() {
                        let blend = if role == "attack" { 0.12 } else { 0.35 };
                        ap.play_ex().name(name.as_str()).custom_blend(blend).done();
                    }
                }
                view.current = role;
            }
            // Lure: lazy cyan pulse; blood-red throb while it hunts you
            if let Some(lm) = view.lure_mat.as_mut() {
                let hunting = role != "normal";
                let t = now + i as f64;
                let pulse = if hunting { 0.75 + 0.25 * (t * 14.0).sin() } else { 0.7 + 0.3 * (t * 2.2).sin() };
                lm.set_emission(if hunting { rgb("#ff2a2a") } else { rgb("#18c8ff") });
                lm.set_emission_energy_multiplier((6.0 * pulse) as f32);
            }
            match m.mode {
                MonsterMode::Stalking { timer } => {
                    let prog = 1.0 - (timer / m.windup.max(0.01)).clamp(0.0, 1.0);
                    view.marker.set_visible(true);
                    view.marker.set_position(v3(m.strike.0, m.strike.1 + 0.04, m.strike.2));
                    let locked = timer < crate::sim::STRIKE_LOCK_TIME;
                    let c = if locked { Color::from_rgba(1.0, 0.2, 0.2, 0.95) } else { Color::from_rgba(1.0, 0.55, 0.2, 0.5 + prog as f32 * 0.4) };
                    view.marker_mat.set_albedo(c);
                    let s = 1.0 + (1.0 - prog as f32) * 0.5;
                    view.marker.set_scale(Vector3::new(s, 1.0, s));
                }
                _ => view.marker.set_visible(false),
            }
        }

        if let Some(p) = self.player.as_mut() {
            let pl = &self.sim.player;
            let visible = !matches!(pl.status, Status::Respawning { .. });
            p.set_visible(visible);
            p.set_position(v3(pl.x, pl.y, pl.z));
            p.set_rotation(v3(0.0, pl.yaw, 0.0));
        }
    }

    fn update_camera(&mut self, delta: f64) {
        let pl = &self.sim.player;
        let (fx, fz) = (self.yaw.sin(), self.yaw.cos());
        let dist = 4.8;
        let cp = (self.pitch * 0.7).cos();
        let ceil = self.sim.map.ceiling_y - 0.6;
        let desired = v3(pl.x - fx * dist * cp, (pl.y + 1.85 - self.pitch.sin() * 2.6).clamp(0.55, ceil), pl.z - fz * dist * cp);
        let k = (delta * 15.0).min(1.0) as f32;
        self.cam_pos = self.cam_pos.lerp(desired, k);
        let target = v3(pl.x, pl.y + 1.15, pl.z);
        if let Some(cam) = self.camera.as_mut() {
            cam.set_position(self.cam_pos);
            cam.look_at(target);
            if let Ok(v) = std::env::var("POOL_CAM") {
                let n: Vec<f32> = v.split(',').filter_map(|x| x.parse().ok()).collect();
                if n.len() == 6 {
                    cam.set_position(Vector3::new(n[0], n[1], n[2]));
                    cam.look_at(Vector3::new(n[3], n[4], n[5]));
                }
            }
        }
    }

    fn update_lights(&mut self, delta: f64) {
        self.flicker_timer -= delta;
        self.blackout_timer -= delta;
        if self.flicker_timer <= 0.0 {
            self.flicker_left = 0.25 + self.rand() * 0.6;
            self.flicker_timer = 5.0 + self.rand() * 9.0;
        }
        if self.blackout_timer <= 0.0 {
            self.blackout_left = 1.6 + self.rand() * 1.2;
            self.blackout_timer = 30.0 + self.rand() * 25.0;
        }
        let mut level = 1.0;
        if self.blackout_left > 0.0 {
            self.blackout_left -= delta;
            level = if self.rand() < 0.06 { 0.6 } else { 0.15 };
        } else if self.flicker_left > 0.0 {
            self.flicker_left -= delta;
            level = if self.rand() < 0.5 { 0.35 } else { 1.0 };
        }
        if let Some(m) = self.panel_mat.as_mut() {
            m.set_emission_energy_multiplier((3.0 * level) as f32);
        }
        if let Some(e) = self.env.as_mut() {
            e.set_ambient_light_energy((0.2 + 0.55 * level) as f32);
        }
        if let Some(s) = self.sun.as_mut() {
            s.set_param(godot::classes::light_3d::Param::ENERGY, (0.9 * level) as f32);
        }
    }

    fn update_hud(&mut self, delta: f64) {
        self.banner_left -= delta;
        let sim = &self.sim;
        let pl = &sim.player;
        let Some(hud) = self.hud.as_mut() else { return };

        let timer_text = match sim.phase {
            Phase::Countdown(t) => format!("{}", t.ceil() as i32),
            _ => fmt_time(sim.elapsed),
        };
        hud.timer.set_text(&timer_text);
        let best = self.best.map(fmt_time).unwrap_or_else(|| "—".into());
        hud.info.set_text(&format!("CP {}/5   ·   Falls {}   ·   Best {}", pl.checkpoint, pl.deaths, best));
        hud.progress.set_size(Vector2::new(hud.progress_w * sim.progress() as f32, 3.0));

        let banner = if self.banner_left > 0.0 {
            self.banner_text.clone()
        } else if let Status::Respawning { timer } = pl.status {
            format!("Respawning in {timer:.1}s")
        } else {
            String::new()
        };
        hud.banner.set_text(&banner);

        // Strike telegraph text
        let mut danger = String::new();
        if pl.status == Status::Alive {
            for m in &sim.monsters {
                if let MonsterMode::Stalking { timer } = m.mode {
                    let d = ((pl.x - m.strike.0).powi(2) + (pl.z - m.strike.2).powi(2)).sqrt();
                    if d < 1.8 {
                        danger = if timer < crate::sim::STRIKE_LOCK_TIME { "JUMP!".into() } else { "SOMETHING BELOW — MOVE".into() };
                    }
                }
            }
        }
        hud.danger.set_text(&danger);
    }
}

/// Skip drawing meshes lost in the haze (Godot's per-instance visibility range).
fn fade_out(node: &Gd<Node3D>) {
    for child in node.get_children().iter_shared() {
        if let Ok(mut mi) = child.try_cast::<MeshInstance3D>() {
            mi.set_visibility_range_end(90.0);
        }
    }
}

fn fmt_time(t: f64) -> String {
    let m = (t / 60.0).floor() as i64;
    format!("{}:{:04.1}", m, t - m as f64 * 60.0)
}
