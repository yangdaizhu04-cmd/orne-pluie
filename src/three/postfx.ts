import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export interface PostFxPipeline {
  composer: EffectComposer;
  gtaoPass: GTAOPass | null;
  bloomPass: UnrealBloomPass;
  cinemaPass: ShaderPass;
  setGtaoEnabled: (enabled: boolean) => void;
  setPixelRatio: (dpr: number) => void;
  setDynamics: (timeSec: number, speedFactor01: number, duskBlend?: number, impactFlash01?: number) => void;
  resize: (width: number, height: number) => void;
  render: () => void;
  dispose: () => void;
}

/**
 * Cinema 35mm Optical Lens & Filmic Grade Shader (inspired by ORNE/PLUIE production/grade.py):
 * - Radial optical chromatic aberration at lens perimeter
 * - Speed-reactive subtle radial motion blur on screen edges
 * - Filmic contrast S-curve + cool European overcast shadow grade (shifts warm in Wet Dusk)
 * - Soft optical lens vignette
 * - Ultra-fine animated 35mm organic film grain (eliminates sky/mist digital banding)
 */
const CinemaOpticsShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uSpeed: { value: 0 },
    uDusk: { value: 0 },
    uImpact: { value: 0 },
    uChromatic: { value: 0.0014 },
    uVignette: { value: 0.34 },
    uGrain: { value: 0.022 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uSpeed;
    uniform float uDusk;
    uniform float uImpact;
    uniform float uChromatic;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);
      vec2 dir = dist > 1e-4 ? centered / dist : vec2(0.0);

      // Subtle radial optical chromatic aberration + high-speed edge motion streak + impact shock pulse
      float caAmt = uChromatic * dist * dist * (1.0 + uSpeed * 1.35 + uImpact * 4.6);
      float blurStep = (uSpeed * 0.0055 + uImpact * 0.0038) * smoothstep(0.24, 0.78, dist);

      float r = texture2D(tDiffuse, vUv + dir * caAmt).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - dir * caAmt).b;
      vec3 col = vec3(r, g, b);
      if (blurStep > 0.00025) {
        vec3 t1 = texture2D(tDiffuse, vUv - dir * blurStep).rgb;
        vec3 t2 = texture2D(tDiffuse, vUv - dir * (blurStep * 2.0)).rgb;
        col = col * 0.54 + t1 * 0.29 + t2 * 0.17;
      }

      // Filmic S-curve contrast & European rain cinema grade
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 graded = mix(col, smoothstep(vec3(-0.02), vec3(1.03), col), 0.24);
      vec3 coolShadow = vec3(0.95, 0.99, 1.05);
      vec3 duskShadow = vec3(0.96, 0.94, 1.06);
      vec3 duskHighlight = vec3(1.07, 0.99, 0.92);
      vec3 shadowTint = mix(coolShadow, duskShadow, uDusk);
      vec3 highTint = mix(vec3(1.01, 1.01, 1.00), duskHighlight, uDusk);
      graded *= mix(shadowTint, highTint, smoothstep(0.08, 0.78, luma));

      // Natural subtle filmic saturation lift
      float newLuma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
      graded = mix(vec3(newLuma), graded, 1.08);

      // Soft optical lens vignette (tightens briefly on heavy collision impact)
      float vig = 1.0 - smoothstep(0.40, 1.06, dist) * (uVignette + uImpact * 0.24);
      graded *= vig;

      // Ultra-fine animated 35mm cinema grain
      float n = hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0) - 0.5;
      graded += n * uGrain * (0.65 + 0.55 * (1.0 - luma));

      gl_FragColor = vec4(max(graded, 0.0), 1.0);
    }
  `,
};

export function createPostFxPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  options?: {
    strength?: number;
    radius?: number;
    threshold?: number;
    vignette?: number;
    grain?: number;
    enableGtao?: boolean;
    gtaoRadius?: number;
    gtaoIntensity?: number;
    pixelRatio?: number;
    msaaSamples?: number;
    gtaoScale?: number;
    bloomScale?: number;
  }
): PostFxPipeline {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const dpr = options?.pixelRatio ?? Math.min(window.devicePixelRatio, 2);
  const bScale = options?.bloomScale ?? 0.5;
  const gScale = options?.gtaoScale ?? 1.0;

  const renderTarget = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    samples: options?.msaaSamples ?? 4,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Ground Truth Ambient Occlusion (GTAO) — adds physical crevice contact shadows under tyres, wings & architecture!
  let gtaoPass: GTAOPass | null = null;
  if (options?.enableGtao) {
    const gw = Math.max(1, Math.floor(w * gScale));
    const gh = Math.max(1, Math.floor(h * gScale));
    gtaoPass = new GTAOPass(scene, camera, gw, gh);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = options.gtaoIntensity ?? 0.55;
    // Exclude transparent meshes (rooster-tail spray, glass, decals, wheel blur, wet reflectors) from GTAO depth/normal pass!
    gtaoPass.overrideVisibility = function (this: GTAOPass) {
      const cache = (this as unknown as { _visibilityCache: Map<THREE.Object3D, boolean> })._visibilityCache;
      this.scene.traverse((object) => {
        cache.set(object, object.visible);
        if (
          (object as THREE.Points).isPoints ||
          (object as THREE.Line).isLine ||
          Boolean(object.userData?.noGtao) ||
          Boolean((object as { isReflector?: boolean }).isReflector)
        ) {
          object.visible = false;
          return;
        }
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          if (mats.some((m) => m.transparent || m.depthWrite === false)) {
            object.visible = false;
          }
        }
      });
    };
    gtaoPass.updateGtaoMaterial({
      radius: options.gtaoRadius ?? 0.65,
      distanceExponent: 1.85,
      thickness: 1.25,
      distanceFallOff: 1.0,
      scale: 1.0,
      samples: gScale < 1.0 ? 8 : 12,
      screenSpaceRadius: false,
    });
    gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      radiusExponent: 1.5,
      rings: 2,
      samples: gScale < 1.0 ? 4 : 8,
    });
    if (gScale < 1.0) {
      const origGtaoSetSize = gtaoPass.setSize.bind(gtaoPass);
      gtaoPass.setSize = (sw: number, sh: number) =>
        origGtaoSetSize(Math.max(1, Math.floor(sw * gScale)), Math.max(1, Math.floor(sh * gScale)));
    }
    gtaoPass.setSize(Math.round(w * dpr), Math.round(h * dpr));
    composer.addPass(gtaoPass);
  }

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(w * bScale)), Math.max(1, Math.floor(h * bScale))),
    options?.strength ?? 0.36,
    options?.radius ?? 0.48,
    options?.threshold ?? 0.96
  );
  if (bScale < 1.0) {
    const origBloomSetSize = bloomPass.setSize.bind(bloomPass);
    bloomPass.setSize = (sw: number, sh: number) =>
      origBloomSetSize(Math.max(1, Math.floor(sw * bScale)), Math.max(1, Math.floor(sh * bScale)));
  }
  bloomPass.setSize(Math.round(w * dpr), Math.round(h * dpr));
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const cinemaPass = new ShaderPass(CinemaOpticsShader);
  cinemaPass.uniforms.uVignette.value = options?.vignette ?? 0.32;
  cinemaPass.uniforms.uGrain.value = options?.grain ?? 0.022;
  composer.addPass(cinemaPass);

  return {
    composer,
    gtaoPass,
    bloomPass,
    cinemaPass,
    setGtaoEnabled: (enabled: boolean) => {
      if (gtaoPass) gtaoPass.enabled = enabled;
    },
    setPixelRatio: (nextDpr: number) => {
      composer.setPixelRatio(nextDpr);
    },
    setDynamics: (timeSec, speedFactor01, duskBlend = 0, impactFlash01 = 0) => {
      cinemaPass.uniforms.uTime.value = timeSec;
      cinemaPass.uniforms.uSpeed.value = Math.max(0, Math.min(1, speedFactor01));
      cinemaPass.uniforms.uDusk.value = Math.max(0, Math.min(1, duskBlend));
      cinemaPass.uniforms.uImpact.value = Math.max(0, Math.min(1, impactFlash01));
    },
    resize: (nw: number, nh: number) => {
      const rw = Math.max(1, nw);
      const rh = Math.max(1, nh);
      composer.setSize(rw, rh);
    },
    render: () => {
      composer.render();
    },
    dispose: () => {
      gtaoPass?.dispose();
      bloomPass.dispose();
      renderTarget.dispose();
      composer.dispose();
    },
  };
}
