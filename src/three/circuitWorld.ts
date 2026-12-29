import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { LoadedRaceData } from "../data/raceLoader";

export interface TrackStation {
  s: number;
  pos: THREE.Vector3;
  left: THREE.Vector3;
  fwd: THREE.Vector3;
  up: THREE.Vector3;
  w: number;
  kappa: number;
}

export interface CircuitWorldAssets {
  stations: TrackStation[];
  group: THREE.Group;
  sprayTex: THREE.CanvasTexture;
  racingLineMesh: THREE.Mesh;
  roadMat: THREE.MeshPhysicalMaterial;
  setRacingLineVisible: (visible: boolean) => void;
  setStartLights: (litCount: number, isGo: boolean) => void;
  setReflectionsEnabled: (enabled: boolean) => void;
  setCrowdDensity: (quality: "high" | "performance") => void;
  setSurfaceWetness: (wetness01: number, dryLine01: number) => void;
  setPitBoxHighlight: (active: boolean) => void;
  setNightMode: (night01: number) => void;
  setMarshalFlag: (flag: "green" | "yellow" | "checkered", timeSec: number) => void;
  setTrackDirection: (dir: "forward" | "reverse") => void;
  setSectorFinishGate: (sMeters: number | null) => void;
  samplePuddleDepth: (
    worldX: number,
    worldZ: number,
    wetness01: number,
    dryLine01: number,
    latNorm01: number
  ) => number;
  updateAtmosphere: (fogColor: THREE.Color | string, heightFogStrength: number) => void;
  updateTime: (timeSec: number, rainRippleStrength?: number, camPos?: THREE.Vector3) => void;
  registerReflectExcluded: (obj: THREE.Object3D) => void;
  sampleTrackAt: (
    sMeters: number,
    out: {
      pos: THREE.Vector3;
      fwd: THREE.Vector3;
      left: THREE.Vector3;
      up: THREE.Vector3;
      w: number;
      kappa: number;
    }
  ) => void;
  dispose: () => void;
}

interface VenueTemplates {
  garage: THREE.Group;
  pitwall: THREE.Group;
  standCovered: THREE.Group;
  standOpen: THREE.Group;
  tower: THREE.Group;
  floodlight: THREE.Group;
  marshal: THREE.Group;
  crowdSeated: THREE.Group;
  crowdUmbrella: THREE.Group;
  crowdMarshal: THREE.Group;
}

const venueDraco = new DRACOLoader();
venueDraco.setDecoderPath("/draco/");
const venueGltf = new GLTFLoader();
venueGltf.setDRACOLoader(venueDraco);
let venueTemplatesPromise: Promise<VenueTemplates> | null = null;

function loadVenueTemplates(): Promise<VenueTemplates> {
  if (!venueTemplatesPromise) {
    venueTemplatesPromise = Promise.all([
      venueGltf.loadAsync("/models/venue_garage.glb"),
      venueGltf.loadAsync("/models/venue_pitwall.glb"),
      venueGltf.loadAsync("/models/venue_stand_covered.glb"),
      venueGltf.loadAsync("/models/venue_stand_open.glb"),
      venueGltf.loadAsync("/models/venue_tower.glb"),
      venueGltf.loadAsync("/models/venue_floodlight.glb"),
      venueGltf.loadAsync("/models/venue_marshal.glb"),
      venueGltf.loadAsync("/models/crowd_seated.glb"),
      venueGltf.loadAsync("/models/crowd_umbrella.glb"),
      venueGltf.loadAsync("/models/crowd_marshal.glb"),
    ]).then(([garage, pitwall, standCovered, standOpen, tower, floodlight, marshal, crowdSeated, crowdUmbrella, crowdMarshal]) => ({
      garage: garage.scene,
      pitwall: pitwall.scene,
      standCovered: standCovered.scene,
      standOpen: standOpen.scene,
      tower: tower.scene,
      floodlight: floodlight.scene,
      marshal: marshal.scene,
      crowdSeated: crowdSeated.scene,
      crowdUmbrella: crowdUmbrella.scene,
      crowdMarshal: crowdMarshal.scene,
    }));
  }
  return venueTemplatesPromise;
}

export function parseTrackStations(data: LoadedRaceData): TrackStation[] {
  const { meta, track } = data;
  const N = meta.trackStations;
  const stride = meta.trackStride;
  const list: TrackStation[] = [];
  for (let i = 0; i < N; i++) {
    const o = i * stride;
    list.push({
      s: track[o],
      pos: new THREE.Vector3(track[o + 1], track[o + 2], track[o + 3]),
      left: new THREE.Vector3(track[o + 4], track[o + 5], track[o + 6]).normalize(),
      fwd: new THREE.Vector3(),
      up: new THREE.Vector3(),
      w: track[o + 7],
      kappa: track[o + 8],
    });
  }
  for (let i = 0; i < N; i++) {
    const prev = list[(i - 1 + N) % N];
    const next = list[(i + 1) % N];
    list[i].fwd.subVectors(next.pos, prev.pos).normalize();
    list[i].up.crossVectors(list[i].fwd, list[i].left).normalize();
  }
  return list;
}

function buildRibbonMesh(
  stations: TrackStation[],
  getRange: (st: TrackStation, i: number) => [number, number, number],
  uvScaleV: number,
  material: THREE.Material,
  colorFn?: (st: TrackStation, i: number) => THREE.Color | null,
  brakeRubberFn?: (st: TrackStation, i: number) => number
): THREE.Mesh {
  const N = stations.length;
  const positions = new Float32Array((N + 1) * 2 * 3);
  const normals = new Float32Array((N + 1) * 2 * 3);
  const uvs = new Float32Array((N + 1) * 2 * 2);
  const colors = colorFn ? new Float32Array((N + 1) * 2 * 3) : null;
  const brakeAttr = brakeRubberFn ? new Float32Array((N + 1) * 2) : null;
  const indices: number[] = [];

  const tmp = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const st = stations[i % N];
    const [offL, offR, lift] = getRange(st, i);
    const vCoord = (i * 4.0) / uvScaleV;

    tmp.copy(st.pos).addScaledVector(st.left, offL).addScaledVector(st.up, lift);
    const idx0 = i * 2;
    positions[idx0 * 3] = tmp.x;
    positions[idx0 * 3 + 1] = tmp.y;
    positions[idx0 * 3 + 2] = tmp.z;
    normals[idx0 * 3] = st.up.x;
    normals[idx0 * 3 + 1] = st.up.y;
    normals[idx0 * 3 + 2] = st.up.z;
    uvs[idx0 * 2] = 0;
    uvs[idx0 * 2 + 1] = vCoord;

    tmp.copy(st.pos).addScaledVector(st.left, offR).addScaledVector(st.up, lift);
    const idx1 = i * 2 + 1;
    positions[idx1 * 3] = tmp.x;
    positions[idx1 * 3 + 1] = tmp.y;
    positions[idx1 * 3 + 2] = tmp.z;
    normals[idx1 * 3] = st.up.x;
    normals[idx1 * 3 + 1] = st.up.y;
    normals[idx1 * 3 + 2] = st.up.z;
    uvs[idx1 * 2] = 1;
    uvs[idx1 * 2 + 1] = vCoord;

    if (colors && colorFn) {
      const c = colorFn(st, i) ?? new THREE.Color("#ffffff");
      colors[idx0 * 3] = c.r;
      colors[idx0 * 3 + 1] = c.g;
      colors[idx0 * 3 + 2] = c.b;
      colors[idx1 * 3] = c.r;
      colors[idx1 * 3 + 1] = c.g;
      colors[idx1 * 3 + 2] = c.b;
    }

    if (brakeAttr && brakeRubberFn) {
      const br = brakeRubberFn(st, i);
      brakeAttr[idx0] = br;
      brakeAttr[idx1] = br;
    }

    if (i < N) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = (i + 1) * 2;
      const d = (i + 1) * 2 + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  if (colors) geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  if (brakeAttr) geo.setAttribute("aBrakeRubber", new THREE.BufferAttribute(brakeAttr, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  return mesh;
}

interface SharedAtmoUniforms {
  uTime: { value: number };
  uRipple: { value: number };
  uWetness: { value: number };
  uDryLine: { value: number };
  uHeightFogColor: { value: THREE.Color };
  uHeightFogStrength: { value: number };
}

/** Deterministic CPU mirror of the GLSL world-space wet puddle noise for physical aquaplaning! */
function jsWetHash(ix: number, iy: number): number {
  let px = ((ix * 123.34) % 1 + 1) % 1;
  let py = ((iy * 456.21) % 1 + 1) % 1;
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  const v = px * py;
  return v - Math.floor(v);
}

function jsWetNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = jsWetHash(ix, iy);
  const b = jsWetHash(ix + 1, iy);
  const c = jsWetHash(ix, iy + 1);
  const d = jsWetHash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function jsWetFbm(x: number, y: number): number {
  let v = 0;
  let a = 0.5;
  let px = x;
  let py = y;
  for (let i = 0; i < 4; i++) {
    v += a * jsWetNoise(px, py);
    px *= 2.07;
    py *= 2.07;
    a *= 0.5;
  }
  return v;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Inject Blender surfaces.py wet-asphalt puddles, dynamic uWetness/uDryLine racing groove,
 * corner braking rubber skid grooves, animated raindrop capillary ripples, AND altitude Height Fog!
 */
function enhanceWetAsphaltMaterial(mat: THREE.MeshPhysicalMaterial, uniformsRef: SharedAtmoUniforms) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetTime = uniformsRef.uTime;
    shader.uniforms.uRippleStrength = uniformsRef.uRipple;
    shader.uniforms.uWetness = uniformsRef.uWetness;
    shader.uniforms.uDryLine = uniformsRef.uDryLine;
    shader.uniforms.uHeightFogColor = uniformsRef.uHeightFogColor;
    shader.uniforms.uHeightFogStrength = uniformsRef.uHeightFogStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float aBrakeRubber;
        varying vec3 vWetWorldPos;
        varying vec2 vWetRoadUv;
        varying float vBrakeRubber;`
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
        vWetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWetRoadUv = uv;
        vBrakeRubber = aBrakeRubber;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uWetTime;
        uniform float uRippleStrength;
        uniform float uWetness;
        uniform float uDryLine;
        uniform vec3 uHeightFogColor;
        uniform float uHeightFogStrength;
        varying vec3 vWetWorldPos;
        varying vec2 vWetRoadUv;
        varying float vBrakeRubber;

        float wetHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float wetNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = wetHash(i);
          float b = wetHash(i + vec2(1.0, 0.0));
          float c = wetHash(i + vec2(0.0, 1.0));
          float d = wetHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float wetFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * wetNoise(p);
            p *= 2.07;
            a *= 0.5;
          }
          return v;
        }`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float wMacro = wetFbm(vWetWorldPos.xz * 0.042);
        float wFlow = wetNoise(vec2(vWetRoadUv.x * 5.2, vWetRoadUv.y * 0.38));
        float wGrooveD = (vWetRoadUv.x - 0.5) * 3.1;
        float wCenterGroove = exp(-(wGrooveD * wGrooveD));
        float wLocalWet = clamp(uWetness * (1.0 - uDryLine * wCenterGroove * 0.72), 0.0, 1.0);
        float wPool = smoothstep(0.36, 0.66, wMacro * 0.64 + wFlow * 0.36) * wLocalWet;

        // Twin darkened tyre rubber tracks along the racing lane (multiply instead of pow(neg, 2) to prevent ANGLE NaN!)
        float lt1 = (vWetRoadUv.x - 0.34) * 5.4;
        float lt2 = (vWetRoadUv.x - 0.66) * 5.4;
        float laneTrack = exp(-(lt1 * lt1)) + exp(-(lt2 * lt2));
        float rubberDark = clamp(laneTrack, 0.0, 1.0);

        // Heavy corner braking-zone twin lock-up skid stripes (authentic carbon-rubber buildup!)
        float bg1 = (vWetRoadUv.x - 0.28) * 14.0;
        float bg2 = (vWetRoadUv.x - 0.44) * 14.0;
        float bg3 = (vWetRoadUv.x - 0.58) * 12.0;
        float brakeGrooves =
          exp(-(bg1 * bg1)) +
          exp(-(bg2 * bg2)) +
          exp(-(bg3 * bg3)) * 0.7;
        float brakeStreakNoise = 0.72 + 0.28 * wetNoise(vec2(vWetRoadUv.x * 28.0, vWetRoadUv.y * 0.85));
        float brakeDark = clamp(brakeGrooves * vBrakeRubber * brakeStreakNoise, 0.0, 1.0);

        // Wet standing water + rubber buildup darken porous European asphalt
        diffuseColor.rgb *= mix(1.0, 0.52, wPool);
        diffuseColor.rgb *= mix(1.0, 0.76, wLocalWet * 0.55);
        diffuseColor.rgb *= mix(1.0, 0.70, rubberDark * 0.75);
        diffuseColor.rgb *= mix(1.0, 0.42, brakeDark * 0.85);`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        // Animated capillary raindrop ripple shimmer inside standing puddles (reuses wLocalWet & wPool from color_fragment)
        vec2 ripCell = floor(vWetWorldPos.xz * 1.45);
        vec2 ripLocal = fract(vWetWorldPos.xz * 1.45) - 0.5;
        float ripPhase = fract(uWetTime * 1.35 + wetHash(ripCell));
        float ripRing = exp(-abs(length(ripLocal) - ripPhase * 0.45) * 38.0) * (1.0 - ripPhase);
        float rippleMod = ripRing * wPool * uRippleStrength * 0.14;

        // Braking rubber patches also polish slightly slick when wet
        float rubberSlick = vBrakeRubber * 0.14 * wLocalWet;
        float baseWetRough = mix(roughnessFactor, roughnessFactor * 0.84, wLocalWet);
        roughnessFactor = clamp(mix(baseWetRough, 0.045, wPool) - rubberSlick + rippleMod, 0.035, 0.92);`
      )
      .replace(
        "#include <fog_fragment>",
        `#include <fog_fragment>
        #ifdef USE_FOG
          float hfRoadDist = smoothstep(70.0, 480.0, vFogDepth);
          float hfRoadElev = exp(-max(0.0, vWetWorldPos.y + 4.0) * 0.025);
          float hfRoad = clamp(hfRoadDist * hfRoadElev * uHeightFogStrength * 0.42, 0.0, 0.55);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHeightFogColor, hfRoad);
        #endif`
      );
  };
  mat.customProgramCacheKey = () => "orne_wet_asphalt_v7";
}

