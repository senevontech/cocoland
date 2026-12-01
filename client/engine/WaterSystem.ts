import * as THREE from 'three';
import type { SlabRuntimeState, SlabDefinition } from '@shared/types';
import { THEMES, type ThemeSpec } from './Themes';

const MAX_RIPPLES = 12;
const MAX_SLAB_FOAM = 24;

export class WaterSystem {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly ripples: THREE.Vector4[] = Array.from(
    { length: MAX_RIPPLES },
    () => new THREE.Vector4(0, 0, -100, 0)
  );
  private readonly slabBoxes: THREE.Vector4[] = Array.from(
    { length: MAX_SLAB_FOAM },
    () => new THREE.Vector4(9999, 9999, 0.1, 0.1)
  );
  private rippleCursor = 0;
  private elapsed = 0;
  private readonly foamOrder: number[] = [];
  private readonly cell: number;

  constructor(
    lakeWidth: number,
    courseLength: number,
    sunDirection: THREE.Vector3,
    highQuality = true,
    theme: ThemeSpec = THEMES.tropical
  ) {
    const w = theme.water;
    // The surface is a square tile that travels with the camera: everything past
    // the fog is invisible anyway, so we only tessellate what can be seen.
    const size = 2 * (theme.fog.far + 24);
    const segs = highQuality ? 150 : 84;
    this.cell = size / segs;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uCourseLength: { value: courseLength },
        uLakeHalfWidth: { value: lakeWidth * 0.5 },
        uShallowColor: { value: new THREE.Color(w.shallow) },
        uDeepColor: { value: new THREE.Color(w.deep) },
        uScatterColor: { value: new THREE.Color(w.scatter) },
        uSkyZenith: { value: new THREE.Color(w.skyZenith) },
        uSkyHorizon: { value: new THREE.Color(w.skyHorizon) },
        uSunColor: { value: new THREE.Color(w.sun) },
        uCausticColor: { value: new THREE.Color(w.caustic) },
        uFoamColor: { value: new THREE.Color(w.foam) },
        uWaveScale: { value: w.waveScale },
        uClarity: { value: w.clarity },
        uLava: { value: w.lava },
        uFogColor: { value: new THREE.Color(theme.fog.color) },
        uFogNear: { value: theme.fog.near },
        uFogFar: { value: theme.fog.far },
        uRipples: { value: this.ripples },
        uSlabBoxes: { value: this.slabBoxes },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWaveScale;
        uniform vec4 uRipples[${MAX_RIPPLES}];
        varying vec3 vWorldPos;
        varying float vCrest;

        vec3 gerstner(vec2 pos, vec2 dir, float steepness, float wavelength, float speed, float t) {
          float k = 6.28318 / wavelength;
          float c = sqrt(9.8 / k) * speed;
          vec2 d = normalize(dir);
          float f = k * (dot(d, pos) - c * t);
          float a = steepness / k;
          return vec3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
        }

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec2 p = worldPos.xz;

          vec3 offset = vec3(0.0);
          offset += gerstner(p, vec2(0.85, 0.52), 0.11, 11.5, 0.72, uTime);
          offset += gerstner(p, vec2(-0.6, 0.8), 0.08, 7.2, 0.85, uTime);
          offset += gerstner(p, vec2(0.4, -0.9), 0.06, 4.3, 1.0, uTime);
          offset += gerstner(p, vec2(-0.92, -0.38), 0.04, 2.5, 1.15, uTime);
          offset *= uWaveScale;

          float ripH = 0.0;
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rip = uRipples[i];
            float age = uTime - rip.z;
            if (age > 0.0 && age < 2.6) {
              float d = distance(p, rip.xy);
              float ring = sin((d - age * 5.4) * 3.9) * exp(-d * 0.24) * exp(-age * 1.1);
              ripH += ring * 0.16 * rip.w;
            }
          }

          worldPos.xyz += offset;
          worldPos.y += ripH;
          vCrest = offset.y + ripH;
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uCourseLength;
        uniform float uLakeHalfWidth;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uScatterColor;
        uniform vec3 uSkyZenith;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uCausticColor;
        uniform vec3 uFoamColor;
        uniform float uWaveScale;
        uniform float uClarity;
        uniform float uLava;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform vec4 uRipples[${MAX_RIPPLES}];
        uniform vec4 uSlabBoxes[${MAX_SLAB_FOAM}];

