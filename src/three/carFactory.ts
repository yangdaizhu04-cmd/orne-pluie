import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { TYRE_COMPOUNDS, type LiveryConfig, type PaintFinish, type TeamInfo, type TyreCompoundId } from "../types";

export interface OR25CarInstance {
  root: THREE.Group;
  materials: Record<string, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>;
  letteringNode: THREE.Object3D | null;
  steerFL: THREE.Object3D | null;
  steerFR: THREE.Object3D | null;
  wheelFL: THREE.Object3D | null;
  wheelFR: THREE.Object3D | null;
  wheelRL: THREE.Object3D | null;
  wheelRR: THREE.Object3D | null;
  customDecalGroup: THREE.Group;
  decalTextures: THREE.CanvasTexture[];
  applyLivery: (cfg: LiveryConfig, opts?: { suppressDecals?: boolean }) => void;
  applyTeamPreset: (team: TeamInfo, compound?: TyreCompoundId) => void;
  setWheelMotion: (spinRad: number, steerRad: number, speedMs?: number) => void;
  setSprayDynamics: (speedMs: number, timeSec: number, weatherMult?: number, camDistSq?: number) => void;
  setRainLightIntensity: (intensity: number) => void;
  setBrakeHeat: (heat01: number) => void;
  setDrsOpen: (open01: number) => void;
  setCockpitDynamics: (steerRad: number, latG: number, longG: number) => void;
  setWingDamageVisual: (healthPct: number, side: -1 | 1) => void;
  setContactShadowVisible: (visible: boolean) => void;
  setGhostMode: (enabled: boolean, tintColor?: string) => void;
  prewarmVisuals: (active: boolean) => void;
  dispose: () => void;
}

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath("/draco/");
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

const templateCache = new Map<string, Promise<THREE.Group>>();
let carbonTexturesPromise: Promise<{ diff: THREE.Texture; nor: THREE.Texture }> | null = null;
let sharedContactShadowTex: THREE.CanvasTexture | null = null;
let sharedWetPaintNorTex: THREE.CanvasTexture | null = null;
let sharedTailReflectTex: THREE.CanvasTexture | null = null;
let sharedRoosterNoiseTex: THREE.CanvasTexture | null = null;

/** Seamless tileable 256×256 noise texture (R: FBM turbulence, G: fine longitudinal streaks) for rooster-tail spray. */
function getRoosterNoiseTexture(): THREE.CanvasTexture {
  if (!sharedRoosterNoiseTex) {
    const size = 256;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(size, size);
    const data = img.data;

    const hashWrap = (ix: number, iy: number, period: number, seed: number) => {
      const x = ((ix % period) + period) % period;
      const y = ((iy % period) + period) % period;
      const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
      return v - Math.floor(v);
    };
    const tileNoise = (u: number, v: number, periodX: number, periodY: number, seed: number) => {
      const x = u * periodX;
      const y = v * periodY;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      let fx = x - ix;
      let fy = y - iy;
      fx = fx * fx * (3 - 2 * fx);
      fy = fy * fy * (3 - 2 * fy);
      const a = hashWrap(ix, iy, periodX, seed);
      const b = hashWrap(ix + 1, iy, periodX, seed);
      const c0 = hashWrap(ix, iy + 1, periodX, seed);
      const d = hashWrap(ix + 1, iy + 1, periodX, seed);
      return a + (b - a) * fx + (c0 - a) * fy + (a - b - c0 + d) * fx * fy;
    };

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // 3-octave tileable FBM turbulence in R
        const turb =
          tileNoise(u, v, 8, 8, 1) * 0.55 +
          tileNoise(u, v, 16, 16, 2) * 0.30 +
          tileNoise(u, v, 32, 32, 3) * 0.15;
        // Higher-frequency anisotropic streaks in G
        const streaks =
          tileNoise(u, v, 4, 24, 5) * 0.60 +
          tileNoise(u, v, 8, 48, 7) * 0.40;
        const idx = (y * size + x) * 4;
        data[idx + 0] = Math.round(Math.max(0, Math.min(1, turb)) * 255);
        data[idx + 1] = Math.round(Math.max(0, Math.min(1, streaks)) * 255);
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    sharedRoosterNoiseTex = new THREE.CanvasTexture(c);
    sharedRoosterNoiseTex.wrapS = THREE.RepeatWrapping;
    sharedRoosterNoiseTex.wrapT = THREE.RepeatWrapping;
    sharedRoosterNoiseTex.minFilter = THREE.LinearFilter;
    sharedRoosterNoiseTex.magFilter = THREE.LinearFilter;
    sharedRoosterNoiseTex.needsUpdate = true;
  }
  return sharedRoosterNoiseTex;
}

/** Subtle wind-streaked automotive rain clearcoat normal map (ported from production/car.py paint()). */
function getWetPaintStreakNormal(): THREE.CanvasTexture {
  if (!sharedWetPaintNorTex) {
    const size = 256;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgb(128, 128, 255)";
    ctx.fillRect(0, 0, size, size);
    let s = 4421;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 190; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const len = 18 + rnd() * 54;
      const w = 1.0 + rnd() * 2.2;
      ctx.fillStyle = "rgba(150, 118, 255, 0.35)";
      ctx.fillRect(x, y, len, w);
      ctx.fillStyle = "rgba(108, 142, 255, 0.35)";
      ctx.fillRect(x, y + w, len, w);
    }
    sharedWetPaintNorTex = new THREE.CanvasTexture(c);
    sharedWetPaintNorTex.wrapS = THREE.RepeatWrapping;
    sharedWetPaintNorTex.wrapT = THREE.RepeatWrapping;
    sharedWetPaintNorTex.repeat.set(8, 8);
  }
  return sharedWetPaintNorTex;
}

