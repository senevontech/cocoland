//! Godot shading-language sources used by the level.

/// Still, glassy pool water: gentle ripples, fresnel, see-through.
pub const WATER: &str = r#"
shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_disabled, specular_schlick_ggx;

uniform vec4 shallow : source_color = vec4(0.50, 0.89, 0.92, 1.0);
uniform vec4 deep : source_color = vec4(0.10, 0.55, 0.62, 1.0);
uniform float clarity = 0.42;

varying vec3 wpos;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float h = 0.0; float a = 0.5;
    for (int i = 0; i < 4; i++) { h += noise(p) * a; p = p * 2.03 + vec2(17.3, 31.7); a *= 0.5; }
    return h;
}

void vertex() {
    wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
    VERTEX.y += sin(wpos.x * 0.7 + TIME * 1.1) * 0.015 + cos(wpos.z * 0.55 + TIME * 0.9) * 0.015;
}

void fragment() {
    vec2 p = wpos.xz * 0.8;
    float t = TIME * 0.18;
    float h = fbm(p + t);
    float hx = fbm(p + vec2(0.08, 0.0) + t);
    float hz = fbm(p + vec2(0.0, 0.08) + t);
    vec3 n = normalize(vec3((h - hx) * 1.6, 1.0, (h - hz) * 1.6));
    NORMAL = normalize((VIEW_MATRIX * vec4(n, 0.0)).xyz);
    float fres = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 4.0);
    ALBEDO = mix(shallow.rgb, deep.rgb, 0.35 + h * 0.2);
    ROUGHNESS = 0.03;
    SPECULAR = 0.7;
    ALPHA = clamp(mix(clarity, 0.97, fres), 0.0, 1.0);
}
"#;

/// Pool floor tiles with animated caustic light lines.
pub const POOL_FLOOR: &str = r#"
shader_type spatial;

uniform sampler2D tile_tex : source_color, filter_linear_mipmap, repeat_enable;
uniform float tile_scale = 0.4;
uniform float caustic_strength = 0.55;

varying vec3 wpos;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void vertex() { wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }

void fragment() {
    vec3 tile = texture(tile_tex, wpos.xz * tile_scale).rgb;
    float c1 = noise(wpos.xz * 1.3 + vec2(TIME * 0.45, -TIME * 0.32));
    float c2 = noise(wpos.xz * 1.7 + vec2(-TIME * 0.38, TIME * 0.5));
    float caustic = pow(max(0.0001, 1.0 - abs(c1 - c2) * 2.6), 4.0);
    ALBEDO = tile * vec3(0.82, 0.95, 0.97);
    EMISSION = vec3(0.55, 0.9, 1.0) * caustic * caustic_strength;
    ROUGHNESS = 0.25;
}
"#;