        varying vec3 vWorldPos;
        varying float vCrest;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float waterHeightFbm(vec2 p, float t) {
          float h = 0.0;
          float amp = 0.5;
          vec2 shift = vec2(31.7, 17.3);
          for (int i = 0; i < 5; i++) {
            float fi = float(i);
            float speed = (1.0 + fi * 0.35);
            vec2 dir = (mod(fi, 2.0) < 0.5) ? vec2(0.65, 0.45) : vec2(-0.55, 0.72);
            h += vnoise(p + dir * t * speed) * amp;
            p = p * 2.03 + shift;
            amp *= 0.48;
          }
          return h;
        }

        void main() {
          vec2 p = vWorldPos.xz;
          float eps = 0.09;
          float hC = waterHeightFbm(p * 0.65, uTime * 0.75);
          float hX = waterHeightFbm((p + vec2(eps, 0.0)) * 0.65, uTime * 0.75);
          float hZ = waterHeightFbm((p + vec2(0.0, eps)) * 0.65, uTime * 0.75);

          float ripFoam = 0.0;
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rip = uRipples[i];
            float age = uTime - rip.z;
            if (age > 0.0 && age < 2.4) {
              float d = distance(p, rip.xy);
              float front = abs(d - age * 5.4);
              ripFoam += (1.0 - smoothstep(0.0, 0.65, front)) * exp(-age * 1.2) * rip.w;
              vec2 dir = normalize(p - rip.xy + vec2(0.0001));
              float slope = cos((d - age * 5.4) * 3.9) * exp(-d * 0.24) * exp(-age * 1.1);
              hX += dir.x * slope * 0.18 * rip.w;
              hZ += dir.y * slope * 0.18 * rip.w;
            }
          }

          float nAmp = 2.6 * (0.45 + 0.55 * min(uWaveScale, 2.0));
          vec3 N = normalize(vec3((hC - hX) * nAmp, 1.0, (hC - hZ) * nAmp));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 R = reflect(-V, N);

          // Schlick Fresnel (water IOR 1.333 -> F0 = 0.02)
          float cosTheta = max(dot(N, V), 0.0);
          float fresnel = 0.02 + 0.98 * pow(max(0.0001, 1.0 - cosTheta), 5.0);
          fresnel = clamp(fresnel * 1.15, 0.04, 0.94);

