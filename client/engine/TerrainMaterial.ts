import * as THREE from 'three';

/**
 * One material for every modelled surface on Coco Atoll (cliffs, ground, islands, beaches, foliage clumps).
 *
 * It blends three CC0 PBR texture sets from Poly Haven (client/public/textures/atoll, ~480 KB in total):
 *   rock  = cliff_side       (colour 1024 px, normal 512 px)
 *   sand  = aerial_beach_01  (512 / 512)
 *   grass = sparse_grass     (512 / 512)
 * The models carry no UVs: textures are projected along the surface's dominant axis in the mesh's own space,
 * scaled by the instance scale, so they keep a constant size in metres and ride along on moving slabs.
 * The vertex colour picks the layer and tints it: alpha 0 = rock, 1/3 = sand, 2/3 = grass, 1 = plain vertex
 * colour (wood, palm fronds, paint); RGB = tint x baked ambient occlusion.
 *
 * Mobile: a fragment samples only the layers it uses (usually one, two along a blend), and the Lite path is
 * a Lambert material without the normal maps.
 */

interface Layer {
  name: 'rock' | 'sand' | 'grass';
  /** Metres covered by one repeat of the texture */
  tile: number;
  /** Saturation (1 = as photographed) and linear tint, matched to the Blender preview material */
  sat: number;
  tint: [number, number, number];
}

const LAYERS: Layer[] = [
  { name: 'rock', tile: 7, sat: 0.62, tint: [1.0, 0.98, 0.94] },
  { name: 'sand', tile: 6, sat: 1.35, tint: [1.3, 1.16, 0.9] },
  { name: 'grass', tile: 4, sat: 1.3, tint: [1.3, 2.3, 1.1] },
];

const TEX_DIR = '/textures/atoll/';

const shared: { hq: THREE.Material | null; lite: THREE.Material | null } = { hq: null, lite: null };
let uniforms: Record<string, THREE.IUniform> | null = null;