/** Seamless organic crimson wet-asphalt reflection streak (zero hard quad edges!). */
function getTailReflectionTexture(): THREE.CanvasTexture {
  if (!sharedTailReflectTex) {
    const w = 256;
    const h = 128;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(w, h);
    const data = img.data;
    for (let y = 0; y < h; y++) {
      const ny = (y / (h - 1)) * 2 - 1;
      const latFalloff = Math.exp(-ny * ny * 5.2) * Math.max(0, 1 - ny * ny);
      for (let x = 0; x < w; x++) {
        const nx = x / (w - 1);
        const frontFade = Math.min(1, Math.max(0, (1 - nx) / 0.14));
        const backFade = Math.pow(nx, 1.55);
        const centerCore = Math.exp(-ny * ny * 18.0) * 0.85;
        const sideL = Math.exp(-Math.pow((ny - 0.36) * 5.5, 2)) * 0.45;
        const sideR = Math.exp(-Math.pow((ny + 0.36) * 5.5, 2)) * 0.45;
        const intensity = Math.min(1, (centerCore + sideL + sideR + latFalloff * 0.35) * frontFade * backFade);

        const idx = (y * w + x) * 4;
        data[idx + 0] = 255;
        data[idx + 1] = Math.round(28 + intensity * 26);
        data[idx + 2] = Math.round(10 + intensity * 12);
        data[idx + 3] = Math.round(intensity * 195);
      }
    }
    ctx.putImageData(img, 0, 0);
    sharedTailReflectTex = new THREE.CanvasTexture(c);
    sharedTailReflectTex.colorSpace = THREE.SRGBColorSpace;
  }
  return sharedTailReflectTex;
}

function getContactShadowTexture(): THREE.CanvasTexture {
  if (!sharedContactShadowTex) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 512;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, 256, 512);
    const bodyGrad = ctx.createRadialGradient(128, 256, 18, 128, 256, 118);
    bodyGrad.addColorStop(0, "rgba(4, 7, 11, 0.88)");
    bodyGrad.addColorStop(0.55, "rgba(4, 7, 11, 0.56)");
    bodyGrad.addColorStop(0.82, "rgba(4, 7, 11, 0.18)");
    bodyGrad.addColorStop(1, "rgba(4, 7, 11, 0)");
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(0, 0, 256, 512);

    for (const [wx, wy] of [
      [58, 120],
      [198, 120],
      [62, 392],
      [194, 392],
    ]) {
      const wg = ctx.createRadialGradient(wx, wy, 4, wx, wy, 44);
      wg.addColorStop(0, "rgba(0, 0, 0, 0.72)");
      wg.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = wg;
      ctx.fillRect(wx - 48, wy - 48, 96, 96);
    }

    sharedContactShadowTex = new THREE.CanvasTexture(c);
    sharedContactShadowTex.needsUpdate = true;
  }
  return sharedContactShadowTex;
}

/** Generate radial motion-blurred forged magnesium spoke + glowing compound ring texture for high-speed rolling shots! */
function createWheelBlurTexture(rimHex: string, compoundHex: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const cx = size * 0.5;
  const cy = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  // Soft spinning rubber sidewall sheen ring
  const sideGrad = ctx.createRadialGradient(cx, cy, size * 0.28, cx, cy, size * 0.49);
  sideGrad.addColorStop(0, "rgba(18, 20, 24, 0.0)");
  sideGrad.addColorStop(0.25, "rgba(22, 24, 29, 0.42)");
  sideGrad.addColorStop(0.75, "rgba(28, 31, 36, 0.36)");
  sideGrad.addColorStop(1, "rgba(18, 20, 24, 0.0)");
  ctx.fillStyle = sideGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
  ctx.fill();

  // Motion-blurred continuous FIA tyre compound color ring (green INT / blue WET / red SOFT)
  ctx.strokeStyle = compoundHex;
  ctx.globalAlpha = 0.82;
  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.365, 0, Math.PI * 2);
  ctx.stroke();

  // Anisotropic radial streak of magnesium alloy spokes inside 18" wheel barrel
  ctx.save();
  ctx.translate(cx, cy);
  const rimCol = new THREE.Color(rimHex);
  const rimRgb = `${Math.round(rimCol.r * 255)}, ${Math.round(rimCol.g * 255)}, ${Math.round(rimCol.b * 255)}`;
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2;
    const bright = 0.25 + 0.45 * Math.pow(Math.sin(i * 5.0) * 0.5 + 0.5, 2.0);
    ctx.strokeStyle = `rgba(${rimRgb}, ${bright * 0.72})`;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.21, ang, ang + 0.14);
    ctx.stroke();
  }
  // Anodised center lock-nut blur glow
  ctx.fillStyle = "rgba(190, 200, 210, 0.45)";
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.065, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Velocity-stretched turbulent F1 wet rooster-tail vortex plume shader:
 * Scrolls organic mist streaks backward along the wake ribbon & catches glowing crimson FIA rain-light backscatter!
 */
function createRoosterTailMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSpeedNorm: { value: 0 },
      uOpacity: { value: 0 },
      uRainGlow: { value: 0.5 },
      uNoiseTex: { value: getRoosterNoiseTexture() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vCamDist;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vCamDist = length(mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeedNorm;
      uniform float uOpacity;
      uniform float uRainGlow;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;
      varying float vCamDist;

      void main() {
        // vUv.x: 0 = right behind rear tyre/diffuser, 1 = trailing mist tail
        // vUv.y: 0..1 across plume height/width
        float ux = clamp(vUv.x, 0.0, 1.0);
        float uy = clamp(vUv.y, 0.0, 1.0);
        float headFade = smoothstep(0.0, 0.14, ux);
        float invX = max(0.0, 1.0 - ux);
        float tailFade = invX * sqrt(invX);
        float edgeSin = max(0.0, sin(uy * 3.14159265));
        float edgeFade = edgeSin * sqrt(edgeSin);
        float camFade = smoothstep(1.3, 3.6, vCamDist);

        // Fast 2-tap tileable texture noise (replaces 4-octave procedural FBM per pixel)
        float turb = texture2D(
          uNoiseTex,
          vec2(ux * 1.4 - uTime * (1.8 + uSpeedNorm * 2.6), uy * 1.6 + sin(ux * 5.0 - uTime * 2.5) * 0.08)
        ).r;
        float streaks = texture2D(
          uNoiseTex,
          vec2(ux * 0.9 - uTime * (2.6 + uSpeedNorm * 3.4), uy * 3.2)
        ).g;
        float density = smoothstep(0.24, 0.82, turb * 0.72 + streaks * 0.28);

        // Overcast cool storm mist base + dramatic crimson FIA rain-light scatter near the rear wing!
        vec3 mistCol = mix(vec3(0.56, 0.64, 0.72), vec3(0.76, 0.83, 0.90), turb);
        float dy = (uy - 0.5) * 3.2;
        float redZone = exp(-ux * 5.2) * exp(-(dy * dy));
        mistCol += vec3(1.0, 0.14, 0.06) * redZone * uRainGlow * 0.95;

        float alpha = clamp(headFade * tailFade * edgeFade * camFade * density * uOpacity, 0.0, 0.65);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(mistCol, alpha);
      }
    `,
  });
}

/** Build crossed rising rooster-tail ribbon geometry behind rear tyres & Venturi diffuser. */
function createRoosterTailGeometry(): THREE.BufferGeometry {
  const segs = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const addRibbon = (zOff: number, baseY: number, riseY: number, halfH: number, halfW: number, vertical: boolean) => {
    const baseVertex = positions.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = -1.85 - t * 5.2; // sleek 5.2m wake behind rear axle
      const spread = 1.0 + t * 1.45;
      const yCenter = baseY + Math.pow(t, 0.85) * riseY;
      if (vertical) {
        positions.push(x, yCenter - halfH * spread, zOff);
        uvs.push(t, 0);
        positions.push(x, yCenter + halfH * spread, zOff);
        uvs.push(t, 1);
      } else {
        positions.push(x, yCenter, zOff - halfW * spread);
        uvs.push(t, 0);
        positions.push(x, yCenter, zOff + halfW * spread);
        uvs.push(t, 1);
      }
      if (i < segs) {
        const a = baseVertex + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  };

  // Left & right rear tyre vertical rooster tails
  addRibbon(-0.78, 0.30, 0.72, 0.26, 0.28, true);
  addRibbon(0.78, 0.30, 0.72, 0.26, 0.28, true);
  // Center Venturi diffuser crossed plume (catches crimson FIA rain light!)
  addRibbon(0.0, 0.42, 0.92, 0.34, 0.40, true);
  addRibbon(0.0, 0.48, 0.88, 0.32, 0.46, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function loadCarbonTextures() {
  if (!carbonTexturesPromise) {
    const texLoader = new THREE.TextureLoader();
    carbonTexturesPromise = Promise.all([
      texLoader.loadAsync("/textures/carbon_diff.png"),
      texLoader.loadAsync("/textures/carbon_nor.png"),
    ]).then(([diff, nor]) => {
      diff.colorSpace = THREE.SRGBColorSpace;
      for (const t of [diff, nor]) {
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(22, 22);
      }
      return { diff, nor };
    });
  }
  return carbonTexturesPromise;
}

function loadCarTemplate(url: string): Promise<THREE.Group> {
  let p = templateCache.get(url);
  if (!p) {
    p = gltfLoader.loadAsync(url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      return gltf.scene;
    });
    templateCache.set(url, p);
  }
  return p;
}

function makeFinishParams(finish: PaintFinish) {
  switch (finish) {
    case "metallic":
      return { metalness: 0.72, roughness: 0.22, clearcoat: 0.88, clearcoatRoughness: 0.06 };
    case "satin":
      return { metalness: 0.36, roughness: 0.38, clearcoat: 0.28, clearcoatRoughness: 0.34 };
    case "matte":
      return { metalness: 0.08, roughness: 0.64, clearcoat: 0.04, clearcoatRoughness: 0.55 };
    case "gloss":
    default:
      return { metalness: 0.32, roughness: 0.16, clearcoat: 0.96, clearcoatRoughness: 0.045 };
  }
}

function createDecalTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function rebuildCustomDecals(
  group: THREE.Group,
  oldTextures: THREE.CanvasTexture[],
  cfg: LiveryConfig
): THREE.CanvasTexture[] {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
    if ((child as THREE.Mesh).material) ((child as THREE.Mesh).material as THREE.Material).dispose();
  }
  for (const t of oldTextures) t.dispose();

  const textures: THREE.CanvasTexture[] = [];
  const teamText = (cfg.teamName.trim() || "ORNE").toUpperCase().slice(0, 12);
  const subText = (cfg.tagline.trim() || "MOTORSPORT").toUpperCase().slice(0, 16);
  const numText = (cfg.carNumber.trim() || "28").toUpperCase().slice(0, 3);

  const endplateTex = createDecalTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = "rgba(10, 14, 20, 0.22)";
    ctx.fillRect(16, 16, w - 32, h - 32);
    ctx.fillStyle = cfg.accentColor;
    ctx.fillRect(36, 48, w - 72, 16);
    ctx.fillStyle = cfg.inkColor;
    ctx.font = "italic 900 230px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(numText, w / 2, h * 0.48);
    ctx.font = "700 58px 'Space Grotesk', sans-serif";
    ctx.fillText(teamText, w / 2, h * 0.80);
  });
  textures.push(endplateTex);

  const endplateMat = new THREE.MeshBasicMaterial({
    map: endplateTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const epGeo = new THREE.PlaneGeometry(0.46, 0.40);
  const epRight = new THREE.Mesh(epGeo, endplateMat);
  epRight.position.set(-1.90, 0.67, 0.506);
  epRight.userData.noGtao = true;
  group.add(epRight);

  const epLeft = new THREE.Mesh(epGeo.clone(), endplateMat.clone());
  epLeft.position.set(-1.90, 0.67, -0.506);
  epLeft.rotation.y = Math.PI;
  epLeft.userData.noGtao = true;
  group.add(epLeft);

  const sidepodTex = createDecalTexture(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = cfg.inkColor;
    ctx.font = "italic 900 138px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(teamText, w / 2, h * 0.42);
    ctx.fillStyle = cfg.accentColor;
    ctx.fillRect(w * 0.14, h * 0.70, w * 0.72, 8);
    ctx.fillStyle = cfg.inkColor;
    ctx.font = "700 44px 'Space Grotesk', sans-serif";
    ctx.fillText(subText, w / 2, h * 0.87);
  });
  textures.push(sidepodTex);

  const sidepodMat = new THREE.MeshBasicMaterial({
    map: sidepodTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  const spGeo = new THREE.PlaneGeometry(0.82, 0.20);
  const spRight = new THREE.Mesh(spGeo, sidepodMat);
  spRight.position.set(-0.28, 0.475, 0.838);
  spRight.rotation.y = 0.025;
  spRight.rotation.x = -0.04;
  spRight.userData.noGtao = true;
  group.add(spRight);

  const spLeft = new THREE.Mesh(spGeo.clone(), sidepodMat.clone());
  spLeft.position.set(-0.28, 0.475, -0.838);
  spLeft.rotation.y = Math.PI - 0.025;
  spLeft.rotation.x = 0.04;
  spLeft.userData.noGtao = true;
  group.add(spLeft);

  const finTex = createDecalTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = cfg.inkColor;
    ctx.font = "italic 900 132px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`#${numText}`, w / 2, h * 0.46);
    ctx.fillStyle = cfg.inkColor;
    ctx.font = "700 46px 'Space Grotesk', sans-serif";
    ctx.fillText(teamText, w / 2, h * 0.84);
  });
  textures.push(finTex);

  const finMat = new THREE.MeshBasicMaterial({
    map: finTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const finGeo = new THREE.PlaneGeometry(0.46, 0.20);
  const finRight = new THREE.Mesh(finGeo, finMat);
  finRight.position.set(-1.18, 0.905, 0.022);
  finRight.userData.noGtao = true;
  group.add(finRight);

  const finLeft = new THREE.Mesh(finGeo.clone(), finMat.clone());
  finLeft.position.set(-1.18, 0.905, -0.022);
  finLeft.rotation.y = Math.PI;
  finLeft.userData.noGtao = true;
  group.add(finLeft);

  return textures;
}

const RACE_SHADOW_MATERIALS = new Set([
  "mat_paint_base",
  "mat_paint_dark",
  "mat_paint_accent",
  "mat_carbon",
  "mat_tyre_rubber",
  "mat_tyre_sidewall",
]);

/** Merge static non-lettering child meshes inside OR25_Chassis by material (race variant only!) to slash draw calls. */
function optimizeRaceChassis(cloned: THREE.Group, isHero: boolean) {
  const chassis = cloned.getObjectByName("OR25_Chassis");
  if (!chassis) return;

  if (!isHero) {
    // Remove invisible 19-primitive interior cockpit steering switches on AI & ghost cars
    for (let i = chassis.children.length - 1; i >= 0; i--) {
      const ch = chassis.children[i];
      if (ch.name.startsWith("Steering") || ch.name === "OR25_Steering") {
        chassis.remove(ch);
      }
    }
  }

  cloned.updateMatrixWorld(true);
  const chassisInv = chassis.matrixWorld.clone().invert();
  const preservedRoots = new Set<THREE.Object3D>();
  const preserveNames = isHero
    ? ["OR25_Lettering", "OR25_DRS_Flap", "OR25_FW_Left", "OR25_FW_Right", "OR25_Helmet", "OR25_Steering"]
    : ["OR25_Lettering", "OR25_DRS_Flap"];
  for (const pn of preserveNames) {
    const node = cloned.getObjectByName(pn);
    if (node) preservedRoots.add(node);
  }
  const isPreserved = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (preservedRoots.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  type Bucket = { mat: THREE.Material; geos: THREE.BufferGeometry[]; matName: string };
  const buckets = new Map<string, Bucket>();
  const sourceMeshes: THREE.Mesh[] = [];
  chassis.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (isPreserved(mesh)) return;
    if (Array.isArray(mesh.material) || !mesh.material) return;
    sourceMeshes.push(mesh);
    const matName = mesh.material.name || mesh.material.uuid;
    let bucket = buckets.get(matName);
    if (!bucket) {
      bucket = { mat: mesh.material, geos: [], matName };
      buckets.set(matName, bucket);
    }
    const relMat = new THREE.Matrix4().multiplyMatrices(chassisInv, mesh.matrixWorld);
    const raw = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    raw.morphTargetsRelative = false;
    raw.morphAttributes = {};
    raw.applyMatrix4(relMat);
    // Keep only position, normal, and uv attributes before checking uniformity
    for (const attrName of Object.keys(raw.attributes)) {
      if (attrName !== "position" && attrName !== "normal" && attrName !== "uv") {
        raw.deleteAttribute(attrName);
      }
    }
    bucket.geos.push(raw);
  });

  if (buckets.size === 0 || sourceMeshes.length <= buckets.size) {
    for (const b of buckets.values()) b.geos.forEach((g) => g.dispose());
    return;
  }

  const mergedMeshes: THREE.Mesh[] = [];
  let allOk = true;
  for (const b of buckets.values()) {
    const allHaveUv = b.geos.every((g) => Boolean(g.getAttribute("uv")));
    if (!allHaveUv) {
      for (const g of b.geos) {
        if (g.getAttribute("uv")) g.deleteAttribute("uv");
      }
    }
    const allHaveNormal = b.geos.every((g) => Boolean(g.getAttribute("normal")));
    if (!allHaveNormal) {
      for (const g of b.geos) {
        if (!g.getAttribute("normal")) g.computeVertexNormals();
      }
    }
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) {
      allOk = false;
      break;
    }
    const mm = new THREE.Mesh(merged, b.mat);
    mm.name = `OR25_Merged_${b.matName}`;
    mergedMeshes.push(mm);
  }

  if (!allOk) {
    for (const mm of mergedMeshes) mm.geometry.dispose();
    return;
  }

  for (const srcMesh of sourceMeshes) {
    srcMesh.parent?.remove(srcMesh);
  }
  // Remove empty non-preserved wrapper groups under chassis
  for (let i = chassis.children.length - 1; i >= 0; i--) {
    const ch = chassis.children[i];
    if (!preservedRoots.has(ch) && ch.children.length === 0 && !(ch as THREE.Mesh).isMesh) {
      chassis.remove(ch);
    }
  }
  for (const mm of mergedMeshes) {
    chassis.add(mm);
  }
}

