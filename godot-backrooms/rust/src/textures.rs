//! Procedural textures generated at load time (no image assets needed).

use godot::classes::image::Format;
use godot::classes::{Image, ImageTexture};
use godot::prelude::*;

fn hash2(x: i32, y: i32, seed: i32) -> f32 {
    let mut n = (x.wrapping_mul(374_761_393)).wrapping_add(y.wrapping_mul(668_265_263)).wrapping_add(seed.wrapping_mul(1_442_695_041)) as u32;
    n = (n ^ (n >> 13)).wrapping_mul(1_274_126_177);
    ((n ^ (n >> 16)) as f32) / u32::MAX as f32
}

fn vnoise(x: f32, y: f32, seed: i32) -> f32 {
    let (xi, yi) = (x.floor() as i32, y.floor() as i32);
    let (xf, yf) = (x - x.floor(), y - y.floor());
    let (u, v) = (xf * xf * (3.0 - 2.0 * xf), yf * yf * (3.0 - 2.0 * yf));
    let a = hash2(xi, yi, seed);
    let b = hash2(xi + 1, yi, seed);
    let c = hash2(xi, yi + 1, seed);
    let d = hash2(xi + 1, yi + 1, seed);
    a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

fn build(size: i32, f: impl Fn(f32, f32) -> Color) -> Gd<ImageTexture> {
    let mut img = Image::create_empty(size, size, false, Format::RGBA8).expect("image");
    for y in 0..size {
        for x in 0..size {
            img.set_pixel(x, y, f(x as f32 / size as f32, y as f32 / size as f32));
        }
    }
    img.generate_mipmaps();
    ImageTexture::create_from_image(&img).expect("texture")
}

/// Glossy pale-cyan pool tiles with dark grout; `tiles` per texture edge.
pub fn pool_tile(tiles: i32) -> Gd<ImageTexture> {
    build(256, |u, v| {
        let (gx, gy) = ((u * tiles as f32).fract(), (v * tiles as f32).fract());
        let edge = gx.min(1.0 - gx).min(gy).min(1.0 - gy);
        if edge < 0.045 {
            return Color::from_rgb(0.45, 0.54, 0.55);
        }
        let cell = hash2((u * tiles as f32) as i32, (v * tiles as f32) as i32, 1201);
        let grime = vnoise(u * 6.0, v * 6.0, 1213);
        let t = 0.93 + (cell - 0.5) * 0.06 - grime * 0.05;
        Color::from_rgb(0.84 * t, 0.93 * t, 0.93 * t)
    })
}

/// Mono-yellow damp wallpaper (Level 0 bleeding through the doorways).
pub fn wallpaper() -> Gd<ImageTexture> {
    build(256, |u, v| {
        let stripe = if ((u * 16.0).fract() - 0.5).abs() < 0.04 { 1.0 } else { 0.0 };
        let chev = if (((u * 16.0) + ((v * 24.0).fract() - 0.5).abs() * 0.6).fract() - 0.5).abs() < 0.05 { 1.0 } else { 0.0 };
        let stain = ((vnoise(u * 3.0, v * 3.0, 1301) - 0.55) * 2.2).max(0.0);
        let base = 0.95 - stripe * 0.06 - chev * 0.04;
        Color::from_rgb((0.89 - stain * 0.23) * base, (0.81 - stain * 0.24) * base, (0.48 - stain * 0.16) * base)
    })
}

/// Off-white acoustic ceiling tiles.
pub fn ceiling() -> Gd<ImageTexture> {
    build(128, |u, v| {
        let (gx, gy) = ((u * 2.0).fract(), (v * 2.0).fract());
        let seam = if gx.min(1.0 - gx).min(gy).min(1.0 - gy) < 0.03 { 1.0 } else { 0.0 };
        let pore = if hash2((u * 128.0) as i32, (v * 128.0) as i32, 1409) > 0.86 { 1.0 } else { 0.0 };
        let t = 0.9 - seam * 0.25 - pore * 0.08;
        Color::from_rgb(0.84 * t, 0.82 * t, 0.73 * t)
    })
}

/// Candy-striped inflatable float.
pub fn stripes(a: Color, b: Color) -> Gd<ImageTexture> {
    build(64, move |u, _| if ((u * 8.0) as i32) % 2 == 0 { a } else { b })
}