/** Inject moist European valley altitude Height Fog into moorland terrain & distant spruce forest! */
function injectHeightFog(mat: THREE.MeshStandardMaterial, uniformsRef: SharedAtmoUniforms, key: string) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeightFogColor = uniformsRef.uHeightFogColor;
    shader.uniforms.uHeightFogStrength = uniformsRef.uHeightFogStrength;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vHfWorldPos;`
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
        vHfWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform vec3 uHeightFogColor;
        uniform float uHeightFogStrength;
        varying vec3 vHfWorldPos;`
      )
      .replace(
        "#include <fog_fragment>",
        `#include <fog_fragment>
        #ifdef USE_FOG
          float hfDist = smoothstep(55.0, 440.0, vFogDepth);
          float hfLowValley = exp(-max(0.0, vHfWorldPos.y + 10.0) * 0.024);
          float hfHorizon = smoothstep(180.0, 780.0, vFogDepth) * 0.45;
          float hfAmt = clamp((hfDist * hfLowValley * 0.62 + hfHorizon) * uHeightFogStrength, 0.0, 0.88);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHeightFogColor, hfAmt);
        #endif`
      );
  };
  mat.customProgramCacheKey = () => key;
}

/**
 * Custom Fresnel + World-Space Puddle-Masked Real-Time Planar Reflector Shader
 * for the wet Pit Straight! Reflects real moving cars, red FIA rain lights, glowing pit garages,
 * overhead gantries & the Race Control tower ONLY in standing water & grazing angles with 3-tap vertical blur.
 */
function createWetPuddleReflectorShader(uniformsRef: SharedAtmoUniforms) {
  return {
    name: "WetPuddleReflectorShader",
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uWetTime: uniformsRef.uTime,
      uRippleStrength: uniformsRef.uRipple,
      uWetness: uniformsRef.uWetness,
    },
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vProjUv;
      varying vec3 vWorldPos;
      varying vec2 vPlaneUv;
      void main() {
        vPlaneUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vProjUv = textureMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform sampler2D tDiffuse;
      uniform float uWetTime;
      uniform float uRippleStrength;
      uniform float uWetness;
      varying vec4 vProjUv;
      varying vec3 vWorldPos;
      varying vec2 vPlaneUv;

      float wHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float wNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
          mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float wFbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * wNoise(p);
          p *= 2.08;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // Soft edge feathering so the pit-straight wet reflector blends seamlessly into Turn 1 & Turn 10
        float fadeX = smoothstep(0.0, 0.08, vPlaneUv.x) * smoothstep(1.0, 0.92, vPlaneUv.x);
        float fadeY = smoothstep(0.0, 0.14, vPlaneUv.y) * smoothstep(1.0, 0.86, vPlaneUv.y);
        float edgeFade = fadeX * fadeY;
        if (edgeFade < 0.005) discard;

        // World-space puddle mask + subtle animated raindrop distortion
        float macro = wFbm(vWorldPos.xz * 0.042);
        float puddle = smoothstep(0.32, 0.68, macro);
        float fineRipple = (wNoise(vWorldPos.xz * 3.8 + vec2(uWetTime * 1.4, -uWetTime * 1.1)) - 0.5) * 0.0038 * uRippleStrength;

        vec2 uvProj = vProjUv.xy / max(0.0001, vProjUv.w);
        uvProj += vec2(fineRipple * 0.6, fineRipple * 1.4);

        // Anisotropic vertical wet-asphalt streak blur (signature rain-tarmac look!)
        vec3 s0 = texture2D(tDiffuse, uvProj).rgb;
        vec3 s1 = texture2D(tDiffuse, uvProj + vec2(0.0, 0.0045)).rgb;
        vec3 s2 = texture2D(tDiffuse, uvProj - vec2(0.0, 0.0045)).rgb;
        vec3 refl = (s0 * 0.46 + s1 * 0.27 + s2 * 0.27) * color;

        // Physical Fresnel grazing angle weight (wet tarmac gleams sharply at low camera angles!)
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(dot(vec3(0.0, 1.0, 0.0), V), 0.0, 1.0);
        float fresnel = 0.06 + 0.94 * pow(max(0.0001, 1.0 - ndotv), 2.8);

        float alpha = clamp((0.14 + puddle * 0.56) * fresnel * edgeFade * 0.82 * clamp(uWetness * 1.15, 0.0, 1.0), 0.0, 0.62);
        gl_FragColor = vec4(refl, alpha);
      }
    `,
  };
}

/**
 * High-resolution (512x1024) photographic European Silver Fir / Norway Spruce
 * foliage alpha-cutout card with thousands of layered pine needle clusters.
 */
function makePhotographicSpruceTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);

  let seed = 3197;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const trunkGrad = ctx.createLinearGradient(w * 0.46, 0, w * 0.54, 0);
  trunkGrad.addColorStop(0, "#1c1712");
  trunkGrad.addColorStop(0.5, "#362b21");
  trunkGrad.addColorStop(1, "#18130f");
  ctx.fillStyle = trunkGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.465, h);
  ctx.lineTo(w * 0.492, h * 0.12);
  ctx.lineTo(w * 0.508, h * 0.12);
  ctx.lineTo(w * 0.535, h);
  ctx.closePath();
  ctx.fill();

  const tiers = 54;
  for (let t = 0; t < tiers; t++) {
    const frac = t / (tiers - 1);
    const yBase = h * (0.91 - frac * 0.86);
    const maxSpan = w * (0.45 * Math.pow(1 - frac, 0.78) + 0.03) * (0.82 + rnd() * 0.34);

    const fronds = Math.round(7 + (1 - frac) * 9);
    for (let f = 0; f < fronds; f++) {
      const side = f % 2 === 0 ? 1 : -1;
      const reach = (0.25 + rnd() * 0.78) * maxSpan;
      const droop = (12 + (1 - frac) * 34) * (0.5 + rnd() * 0.7);
      const xStart = w * 0.5 + (rnd() - 0.5) * 14;
      const yStart = yBase + (rnd() - 0.5) * 14;
      const xEnd = xStart + side * reach;
      const yEnd = yStart + droop;

      const clusters = Math.max(4, Math.round(reach / 14));
      for (let k = 0; k <= clusters; k++) {
        const u = k / clusters;
        const cx = xStart + (xEnd - xStart) * u + (rnd() - 0.5) * 8;
        const cy = yStart + (yEnd - yStart) * u * u + (rnd() - 0.5) * 7;

        const outerBright = 0.32 + u * 0.55 + frac * 0.22;
        const r = Math.round(18 + outerBright * 26 + rnd() * 8);
        const g = Math.round(32 + outerBright * 44 + rnd() * 10);
        const b = Math.round(24 + outerBright * 32 + rnd() * 8);
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.96)`;
        ctx.lineWidth = 2.1 + (1 - u) * 1.4;

        const needles = 7;
        for (let n = 0; n < needles; n++) {
          const ang = (side > 0 ? 0.15 : Math.PI - 0.15) + (rnd() - 0.5) * 1.9;
          const len = 10 + rnd() * 14 * (1 - frac * 0.35);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len + 3);
          ctx.stroke();
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCrossedSpruceCardGeo(): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  const width = 9.2;
  const height = 18.4;
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(width, height, 1, 1);
    p.translate(0, height * 0.5, 0);
    p.rotateY((i * Math.PI) / 3);
    const pos = p.getAttribute("position");
    const nor = p.getAttribute("normal");
    const v = new THREE.Vector3();
    for (let k = 0; k < pos.count; k++) {
      v.set(pos.getX(k), (pos.getY(k) - height * 0.35) * 0.65, pos.getZ(k)).normalize();
      nor.setXYZ(k, v.x, Math.max(0.35, v.y), v.z);
    }
    planes.push(p);
  }
  const merged = mergeGeometries(planes, false);
  planes.forEach((p) => p.dispose());
  return merged ?? new THREE.PlaneGeometry(width, height);
}

function makeCatchFenceTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 256);

  ctx.strokeStyle = "rgba(155, 166, 176, 0.42)";
  ctx.lineWidth = 1.2;
  for (let x = 0; x < 256; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  for (let y = 0; y < 256; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(210, 218, 226, 0.72)";
  ctx.lineWidth = 3.2;
  for (const cy of [36, 108, 180, 236]) {
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(256, cy);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Paint authentic European rain weathering, vertical grime drips, panel joints & bottom road-spray dirt onto signage! */
function applyRainWeathering(ctx: CanvasRenderingContext2D, w: number, h: number, seedInit = 771) {
  let s = seedInit;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  // Damp overcast desaturation wash
  ctx.fillStyle = "rgba(38, 48, 58, 0.16)";
  ctx.fillRect(0, 0, w, h);

  // Vertical rain-runoff streaks from top rail
  for (let i = 0; i < 64; i++) {
    const rx = rnd() * w;
    const len = h * (0.28 + rnd() * 0.68);
    const alpha = 0.04 + rnd() * 0.09;
    const grad = ctx.createLinearGradient(rx, 0, rx, len);
    grad.addColorStop(0, `rgba(12, 16, 20, ${alpha})`);
    grad.addColorStop(1, "rgba(12, 16, 20, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(rx, 0, 1.5 + rnd() * 3.5, len);
  }

  // Bottom tarmac tyre-spray grime & mud splatter gradient
  const mudGrad = ctx.createLinearGradient(0, h * 0.56, 0, h);
  mudGrad.addColorStop(0, "rgba(14, 17, 20, 0)");
  mudGrad.addColorStop(0.65, "rgba(16, 19, 22, 0.32)");
  mudGrad.addColorStop(1, "rgba(10, 13, 16, 0.68)");
  ctx.fillStyle = mudGrad;
  ctx.fillRect(0, h * 0.56, w, h * 0.44);

  // Subtle fine spray speckles near bottom
  for (let i = 0; i < 180; i++) {
    const px = rnd() * w;
    const py = h * (0.62 + rnd() * 0.38);
    ctx.fillStyle = `rgba(22, 24, 26, ${0.18 + rnd() * 0.32})`;
    ctx.fillRect(px, py, 1.5 + rnd() * 2.5, 1.5 + rnd() * 2.0);
  }

  // Metal panel seam lines
  ctx.fillStyle = "rgba(8, 10, 14, 0.38)";
  for (let sx = w / 4; sx < w; sx += w / 4) {
    ctx.fillRect(sx - 1, 0, 2, h);
  }
}

/** Weathered European motorsport Armco guardrail sponsor boards (damp, rain-streaked, mud-splattered!). */
function makeBarrierSponsorTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const items = [
    { txt: "ORNE", bg: "#17232c", fg: "#d9e0e6", bar: "#0ec7b2" },
    { txt: "VECTOR", bg: "#7d1812", fg: "#e7e1d8", bar: "#d99d26" },
    { txt: "HELIX", bg: "#b88a12", fg: "#141920", bar: "#141920" },
    { txt: "AERIS", bg: "#102d34", fg: "#16c7b2", bar: "#16c7b2" },
  ];
  const segW = c.width / items.length;
  items.forEach((it, idx) => {
    const x = idx * segW;
    ctx.fillStyle = it.bg;
    ctx.fillRect(x, 0, segW, 128);
    ctx.fillStyle = it.bar;
    ctx.fillRect(x, 0, segW, 11);
    ctx.fillStyle = it.fg;
    ctx.font = "italic 900 50px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(it.txt, x + segW * 0.5, 68);
  });
  applyRainWeathering(ctx, c.width, c.height, 913);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function buildTerrain(
  data: LoadedRaceData,
  stations: TrackStation[],
  grassTex: THREE.Texture,
  grassNor: THREE.Texture,
  atmoUniforms: SharedAtmoUniforms
): THREE.Mesh {
  const { nx, ny, xs, ys } = data.meta.hills;
  const hills = data.hills;
  const positions = new Float32Array(nx * ny * 3);
  const colors = new Float32Array(nx * ny * 3);
  const uvs = new Float32Array(nx * ny * 2);
  const indices: number[] = [];

  const trackSamples = stations.filter((_, idx) => idx % 2 === 0);

  const cDeepMoss = new THREE.Color("#18291d");
  const cMeadow = new THREE.Color("#293b25");
  const cHeath = new THREE.Color("#454b32");
  const cShale = new THREE.Color("#565a49");
  const tmpCol = new THREE.Color();

  for (let iy = 0; iy < ny; iy++) {
    const by = ys[iy];
    for (let ix = 0; ix < nx; ix++) {
      const bx = xs[ix];
      let bz = hills[iy * nx + ix] - 0.35;
      const tx = bx;
      const tz = -by;

      let minDistSq = 1e9;
      let nearestY = bz;
      for (let k = 0; k < trackSamples.length; k++) {
        const dx = tx - trackSamples[k].pos.x;
        const dz = tz - trackSamples[k].pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDistSq) {
          minDistSq = d2;
          nearestY = trackSamples[k].pos.y;
        }
      }
      if (minDistSq < 1521) {
        const dist = Math.sqrt(minDistSq);
        const blend = Math.max(0, Math.min(1, (39 - dist) / 16));
        const safeY = nearestY - 0.95;
        bz = bz * (1 - blend) + Math.min(bz, safeY) * blend;
      }

      const vi = iy * nx + ix;
      positions[vi * 3] = tx;
      positions[vi * 3 + 1] = bz;
      positions[vi * 3 + 2] = tz;
      uvs[vi * 2] = bx * 0.04;
      uvs[vi * 2 + 1] = by * 0.04;

      const n1 = Math.sin(bx * 0.011 + by * 0.008) * 0.5 + 0.5;
      const n2 = Math.cos(bx * 0.027 - by * 0.021) * 0.5 + 0.5;
      const elevFrac = Math.max(0, Math.min(1, (bz + 12) / 95));
      const patch = n1 * 0.5 + n2 * 0.28 + elevFrac * 0.42;
      if (patch < 0.38) tmpCol.lerpColors(cDeepMoss, cMeadow, patch / 0.38);
      else if (patch < 0.72) tmpCol.lerpColors(cMeadow, cHeath, (patch - 0.38) / 0.34);
      else tmpCol.lerpColors(cHeath, cShale, Math.min(1, (patch - 0.72) / 0.32));

      colors[vi * 3] = tmpCol.r;
      colors[vi * 3 + 1] = tmpCol.g;
      colors[vi * 3 + 2] = tmpCol.b;
    }
  }

  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iy * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: grassTex,
    normalMap: grassNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.92,
    metalness: 0.0,
  });
  injectHeightFog(mat, atmoUniforms, "orne_terrain_hf_v5");
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function makeGantryTexture(text: string, bg: string, fg: string, accent: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 160;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, c.width, 10);
  ctx.fillRect(0, c.height - 10, c.width, 10);
  ctx.fillStyle = fg;
  ctx.font = "italic 900 72px 'Space Grotesk', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`///  ${text}    ///    ${text}    ///    ${text}`, c.width / 2, c.height / 2 + 2);
  applyRainWeathering(ctx, c.width, c.height, 441 + text.length * 19);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeBrakeBoardTexture(meters: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#e2e6ea";
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = "#c91e14";
  ctx.fillRect(0, 0, 256, 16);
  ctx.fillStyle = "#12171d";
  ctx.font = "900 74px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(meters, 128, 74);
  applyRainWeathering(ctx, 256, 128, 118 + Number(meters));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStartLineTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const cells = 16;
  const cw = c.width / cells;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < cells; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#dde2e6" : "#12171e";
      ctx.fillRect(col * cw, row * 32, cw, 32);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRacingLineChevronTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 256);
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  for (const cy of [64, 192]) {
    ctx.beginPath();
    ctx.moveTo(64, cy - 42);
    ctx.lineTo(106, cy + 12);
    ctx.lineTo(86, cy + 12);
    ctx.lineTo(64, cy - 16);
    ctx.lineTo(42, cy + 12);
    ctx.lineTo(22, cy + 12);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function makeSpraySpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 58);
  grad.addColorStop(0, "rgba(210, 224, 238, 0.40)");
  grad.addColorStop(0.36, "rgba(170, 190, 208, 0.16)");
  grad.addColorStop(0.74, "rgba(142, 162, 182, 0.04)");
  grad.addColorStop(1, "rgba(140, 160, 180, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Upgrade semantic PBR materials exported by export_venue_glb.py to match Three.js physical wet storm lighting. */
function upgradeVenueMaterial(
  orig: THREE.Material,
  concreteDiff: THREE.Texture,
  concreteNor: THREE.Texture,
  sharedMatCache: Map<string, THREE.Material>,
  teamHex?: string,
  forceWhiteForInstanceColor = false
): THREE.Material {
  const cacheKey = `${orig.uuid}_${forceWhiteForInstanceColor ? "inst" : (teamHex ?? "")}`;
  const existing = sharedMatCache.get(cacheKey);
  if (existing) return existing;

  const src = orig as THREE.MeshStandardMaterial;
  const name = src.name || "";
  let next: THREE.Material;

  if (name === "mat_venue_glass" || name === "mat_venue_greyglass") {
    const isDark = name === "mat_venue_greyglass";
    next = new THREE.MeshStandardMaterial({
      name,
      color: new THREE.Color(isDark ? "#1a2630" : "#3a5666"),
      metalness: isDark ? 0.45 : 0.35,
      roughness: isDark ? 0.09 : 0.06,
      envMapIntensity: 1.65,
      transparent: !isDark,
      opacity: isDark ? 1.0 : 0.62,
    });
  } else {
    const clonedStd = src.clone();
    if (name === "mat_venue_concrete" || name === "mat_venue_concrete_light") {
      clonedStd.map = concreteDiff;
      clonedStd.normalMap = concreteNor;
      clonedStd.normalScale = new THREE.Vector2(0.75, 0.75);
      clonedStd.roughness = 0.78;
    } else if (name === "mat_venue_team" || name.startsWith("Team bay")) {
      if (forceWhiteForInstanceColor) {
        clonedStd.color.set("#ffffff");
        clonedStd.roughness = 0.34;
        clonedStd.metalness = 0.24;
      } else if (teamHex) {
        clonedStd.color.set(teamHex);
        clonedStd.roughness = 0.34;
        clonedStd.metalness = 0.24;
      }
    } else if (name === "mat_venue_flood") {
      clonedStd.emissive.set("#f0f7ff");
      clonedStd.emissiveIntensity = 5.4;
    } else if (name === "mat_venue_cool") {
      clonedStd.emissive.set("#dceeff");
      clonedStd.emissiveIntensity = 3.2;
    } else if (name === "mat_venue_warm") {
      clonedStd.emissive.set("#ffb05e");
      clonedStd.emissiveIntensity = 3.0;
    } else if (name === "mat_venue_led") {
      clonedStd.emissive.set("#b8e6ff");
      clonedStd.emissiveIntensity = 2.6;
    } else if (name === "mat_venue_redlight") {
      clonedStd.emissive.set("#ff1e0e");
      clonedStd.emissiveIntensity = 4.5;
    }
    clonedStd.envMapIntensity = 1.15;
    next = clonedStd;
  }

  sharedMatCache.set(cacheKey, next);
  return next;
}

function prepareVenueClone(
  template: THREE.Group,
  concreteDiff: THREE.Texture,
  concreteNor: THREE.Texture,
  sharedMatCache: Map<string, THREE.Material>,
  teamHex?: string
): THREE.Group {
  const clone = template.clone(true);
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((orig) =>
        upgradeVenueMaterial(orig, concreteDiff, concreteNor, sharedMatCache, teamHex, false)
      );
    } else if (mesh.material) {
      mesh.material = upgradeVenueMaterial(mesh.material, concreteDiff, concreteNor, sharedMatCache, teamHex, false);
    }
  });
  return clone;
}