function placeholder(color: number, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([(color >> 16) & 255, (color >> 8) & 255, color & 255, 255]), 1, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Shared uniforms; textures stream in and replace their 1x1 placeholders (no black flash meanwhile). */
function getUniforms(): Record<string, THREE.IUniform> {
  if (uniforms) return uniforms;
  const u: Record<string, THREE.IUniform> = {
    uTile: { value: new THREE.Vector3(...LAYERS.map((l) => 1 / l.tile)) },
    uSat: { value: new THREE.Vector3(...LAYERS.map((l) => l.sat)) },
    uNormalStrength: { value: 0.9 },
  };
  const greys = { rock: 0x8a7a6a, sand: 0xcab89a, grass: 0x5d7a3a };
  const loader = new THREE.TextureLoader();
  for (const l of LAYERS) {
    u[`uTint_${l.name}`] = { value: new THREE.Vector3(...l.tint) };
    u[`tC_${l.name}`] = { value: placeholder(greys[l.name], true) };
    u[`tN_${l.name}`] = { value: placeholder(0x8080ff, false) };
    for (const [kind, file, srgb] of [['tC', `${l.name}_c.webp`, true], ['tN', `${l.name}_n.webp`, false]] as const) {
      loader.load(TEX_DIR + file, (tex) => {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        u[`${kind}_${l.name}`].value = tex;
      });
    }
  }
  uniforms = u;
  return u;
}

const VERT_PARS = /* glsl */ `
varying vec3 vTPos;
varying vec3 vTNrm;
#ifdef TERRAIN_NORMALS
varying vec3 vViewT;
varying vec3 vViewB;
#endif
`;

const VERT_MAIN = /* glsl */ `
vec3 tScale = vec3(1.0);
#ifdef USE_INSTANCING
  tScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#endif
vTPos = transformed * tScale;
vTNrm = normalize(objectNormal / tScale);
#ifdef TERRAIN_NORMALS
{
  vec3 an = abs(vTNrm);
  vec3 tT = an.y > 0.62 ? vec3(1.0, 0.0, 0.0) : (an.x > an.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
  vec3 tB = an.y > 0.62 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  mat3 tm = mat3(modelViewMatrix);
  #ifdef USE_INSTANCING
    tm = tm * mat3(instanceMatrix);
  #endif
  vViewT = normalize(tm * (tT / tScale));
  vViewB = normalize(tm * (tB / tScale));
}
#endif
`;

const FRAG_PARS = /* glsl */ `
varying vec3 vTPos;
varying vec3 vTNrm;
#ifdef TERRAIN_NORMALS
varying vec3 vViewT;
varying vec3 vViewB;
uniform sampler2D tN_rock;
uniform sampler2D tN_sand;
uniform sampler2D tN_grass;
uniform float uNormalStrength;
#endif
uniform sampler2D tC_rock;
uniform sampler2D tC_sand;
uniform sampler2D tC_grass;
uniform vec3 uTile;
uniform vec3 uSat;
uniform vec3 uTint_rock;
uniform vec3 uTint_sand;
uniform vec3 uTint_grass;
vec4 tW;
vec2 tUV;
vec2 tDX;
vec2 tDY;
vec3 tSat(vec3 c, float s) {
  return mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, s);
}
`;

/** Replaces <color_fragment>: layer weights from the vertex alpha, textured albedo x vertex tint. */
const FRAG_COLOR = /* glsl */ `
{
  #ifdef USE_COLOR_ALPHA
    float tl = vColor.a * 3.0;
  #else
    float tl = 3.0;
  #endif
  tW = clamp(1.0 - abs(vec4(tl) - vec4(0.0, 1.0, 2.0, 3.0)), 0.0, 1.0);
  vec3 an = abs(vTNrm);
  tUV = an.y > 0.62 ? vTPos.xz : (an.x > an.z ? vTPos.zy : vTPos.xy);
  // derivatives outside the branches: sampling stays well defined however the layers branch
  tDX = dFdx(tUV);
  tDY = dFdy(tUV);
  vec3 alb = vec3(tW.w);
  if (tW.x > 0.001) alb += tW.x * tSat(textureGrad(tC_rock, tUV * uTile.x, tDX * uTile.x, tDY * uTile.x).rgb, uSat.x) * uTint_rock;
  if (tW.y > 0.001) alb += tW.y * tSat(textureGrad(tC_sand, tUV * uTile.y, tDX * uTile.y, tDY * uTile.y).rgb, uSat.y) * uTint_sand;
  if (tW.z > 0.001) alb += tW.z * tSat(textureGrad(tC_grass, tUV * uTile.z, tDX * uTile.z, tDY * uTile.z).rgb, uSat.z) * uTint_grass;
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    diffuseColor.rgb *= alb * vColor.rgb;
  #else
    diffuseColor.rgb *= alb;
  #endif
}
`;

/** After <normal_fragment_maps>: perturb the view-space normal with the blended tangent-space normal maps. */
const FRAG_NORMAL = /* glsl */ `
#ifdef TERRAIN_NORMALS
{
  vec3 tn = vec3(0.0, 0.0, tW.w);
  if (tW.x > 0.001) tn += tW.x * (textureGrad(tN_rock, tUV * uTile.x, tDX * uTile.x, tDY * uTile.x).xyz * 2.0 - 1.0);
  if (tW.y > 0.001) tn += tW.y * (textureGrad(tN_sand, tUV * uTile.y, tDX * uTile.y, tDY * uTile.y).xyz * 2.0 - 1.0);
  if (tW.z > 0.001) tn += tW.z * (textureGrad(tN_grass, tUV * uTile.z, tDX * uTile.z, tDY * uTile.z).xyz * 2.0 - 1.0);
  tn.xy *= uNormalStrength;
  normal = normalize(vViewT * tn.x + vViewB * tn.y + normal * max(tn.z, 0.2));
}
#endif
`;

function patch(material: THREE.Material, withNormals: boolean): void {
  const u = getUniforms();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    if (withNormals) shader.defines = { ...(shader.defines ?? {}), TERRAIN_NORMALS: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', FRAG_COLOR);
    if (withNormals) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`);
    }
  };
  material.customProgramCacheKey = () => `atoll-terrain-${withNormals ? 'n' : 'c'}`;
}

/**
 * The shared terrain material: MeshStandard + normal maps on capable devices, Lambert with colour only on
 * low-end ones. Shared by every terrain chunk and island batch (one shader program for the whole map).
 */
export function getTerrainMaterial(highQuality: boolean): THREE.Material {
  const key = highQuality ? 'hq' : 'lite';
  let m = shared[key];
  if (!m) {
    if (highQuality) {
      m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
      patch(m, true);
    } else {
      m = new THREE.MeshLambertMaterial({ vertexColors: true });
      patch(m, false);
    }
    shared[key] = m;
  }
  return m;
}
