//! CocoLand: The Poolrooms — Godot 4.7 GDExtension written in Rust.
//!
//! `course`, `rng` and `sim` are engine-agnostic (unit-tested with `cargo test`);
//! `game` wires them into Godot nodes.

pub mod course;
pub mod rng;
pub mod sim;

mod game;
mod shaders;
mod textures;

use godot::prelude::*;

struct PoolroomsExtension;

#[gdextension]
unsafe impl ExtensionLibrary for PoolroomsExtension {}