export async function buildCircuitWorld(data: LoadedRaceData): Promise<CircuitWorldAssets> {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const venueMatCache = new Map<string, THREE.Material>();
  const reflectExcluded: THREE.Object3D[] = [];
  const registerReflectExcluded = (obj: THREE.Object3D) => {
    reflectExcluded.push(obj);
  };
  const freezeStatic = (obj: THREE.Object3D) => {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      o.matrixAutoUpdate = false;
    });
  };

  const texLoader = new THREE.TextureLoader();
  const [
    asphDiff,
    asphNor,
    asphRough,
    pitAsphDiff,
    grassDiff,
    grassNor,
    concreteDiff,
    concreteNor,
    gravelDiff,
    gravelNor,
    venueTemplates,
  ] = await Promise.all([
    texLoader.loadAsync("/textures/asphalt_diff.jpg"),
    texLoader.loadAsync("/textures/asphalt_nor.jpg"),
    texLoader.loadAsync("/textures/asphalt_rough.jpg"),
    texLoader.loadAsync("/textures/pit_asphalt_diff.jpg"),
    texLoader.loadAsync("/textures/grass_diff.jpg"),
    texLoader.loadAsync("/textures/grass_nor.jpg"),
    texLoader.loadAsync("/textures/concrete_diff.jpg"),
    texLoader.loadAsync("/textures/concrete_nor.jpg"),
    texLoader.loadAsync("/textures/gravel_diff.jpg"),
    texLoader.loadAsync("/textures/gravel_nor.jpg"),
    loadVenueTemplates(),
  ]);

  asphDiff.colorSpace = THREE.SRGBColorSpace;
  pitAsphDiff.colorSpace = THREE.SRGBColorSpace;
  grassDiff.colorSpace = THREE.SRGBColorSpace;
  concreteDiff.colorSpace = THREE.SRGBColorSpace;
  gravelDiff.colorSpace = THREE.SRGBColorSpace;

  for (const t of [
    asphDiff,
    asphNor,
    asphRough,
    pitAsphDiff,
    grassDiff,
    grassNor,
    concreteDiff,
    concreteNor,
    gravelDiff,
    gravelNor,
  ]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    disposables.push(t);
  }
  concreteDiff.repeat.set(0.35, 0.35);
  concreteNor.repeat.set(0.35, 0.35);

  const stations = parseTrackStations(data);
  const N = stations.length;
  const L = data.meta.length;

  const wrapSigned = (s: number) => {
    const v = ((s + L * 0.5) % L + L) % L;
    return v - L * 0.5;
  };
  const isPitStraight = (s: number) => {
    const w = wrapSigned(s);
    return w > -125 && w < 415;
  };

  const getAtStation = (sMeters: number) => {
    const norm = ((sMeters % L) + L) % L;
    const idx = Math.floor((norm / L) * N) % N;
    return stations[idx];
  };

  let trackDirection: "forward" | "reverse" = "forward";
  let racingLineWanted = false;

  const sampleTrackAt: CircuitWorldAssets["sampleTrackAt"] = (sMeters, out) => {
    const rawNorm = ((sMeters % L) + L) % L;
    const norm = trackDirection === "reverse" ? ((L - rawNorm) % L + L) % L : rawNorm;
    const f = (norm / L) * N;
    const i0 = Math.floor(f) % N;
    const i1 = (i0 + 1) % N;
    const t = f - Math.floor(f);
    const a = stations[i0];
    const b = stations[i1];
    out.pos.lerpVectors(a.pos, b.pos, t);
    out.fwd.lerpVectors(a.fwd, b.fwd, t).normalize();
    out.left.lerpVectors(a.left, b.left, t).normalize();
    out.w = a.w + (b.w - a.w) * t;
    out.kappa = a.kappa + (b.kappa - a.kappa) * t;
    if (trackDirection === "reverse") {
      out.fwd.negate();
      out.left.negate();
      out.kappa = -out.kappa;
    }
    out.up.crossVectors(out.fwd, out.left).normalize();
  };

  const atmoUniforms: SharedAtmoUniforms = {
    uTime: { value: 0 },
    uRipple: { value: 1.0 },
    uWetness: { value: 1.0 },
    uDryLine: { value: 0.0 },
    uHeightFogColor: { value: new THREE.Color("#4a5a69") },
    uHeightFogStrength: { value: 0.78 },
  };

  // Compute braking-zone rubber intensity for every track station (115m before each corner into apex!)
  const brakeRubberAt = (s: number) => {
    let peak = 0;
    for (const c of data.meta.corners) {
      let distBeforeApex = c.apex - s;
      if (distBeforeApex < -L * 0.5) distBeforeApex += L;
      if (distBeforeApex > L * 0.5) distBeforeApex -= L;
      if (distBeforeApex > -12 && distBeforeApex < 125) {
        const severity = Math.min(1, 95 / Math.max(42, c.radius));
        const rampIn = Math.min(1, (125 - distBeforeApex) / 36);
        const rampOut = Math.min(1, (distBeforeApex + 12) / 28);
        peak = Math.max(peak, rampIn * rampOut * severity);
      }
    }
    return peak;
  };

  // 1. GLSL Photorealistic Wet Asphalt with Puddles, Corner Braking Rubber, Rain Ripples & Height Fog!
  const roadMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#181e26"),
    map: asphDiff,
    normalMap: asphNor,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: asphRough,
    roughness: 0.56,
    metalness: 0.06,
    clearcoat: 0.84,
    clearcoatRoughness: 0.13,
    envMapIntensity: 1.1,
  });
  enhanceWetAsphaltMaterial(roadMat, atmoUniforms);
  const roadRibbon = buildRibbonMesh(stations, (st) => [st.w, -st.w, 0], 11, roadMat, undefined, (st) => brakeRubberAt(st.s));
  group.add(roadRibbon);
  freezeStatic(roadRibbon);

  // 1b. Real-Time Fresnel & Puddle-Masked Planar Wet Road Reflector along the 350m Pit Straight!
  const pitStart = getAtStation(-65);
  const pitEnd = getAtStation(295);
  const pitCenter = pitStart.pos.clone().lerp(pitEnd.pos, 0.5);
  const pitLen = pitStart.pos.distanceTo(pitEnd.pos);
  const pitFwd = pitEnd.pos.clone().sub(pitStart.pos).normalize();
  const pitUp = new THREE.Vector3(0, 1, 0);
  const pitLeft = new THREE.Vector3().crossVectors(pitUp, pitFwd).normalize();

  const wetReflectGeo = new THREE.PlaneGeometry(pitLen, pitStart.w * 2.02, 1, 1);
  const wetReflector = new Reflector(wetReflectGeo, {
    clipBias: 0.004,
    textureWidth: 256,
    textureHeight: 256,
    color: 0x9ab0c4,
    multisample: 0,
    shader: createWetPuddleReflectorShader(atmoUniforms),
  });
  let reflectionsWanted = true;
  const reflMat = wetReflector.material as THREE.ShaderMaterial;
  reflMat.transparent = true;
  reflMat.depthWrite = false;
  reflMat.polygonOffset = true;
  reflMat.polygonOffsetFactor = -1;
  // Reflector local +Z is its reflective normal; align local +X -> pitFwd, +Y -> pitLeft, +Z -> +Y (up)
  const reflBasis = new THREE.Matrix4().makeBasis(pitFwd, pitLeft, pitUp);
  wetReflector.position.copy(pitCenter).addScaledVector(pitUp, 0.018);
  wetReflector.quaternion.setFromRotationMatrix(reflBasis);
  wetReflector.renderOrder = 1;
  wetReflector.userData.noGtao = true;
  group.add(wetReflector);

  // 1c. Authentic Wet Pit-Lane Service Apron (+left side from track edge out to real Blender pit garages!)
  const pitApronGeo = new THREE.PlaneGeometry(460, 29, 1, 1);
  const pitApronMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#222a33"),
    map: pitAsphDiff,
    normalMap: asphNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.34,
    metalness: 0.06,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
  });
  pitAsphDiff.repeat.set(24, 4);
  const pitApron = new THREE.Mesh(pitApronGeo, pitApronMat);
  pitApron.rotation.x = -Math.PI / 2;
  const pitMidSt = getAtStation(135);
  pitApron.position
    .copy(pitMidSt.pos)
    .addScaledVector(pitMidSt.left, pitMidSt.w + 14.5)
    .addScaledVector(pitUp, -0.015);
  pitApron.rotation.y = Math.atan2(-pitMidSt.fwd.z, pitMidSt.fwd.x);
  pitApron.receiveShadow = true;
  group.add(pitApron);
  freezeStatic(pitApron);

  // Low FIA concrete Pit Wall separating live track from pit lane (y = +11.4m along pit straight)
  const pitWallGeo = new THREE.BoxGeometry(360, 1.02, 0.48);
  const pitWallConcreteMat = new THREE.MeshStandardMaterial({
    color: "#7a8289",
    map: concreteDiff,
    normalMap: concreteNor,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.78,
  });
  const pitWallMesh = new THREE.Mesh(pitWallGeo, pitWallConcreteMat);
  pitWallMesh.position
    .copy(pitMidSt.pos)
    .addScaledVector(pitMidSt.left, 11.4)
    .addScaledVector(pitUp, 0.51);
  pitWallMesh.rotation.y = Math.atan2(-pitMidSt.fwd.z, pitMidSt.fwd.x);
  pitWallMesh.receiveShadow = true;
  group.add(pitWallMesh);
  freezeStatic(pitWallMesh);

  // 1d. 3D Pit-Lane Entry Guide Strip & Glowing Player Pit Box (highlights when BOX is armed!)
  const pitGuideMat = new THREE.MeshBasicMaterial({
    color: "#11f2d7",
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const pitEntryGroup = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const sGuide = -108 + i * 10;
    const gst = getAtStation(sGuide);
    const latGuide = 7.8 + (i / 5) * 10.6;
    const marker = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.48), pitGuideMat);
    const mb = new THREE.Matrix4().makeBasis(gst.fwd, gst.up, gst.left.clone().negate());
    marker.position.copy(gst.pos).addScaledVector(gst.left, latGuide).addScaledVector(gst.up, 0.045);
    marker.quaternion.setFromRotationMatrix(mb);
    marker.rotateX(-Math.PI / 2);
    marker.rotateZ(0.18);
    marker.userData.noGtao = true;
    pitEntryGroup.add(marker);
  }
  group.add(pitEntryGroup);

  const pitEntryRevGroup = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const sGuideFwd = 372 - i * 10;
    const gst = getAtStation(sGuideFwd);
    const latGuide = 7.8 + (i / 5) * 10.6;
    const marker = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.48), pitGuideMat);
    const mb = new THREE.Matrix4().makeBasis(gst.fwd.clone().negate(), gst.up, gst.left);
    marker.position.copy(gst.pos).addScaledVector(gst.left, latGuide).addScaledVector(gst.up, 0.045);
    marker.quaternion.setFromRotationMatrix(mb);
    marker.rotateX(-Math.PI / 2);
    marker.rotateZ(-0.18);
    marker.userData.noGtao = true;
    pitEntryRevGroup.add(marker);
  }
  pitEntryRevGroup.visible = false;
  group.add(pitEntryRevGroup);

  const pitBoxSt = getAtStation(65);
  const pitBoxMat = new THREE.MeshBasicMaterial({
    color: "#ffba24",
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const pitBoxGroup = new THREE.Group();
  const pitBoxBasis = new THREE.Matrix4().makeBasis(pitBoxSt.fwd, pitBoxSt.up, pitBoxSt.left.clone().negate());
  pitBoxGroup.position.copy(pitBoxSt.pos).addScaledVector(pitBoxSt.left, 21.4).addScaledVector(pitUp, 0.05);
  pitBoxGroup.quaternion.setFromRotationMatrix(pitBoxBasis);
  for (const [bx, bz, bw, bd] of [
    [0, -1.55, 6.2, 0.22],
    [0, 1.55, 6.2, 0.22],
    [-3.1, 0, 0.22, 3.3],
    [3.1, 0, 0.22, 3.3],
  ]) {
    const seg = new THREE.Mesh(new THREE.PlaneGeometry(bw, bd), pitBoxMat);
    seg.rotation.x = -Math.PI / 2;
    seg.position.set(bx, 0, bz);
    seg.userData.noGtao = true;
    pitBoxGroup.add(seg);
  }
  const pitStopBar = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 3.1), new THREE.MeshBasicMaterial({
    color: "#11f2d7",
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  }));
  pitStopBar.rotation.x = -Math.PI / 2;
  pitStopBar.position.set(2.3, 0.005, 0);
  pitStopBar.userData.noGtao = true;
  pitBoxGroup.add(pitStopBar);
  pitBoxGroup.userData.noGtao = true;
  group.add(pitBoxGroup);

  let pitBoxHighlighted = false;

  // 2. White track-edge lines
  const edgeMat = new THREE.MeshStandardMaterial({ color: "#e5e8ec", roughness: 0.35 });
  const edgeL = buildRibbonMesh(stations, (st) => [st.w - 0.12, st.w - 0.38, 0.024], 20, edgeMat);
  const edgeR = buildRibbonMesh(stations, (st) => [-st.w + 0.38, -st.w + 0.12, 0.024], 20, edgeMat);
  group.add(edgeL, edgeR);
  freezeStatic(edgeL);
  freezeStatic(edgeR);

  // 3. Dynamic F1 Braking & Racing Line
  const lineTex = makeRacingLineChevronTexture();
  disposables.push(lineTex);
  const racingLineMat = new THREE.MeshBasicMaterial({
    map: lineTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const colGreen = new THREE.Color("#22d66b");
  const colAmber = new THREE.Color("#ffba24");
  const colBrake = new THREE.Color("#ff2418");

  const racingLineMesh = buildRibbonMesh(
    stations,
    (st, i) => {
      const look = stations[(i + 14) % N];
      const idealCenter = Math.max(
        -(st.w - 2.4),
        Math.min(
          st.w - 2.4,
          Math.sign(st.kappa) * Math.min(st.w * 0.42, Math.abs(st.kappa) * 260) -
            Math.sign(look.kappa) * Math.min(st.w * 0.25, Math.abs(look.kappa) * 140)
        )
      );
      return [idealCenter + 0.68, idealCenter - 0.68, 0.038];
    },
    10,
    racingLineMat,
    (_st, i) => {
      let maxFutureK = 0;
      for (let step = 4; step <= 26; step += 2) {
        maxFutureK = Math.max(maxFutureK, Math.abs(stations[(i + step) % N].kappa));
      }
      if (maxFutureK > 0.0085) return colBrake;
      if (maxFutureK > 0.0052) return colAmber;
      return colGreen;
    }
  );
  racingLineMesh.visible = false;
  racingLineMesh.userData.noGtao = true;
  group.add(racingLineMesh);

  // Reverse-direction racing line (built from reversed stations so chevrons & braking zones face reverse!)
  const revStations: TrackStation[] = [];
  for (let i = 0; i < N; i++) {
    const src = stations[(N - i) % N];
    revStations.push({
      s: (i / N) * L,
      pos: src.pos,
      fwd: src.fwd.clone().negate(),
      left: src.left.clone().negate(),
      up: src.up,
      w: src.w,
      kappa: -src.kappa,
    });
  }
  const racingLineRevMesh = buildRibbonMesh(
    revStations,
    (st, i) => {
      const look = revStations[(i + 14) % N];
      const idealCenter = Math.max(
        -(st.w - 2.4),
        Math.min(
          st.w - 2.4,
          Math.sign(st.kappa) * Math.min(st.w * 0.42, Math.abs(st.kappa) * 260) -
            Math.sign(look.kappa) * Math.min(st.w * 0.25, Math.abs(look.kappa) * 140)
        )
      );
      return [idealCenter + 0.68, idealCenter - 0.68, 0.038];
    },
    10,
    racingLineMat,
    (_st, i) => {
      let maxFutureK = 0;
      for (let step = 4; step <= 26; step += 2) {
        maxFutureK = Math.max(maxFutureK, Math.abs(revStations[(i + step) % N].kappa));
      }
      if (maxFutureK > 0.0085) return colBrake;
      if (maxFutureK > 0.0052) return colAmber;
      return colGreen;
    }
  );
  racingLineRevMesh.visible = false;
  racingLineRevMesh.userData.noGtao = true;
  group.add(racingLineRevMesh);

  // 4. Checkered Start/Finish Line + Staggered White FIA Starting Grid Boxes
  const startSt = getAtStation(0);
  const startTex = makeStartLineTexture();
  disposables.push(startTex);
  const startMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(startSt.w * 2 - 0.8, 2.2),
    new THREE.MeshStandardMaterial({ map: startTex, roughness: 0.4 })
  );
  const startBasis = new THREE.Matrix4().makeBasis(startSt.left.clone().negate(), startSt.fwd, startSt.up);
  startMesh.position.copy(startSt.pos).addScaledVector(startSt.up, 0.028);
  startMesh.quaternion.setFromRotationMatrix(startBasis);
  group.add(startMesh);
  freezeStatic(startMesh);

  const gridLineMat = new THREE.MeshBasicMaterial({ color: "#e8edf2", transparent: true, opacity: 0.72 });
  const gridYellowMat = new THREE.MeshBasicMaterial({ color: "#ffba24", transparent: true, opacity: 0.82 });
  const gridBarGeo = new THREE.PlaneGeometry(1, 1);
  const gridTickGeo = new THREE.PlaneGeometry(0.55, 0.14);
  const gridWhiteInst = new THREE.InstancedMesh(gridBarGeo, gridLineMat, 24);
  const gridYellowInst = new THREE.InstancedMesh(gridTickGeo, gridYellowMat, 8);
  const _gBoxMat = new THREE.Matrix4();
  const _gLocalMat = new THREE.Matrix4();
  const _gPos = new THREE.Vector3();
  const _gQuat = new THREE.Quaternion();
  const _gScale = new THREE.Vector3();
  const _idQuat = new THREE.Quaternion();
  let gwIdx = 0;
  for (let gSlot = 0; gSlot < 8; gSlot++) {
    const sPos = -4 - gSlot * 6;
    const latOff = gSlot % 2 === 0 ? 2.6 : -2.6;
    const gst = getAtStation(sPos);
    const gb = new THREE.Matrix4().makeBasis(gst.left.clone().negate(), gst.fwd, gst.up);
    _gPos.copy(gst.pos).addScaledVector(gst.left, latOff).addScaledVector(gst.up, 0.03);
    _gQuat.setFromRotationMatrix(gb);
    _gBoxMat.compose(_gPos, _gQuat, _gScale.set(1, 1, 1));

    // Front bar
    _gLocalMat.compose(new THREE.Vector3(0, 2.5, 0), _idQuat, new THREE.Vector3(2.5, 0.22, 1));
    gridWhiteInst.setMatrixAt(gwIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    // Left bar
    _gLocalMat.compose(new THREE.Vector3(-1.25, 1.6, 0), _idQuat, new THREE.Vector3(0.16, 1.8, 1));
    gridWhiteInst.setMatrixAt(gwIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    // Right bar
    _gLocalMat.compose(new THREE.Vector3(1.25, 1.6, 0), _idQuat, new THREE.Vector3(0.16, 1.8, 1));
    gridWhiteInst.setMatrixAt(gwIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    // Yellow tick
    _gLocalMat.compose(new THREE.Vector3(latOff > 0 ? -1.65 : 1.65, 1.75, 0), _idQuat, new THREE.Vector3(1, 1, 1));
    gridYellowInst.setMatrixAt(gSlot, _gBoxMat.clone().multiply(_gLocalMat));
  }
  gridWhiteInst.instanceMatrix.needsUpdate = true;
  gridYellowInst.instanceMatrix.needsUpdate = true;
  gridWhiteInst.computeBoundingSphere();
  gridYellowInst.computeBoundingSphere();
  group.add(gridWhiteInst, gridYellowInst);
  freezeStatic(gridWhiteInst);
  freezeStatic(gridYellowInst);

  // Reverse starting grid boxes (+4..+46m facing reverse toward start/finish line)
  const gridWhiteRevInst = new THREE.InstancedMesh(gridBarGeo, gridLineMat, 24);
  const gridYellowRevInst = new THREE.InstancedMesh(gridTickGeo, gridYellowMat, 8);
  let gwRevIdx = 0;
  for (let gSlot = 0; gSlot < 8; gSlot++) {
    const sPosFwd = 4 + gSlot * 6;
    const latOff = gSlot % 2 === 0 ? 2.6 : -2.6;
    const gst = getAtStation(sPosFwd);
    const revFwd = gst.fwd.clone().negate();
    const revLeft = gst.left.clone().negate();
    const gb = new THREE.Matrix4().makeBasis(revLeft.clone().negate(), revFwd, gst.up);
    _gPos.copy(gst.pos).addScaledVector(revLeft, latOff).addScaledVector(gst.up, 0.03);
    _gQuat.setFromRotationMatrix(gb);
    _gBoxMat.compose(_gPos, _gQuat, _gScale.set(1, 1, 1));

    _gLocalMat.compose(new THREE.Vector3(0, 2.5, 0), _idQuat, new THREE.Vector3(2.5, 0.22, 1));
    gridWhiteRevInst.setMatrixAt(gwRevIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    _gLocalMat.compose(new THREE.Vector3(-1.25, 1.6, 0), _idQuat, new THREE.Vector3(0.16, 1.8, 1));
    gridWhiteRevInst.setMatrixAt(gwRevIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    _gLocalMat.compose(new THREE.Vector3(1.25, 1.6, 0), _idQuat, new THREE.Vector3(0.16, 1.8, 1));
    gridWhiteRevInst.setMatrixAt(gwRevIdx++, _gBoxMat.clone().multiply(_gLocalMat));
    _gLocalMat.compose(new THREE.Vector3(latOff > 0 ? -1.65 : 1.65, 1.75, 0), _idQuat, new THREE.Vector3(1, 1, 1));
    gridYellowRevInst.setMatrixAt(gSlot, _gBoxMat.clone().multiply(_gLocalMat));
  }
  gridWhiteRevInst.instanceMatrix.needsUpdate = true;
  gridYellowRevInst.instanceMatrix.needsUpdate = true;
  gridWhiteRevInst.computeBoundingSphere();
  gridYellowRevInst.computeBoundingSphere();
  gridWhiteRevInst.visible = false;
  gridYellowRevInst.visible = false;
  group.add(gridWhiteRevInst, gridYellowRevInst);
  freezeStatic(gridWhiteRevInst);
  freezeStatic(gridYellowRevInst);

  // Holographic FIA Sector Challenge Finish Gate (pylons placed cleanly outside Armco barriers!)
  const sectorGateGroup = new THREE.Group();
  const sectorBeamMat = new THREE.MeshBasicMaterial({
    color: "#11f2d7",
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sectorStripMat = new THREE.MeshBasicMaterial({
    map: startTex,
    color: "#7ffef0",
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const sGateStrip = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 2.4), sectorStripMat);
  sGateStrip.rotation.x = -Math.PI / 2;
  sGateStrip.position.set(0, 0.055, 0);
  sectorGateGroup.add(sGateStrip);
  for (const sx of [-13.4, 13.4]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 6.4, 0.42), sectorBeamMat);
    pylon.position.set(sx, 3.2, 0);
    sectorGateGroup.add(pylon);
  }
  const topArch = new THREE.Mesh(new THREE.BoxGeometry(27.2, 0.65, 0.48), sectorBeamMat);
  topArch.position.set(0, 6.2, 0);
  sectorGateGroup.add(topArch);
  sectorGateGroup.traverse((o) => {
    o.userData.noGtao = true;
  });
  sectorGateGroup.visible = false;
  group.add(sectorGateGroup);

  // 5. FIA Red & White Corner Kerbs
  const kerbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34 });
  const redCol = new THREE.Color("#c22520");
  const whiteCol = new THREE.Color("#dddcd4");
  const greenRunoffCol = new THREE.Color("#0e5550");
  const isCornerZone = (s: number) => data.meta.corners.some((c) => s >= c.start - 18 && s <= c.end + 18);

  const kerbL = buildRibbonMesh(
    stations,
    (st) => [st.w + 1.05, st.w + 0.02, 0.03],
    10,
    kerbMat,
    (st, i) => (isCornerZone(st.s) ? (i % 2 === 0 ? redCol : whiteCol) : greenRunoffCol)
  );
  const kerbR = buildRibbonMesh(
    stations,
    (st) => [-st.w - 0.02, -st.w - 1.05, 0.03],
    10,
    kerbMat,
    (st, i) => (isCornerZone(st.s) ? (i % 2 === 0 ? redCol : whiteCol) : greenRunoffCol)
  );
  group.add(kerbL, kerbR);
  freezeStatic(kerbL);
  freezeStatic(kerbR);

  // 6. Outer Runoffs with Real Poly Haven Scanned River Gravel Texture
  const runoffMat = new THREE.MeshStandardMaterial({
    color: "#6b7379",
    map: gravelDiff,
    normalMap: gravelNor,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.78,
  });
  const runoffL = buildRibbonMesh(stations, (st) => [st.w + 5.8, st.w + 1.05, -0.025], 7, runoffMat);
  const runoffR = buildRibbonMesh(stations, (st) => [-st.w - 1.05, -st.w - 5.8, -0.025], 7, runoffMat);
  group.add(runoffL, runoffR);
  freezeStatic(runoffL);
  freezeStatic(runoffR);

  // 7. Weathered Armco Guardrail Barriers + Translucent Woven Steel Catch-Fence Mesh
  // (Automatically clears the Pit Straight left side so real Blender pit lane, pitwall stands & garages open cleanly!)
  const sponsorTex = makeBarrierSponsorTexture();
  const catchFenceTex = makeCatchFenceTexture();
  disposables.push(sponsorTex, catchFenceTex);
  const railMat = new THREE.MeshStandardMaterial({ map: sponsorTex, roughness: 0.44, metalness: 0.24 });
  const fenceMat = new THREE.MeshStandardMaterial({
    map: catchFenceTex,
    transparent: true,
    alphaTest: 0.12,
    side: THREE.DoubleSide,
    roughness: 0.45,
    metalness: 0.65,
    depthWrite: false,
  });

  const buildBarrierAndFence = (side: number) => {
    const wallPos = new Float32Array((N + 1) * 2 * 3);
    const wallUvs = new Float32Array((N + 1) * 2 * 2);
    const fencePos = new Float32Array((N + 1) * 2 * 3);
    const fenceUvs = new Float32Array((N + 1) * 2 * 2);
    const idx: number[] = [];
    const tmp = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      const st = stations[i % N];
      tmp.copy(st.pos).addScaledVector(st.left, side * (st.w + 5.7));
      const a = i * 2;
      const b = i * 2 + 1;
      wallPos[a * 3] = tmp.x;
      wallPos[a * 3 + 1] = tmp.y + 0.05;
      wallPos[a * 3 + 2] = tmp.z;
      wallPos[b * 3] = tmp.x;
      wallPos[b * 3 + 1] = tmp.y + 1.1;
      wallPos[b * 3 + 2] = tmp.z;

      fencePos[a * 3] = tmp.x;
      fencePos[a * 3 + 1] = tmp.y + 1.1;
      fencePos[a * 3 + 2] = tmp.z;
      fencePos[b * 3] = tmp.x;
      fencePos[b * 3 + 1] = tmp.y + 3.25;
      fencePos[b * 3 + 2] = tmp.z;

      const u = (side > 0 ? 1 : -1) * ((i * 4.0) / 36);
      wallUvs[a * 2] = u;
      wallUvs[a * 2 + 1] = 0;
      wallUvs[b * 2] = u;
      wallUvs[b * 2 + 1] = 1;

      const fu = (i * 4.0) / 3.5;
      fenceUvs[a * 2] = fu;
      fenceUvs[a * 2 + 1] = 0;
      fenceUvs[b * 2] = fu;
      fenceUvs[b * 2 + 1] = 1;

      if (i < N) {
        // Leave left side open along pit straight (handled by low FIA pit wall + Blender pit garages!)
        if (side > 0 && isPitStraight(st.s)) continue;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.BufferAttribute(wallPos, 3));
    wg.setAttribute("uv", new THREE.BufferAttribute(wallUvs, 2));
    wg.setIndex(idx);
    wg.computeVertexNormals();
    const wMesh = new THREE.Mesh(wg, railMat);
    wMesh.receiveShadow = true;

    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.BufferAttribute(fencePos, 3));
    fg.setAttribute("uv", new THREE.BufferAttribute(fenceUvs, 2));
    fg.setIndex(idx);
    fg.computeVertexNormals();
    const fMesh = new THREE.Mesh(fg, fenceMat);

    return [wMesh, fMesh] as const;
  };
  const [wL, fL] = buildBarrierAndFence(1);
  const [wR, fR] = buildBarrierAndFence(-1);
  fL.userData.noGtao = true;
  fR.userData.noGtao = true;
  group.add(wL, fL, wR, fR);
  freezeStatic(wL);
  freezeStatic(fL);
  freezeStatic(wR);
  freezeStatic(fR);

  // 8. Multi-Biome Moorland Val d'Orne Terrain with Altitude Height Fog
  const terrainMesh = buildTerrain(data, stations, grassDiff, grassNor, atmoUniforms);
  group.add(terrainMesh);
  freezeStatic(terrainMesh);

  // 9. Weathered Overhead Gantries + Physical 3D F1 5-Lights Start Gantry
  const gantrySpecs = [
    { s: 12, text: "ORNE", bg: "#17232c", fg: "#dce4ea", accent: "#0ec7b2", isStart: true },
    { s: 520, text: "VECTOR", bg: "#7d1812", fg: "#e7e1d8", accent: "#e85624", isStart: false },
    { s: 1120, text: "HELIX", bg: "#b88a12", fg: "#141920", accent: "#141920", isStart: false },
    { s: 1750, text: "AERIS", bg: "#102d34", fg: "#16c7b2", accent: "#0ec7b2", isStart: false },
    { s: 2420, text: "ORNE", bg: "#17232c", fg: "#dce4ea", accent: "#c92014", isStart: false },
    { s: 3250, text: "VECTOR", bg: "#7d1812", fg: "#e7e1d8", accent: "#d99d26", isStart: false },
  ];
  const steelMat = new THREE.MeshStandardMaterial({ color: "#252c34", metalness: 0.78, roughness: 0.34 });
  const galvMat = new THREE.MeshStandardMaterial({ color: "#8c96a0", metalness: 0.82, roughness: 0.32 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    emissive: new THREE.Color("#e8f4ff"),
    emissiveIntensity: 3.4,
  });

  const startLightMats: THREE.MeshStandardMaterial[] = [];

  for (const g of gantrySpecs) {
    const st = getAtStation(g.s);
    // Span wide enough that steel legs sit strictly OUTSIDE the Armco guardrail barriers (st.w + 5.7m) & behind pit wall!
    const leftLegZ = g.isStart ? -11.55 : -(st.w + 6.35);
    const rightLegZ = st.w + 6.35;
    const span = rightLegZ - leftLegZ;
    const midZ = (leftLegZ + rightLegZ) * 0.5;
    const gantry = new THREE.Group();
    gantry.position.copy(st.pos);
    const basis = new THREE.Matrix4().makeBasis(st.fwd, st.up, st.left.clone().negate());
    gantry.quaternion.setFromRotationMatrix(basis);

    const tex = makeGantryTexture(g.text, g.bg, g.fg, g.accent);
    disposables.push(tex);
    const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.14 });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.55, span), signMat);
    beam.position.set(0, 6.2, midZ);
    beam.castShadow = true;
    gantry.add(beam);

    const topTruss = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.45, span + 1.0), steelMat);
    topTruss.position.set(0, 7.15, midZ);
    gantry.add(topTruss);

    for (const zOff of [-st.w * 0.55, 0, st.w * 0.55]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.14, 1.4), lampMat);
      lamp.position.set(0, 5.38, zOff);
      gantry.add(lamp);
    }

    if (g.isStart) {
      const podHousingMat = new THREE.MeshStandardMaterial({ color: "#12161c", roughness: 0.45, metalness: 0.5 });
      for (let li = 0; li < 5; li++) {
        const zPos = (li - 2) * 1.35;
        const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.92, 0.52), podHousingMat);
        housing.position.set(-0.65, 4.95, zPos);
        gantry.add(housing);

        const bulbMat = new THREE.MeshStandardMaterial({
          color: "#2a1414",
          emissive: new THREE.Color("#ff180c"),
          emissiveIntensity: 0,
          roughness: 0.2,
        });
        startLightMats.push(bulbMat);
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.58, 0.36), bulbMat);
        bulb.position.set(-0.88, 4.95, zPos);
        gantry.add(bulb);

        // Mirrored reverse-side start light pod so Reverse Grid launches also see the physical 5 red lights!
        const revHousing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.92, 0.52), podHousingMat);
        revHousing.position.set(0.65, 4.95, zPos);
        gantry.add(revHousing);
        const revBulb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.58, 0.36), bulbMat);
        revBulb.position.set(0.88, 4.95, zPos);
        gantry.add(revBulb);
      }
    }

    for (const zLeg of [leftLegZ, rightLegZ]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.65, 7.4, 0.65), steelMat);
      leg.position.set(0, 3.7, zLeg);
      leg.castShadow = true;
      gantry.add(leg);
    }
    group.add(gantry);
    freezeStatic(gantry);
  }

  const setStartLights = (litCount: number, isGo: boolean) => {
    for (let i = 0; i < startLightMats.length; i++) {
      const m = startLightMats[i];
      if (isGo) {
        m.emissive.set("#22f078");
        m.emissiveIntensity = 5.5;
      } else if (i < litCount) {
        m.emissive.set("#ff160a");
        m.emissiveIntensity = 6.2;
      } else {
        m.emissiveIntensity = 0;
      }
    }
  };

  // Helper: build matrix for a Blender glTF asset (whose front is +Z after export_yup=True) facing the track!
  const makeTrackFacingMatrix = (
    st: TrackStation,
    side: 1 | -1,
    lateralOffsetAbs: number,
    verticalOffset = -0.18,
    alongOffset = 0
  ): THREE.Matrix4 => {
    const fwdH = new THREE.Vector3(st.fwd.x, 0, st.fwd.z).normalize();
    const leftH = new THREE.Vector3(st.left.x, 0, st.left.z).normalize();
    const xAxis = fwdH.clone().multiplyScalar(side);
    const yAxis = new THREE.Vector3(0, 1, 0);
    const zAxis = leftH.clone().multiplyScalar(-side); // +Z points directly toward track center!
    const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    const pos = st.pos
      .clone()
      .addScaledVector(leftH, side * lateralOffsetAbs)
      .addScaledVector(xAxis, alongOffset)
      .addScaledVector(yAxis, verticalOffset);
    return new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
  };

  // Helper: convert a multi-primitive venue GLB template into shared InstancedMeshes (22× fewer draw calls!)
  const createInstancedVenue = (
    template: THREE.Group,
    matrices: THREE.Matrix4[],
    teamColors: THREE.Color[] | null,
    computeFrustumBounds: boolean
  ): THREE.InstancedMesh[] => {
    if (matrices.length === 0) return [];
    template.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    template.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    const out: THREE.InstancedMesh[] = [];
    const _instMat = new THREE.Matrix4();
    for (const m of meshes) {
      const origMat = Array.isArray(m.material) ? m.material[0] : m.material;
      const matName = origMat?.name || "";
      const isTeamPrim = Boolean(teamColors && (matName === "mat_venue_team" || matName.startsWith("Team bay")));
      const mat = upgradeVenueMaterial(origMat, concreteDiff, concreteNor, venueMatCache, undefined, isTeamPrim);
      const im = new THREE.InstancedMesh(m.geometry, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) {
        _instMat.copy(matrices[i]).multiply(m.matrixWorld);
        im.setMatrixAt(i, _instMat);
        if (isTeamPrim && teamColors) im.setColorAt(i, teamColors[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = false;
      im.receiveShadow = true;
      if (computeFrustumBounds) {
        im.computeBoundingSphere();
        im.frustumCulled = true;
      } else {
        im.frustumCulled = false;
      }
      group.add(im);
      freezeStatic(im);
      out.push(im);
    }
    return out;
  };

  // 10. REAL BLENDER ARCHITECTURAL PIT BUILDING (22 Bays) + PIT-WALL TIMING STANDS (Instanced!)
  const marshalMatrices: THREE.Matrix4[] = [];
  const pushMarshalAt = (st: TrackStation, side: 1 | -1, lateralOffsetAbs: number, yOff: number, alongOffset: number, yawJitter = 0) => {
    const fwdH = new THREE.Vector3(st.fwd.x, 0, st.fwd.z).normalize();
    const leftH = new THREE.Vector3(st.left.x, 0, st.left.z).normalize();
    const xAxis = fwdH.clone().multiplyScalar(side);
    const yAxis = new THREE.Vector3(0, 1, 0);
    const zAxis = leftH.clone().multiplyScalar(-side);
    const pos = st.pos
      .clone()
      .addScaledVector(leftH, side * lateralOffsetAbs)
      .addScaledVector(xAxis, alongOffset)
      .addScaledVector(yAxis, yOff);
    const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    if (yawJitter !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(yAxis, yawJitter));
    const m = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
    marshalMatrices.push(m);
  };

  const garageMatrices: THREE.Matrix4[] = [];
  const garageColors: THREE.Color[] = [];
  const pitwallMatrices: THREE.Matrix4[] = [];
  const pitwallColors: THREE.Color[] = [];
  for (let k = 0; k < 22; k++) {
    const s = -63 + 12 * k;
    const st = getAtStation(s);
    const teamIdx = Math.floor(k / 3) % data.meta.teams.length;
    const teamCol = new THREE.Color(data.meta.teams[teamIdx].base);
    garageMatrices.push(makeTrackFacingMatrix(st, 1, 26.48, -0.05));
    garageColors.push(teamCol);

    pushMarshalAt(st, 1, 22.8, -0.02, -2.6, (k % 2 === 0 ? 1 : -1) * 0.14);
    pushMarshalAt(st, 1, 22.8, -0.02, 2.6, (k % 2 === 0 ? -1 : 1) * 0.12);

    if (k % 3 === 0) {
      pitwallMatrices.push(makeTrackFacingMatrix(st, 1, 12.93, -0.02));
      pitwallColors.push(teamCol);
    }
  }
  createInstancedVenue(venueTemplates.garage, garageMatrices, garageColors, true);
  createInstancedVenue(venueTemplates.pitwall, pitwallMatrices, pitwallColors, true);

  // 11. REAL BLENDER 5-STORY CYLINDRICAL GLASS RACE CONTROL TOWER + 35m ORNE TIMING PYLON
  const towerWorld = prepareVenueClone(venueTemplates.tower, concreteDiff, concreteNor, venueMatCache);
  group.add(towerWorld);
  freezeStatic(towerWorld);

  // 12. REAL BLENDER CANTILEVERED COVERED & OPEN GRANDSTANDS + INSTANCED CROWD & UMBRELLAS
  const standPlacements: [number, 1 | -1, number, number, boolean][] = [
    [73, -1, 21.4, 18, true],   // Main Pit Straight Covered Grandstand (18 × 12m = 216m!)
    [318, -1, 24.7, 9, true],   // Turn 1 Braking Covered Grandstand
    [674, -1, 40.0, 6, true],   // Turn 2/3 Complex Covered
    [1111, 1, 38.0, 5, false],  // Sector 1 Open Terrace
    [1505, -1, 36.0, 6, true],  // Mid-lap Covered Grandstand
    [2485, -1, 38.0, 6, true],  // Hairpin Complex Covered
    [2821, 1, 38.0, 5, true],   // Fast Sweep Covered
    [3277, -1, 40.0, 5, false], // Final Sector Open Terrace
  ];
  const coatPalette = [
    "#c63118",
    "#e7631d",
    "#17222c",
    "#e7e5e1",
    "#2b4a68",
    "#ecb720",
    "#38755e",
    "#19337a",
    "#59626a",
    "#0ec7b2",
    "#931820",
  ].map((h) => new THREE.Color(h));
  let crowdSeed = 8831;
  const cRand = () => {
    crowdSeed = (crowdSeed * 16807) % 2147483647;
    return (crowdSeed - 1) / 2147483646;
  };
  const seatedMatrices: THREE.Matrix4[] = [];
  const seatedColors: THREE.Color[] = [];
  const umbrellaMatrices: THREE.Matrix4[] = [];
  const umbrellaColors: THREE.Color[] = [];
  const _cYAxis = new THREE.Vector3(0, 1, 0);
  const _cLocal = new THREE.Vector3();
  const _cScale = new THREE.Vector3();
  const _cQuat = new THREE.Quaternion();
  const _cYawQ = new THREE.Quaternion();

  const standCoveredMatrices: THREE.Matrix4[] = [];
  const standOpenMatrices: THREE.Matrix4[] = [];

  for (const [d, side, offset, bays, covered] of standPlacements) {
    const st = getAtStation(d);
    const rows = covered ? 18 : 14;
    const fwdH = new THREE.Vector3(st.fwd.x, 0, st.fwd.z).normalize();
    const leftH = new THREE.Vector3(st.left.x, 0, st.left.z).normalize();
    const xAxis = fwdH.clone().multiplyScalar(side);
    const zAxis = leftH.clone().multiplyScalar(-side);
    const bayBasis = new THREE.Matrix4().makeBasis(xAxis, _cYAxis, zAxis);
    const bayQuat = new THREE.Quaternion().setFromRotationMatrix(bayBasis);

    for (let j = 0; j < bays; j++) {
      const along = (j - 0.5 * (bays - 1)) * 12;
      const mat4 = makeTrackFacingMatrix(st, side, offset, -0.19, along);
      if (covered) standCoveredMatrices.push(mat4);
      else standOpenMatrices.push(mat4);

      const bayOrigin = st.pos
        .clone()
        .addScaledVector(leftH, side * offset)
        .addScaledVector(xAxis, along)
        .addScaledVector(_cYAxis, -0.19);

      for (let l = 0; l < rows; l++) {
        for (let k = 0; k < 19; k++) {
          // Sample ~32-38% density (skip ~65%) for lively grandstands at tiny triangle cost
          if (cRand() > (covered ? 0.34 : 0.38)) continue;
          // Exclude concrete stair aisle around k=18
          if (k === 18) continue;
          const lx = -5.692 + k * 0.566;
          const ly = 2.23 + l * 0.433;
          const lz = -(1.8 + l * 0.768);
          _cLocal.copy(bayOrigin).addScaledVector(xAxis, lx).addScaledVector(_cYAxis, ly).addScaledVector(zAxis, lz);
          const sc = 0.92 + cRand() * 0.14;
          _cScale.set(sc, sc, sc);
          _cYawQ.setFromAxisAngle(_cYAxis, (cRand() - 0.5) * 0.36);
          _cQuat.copy(bayQuat).multiply(_cYawQ);
          seatedMatrices.push(new THREE.Matrix4().compose(_cLocal.clone(), _cQuat.clone(), _cScale.clone()));
          seatedColors.push(coatPalette[Math.floor(cRand() * coatPalette.length)]);

          if (!covered && cRand() < 0.34 && umbrellaMatrices.length < 220) {
            const uPos = _cLocal.clone().addScaledVector(_cYAxis, 1.38).addScaledVector(zAxis, -0.12);
            const uSc = 0.85 + cRand() * 0.28;
            const uQuat = new THREE.Quaternion().setFromAxisAngle(_cYAxis, cRand() * Math.PI * 2);
            umbrellaMatrices.push(new THREE.Matrix4().compose(uPos, uQuat, new THREE.Vector3(uSc, uSc, uSc)));
            umbrellaColors.push(coatPalette[Math.floor(cRand() * coatPalette.length)]);
          }
        }
      }
    }
  }

  createInstancedVenue(venueTemplates.standCovered, standCoveredMatrices, null, false);
  const openStandMeshes = createInstancedVenue(venueTemplates.standOpen, standOpenMatrices, null, false);

  // 13. REAL BLENDER 18m STEEL STADIUM FLOODLIGHT MASTS (Instanced!) + Night Storm Volumetric Beams & Light Pools
  const floodlightMatrices: THREE.Matrix4[] = [];
  const floodBeamMatrices: THREE.Matrix4[] = [];
  const floodPoolMatrices: THREE.Matrix4[] = [];
  const _beamLocal = new THREE.Matrix4();
  const _beamPos = new THREE.Vector3();
  const _beamQuat = new THREE.Quaternion();
  const _beamScale = new THREE.Vector3(1, 1, 1);
  const _poolQuat = new THREE.Quaternion();
  const _poolRotX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  for (let fi = 0; fi < 24; fi++) {
    const fs = (fi * L) / 24 + 35;
    const fst = getAtStation(fs);
    const side: 1 | -1 = fi % 2 === 0 ? -1 : 1;
    if (side === 1 && isPitStraight(fs)) continue;
    if (side === -1 && Math.abs(wrapSigned(fs) - 146) < 260) continue;
    const mastMat = makeTrackFacingMatrix(fst, side, fst.w + 15.8, -0.25);
    floodlightMatrices.push(mastMat);

    // Volumetric beam cone starting at mast top (y=17.4) aimed down & inward (+Z) onto track
    _beamPos.set(0, 8.9, 6.2);
    _beamQuat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.58);
    _beamLocal.compose(_beamPos, _beamQuat, _beamScale);
    floodBeamMatrices.push(new THREE.Matrix4().multiplyMatrices(mastMat, _beamLocal));

    // Track-level cool stadium glow pool on the wet asphalt beneath each floodlight mast
    const poolCenter = fst.pos
      .clone()
      .addScaledVector(fst.left, side * (fst.w * 0.25))
      .addScaledVector(fst.up, 0.038);
    const poolBasis = new THREE.Matrix4().makeBasis(fst.fwd, fst.up, fst.left.clone().negate());
    _poolQuat.setFromRotationMatrix(poolBasis).multiply(_poolRotX);
    floodPoolMatrices.push(new THREE.Matrix4().compose(poolCenter, _poolQuat, _beamScale));
  }
  const floodlightMeshes = createInstancedVenue(venueTemplates.floodlight, floodlightMatrices, null, false);

  // Soft vertical-gradient texture for volumetric stadium light beams (additive, zero shadow cost)
  const beamCanvas = document.createElement("canvas");
  beamCanvas.width = 64;
  beamCanvas.height = 128;
  const bCtx = beamCanvas.getContext("2d")!;
  const bGrad = bCtx.createLinearGradient(0, 0, 0, 128);
  bGrad.addColorStop(0.0, "rgba(215, 236, 255, 0.42)");
  bGrad.addColorStop(0.28, "rgba(185, 218, 255, 0.20)");
  bGrad.addColorStop(0.75, "rgba(145, 192, 245, 0.05)");
  bGrad.addColorStop(1.0, "rgba(120, 175, 235, 0.0)");
  bCtx.fillStyle = bGrad;
  bCtx.fillRect(0, 0, 64, 128);
  const beamTex = new THREE.CanvasTexture(beamCanvas);
  beamTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(beamTex);

  const poolCanvas = document.createElement("canvas");
  poolCanvas.width = 128;
  poolCanvas.height = 128;
  const pCtx = poolCanvas.getContext("2d")!;
  const pGrad = pCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  pGrad.addColorStop(0.0, "rgba(205, 228, 255, 0.34)");
  pGrad.addColorStop(0.45, "rgba(165, 204, 248, 0.14)");
  pGrad.addColorStop(1.0, "rgba(120, 165, 225, 0.0)");
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(poolCanvas);
  poolTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(poolTex);

  const floodBeamGeo = new THREE.ConeGeometry(8.2, 22.5, 14, 1, true);
  const floodBeamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const floodBeamInst = new THREE.InstancedMesh(floodBeamGeo, floodBeamMat, Math.max(1, floodBeamMatrices.length));
  for (let i = 0; i < floodBeamMatrices.length; i++) floodBeamInst.setMatrixAt(i, floodBeamMatrices[i]);
  floodBeamInst.count = floodBeamMatrices.length;
  floodBeamInst.instanceMatrix.needsUpdate = true;
  floodBeamInst.frustumCulled = false;
  floodBeamInst.visible = false;
  floodBeamInst.userData.noGtao = true;
  group.add(floodBeamInst);

  const floodPoolGeo = new THREE.PlaneGeometry(24, 19);
  const floodPoolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    toneMapped: false,
  });
  const floodPoolInst = new THREE.InstancedMesh(floodPoolGeo, floodPoolMat, Math.max(1, floodPoolMatrices.length));
  for (let i = 0; i < floodPoolMatrices.length; i++) floodPoolInst.setMatrixAt(i, floodPoolMatrices[i]);
  floodPoolInst.count = floodPoolMatrices.length;
  floodPoolInst.instanceMatrix.needsUpdate = true;
  floodPoolInst.frustumCulled = false;
  floodPoolInst.visible = false;
  floodPoolInst.userData.noGtao = true;
  group.add(floodPoolInst);

  // 14. REAL BLENDER FIA CORNER MARSHAL HUTS (Instanced!)
  const marshalHutMatrices: THREE.Matrix4[] = [];
  for (let ci = 0; ci < data.meta.corners.length; ci++) {
    const corner = data.meta.corners[ci];
    const side: 1 | -1 = corner.angle > 0 ? -1 : 1;
    const apexSt = getAtStation(corner.apex);
    if (!(side === 1 && isPitStraight(apexSt.s))) {
      marshalHutMatrices.push(makeTrackFacingMatrix(apexSt, side, apexSt.w + 8.6, -0.18));
      pushMarshalAt(apexSt, side, apexSt.w + 8.6, -0.18, -2.8, 0.22);
      pushMarshalAt(apexSt, side, apexSt.w + 8.6, -0.18, 2.8, -0.18);
    }
  }
  const marshalHutMeshes = createInstancedVenue(venueTemplates.marshal, marshalHutMatrices, null, false);

  // Build InstancedMesh crowd groups (multi-primitive GLB safe!)
  const collectMeshes = (rootObj: THREE.Object3D): THREE.Mesh[] => {
    const list: THREE.Mesh[] = [];
    rootObj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) list.push(o as THREE.Mesh);
    });
    return list;
  };
  const createInstancedFromNode = (
    node: THREE.Object3D | undefined,
    matrices: THREE.Matrix4[],
    colors: THREE.Color[] | null,
    doubleSide = false
  ): THREE.InstancedMesh[] => {
    if (!node || matrices.length === 0) return [];
    const meshes = collectMeshes(node);
    const out: THREE.InstancedMesh[] = [];
    for (const m of meshes) {
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material).clone();
      if (doubleSide) mat.side = THREE.DoubleSide;
      const im = new THREE.InstancedMesh(m.geometry, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) {
        im.setMatrixAt(i, matrices[i]);
        if (colors) im.setColorAt(i, colors[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      group.add(im);
      out.push(im);
    }
    return out;
  };

  const seatedStaticNode = venueTemplates.crowdSeated.getObjectByName("Crowd_Seated_Static") ?? venueTemplates.crowdSeated.children[0];
  const seatedTintNode = venueTemplates.crowdSeated.getObjectByName("Crowd_Seated_Tint") ?? venueTemplates.crowdSeated.children[1];
  const umbStaticNode = venueTemplates.crowdUmbrella.getObjectByName("Umbrella_Static") ?? venueTemplates.crowdUmbrella.children[0];
  const umbTintNode = venueTemplates.crowdUmbrella.getObjectByName("Umbrella_Tint") ?? venueTemplates.crowdUmbrella.children[1];

  const crowdScalableMeshes: { mesh: THREE.InstancedMesh; fullCount: number }[] = [];
  for (const im of [
    ...createInstancedFromNode(seatedStaticNode, seatedMatrices, null),
    ...createInstancedFromNode(seatedTintNode, seatedMatrices, seatedColors),
    ...createInstancedFromNode(umbStaticNode, umbrellaMatrices, null),
    ...createInstancedFromNode(umbTintNode, umbrellaMatrices, umbrellaColors, true),
  ]) {
    crowdScalableMeshes.push({ mesh: im, fullCount: im.count });
  }
  const marshalCrowdMeshes = createInstancedFromNode(venueTemplates.crowdMarshal, marshalMatrices, null);

  // 15. Weathered Braking Distance Boards + FIA Corner Marshal LED Panels + Impact Blocks (Instanced!)
  const boardTexMap: Record<number, THREE.CanvasTexture> = {
    150: makeBrakeBoardTexture("150"),
    100: makeBrakeBoardTexture("100"),
    50: makeBrakeBoardTexture("50"),
  };
  Object.values(boardTexMap).forEach((t) => disposables.push(t));
  const boardGeo = new THREE.BoxGeometry(0.12, 0.95, 1.8);
  const panelGeo = new THREE.BoxGeometry(0.18, 1.1, 1.5);
  const blockGeo = new THREE.BoxGeometry(4.4, 1.05, 0.90);
  const marshalPanelMat = new THREE.MeshStandardMaterial({
    color: "#11161c",
    emissive: new THREE.Color("#14e870"),
    emissiveIntensity: 3.2,
  });
  const blockRedMat = new THREE.MeshStandardMaterial({ color: "#c2221a", roughness: 0.48 });
  const blockWhiteMat = new THREE.MeshStandardMaterial({ color: "#dce0e4", roughness: 0.48 });

  const boardMatrices: Record<number, THREE.Matrix4[]> = { 150: [], 100: [], 50: [] };
  const boardRevMatrices: Record<number, THREE.Matrix4[]> = { 150: [], 100: [], 50: [] };
  const panelMatrices: THREE.Matrix4[] = [];
  const redBlockMatrices: THREE.Matrix4[] = [];
  const whiteBlockMatrices: THREE.Matrix4[] = [];
  const _propQuat = new THREE.Quaternion();
  const _propScale = new THREE.Vector3(1, 1, 1);

  for (const corner of data.meta.corners) {
    const side = corner.angle > 0 ? -1 : 1;
    for (const distM of [150, 100, 50]) {
      // Mount 150/100/50m boards cleanly behind the Armco barrier (st.w + 6.45m, y = 1.65m) like real F1 circuits!
      const st = getAtStation(corner.start - distM);
      const pos = st.pos.clone().addScaledVector(st.left, side * (st.w + 6.45)).addScaledVector(st.up, 1.65);
      const basis = new THREE.Matrix4().makeBasis(st.fwd, st.up, st.left.clone().negate());
      _propQuat.setFromRotationMatrix(basis);
      boardMatrices[distM].push(new THREE.Matrix4().compose(pos, _propQuat, _propScale));

      // Reverse approach boards placed 150/100/50m past corner.end behind the barrier facing reverse oncoming traffic!
      const stRev = getAtStation(corner.end + distM);
      const posRev = stRev.pos.clone().addScaledVector(stRev.left, side * (stRev.w + 6.45)).addScaledVector(stRev.up, 1.65);
      const basisRev = new THREE.Matrix4().makeBasis(stRev.fwd.clone().negate(), stRev.up, stRev.left);
      _propQuat.setFromRotationMatrix(basisRev);
      boardRevMatrices[distM].push(new THREE.Matrix4().compose(posRev, _propQuat, _propScale));
    }

    const apexSt = getAtStation(corner.apex);
    const pPos = apexSt.pos.clone().addScaledVector(apexSt.left, side * (apexSt.w + 6.35)).addScaledVector(apexSt.up, 2.45);
    const apexBasis = new THREE.Matrix4().makeBasis(apexSt.fwd, apexSt.up, apexSt.left.clone().negate());
    _propQuat.setFromRotationMatrix(apexBasis);
    panelMatrices.push(new THREE.Matrix4().compose(pPos, _propQuat, _propScale));

    // FIA TechPro red/white impact blocks flush against inner face of Armco wall (inner face = st.w + 4.73m, solid collided!)
    for (let bi = -3; bi <= 3; bi++) {
      const bst = getAtStation(corner.apex + bi * 5.2);
      const bPos = bst.pos.clone().addScaledVector(bst.left, side * (bst.w + 5.18)).addScaledVector(bst.up, 0.55);
      const bb = new THREE.Matrix4().makeBasis(bst.fwd, bst.up, bst.left.clone().negate());
      _propQuat.setFromRotationMatrix(bb);
      const m4 = new THREE.Matrix4().compose(bPos, _propQuat, _propScale);
      if (Math.abs(bi) % 2 === 0) redBlockMatrices.push(m4);
      else whiteBlockMatrices.push(m4);
    }
  }

  const propInstancedMeshes: THREE.InstancedMesh[] = [];
  const boardsForwardMeshes: THREE.InstancedMesh[] = [];
  const boardsReverseMeshes: THREE.InstancedMesh[] = [];
  for (const distM of [150, 100, 50]) {
    const bMat = new THREE.MeshStandardMaterial({ map: boardTexMap[distM], roughness: 0.44 });
    const mats = boardMatrices[distM];
    if (mats.length > 0) {
      const im = new THREE.InstancedMesh(boardGeo, bMat, mats.length);
      for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      group.add(im);
      freezeStatic(im);
      propInstancedMeshes.push(im);
      boardsForwardMeshes.push(im);
    }
    const rMats = boardRevMatrices[distM];
    if (rMats.length > 0) {
      const rim = new THREE.InstancedMesh(boardGeo, bMat, rMats.length);
      for (let i = 0; i < rMats.length; i++) rim.setMatrixAt(i, rMats[i]);
      rim.instanceMatrix.needsUpdate = true;
      rim.frustumCulled = false;
      rim.visible = false;
      group.add(rim);
      freezeStatic(rim);
      propInstancedMeshes.push(rim);
      boardsReverseMeshes.push(rim);
    }
  }
  const makeSimpleInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    group.add(im);
    freezeStatic(im);
    propInstancedMeshes.push(im);
  };
  makeSimpleInst(panelGeo, marshalPanelMat, panelMatrices);
  makeSimpleInst(blockGeo, blockRedMat, redBlockMatrices);
  makeSimpleInst(blockGeo, blockWhiteMat, whiteBlockMatrices);

  // 16. Instanced Galvanized Catch-Fence Pillars (skipping left side along open pit straight)
  const postStep = 2;
  const postCount = Math.floor(N / postStep) * 2;
  const postGeo = new THREE.BoxGeometry(0.14, 3.25, 0.14);
  const posts = new THREE.InstancedMesh(postGeo, galvMat, postCount);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < N; i += postStep) {
    const st = stations[i];
    for (const side of [-1, 1]) {
      if (pIdx >= postCount) break;
      if (side > 0 && isPitStraight(st.s)) continue;
      const dist = st.w + 5.65;
      dummy.position.copy(st.pos).addScaledVector(st.left, side * dist);
      dummy.position.y += 1.62;
      dummy.rotation.set(0, Math.atan2(-st.fwd.z, st.fwd.x), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  posts.count = pIdx;
  posts.instanceMatrix.needsUpdate = true;
  group.add(posts);
  freezeStatic(posts);

  // 17. Instanced Photographic Crossed-Card European Spruce Forest with Altitude Height Fog!
  const treeCount = 2100;
  const spruceTex = makePhotographicSpruceTexture();
  disposables.push(spruceTex);
  const foliageGeo = createCrossedSpruceCardGeo();
  const foliageMat = new THREE.MeshStandardMaterial({
    map: spruceTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
  });
  injectHeightFog(foliageMat, atmoUniforms, "orne_forest_hf_v5");
  const forest = new THREE.InstancedMesh(foliageGeo, foliageMat, treeCount);

  const treeShades = [
    new THREE.Color("#b4c4b8"),
    new THREE.Color("#9db2a2"),
    new THREE.Color("#c2ccb8"),
    new THREE.Color("#8da398"),
  ];

  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  let tIdx = 0;
  const { nx, ny, xs, ys } = data.meta.hills;
  for (let attempt = 0; attempt < 5200 && tIdx < treeCount; attempt++) {
    const st = stations[Math.floor(rand() * N)];
    const wSigned = wrapSigned(st.s);
    if (wSigned > -140 && wSigned < 440) {
      // Keep Pit Building, Race Control Tower & Main Grandstand clear of trees!
      if (rand() < 0.88) continue;
    }
    const side = rand() > 0.5 ? 1 : -1;
    const minOff = wSigned > -140 && wSigned < 440 ? 65 : 22;
    const offset = st.w + minOff + rand() * 115;
    const px = st.pos.x + st.left.x * side * offset + (rand() - 0.5) * 12;
    const pz = st.pos.z + st.left.z * side * offset + (rand() - 0.5) * 12;

    const bx = px;
    const by = -pz;
    let ix = 0;
    while (ix < nx - 1 && xs[ix + 1] < bx) ix++;
    let iy = 0;
    while (iy < ny - 1 && ys[iy + 1] < by) iy++;
    const py = data.hills[iy * nx + ix] - 0.45;

    const sc = 0.72 + rand() * 1.18;
    dummy.position.set(px, py - 0.5, pz);
    dummy.rotation.set(0, rand() * Math.PI * 2, (rand() - 0.5) * 0.05);
    dummy.scale.set(sc * (0.85 + rand() * 0.35), sc, sc * (0.85 + rand() * 0.35));
    dummy.updateMatrix();
    forest.setMatrixAt(tIdx, dummy.matrix);
    forest.setColorAt(tIdx, treeShades[tIdx % treeShades.length]);
    tIdx++;
  }
  forest.count = tIdx;
  forest.instanceMatrix.needsUpdate = true;
  if (forest.instanceColor) forest.instanceColor.needsUpdate = true;
  group.add(forest);
  freezeStatic(forest);

  // Populate static reflection-exclusion list so the 256×256 pit-straight puddle reflector renders smoothly every frame (~150 draw calls, zero 30 Hz sawtooth!)
  reflectExcluded.push(
    terrainMesh,
    forest,
    posts,
    edgeL,
    edgeR,
    kerbL,
    kerbR,
    runoffL,
    runoffR,
    wL,
    fL,
    wR,
    fR,
    racingLineMesh,
    racingLineRevMesh,
    pitEntryGroup,
    pitEntryRevGroup,
    pitBoxGroup,
    gridWhiteInst,
    gridYellowInst,
    gridWhiteRevInst,
    gridYellowRevInst,
    sectorGateGroup,
    ...crowdScalableMeshes.map((c) => c.mesh),
    ...marshalCrowdMeshes,
    ...openStandMeshes,
    ...floodlightMeshes,
    floodBeamInst,
    floodPoolInst,
    ...marshalHutMeshes,
    ...propInstancedMeshes
  );

  const origReflectBeforeRender = wetReflector.onBeforeRender;
  wetReflector.onBeforeRender = function (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    grp: THREE.Group
  ) {
    const prevVis = reflectExcluded.map((o) => o.visible);
    for (let i = 0; i < reflectExcluded.length; i++) {
      reflectExcluded[i].visible = false;
    }
    try {
      origReflectBeforeRender.call(this, renderer, scene, camera, geometry, material, grp);
    } finally {
      for (let i = 0; i < reflectExcluded.length; i++) {
        reflectExcluded[i].visible = prevVis[i];
      }
    }
  };

  const sprayTex = makeSpraySpriteTexture();
  disposables.push(sprayTex);

  const dispose = () => {
    wetReflector.dispose();
    wetReflectGeo.dispose();
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m === wetReflector) return;
      if (m.geometry && !seenGeo.has(m.geometry)) {
        seenGeo.add(m.geometry);
        m.geometry.dispose();
      }
      if (Array.isArray(m.material)) {
        for (const mm of m.material) {
          if (mm && !seenMat.has(mm)) {
            seenMat.add(mm);
            mm.dispose();
          }
        }
      } else if (m.material && !seenMat.has(m.material)) {
        seenMat.add(m.material);
        m.material.dispose();
      }
    });
    for (const d of disposables) d.dispose();
  };

  return {
    stations,
    group,
    sprayTex,
    racingLineMesh,
    roadMat,
    setRacingLineVisible: (v) => {
      racingLineWanted = v;
      racingLineMesh.visible = v && trackDirection === "forward";
      racingLineRevMesh.visible = v && trackDirection === "reverse";
    },
    setTrackDirection: (dir) => {
      trackDirection = dir;
      const isRev = dir === "reverse";
      racingLineMesh.visible = racingLineWanted && !isRev;
      racingLineRevMesh.visible = racingLineWanted && isRev;
      gridWhiteInst.visible = !isRev;
      gridYellowInst.visible = !isRev;
      gridWhiteRevInst.visible = isRev;
      gridYellowRevInst.visible = isRev;
      pitEntryGroup.visible = !isRev;
      pitEntryRevGroup.visible = isRev;
      for (const m of boardsForwardMeshes) m.visible = !isRev;
      for (const m of boardsReverseMeshes) m.visible = isRev;
    },
    setSectorFinishGate: (sMeters) => {
      if (sMeters === null) {
        sectorGateGroup.visible = false;
        return;
      }
      const gOut = {
        pos: new THREE.Vector3(),
        fwd: new THREE.Vector3(),
        left: new THREE.Vector3(),
        up: new THREE.Vector3(),
        w: 7,
        kappa: 0,
      };
      sampleTrackAt(sMeters, gOut);
      const right = gOut.left.clone().negate();
      const gb = new THREE.Matrix4().makeBasis(right, gOut.up, gOut.fwd.clone().negate());
      sectorGateGroup.position.copy(gOut.pos);
      sectorGateGroup.quaternion.setFromRotationMatrix(gb);
      sectorGateGroup.visible = true;
    },
    setStartLights,
    setReflectionsEnabled: (enabled) => {
      reflectionsWanted = enabled;
      wetReflector.visible = enabled;
    },
    setCrowdDensity: (quality) => {
      const ratio = quality === "high" ? 1.0 : 0.45;
      for (const item of crowdScalableMeshes) {
        item.mesh.count = Math.max(1, Math.round(item.fullCount * ratio));
      }
    },
    setSurfaceWetness: (wetness01, dryLine01) => {
      const w = Math.max(0, Math.min(1, wetness01));
      const d = Math.max(0, Math.min(1, dryLine01));
      atmoUniforms.uWetness.value = w;
      atmoUniforms.uDryLine.value = d;
      if (reflMat.uniforms.uWetness) reflMat.uniforms.uWetness.value = w;
    },
    setPitBoxHighlight: (active) => {
      pitBoxHighlighted = active;
    },
    setNightMode: (night01) => {
      const k = Math.max(0, Math.min(1, night01));
      const show = k > 0.04;
      floodBeamInst.visible = show;
      floodPoolInst.visible = show;
      floodBeamMat.opacity = k * 0.72;
      floodPoolMat.opacity = k * 0.85;
      for (const mat of venueMatCache.values()) {
        const std = mat as THREE.MeshStandardMaterial;
        if (!std || !std.isMeshStandardMaterial) continue;
        if (std.name === "mat_venue_flood") std.emissiveIntensity = 5.4 + k * 7.5;
        else if (std.name === "mat_venue_cool") std.emissiveIntensity = 3.2 + k * 4.2;
        else if (std.name === "mat_venue_warm") std.emissiveIntensity = 3.0 + k * 4.0;
        else if (std.name === "mat_venue_led") std.emissiveIntensity = 2.6 + k * 3.2;
      }
    },
    setMarshalFlag: (flag, timeSec) => {
      if (flag === "yellow") {
        const strobe = Math.sin(timeSec * 22.0) > 0 ? 1 : 0;
        marshalPanelMat.emissive.set("#ffca00");
        marshalPanelMat.emissiveIntensity = strobe ? 9.5 : 1.4;
      } else if (flag === "checkered") {
        const strobe = Math.sin(timeSec * 16.0) > 0 ? 1 : 0;
        marshalPanelMat.emissive.set(strobe ? "#ffffff" : "#11f2d7");
        marshalPanelMat.emissiveIntensity = strobe ? 8.5 : 4.2;
      } else {
        marshalPanelMat.emissive.set("#14e870");
        marshalPanelMat.emissiveIntensity = 3.2;
      }
    },
    samplePuddleDepth: (worldX, worldZ, wetness01, dryLine01, latNorm01) => {
      const macro = jsWetFbm(worldX * 0.042, worldZ * 0.042);
      const gd = latNorm01 * 1.55;
      const centerGroove = Math.exp(-(gd * gd));
      const localWet = Math.max(0, Math.min(1, wetness01 * (1 - dryLine01 * centerGroove * 0.72)));
      return smoothstepJS(0.36, 0.66, macro) * localWet;
    },
    updateAtmosphere: (fogColor, heightFogStrength) => {
      atmoUniforms.uHeightFogColor.value.set(fogColor);
      atmoUniforms.uHeightFogStrength.value = heightFogStrength;
    },
    updateTime: (timeSec, ripple = 1.0, camPos) => {
      atmoUniforms.uTime.value = timeSec;
      atmoUniforms.uRipple.value = ripple;
      reflMat.uniforms.uWetTime.value = timeSec;
      reflMat.uniforms.uRippleStrength.value = ripple;
      wetReflector.visible = camPos
        ? reflectionsWanted && camPos.distanceToSquared(pitCenter) < 340 * 340
        : reflectionsWanted;
      if (pitBoxHighlighted) {
        const pulse = 0.55 + 0.45 * Math.sin(timeSec * 8.0);
        pitBoxMat.color.set("#11f2d7");
        pitBoxMat.opacity = 0.42 + pulse * 0.50;
        pitGuideMat.opacity = 0.45 + pulse * 0.45;
      } else {
        pitBoxMat.color.set("#ffba24");
        pitBoxMat.opacity = 0.22;
        pitGuideMat.opacity = 0.26;
      }
    },
    registerReflectExcluded,
    sampleTrackAt,
    dispose,
  };
}