          // Approximate sky dome reflection along R
          float rY = clamp(R.y, 0.0001, 1.0);
          vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(rY, 0.55));
          float sunReflDot = max(dot(R, uSunDir), 0.0001);
          skyRefl += uSunColor * pow(sunReflDot, 12.0) * 0.35;

          // Shore & slab proximity for shallow turquoise absorption and edge foam
          float distStart = max(0.0, p.y - 2.1);
          float distFinish = max(0.0, (uCourseLength - 2.1) - p.y);
          float shoreEdge = min(distStart, distFinish);
          float sideEdge = max(0.0, uLakeHalfWidth - abs(p.x));

          float minSlabDist = 99.0;
          for (int i = 0; i < ${MAX_SLAB_FOAM}; i++) {
            vec4 sb = uSlabBoxes[i];
            if (sb.z < 0.2) continue;
            vec2 dBox = abs(p - sb.xy) - sb.zw;
            float boxDist = length(max(dBox, 0.0)) + min(max(dBox.x, dBox.y), 0.0);
            minSlabDist = min(minSlabDist, max(0.0, boxDist));
          }

          float shallowFactor = 1.0 - smoothstep(0.0, 5.5, min(shoreEdge, min(sideEdge + 1.2, minSlabDist * 2.2)));
          vec3 bodyColor = mix(uDeepColor, uShallowColor, shallowFactor * 0.84 + 0.14);

          // Subsurface wave-crest scattering toward the sun
          float sss = pow(max(dot(V, normalize(-uSunDir + N * 0.6)), 0.0001), 3.0) * smoothstep(-0.02, 0.12, vCrest);
          bodyColor += uScatterColor * sss * 0.42;

          // Subtle shallow caustic filaments
          float c1 = vnoise(p * 1.8 + vec2(uTime * 0.55, -uTime * 0.42));
          float c2 = vnoise(p * 2.2 + vec2(-uTime * 0.48, uTime * 0.6));
          float caustic = pow(max(0.0001, 1.0 - abs(c1 - c2) * 2.4), 3.0);
          bodyColor += uCausticColor * caustic * (0.25 + shallowFactor * 0.75) * (1.0 + (1.0 - uClarity) * 1.5);

          // Crisp sunlit specular glints
          vec3 H = normalize(uSunDir + V);
          float specSharp = pow(max(dot(N, H), 0.0001), 340.0);
          float specSoft = pow(max(dot(N, H), 0.0001), 32.0) * 0.16;

          // Organic frothy foam around shorelines & slabs
          float foamNoise = vnoise(p * 3.8 + vec2(uTime * 0.4, -uTime * 0.3));
          float shoreFoam = (1.0 - smoothstep(0.05, 1.15, shoreEdge + (foamNoise - 0.5) * 0.55)) * 0.85;
          float slabFoam = (1.0 - smoothstep(0.0, 0.75, minSlabDist + (foamNoise - 0.5) * 0.4)) * 0.72;
          float crestFoam = smoothstep(0.095, 0.17, vCrest) * foamNoise * 0.45;
          float totalFoam = clamp(shoreFoam + slabFoam + crestFoam + ripFoam * 0.9, 0.0, 0.92);

          vec3 color = mix(bodyColor, skyRefl, fresnel);
          color += uSunColor * (specSharp * 2.4 + specSoft);
          color = mix(color, uFoamColor, totalFoam);

          if (uLava > 0.5) {
            // Molten surface: slow-drifting dark crust plates over glowing magma
            float plate = vnoise(p * 0.55 + vec2(uTime * 0.04, uTime * 0.025)) * 0.65
                        + vnoise(p * 1.7 - vec2(uTime * 0.05, -uTime * 0.03)) * 0.35;
            float crust = smoothstep(0.46, 0.6, plate);
            float pulse = 0.85 + 0.15 * sin(uTime * 1.4 + p.x * 0.35 + p.y * 0.27);
            vec3 magma = mix(uShallowColor * 2.2, uScatterColor * 2.6, caustic * 0.6) * pulse;
            vec3 rock = uDeepColor * (0.35 + foamNoise * 0.25);
            vec3 lava = mix(magma, rock, crust);
            lava = mix(lava, uFoamColor * 2.4, totalFoam * 0.75 * (1.0 - crust));
            color = lava;
          }

          float viewDist = length(cameraPosition - vWorldPos);
          float fogFactor = smoothstep(uFogNear, uFogFar, viewDist);
          color = mix(color, uFogColor, fogFactor);

          float alpha = clamp(mix(0.84, 0.99, fresnel + totalFoam + (1.0 - shallowFactor) * 0.35), 0.84, 0.99);
          alpha = clamp(alpha - (1.0 - uClarity) * 0.6 + totalFoam * 0.3, 0.3, 1.0);
          gl_FragColor = vec4(color, alpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(0, 0, courseLength * 0.5);
    this.mesh.frustumCulled = false;
    void lakeWidth;
  }

  /** Recentres the water tile under the camera, snapped to its vertex grid so waves don't swim. */
  public follow(x: number, z: number): void {
    this.mesh.position.set(Math.round(x / this.cell) * this.cell, 0, Math.round(z / this.cell) * this.cell);
  }

  /** Foam rings for the MAX_SLAB_FOAM slabs nearest the focus point (long courses have 100+ slabs). */
  public updateSlabFoam(defs: SlabDefinition[], states: SlabRuntimeState[], focusZ = 0): void {
    const order = this.foamOrder;
    order.length = 0;
    for (let i = 0; i < states.length; i++) order.push(i);
    if (states.length > MAX_SLAB_FOAM) {
      order.sort((a, b) => Math.abs(states[a].z - focusZ) - Math.abs(states[b].z - focusZ));
    }
    const count = Math.min(MAX_SLAB_FOAM, order.length);
    for (let k = 0; k < count; k++) {
      const i = order[k];
      const rt = states[i];
      const def = defs[i];
      if (!rt || !def || rt.sinkPhase === 'sunk' || rt.y < -0.5) {
        this.slabBoxes[k].set(9999, 9999, 0.05, 0.05);
      } else {
        this.slabBoxes[k].set(rt.x, rt.z, def.width * 0.5, def.depth * 0.5);
      }
    }
    for (let k = count; k < MAX_SLAB_FOAM; k++) {
      this.slabBoxes[k].set(9999, 9999, 0.05, 0.05);
    }
  }

  addSplashRipple(x: number, z: number, strength = 1.0): void {
    this.ripples[this.rippleCursor].set(x, z, this.elapsed, strength);
    this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
  }

  update(dt: number): void {
    this.elapsed += dt;
    this.material.uniforms.uTime.value = this.elapsed;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