export async function createOR25Car(
  variant: "showroom" | "race",
  options?: { highDetailMesh?: boolean; enableCustomDecals?: boolean }
): Promise<OR25CarInstance> {
  const useHeroMesh = variant === "showroom" || Boolean(options?.highDetailMesh);
  const allowCustomDecals = variant === "showroom" || Boolean(options?.enableCustomDecals);
  const url = useHeroMesh ? "/models/or25_showroom.glb?v=70" : "/models/or25_race.glb?v=70";
  const [template, carbonTex] = await Promise.all([loadCarTemplate(url), loadCarbonTextures()]);
  const wetStreakNor = getWetPaintStreakNormal();

  const cloned = template.clone(true);
  if (variant === "race") {
    optimizeRaceChassis(cloned, useHeroMesh);
  }
  const root = new THREE.Group();
  root.add(cloned);

  const materials: Record<string, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial> = {};
  const clonedMatCache = new Map<THREE.Material, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>();

  cloned.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (variant === "race") {
      const mName = Array.isArray(mesh.material) ? "" : mesh.material?.name || "";
      mesh.castShadow = RACE_SHADOW_MATERIALS.has(mName);
    } else {
      mesh.castShadow = true;
    }
    mesh.receiveShadow = true;

    const handleMat = (orig: THREE.Material) => {
      if (clonedMatCache.has(orig)) return clonedMatCache.get(orig)!;
      const src = orig as THREE.MeshStandardMaterial;
      const name = src.name || "";

      let next: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      const needsPhysical =
        useHeroMesh &&
        (name.startsWith("mat_paint_") ||
          name === "mat_helmet_cap" ||
          name === "mat_visor" ||
          name === "mat_carbon" ||
          name === "mat_glass");

      if (needsPhysical) {
        next = new THREE.MeshPhysicalMaterial({
          name,
          color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
          metalness: src.metalness ?? 0.2,
          roughness: src.roughness ?? 0.25,
          clearcoat: 0.88,
          clearcoatRoughness: 0.055,
          clearcoatNormalMap: name === "mat_paint_base" || name === "mat_helmet_cap" ? wetStreakNor : null,
          clearcoatNormalScale: new THREE.Vector2(0.18, 0.18),
          envMapIntensity: 1.38,
          transparent: src.transparent,
          opacity: src.opacity,
        });
      } else {
        next = src.clone();
        next.envMapIntensity = variant === "race" && !useHeroMesh ? 1.4 : 1.2;
        if (variant === "race" && !useHeroMesh && name.startsWith("mat_paint_")) {
          next.roughness = 0.20;
          next.metalness = 0.38;
        }
      }

      if (name === "mat_carbon") {
        next.color.set("#1c2026");
        next.map = carbonTex.diff;
        next.normalMap = carbonTex.nor;
        next.normalScale = new THREE.Vector2(0.55, 0.55);
        next.roughness = 0.34;
        next.metalness = 0.28;
        if (next instanceof THREE.MeshPhysicalMaterial) {
          next.clearcoat = 0.45;
          next.clearcoatRoughness = 0.16;
        }
      } else if (name === "mat_tyre_rubber") {
        next.color.set("#191b1f");
        next.roughness = 0.46;
        next.metalness = 0.04;
      } else if (name === "mat_tyre_sidewall") {
        next.color.set("#16181c");
        next.roughness = 0.56;
        next.metalness = 0.02;
      } else if (name === "mat_rain_led") {
        next.color.set("#ff160a");
        next.emissive.set("#ff1408");
        next.emissiveIntensity = 5.5;
      } else if (name === "mat_brake_disk") {
        next.color.set("#3a322d");
        next.emissive.set("#ff3808");
        next.emissiveIntensity = 0;
        next.roughness = 0.48;
        next.metalness = 0.35;
      } else if (name === "mat_glass") {
        next.transparent = true;
        next.opacity = 0.28;
        next.roughness = 0.06;
        next.depthWrite = false;
      }

      clonedMatCache.set(orig, next);
      if (name) materials[name] = next;
      return next;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(handleMat);
    } else if (mesh.material) {
      mesh.material = handleMat(mesh.material);
    }
  });

  const letteringNode = cloned.getObjectByName("OR25_Lettering") ?? null;
  const drsFlapNode = cloned.getObjectByName("OR25_DRS_Flap") ?? null;
  const drsFlapTextNode = cloned.getObjectByName("OR25_DRS_Flap_Text") ?? null;
  const fwLeftNode = cloned.getObjectByName("OR25_FW_Left") ?? null;
  const fwLeftTextNode = cloned.getObjectByName("OR25_FW_Left_Text") ?? null;
  const fwRightNode = cloned.getObjectByName("OR25_FW_Right") ?? null;
  const fwRightTextNode = cloned.getObjectByName("OR25_FW_Right_Text") ?? null;
  const helmetNode = cloned.getObjectByName("OR25_Helmet") ?? null;
  const steeringNode = cloned.getObjectByName("OR25_Steering") ?? null;
  const steerFL = cloned.getObjectByName("OR25_Steer_FL") ?? null;
  const steerFR = cloned.getObjectByName("OR25_Steer_FR") ?? null;
  const wheelFL = cloned.getObjectByName("OR25_Wheel_FL") ?? null;
  const wheelFR = cloned.getObjectByName("OR25_Wheel_FR") ?? null;
  const wheelRL = cloned.getObjectByName("OR25_Wheel_RL") ?? null;
  const wheelRR = cloned.getObjectByName("OR25_Wheel_RR") ?? null;

  // High-speed spinning wheel motion-blur spoke discs mounted cleanly flush on all 4 outer wheel rims!
  let wheelBlurTex = createWheelBlurTexture("#3c4048", TYRE_COMPOUNDS.inter.color);
  const wheelBlurMat = new THREE.MeshBasicMaterial({
    map: wheelBlurTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const wheelBlurGeo = new THREE.CircleGeometry(0.352, 32);
  const wheelBlurMeshes: THREE.Mesh[] = [];
  const wheelSpecs: [THREE.Object3D | null, number][] = [
    [wheelFL, -0.158],
    [wheelFR, 0.158],
    [wheelRL, -0.205],
    [wheelRR, 0.205],
  ];
  for (const [wNode, zFace] of wheelSpecs) {
    if (!wNode) continue;
    const disc = new THREE.Mesh(wheelBlurGeo, wheelBlurMat);
    disc.position.set(0, 0, zFace);
    disc.visible = false;
    disc.userData.noGtao = true;
    wNode.add(disc);
    wheelBlurMeshes.push(disc);
  }

  const customDecalGroup = new THREE.Group();
  customDecalGroup.name = "OR25_CustomDecals";
  customDecalGroup.userData.noGtao = true;
  root.add(customDecalGroup);
  let decalTextures: THREE.CanvasTexture[] = [];

  // Grounding contact shadow mesh pinned cleanly beneath the car floor
  const shadowGeo = new THREE.PlaneGeometry(5.85, 2.55);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: variant === "showroom" ? 0.82 : 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0.02, 0.022, 0);
  contactShadow.userData.noGtao = true;
  root.add(contactShadow);

  // Stretched crimson wet-asphalt tail-light reflection streak behind rear wing
  const tailReflGeo = new THREE.PlaneGeometry(4.4, 1.45);
  const tailReflMat = new THREE.MeshBasicMaterial({
    map: getTailReflectionTexture(),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const tailReflMesh = new THREE.Mesh(tailReflGeo, tailReflMat);
  tailReflMesh.rotation.x = -Math.PI / 2;
  tailReflMesh.position.set(-4.05, 0.036, 0);
  tailReflMesh.visible = variant === "race";
  tailReflMesh.userData.noGtao = true;
  root.add(tailReflMesh);

  // Directional velocity-stretched rooster-tail vortex spray plume sheets (race mode!)
  const roosterGeo = variant === "race" ? createRoosterTailGeometry() : null;
  const roosterMat = variant === "race" ? createRoosterTailMaterial() : null;
  const roosterMesh = roosterGeo && roosterMat ? new THREE.Mesh(roosterGeo, roosterMat) : null;
  if (roosterMesh) {
    roosterMesh.frustumCulled = true;
    roosterMesh.renderOrder = 3;
    roosterMesh.visible = false;
    roosterMesh.userData.noGtao = true;
    root.add(roosterMesh);
  }

  let isGhost = false;

  const applyLivery = (cfg: LiveryConfig, opts?: { suppressDecals?: boolean }) => {
    const fp = makeFinishParams(cfg.finish);

    const baseMat = materials["mat_paint_base"];
    if (baseMat) {
      baseMat.color.set(cfg.baseColor);
      baseMat.metalness = fp.metalness;
      baseMat.roughness = fp.roughness;
      if (baseMat instanceof THREE.MeshPhysicalMaterial) {
        baseMat.clearcoat = fp.clearcoat;
        baseMat.clearcoatRoughness = fp.clearcoatRoughness;
      }
    }

    const accentMat = materials["mat_paint_accent"];
    if (accentMat) {
      accentMat.color.set(cfg.accentColor);
      accentMat.roughness = Math.min(0.45, fp.roughness + 0.04);
    }

    const darkMat = materials["mat_paint_dark"];
    if (darkMat) {
      darkMat.color.set(cfg.darkColor);
      darkMat.roughness = Math.min(0.55, fp.roughness + 0.06);
    }

    const inkMat = materials["mat_paint_ink"];
    if (inkMat) inkMat.color.set(cfg.inkColor);

    const helmetMat = materials["mat_helmet_cap"];
    if (helmetMat) helmetMat.color.set(cfg.helmetColor);

    const visorMat = materials["mat_visor"];
    if (visorMat) {
      visorMat.color.set(cfg.visorColor);
      visorMat.metalness = 0.88;
      visorMat.roughness = 0.06;
    }

    const rimMat = materials["mat_rim_alu"];
    if (rimMat) rimMat.color.set(cfg.rimColor);

    const comp = TYRE_COMPOUNDS[cfg.tyreCompound];
    const stripeMat = materials["mat_tyre_stripe"];
    if (stripeMat) stripeMat.color.set(comp.color);

    // Refresh wheel motion-blur texture to match rim & compound stripe colors!
    const nextBlurTex = createWheelBlurTexture(cfg.rimColor, comp.color);
    wheelBlurMat.map = nextBlurTex;
    wheelBlurMat.needsUpdate = true;
    wheelBlurTex.dispose();
    wheelBlurTex = nextBlurTex;

    const ledMat = materials["mat_rain_led"];
    if (ledMat) ledMat.emissiveIntensity = cfg.rainLightOn ? 5.8 : 0.12;

    if (letteringNode) letteringNode.visible = cfg.useOriginalMeshText;
    if (drsFlapTextNode) drsFlapTextNode.visible = cfg.useOriginalMeshText;
    if (fwLeftTextNode) fwLeftTextNode.visible = cfg.useOriginalMeshText;
    if (fwRightTextNode) fwRightTextNode.visible = cfg.useOriginalMeshText;

    if (allowCustomDecals && !opts?.suppressDecals) {
      customDecalGroup.visible = !cfg.useOriginalMeshText && !isGhost;
      if (!cfg.useOriginalMeshText) {
        decalTextures = rebuildCustomDecals(customDecalGroup, decalTextures, cfg);
      }
    } else {
      customDecalGroup.visible = false;
    }
  };

  const applyTeamPreset = (team: TeamInfo, compound: TyreCompoundId = "inter") => {
    applyLivery(
      {
        presetId: team.no,
        teamName: team.name,
        tagline: "MOTORSPORT",
        carNumber: team.no,
        baseColor: team.base,
        accentColor: team.accent,
        darkColor: team.dark,
        inkColor: team.ink,
        helmetColor: team.helmet,
        visorColor: team.visor,
        rimColor: "#3c4048",
        finish: "gloss",
        tyreCompound: compound,
        rainLightOn: true,
        useOriginalMeshText: false,
      },
      { suppressDecals: true }
    );
  };

  const setWheelMotion = (spinRad: number, steerRad: number, speedMs = 0) => {
    if (steerFL) steerFL.rotation.y = steerRad;
    if (steerFR) steerFR.rotation.y = steerRad;
    if (steeringNode) steeringNode.rotation.x = -steerRad * 2.6;
    if (wheelFL) wheelFL.rotation.z = -spinRad;
    if (wheelFR) wheelFR.rotation.z = -spinRad;
    if (wheelRL) wheelRL.rotation.z = -spinRad;
    if (wheelRR) wheelRR.rotation.z = -spinRad;

    // Cross-fade high-speed radial spoke blur discs cleanly above 55 km/h (15 m/s)
    const blurAmt = isGhost ? 0 : Math.max(0, Math.min(0.76, (Math.abs(speedMs) - 15) / 42));
    const showBlur = blurAmt > 0.02;
    wheelBlurMat.opacity = blurAmt;
    for (const d of wheelBlurMeshes) {
      d.visible = showBlur;
    }
  };

  const setSprayDynamics = (speedMs: number, timeSec: number, weatherMult = 1.0, camDistSq?: number) => {
    if (!roosterMesh || !roosterMat) return;
    if (isGhost || speedMs < 14 || weatherMult < 0.05 || (camDistSq !== undefined && camDistSq > 140 * 140)) {
      roosterMesh.visible = false;
      return;
    }
    const speedNorm = Math.max(0, Math.min(1, (speedMs - 14) / 68));
    roosterMesh.visible = true;
    // Dynamically elongate wake length cleanly without piercing the 6.2m chase camera!
    roosterMesh.scale.set(0.45 + speedNorm * 0.52, 0.72 + speedNorm * 0.35, 0.85 + speedNorm * 0.20);
    roosterMat.uniforms.uTime.value = timeSec;
    roosterMat.uniforms.uSpeedNorm.value = speedNorm;
    roosterMat.uniforms.uOpacity.value = speedNorm * 0.24 * weatherMult;
  };

  const setRainLightIntensity = (intensity: number) => {
    const ledMat = materials["mat_rain_led"];
    if (ledMat) ledMat.emissiveIntensity = intensity;
    tailReflMat.opacity = Math.max(0.08, Math.min(0.85, intensity * 0.075));
    if (roosterMat) {
      roosterMat.uniforms.uRainGlow.value = Math.max(0.15, Math.min(1.4, intensity * 0.12));
    }
  };

  const setBrakeHeat = (heat01: number) => {
    const diskMat = materials["mat_brake_disk"];
    if (!diskMat) return;
    const h = Math.max(0, Math.min(1, heat01));
    diskMat.emissive.setRGB(1.0, 0.16 + 0.40 * h, 0.02 + 0.08 * h);
    diskMat.emissiveIntensity = h * h * 11.5;
  };

  const setDrsOpen = (open01: number) => {
    if (!drsFlapNode) return;
    const k = Math.max(0, Math.min(1, open01));
    drsFlapNode.rotation.z = k * 0.48;
  };

  const setCockpitDynamics = (steerRad: number, latG: number, longG: number) => {
    if (steeringNode) {
      steeringNode.rotation.x = -steerRad * 2.8;
    }
    if (helmetNode) {
      helmetNode.rotation.x = Math.max(-0.15, Math.min(0.15, -latG * 0.042));
      helmetNode.rotation.y = Math.max(-0.20, Math.min(0.20, steerRad * 0.42));
      helmetNode.rotation.z = Math.max(-0.10, Math.min(0.08, longG * 0.032));
    }
  };

  const setWingDamageVisual = (healthPct: number, side: -1 | 1) => {
    const primary = side > 0 ? fwLeftNode : fwRightNode;
    const secondary = side > 0 ? fwRightNode : fwLeftNode;
    if (healthPct >= 82) {
      if (fwLeftNode) {
        fwLeftNode.visible = true;
        fwLeftNode.rotation.set(0, 0, 0);
      }
      if (fwRightNode) {
        fwRightNode.visible = true;
        fwRightNode.rotation.set(0, 0, 0);
      }
      return;
    }
    if (primary) {
      if (healthPct < 55) {
        primary.visible = false;
      } else {
        primary.visible = true;
        const bend = (82 - healthPct) / 27;
        primary.rotation.set(0.26 * bend * side, -0.18 * bend * side, -0.22 * bend);
      }
    }
    if (secondary) {
      secondary.visible = true;
      if (healthPct < 45) {
        secondary.rotation.set(-0.14 * side, 0.12 * side, -0.15);
      } else {
        secondary.rotation.set(0, 0, 0);
      }
    }
  };

  const setContactShadowVisible = (visible: boolean) => {
    contactShadow.visible = visible && !isGhost;
  };

  const setGhostMode = (enabled: boolean, tintColor = "#11f2d7") => {
    isGhost = enabled;
    contactShadow.visible = !enabled;
    tailReflMesh.visible = !enabled && variant === "race";
    if (enabled) customDecalGroup.visible = false;
    if (roosterMesh) roosterMesh.visible = false;
    for (const d of wheelBlurMeshes) d.visible = false;
    if (enabled) {
      cloned.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      });
    }
    for (const mat of clonedMatCache.values()) {
      mat.transparent = enabled;
      mat.opacity = enabled ? 0.34 : 1.0;
      mat.depthWrite = !enabled;
      if (enabled) {
        mat.color.set(tintColor);
        mat.emissive.set(tintColor);
        mat.emissiveIntensity = 0.75;
      }
    }
  };

  const prewarmVisuals = (active: boolean) => {
    if (roosterMesh) roosterMesh.visible = active;
    for (const d of wheelBlurMeshes) d.visible = active;
  };

  const dispose = () => {
    while (customDecalGroup.children.length > 0) {
      const child = customDecalGroup.children[0];
      customDecalGroup.remove(child);
      if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
      const mat = (child as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    }
    for (const t of decalTextures) t.dispose();
    wheelBlurTex.dispose();
    wheelBlurGeo.dispose();
    wheelBlurMat.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    tailReflGeo.dispose();
    tailReflMat.dispose();
    roosterGeo?.dispose();
    roosterMat?.dispose();
    for (const mat of clonedMatCache.values()) mat.dispose();
    clonedMatCache.clear();
  };

  return {
    root,
    materials,
    letteringNode,
    steerFL,
    steerFR,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    customDecalGroup,
    decalTextures,
    applyLivery,
    applyTeamPreset,
    setWheelMotion,
    setSprayDynamics,
    setRainLightIntensity,
    setBrakeHeat,
    setDrsOpen,
    setCockpitDynamics,
    setWingDamageVisual,
    setContactShadowVisible,
    setGhostMode,
    prewarmVisuals,
    dispose,
  };
}
