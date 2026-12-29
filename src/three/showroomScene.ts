import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { PhysicalCamera, WebGLPathTracer } from "three-gpu-pathtracer";
import { createOR25Car, type OR25CarInstance } from "./carFactory";
import { createPostFxPipeline } from "./postfx";
import type { LiveryConfig, PathTracerStatus, ShowroomCamPreset, ShowroomMood } from "../types";

export interface AeroHotspotProjection {
  id: string;
  label: string;
  title: string;
  detail: string;
  preset: ShowroomCamPreset;
  x: number;
  y: number;
  visible: boolean;
}

export interface ShowroomController {
  applyLivery: (cfg: LiveryConfig) => void;
  setMood: (mood: ShowroomMood) => void;
  setCameraPreset: (preset: ShowroomCamPreset) => void;
  setWheelSpeedKmh: (kmh: number) => void;
  setSteerDeg: (deg: number) => void;
  setAutoRotate: (enabled: boolean) => void;
  setCinemaReel: (enabled: boolean) => void;
  setGarageBackdrop: (enabled: boolean) => void;
  setPathTracingEnabled: (enabled: boolean) => Promise<void>;
  setPathTracerLens: (opts: { fStop?: number; targetSamples?: number; focusOffset?: number; resetFocus?: boolean }) => void;
  capturePng: () => string;
  dispose: () => void;
}

const AERO_HOTSPOTS: {
  id: string;
  label: string;
  title: string;
  detail: string;
  preset: ShowroomCamPreset;
  pos: THREE.Vector3;
}[] = [
  {
    id: "wing",
    label: "前翼总成",
    title: "四片式地面效应前翼",
    detail: "参考 FIA 2025 §3.4 气动包络设计，端板涡流发生器引导前轮乱流外洗，保证高速入弯前轴下压力。",
    preset: "front",
    pos: new THREE.Vector3(2.45, 0.28, 0.42),
  },
  {
    id: "helmet",
    label: "头盔与 Halo",
    title: "Bell HP77 面罩 + 钛合金 Halo",
    detail: "曲面碳纤维防滚护栏与电镀防雾面罩，座舱方向盘内置换挡 LED 与多路旋钮。",
    preset: "cockpit",
    pos: new THREE.Vector3(-0.08, 0.94, 0.08),
  },
  {
    id: "tyre",
    label: "湿地配方胎",
    title: "18 寸半雨胎 / 全雨胎排水沟槽",
    detail: "300 km/h 极速下每条轮胎可排开数十升积水；在 L1 切换的轮胎配方会真实改变 L3 赛道湿地抓地力。",
    preset: "wheel",
    pos: new THREE.Vector3(1.76, 0.45, 0.85),
  },
  {
    id: "diffuser",
    label: "扩散器与雨灯",
    title: "文丘里隧道扩散器 + FIA 雨灯",
    detail: "底部文丘里通道在车尾形成强烈低压抽吸区，湿地行驶时卷起标志性尾流雾柱，制动时雨灯高频爆闪。",
    preset: "rear",
    pos: new THREE.Vector3(-2.15, 0.56, 0.0),
  },
];

const CAMERA_PRESETS: Record<ShowroomCamPreset, { pos: [number, number, number]; target: [number, number, number]; fov: number }> = {
  hero: { pos: [5.55, 1.54, 4.45], target: [1.12, 0.44, -0.45], fov: 36 },
  front: { pos: [5.05, 0.72, 0.55], target: [0.45, 0.42, 0], fov: 32 },
  cockpit: { pos: [0.45, 1.24, 1.55], target: [-0.08, 0.78, 0], fov: 32 },
  rear: { pos: [-4.65, 1.22, 2.75], target: [-0.25, 0.46, 0], fov: 36 },
  top: { pos: [0.55, 6.4, 0.01], target: [0.55, 0.35, 0], fov: 38 },
  wheel: { pos: [2.65, 0.58, 2.18], target: [1.62, 0.38, 0.58], fov: 34 },
};

const MOOD_CONFIG: Record<
  ShowroomMood,
  {
    bg: string;
    fog: string;
    fogDensity: number;
    envIntensity: number;
    keyColor: string;
    keyIntensity: number;
    keyPos: [number, number, number];
    rimColor: string;
    rimIntensity: number;
    gantryColor: string;
    gantryIntensity: number;
    showRain: boolean;
    floorOpacity: number;
    floorRoughness: number;
  }
> = {
  rain_pit: {
    bg: "#0f161f",
    fog: "#0f161f",
    fogDensity: 0.022,
    envIntensity: 1.15,
    keyColor: "#dce8f8",
    keyIntensity: 2.35,
    keyPos: [5, 7, 4],
    rimColor: "#48a6c9",
    rimIntensity: 2.0,
    gantryColor: "#e6f2ff",
    gantryIntensity: 4.6,
    showRain: true,
    floorOpacity: 0.66,
    floorRoughness: 0.14,
  },
  overcast: {
    bg: "#2d3946",
    fog: "#2d3946",
    fogDensity: 0.016,
    envIntensity: 1.45,
    keyColor: "#eef4fa",
    keyIntensity: 2.45,
    keyPos: [6, 9, 5],
    rimColor: "#a2bfd6",
    rimIntensity: 1.2,
    gantryColor: "#d8e6f5",
    gantryIntensity: 2.4,
    showRain: true,
    floorOpacity: 0.72,
    floorRoughness: 0.22,
  },
  dusk: {
    bg: "#17121e",
    fog: "#191421",
    fogDensity: 0.018,
    envIntensity: 0.92,
    keyColor: "#ff9b4a",
    keyIntensity: 3.5,
    keyPos: [-8, 3.2, 6],
    rimColor: "#4f7cff",
    rimIntensity: 2.3,
    gantryColor: "#ffcb8c",
    gantryIntensity: 2.9,
    showRain: false,
    floorOpacity: 0.70,
    floorRoughness: 0.18,
  },
  studio: {
    bg: "#1f252d",
    fog: "#1f252d",
    fogDensity: 0.012,
    envIntensity: 1.5,
    keyColor: "#ffffff",
    keyIntensity: 2.9,
    keyPos: [4, 8, 5],
    rimColor: "#dce6f2",
    rimIntensity: 1.8,
    gantryColor: "#ffffff",
    gantryIntensity: 5.2,
    showRain: false,
    floorOpacity: 0.78,
    floorRoughness: 0.28,
  },
};

export async function mountShowroomScene(
  container: HTMLElement,
  initialLivery: LiveryConfig,
  initialMood: ShowroomMood,
  onHotspotsUpdate?: (pins: AeroHotspotProjection[]) => void,
  onPathTracerUpdate?: (status: PathTracerStatus) => void,
  onReady?: () => void,
  initialGarageBackdrop = true
): Promise<ShowroomController> {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = "viewport-canvas";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2("#0f161f", 0.022);
  scene.fog = fog;
  scene.background = new THREE.Color("#0f161f");

  const camera = new THREE.PerspectiveCamera(36, container.clientWidth / container.clientHeight, 0.08, 180);
  camera.position.set(...CAMERA_PRESETS.hero.pos);

  const postfx = createPostFxPipeline(renderer, scene, camera, container.clientWidth, container.clientHeight, {
    strength: 0.34,
    radius: 0.48,
    threshold: 0.96,
    enableGtao: true,
    gtaoRadius: 0.45,
    gtaoIntensity: 0.40,
  });

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.target.set(...CAMERA_PRESETS.hero.target);
  controls.minDistance = 1.65;
  controls.maxDistance = 14.5;
  controls.maxPolarAngle = Math.PI * 0.488;
  controls.autoRotate = false;
  controls.autoRotateSpeed = 0.65;

  // Retain BOTH PMREM (fast 60fps raster) AND raw equirectangular HDR (GPU Path Tracing MIS CDF!)
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  let envRT: THREE.WebGLRenderTarget | null = null;
  let rawHdrTex: THREE.DataTexture | null = null;
  const hdrLoadedPromise = new Promise<void>((resolve) => {
    new RGBELoader().load(
      "/textures/overcast_sky_2k.hdr",
      (hdrTex) => {
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        rawHdrTex = hdrTex;
        envRT = pmrem.fromEquirectangular(hdrTex);
        scene.environment = envRT.texture;
        resolve();
      },
      undefined,
      () => resolve()
    );
  });

  // Studio lights
  const hemiLight = new THREE.HemisphereLight("#c9dff4", "#1a222c", 0.78);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight("#dce8f8", 2.35);
  keyLight.position.set(5, 7, 4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 25;
  keyLight.shadow.camera.left = -4.5;
  keyLight.shadow.camera.right = 4.5;
  keyLight.shadow.camera.top = 4.5;
  keyLight.shadow.camera.bottom = -4.5;
  keyLight.shadow.bias = -0.0004;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight("#48a6c9", 2.0);
  rimLight.position.set(-6, 3.8, -5);
  scene.add(rimLight);

  const bounceLight = new THREE.PointLight("#6085a8", 1.25, 9);
  bounceLight.position.set(0, 0.45, 2.2);
  scene.add(bounceLight);

  // Real-time Wet Studio Mirror Reflector (used in 60fps Raster mode; replaced by true bounced rays in Path Tracing!)
  const reflectorGeo = new THREE.CircleGeometry(18, 64);
  const mirrorFloor = new Reflector(reflectorGeo, {
    clipBias: 0.003,
    textureWidth: 512,
    textureHeight: 512,
    color: 0x5c6e80,
  });
  mirrorFloor.rotation.x = -Math.PI / 2;
  mirrorFloor.position.y = -0.004;
  scene.add(mirrorFloor);

  // Poly Haven wet asphalt studio floor
  const texLoader = new THREE.TextureLoader();
  const [asphDiff, asphNor, asphRough] = await Promise.all([
    texLoader.loadAsync("/textures/asphalt_diff.jpg"),
    texLoader.loadAsync("/textures/asphalt_nor.jpg"),
    texLoader.loadAsync("/textures/asphalt_rough.jpg"),
  ]);
  asphDiff.colorSpace = THREE.SRGBColorSpace;
  for (const t of [asphDiff, asphNor, asphRough]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(16, 16);
    t.anisotropy = 8;
  }

  const floorMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#1f2731"),
    map: asphDiff,
    normalMap: asphNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: asphRough,
    roughness: 0.14,
    metalness: 0.12,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.25,
    transparent: true,
    opacity: 0.66,
  });
  const floorGeo = new THREE.CircleGeometry(46, 72);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = 0.001;
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  // Pit-box grid markings
  const bayGroup = new THREE.Group();
  const lineMat = new THREE.MeshStandardMaterial({
    color: "#b8c7d4",
    roughness: 0.45,
    transparent: true,
    opacity: 0.28,
  });
  const redMarkMat = new THREE.MeshStandardMaterial({
    color: "#e91909",
    roughness: 0.35,
    transparent: true,
    opacity: 0.78,
  });
  const mkStrip = (w: number, d: number, x: number, z: number, mat = lineMat) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.004, z);
    bayGroup.add(m);
  };
  mkStrip(6.8, 0.045, 0, 1.55);
  mkStrip(6.8, 0.045, 0, -1.55);
  mkStrip(0.045, 3.1, 3.4, 0);
  mkStrip(0.045, 3.1, -3.4, 0);
  mkStrip(0.09, 2.2, 2.95, 0, redMarkMat);
  scene.add(bayGroup);

  // Overhead pit-lane illuminated LED softbox gantry (acts as real physical area lights in Path Tracing!)
  const gantryGroup = new THREE.Group();
  const trussMat = new THREE.MeshStandardMaterial({ color: "#1d232b", metalness: 0.75, roughness: 0.35 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    emissive: new THREE.Color("#e6f2ff"),
    emissiveIntensity: 4.6,
    roughness: 0.15,
  });
  for (const zOff of [-2.2, 0, 2.2]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.07, 0.14), trussMat);
    rail.position.set(0, 4.15, zOff);
    gantryGroup.add(rail);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.035, 0.24), lampMat);
    lamp.position.set(0, 4.10, zOff);
    gantryGroup.add(lamp);
  }
  for (const [x, z] of [
    [-7.8, -4.8],
    [-7.8, 4.8],
    [7.8, -4.8],
    [7.8, 4.8],
  ]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.4, 0.16), trussMat);
    post.position.set(x, 2.2, z);
    gantryGroup.add(post);
  }
  scene.add(gantryGroup);

  // Real Blender Pit Garage Architectural Backdrop (center bay + side bays; side bays hide in PT for fast BVH!)
  const srDraco = new DRACOLoader();
  srDraco.setDecoderPath("/draco/");
  const srGltf = new GLTFLoader();
  srGltf.setDRACOLoader(srDraco);
  const garageBackdropGroup = new THREE.Group();
  garageBackdropGroup.position.set(0, -0.02, -4.85);
  let garageEnabled = initialGarageBackdrop;
  let centerBay: THREE.Group | null = null;
  let leftBay: THREE.Group | null = null;
  let rightBay: THREE.Group | null = null;
  const teamMats: THREE.MeshStandardMaterial[] = [];

  try {
    const [garageGltf, concDiff, concNor] = await Promise.all([
      srGltf.loadAsync("/models/venue_garage.glb"),
      texLoader.loadAsync("/textures/concrete_diff.jpg"),
      texLoader.loadAsync("/textures/concrete_nor.jpg"),
    ]);
    concDiff.colorSpace = THREE.SRGBColorSpace;
    for (const t of [concDiff, concNor]) {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(0.35, 0.35);
      t.anisotropy = 4;
    }

    const upgradeBay = (tpl: THREE.Group, xPos: number, tintHex: string) => {
      const clone = tpl.clone(true);
      const cache = new Map<THREE.Material, THREE.Material>();
      clone.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.receiveShadow = true;
        const mapM = (orig: THREE.Material) => {
          if (cache.has(orig)) return cache.get(orig)!;
          const src = orig as THREE.MeshStandardMaterial;
          const name = src.name || "";
          let next: THREE.Material;
          if (name === "mat_venue_glass" || name === "mat_venue_greyglass") {
            const isDark = name === "mat_venue_greyglass";
            next = new THREE.MeshPhysicalMaterial({
              name,
              color: new THREE.Color(isDark ? "#1a2630" : "#3a5666"),
              metalness: isDark ? 0.35 : 0.22,
              roughness: isDark ? 0.09 : 0.06,
              clearcoat: 0.92,
              clearcoatRoughness: 0.05,
              envMapIntensity: 1.65,
              transparent: true,
              opacity: isDark ? 0.86 : 0.58,
            });
          } else {
            const std = src.clone();
            if (name === "mat_venue_concrete" || name === "mat_venue_concrete_light") {
              std.map = concDiff;
              std.normalMap = concNor;
              std.normalScale = new THREE.Vector2(0.65, 0.65);
              std.roughness = 0.78;
            } else if (name === "mat_venue_team" || name.startsWith("Team bay")) {
              std.color.set(tintHex);
              std.roughness = 0.32;
              std.metalness = 0.24;
              if (xPos === 0) teamMats.push(std);
            } else if (name === "mat_venue_cool") {
              std.emissive.set("#dceeff");
              std.emissiveIntensity = 3.2;
            } else if (name === "mat_venue_warm") {
              std.emissive.set("#ffb05e");
              std.emissiveIntensity = 3.0;
            } else if (name === "mat_venue_led") {
              std.emissive.set("#b8e6ff");
              std.emissiveIntensity = 2.6;
            }
            std.envMapIntensity = 1.15;
            next = std;
          }
          cache.set(orig, next);
          return next;
        };
        if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(mapM);
        else if (mesh.material) mesh.material = mapM(mesh.material);
      });
      clone.position.x = xPos;
      return clone;
    };

    centerBay = upgradeBay(garageGltf.scene, 0, initialLivery.baseColor);
    leftBay = upgradeBay(garageGltf.scene, -12, "#1c2630");
    rightBay = upgradeBay(garageGltf.scene, 12, "#1c2630");
    garageBackdropGroup.add(centerBay, leftBay, rightBay);
    scene.add(garageBackdropGroup);
  } catch {
    // Gracefully fall back to dark truss studio if garage fails to load
  }

  // Falling studio rain streaks
  const rainCount = 650;
  const rainPos = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    const rx = (Math.random() - 0.5) * 18;
    const ry = Math.random() * 7;
    const rz = (Math.random() - 0.5) * 18;
    rainPos[i * 6 + 0] = rx;
    rainPos[i * 6 + 1] = ry;
    rainPos[i * 6 + 2] = rz;
    rainPos[i * 6 + 3] = rx - 0.04;
    rainPos[i * 6 + 4] = ry - 0.28;
    rainPos[i * 6 + 5] = rz + 0.015;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: "#b7d3ea",
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  scene.add(rainLines);

  // High-detail Blender OR-25 showroom car
  const car: OR25CarInstance = await createOR25Car("showroom");
  car.applyLivery(initialLivery);
  let lastMeshTextFlag = initialLivery.useOriginalMeshText;
  scene.add(car.root);

  let wheelSpeedKmh = 0;
  let steerRad = 0;
  let spinAccum = 0;
  let cinemaReel = false;
  let cinemaClock = 0;
  let camAnim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startFov: number;
    endFov: number;
    t: number;
  } | null = null;

  // --- Route B: Real-Time GPU Path Tracing Studio State ---
  let ptEnabled = false;
  let ptPhase: PathTracerStatus["phase"] = "off";
  let pathTracer: WebGLPathTracer | null = null;
  let ptCamera: PhysicalCamera | null = null;
  let ptFStop = 2.8;
  let ptTargetSamples = 128;
  let ptFocusOffset = 0;
  let ptLockedFocusDist: number | null = null;
  let ptFocusReticle: { x: number; y: number; id: number } | null = null;
  let ptReticleSeq = 0;
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let lastPtEmit = 0;
  let ptForceCamSync = false;
  const lastPtCamPos = new THREE.Vector3();
  const lastPtCamQuat = new THREE.Quaternion();
  let lastPtCamFov = 36;
  const ptOrthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** Work around three-gpu-pathtracer@0.0.23 dispose() typo (`_renderQuad` vs `_quad`) safely without leaks! */
  const safeDisposePathTracer = (pt: WebGLPathTracer | null) => {
    if (!pt) return;
    const raw = pt as unknown as {
      _quad?: { dispose?: () => void; material?: { dispose?: () => void } };
      _pathTracer?: { dispose?: () => void };
      _lowResPathTracer?: { dispose?: () => void };
      _internalBackground?: { dispose?: () => void } | null;
      _colorBackground?: { dispose?: () => void } | null;
    };
    try {
      raw._quad?.dispose?.();
      raw._quad?.material?.dispose?.();
      raw._pathTracer?.dispose?.();
      raw._lowResPathTracer?.dispose?.();
      raw._internalBackground?.dispose?.();
      raw._colorBackground?.dispose?.();
    } catch {
      // Never allow cleanup errors to block UI state transitions
    }
  };

  /** Patch three-gpu-pathtracer@0.0.23 compileMaterial() for Three.js r172 (passes valid camera & prevents compile deadlock). */
  const patchPathTracerCompiler = (pt: WebGLPathTracer) => {
    type PtSub = {
      _compilePromise: Promise<unknown> | null;
      compileMaterial: () => Promise<void>;
      _fsQuad: { _mesh: THREE.Mesh };
    };
    const raw = pt as unknown as { _pathTracer: PtSub; _lowResPathTracer: PtSub };
    const patch = (sub: PtSub) => {
      sub._compilePromise = null;
      sub.compileMaterial = () => {
        try {
          renderer.compile(sub._fsQuad._mesh, ptOrthoCam);
        } catch {
          // WebGLRenderer compiles cleanly on first render call
        }
        return Promise.resolve();
      };
    };
    patch(raw._pathTracer);
    patch(raw._lowResPathTracer);
  };

  const emitPtStatus = (errorMessage?: string) => {
    const baseDist = ptLockedFocusDist !== null ? ptLockedFocusDist : camera.position.distanceTo(controls.target);
    const focusDist = Math.max(0.6, baseDist + ptFocusOffset);
    onPathTracerUpdate?.({
      enabled: ptEnabled,
      phase: ptPhase,
      samples: pathTracer ? Math.floor(pathTracer.samples) : 0,
      targetSamples: ptTargetSamples,
      fStop: ptFStop,
      focusDistance: Number(focusDist.toFixed(2)),
      focusLocked: ptLockedFocusDist !== null,
      focusOffset: Number(ptFocusOffset.toFixed(2)),
      focusReticle: ptFocusReticle,
      errorMessage,
    });
  };

  const syncPhysicalCamera = () => {
    if (!ptCamera) return;
    ptCamera.copy(camera);
    ptCamera.aspect = camera.aspect;
    ptCamera.fov = camera.fov;
    ptCamera.fStop = ptFStop;
    ptCamera.apertureBlades = 9;
    const baseDist = ptLockedFocusDist !== null ? ptLockedFocusDist : camera.position.distanceTo(controls.target);
    ptCamera.focusDistance = Math.max(0.6, baseDist + ptFocusOffset);
    ptCamera.updateProjectionMatrix();
    ptCamera.updateMatrixWorld();
    lastPtCamPos.copy(camera.position);
    lastPtCamQuat.copy(camera.quaternion);
    lastPtCamFov = camera.fov;
  };

  const applyStudioFloorAndLights = (mood: ShowroomMood, forPathTracing: boolean) => {
    const m = MOOD_CONFIG[mood];
    scene.background = new THREE.Color(m.bg);
    fog.color.set(m.fog);
    fog.density = m.fogDensity;
    scene.environmentIntensity = forPathTracing ? m.envIntensity * 1.15 : m.envIntensity;
    keyLight.color.set(m.keyColor);
    keyLight.intensity = forPathTracing ? m.keyIntensity * 0.92 : m.keyIntensity;
    keyLight.position.set(...m.keyPos);
    rimLight.color.set(m.rimColor);
    rimLight.intensity = m.rimIntensity;
    lampMat.emissive.set(m.gantryColor);
    lampMat.emissiveIntensity = forPathTracing ? m.gantryIntensity * 2.2 : m.gantryIntensity;

    garageBackdropGroup.visible = garageEnabled;
    if (centerBay) centerBay.visible = garageEnabled;
    if (leftBay) leftBay.visible = garageEnabled && !forPathTracing;
    if (rightBay) rightBay.visible = garageEnabled && !forPathTracing;

    if (forPathTracing) {
      mirrorFloor.visible = false;
      rainLines.visible = false;
      car.setContactShadowVisible(false);
      floorMat.transparent = false;
      floorMat.opacity = 1.0;
      floorMat.roughness = Math.min(0.16, m.floorRoughness * 0.58);
      floorMat.clearcoat = 1.0;
      floorMat.clearcoatRoughness = 0.035;
      floorMat.needsUpdate = true;
      if (rawHdrTex) scene.environment = rawHdrTex;
    } else {
      mirrorFloor.visible = true;
      rainLines.visible = m.showRain;
      car.setContactShadowVisible(true);
      floorMat.transparent = true;
      floorMat.opacity = m.floorOpacity;
      floorMat.roughness = m.floorRoughness;
      floorMat.clearcoat = 0.85;
      floorMat.clearcoatRoughness = 0.08;
      floorMat.needsUpdate = true;
      if (envRT) scene.environment = envRT.texture;
    }
  };

  let activeMood: ShowroomMood = initialMood;
  const setMood = (mood: ShowroomMood) => {
    activeMood = mood;
    applyStudioFloorAndLights(mood, ptEnabled);
    if (ptEnabled && pathTracer && ptPhase !== "building") {
      pathTracer.updateEnvironment();
      pathTracer.updateLights();
      pathTracer.updateMaterials();
      ptPhase = "rendering";
      emitPtStatus();
    }
  };
  setMood(initialMood);

  const rebuildPathTracerScene = () => {
    if (!pathTracer || !ptCamera) return;
    syncPhysicalCamera();
    pathTracer.setScene(scene, ptCamera);
    ptPhase = "rendering";
    emitPtStatus();
  };

  const setPathTracingEnabled = async (enabled: boolean) => {
    if (enabled === ptEnabled) return;
    if (!enabled) {
      ptEnabled = false;
      ptPhase = "off";
      ptLockedFocusDist = null;
      ptFocusOffset = 0;
      ptFocusReticle = null;
      safeDisposePathTracer(pathTracer);
      pathTracer = null;
      ptCamera = null;
      applyStudioFloorAndLights(activeMood, false);
      emitPtStatus();
      return;
    }

    // Enter GPU Path Tracing Studio Mode!
    ptEnabled = true;
    ptPhase = "building";
    cinemaReel = false;
    controls.autoRotate = false;
    camAnim = null;
    emitPtStatus();

    try {
      await hdrLoadedPromise;
      const mod = await import("three-gpu-pathtracer");
      if (!ptEnabled || disposed) return;

      applyStudioFloorAndLights(activeMood, true);

      ptCamera = new mod.PhysicalCamera(camera.fov, camera.aspect, camera.near, camera.far);
      syncPhysicalCamera();

      const pt = new mod.WebGLPathTracer(renderer);
      patchPathTracerCompiler(pt);
      pt.bounces = 5;
      pt.transmissiveBounces = 4;
      pt.multipleImportanceSampling = true;
      pt.filterGlossyFactor = 0.5;
      pt.renderScale = 1.0;
      pt.dynamicLowRes = false;
      pt.minSamples = 1;
      pt.renderDelay = 0;
      pt.fadeDuration = 0;
      pt.tiles.set(2, 2);
      pt.textureSize.set(1024, 1024);

      // Let the UI paint "BUILDING BVH..." cleanly before compiling the GPU BVH
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (!ptEnabled || disposed) {
        safeDisposePathTracer(pt);
        return;
      }

      pt.setScene(scene, ptCamera);
      pathTracer = pt;
      ptForceCamSync = false;
      ptPhase = "rendering";
      emitPtStatus();
    } catch (err) {
      ptEnabled = false;
      ptPhase = "error";
      applyStudioFloorAndLights(activeMood, false);
      emitPtStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const setCameraPreset = (preset: ShowroomCamPreset) => {
    const p = CAMERA_PRESETS[preset];
    if (ptEnabled) {
      // Snap cleanly in Path Tracing mode so samples converge immediately!
      ptLockedFocusDist = null;
      ptFocusOffset = 0;
      ptFocusReticle = null;
      camera.position.set(...p.pos);
      controls.target.set(...p.target);
      camera.fov = p.fov;
      camera.updateProjectionMatrix();
      controls.update();
      ptForceCamSync = true;
      return;
    }
    camAnim = {
      startPos: camera.position.clone(),
      endPos: new THREE.Vector3(...p.pos),
      startTarget: controls.target.clone(),
      endTarget: new THREE.Vector3(...p.target),
      startFov: camera.fov,
      endFov: p.fov,
      t: 0,
    };
  };

  const onControlStart = () => {
    camAnim = null;
    cinemaReel = false;
  };
  controls.addEventListener("start", onControlStart);

  // Click-to-focus raycasting in GPU Path Tracing Studio mode
  let downX = 0;
  let downY = 0;
  let downButton = -1;
  const onPointerDown = (e: PointerEvent) => {
    downX = e.clientX;
    downY = e.clientY;
    downButton = e.button;
  };
  const isVisibleFocusableObject = (obj: THREE.Object3D): boolean => {
    if (obj.userData?.noGtao) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (
      !ptEnabled ||
      !pathTracer ||
      !ptCamera ||
      ptPhase === "building" ||
      downButton !== 0 ||
      Math.hypot(e.clientX - downX, e.clientY - downY) >= 5
    ) {
      return;
    }
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects([car.root, floorMesh], true);
    const hit = hits.find((h) => isVisibleFocusableObject(h.object));
    if (hit) {
      ptLockedFocusDist = Math.max(0.6, hit.distance);
      ptFocusOffset = 0;
      ptFocusReticle = { x: e.clientX - rect.left, y: e.clientY - rect.top, id: ++ptReticleSeq };
      syncPhysicalCamera();
      pathTracer.updateCamera();
      ptPhase = "rendering";
      emitPtStatus();
    }
  };
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointerup", onPointerUp);

  const onResize = () => {
    if (!container.clientWidth || !container.clientHeight) return;
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
    postfx.resize(container.clientWidth, container.clientHeight);
    if (ptEnabled && pathTracer && ptCamera) {
      ptForceCamSync = true;
    }
  };
  window.addEventListener("resize", onResize);

  const _projVec = new THREE.Vector3();
  let rafId = 0;
  let lastTs = performance.now();
  let lastPinEmit = 0;
  let disposed = false;

  const tick = (now: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;

    if (ptEnabled && pathTracer && ptCamera && ptPhase !== "building") {
      controls.update();
      const camMoved =
        ptForceCamSync ||
        camera.position.distanceToSquared(lastPtCamPos) > 1e-6 ||
        Math.abs(camera.quaternion.dot(lastPtCamQuat)) < 0.999998 ||
        Math.abs(camera.fov - lastPtCamFov) > 1e-3;
      if (camMoved) {
        ptForceCamSync = false;
        syncPhysicalCamera();
        pathTracer.updateCamera();
        ptPhase = "rendering";
      }

      if (pathTracer.samples < ptTargetSamples) {
        pathTracer.renderSample();
        if (pathTracer.samples >= ptTargetSamples) {
          ptPhase = "converged";
          emitPtStatus();
        } else if (now - lastPtEmit >= 120) {
          lastPtEmit = now;
          emitPtStatus();
        }
      }
    } else {
      if (cinemaReel) {
        cinemaClock += dt;
        const segDur = 5.5;
        const segs: { from: [number, number, number]; to: [number, number, number]; look: [number, number, number]; fov: number }[] = [
          { from: [5.4, 0.72, 2.2], to: [4.2, 1.05, 3.8], look: [0.85, 0.44, 0], fov: 34 },
          { from: [1.35, 1.32, 2.05], to: [-0.85, 1.18, 1.85], look: [-0.08, 0.76, 0], fov: 30 },
          { from: [-4.6, 0.85, 1.9], to: [-3.9, 1.35, 3.1], look: [-0.5, 0.48, 0], fov: 35 },
          { from: [4.6, 2.55, 4.9], to: [5.55, 1.54, 4.45], look: [1.1, 0.44, -0.4], fov: 36 },
        ];
        const segIdx = Math.floor(cinemaClock / segDur) % segs.length;
        const u = (cinemaClock % segDur) / segDur;
        const smoothU = u * u * (3 - 2 * u);
        const seg = segs[segIdx];
        camera.position.set(
          seg.from[0] + (seg.to[0] - seg.from[0]) * smoothU,
          seg.from[1] + (seg.to[1] - seg.from[1]) * smoothU,
          seg.from[2] + (seg.to[2] - seg.from[2]) * smoothU
        );
        controls.target.set(...seg.look);
        camera.fov = THREE.MathUtils.lerp(camera.fov, seg.fov, 0.08);
        camera.updateProjectionMatrix();
      } else if (camAnim) {
        camAnim.t = Math.min(1, camAnim.t + dt * 2.1);
        const e = 1 - Math.pow(1 - camAnim.t, 3);
        camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, e);
        controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, e);
        camera.fov = camAnim.startFov + (camAnim.endFov - camAnim.startFov) * e;
        camera.updateProjectionMatrix();
        if (camAnim.t >= 1) camAnim = null;
      }

      const speedMs = wheelSpeedKmh / 3.6;
      if (wheelSpeedKmh > 0.5) {
        spinAccum += (speedMs * dt) / 0.358;
        const scrollStep = speedMs * dt * 0.22;
        asphDiff.offset.x = (asphDiff.offset.x - scrollStep) % 1;
        asphNor.offset.x = asphDiff.offset.x;
        asphRough.offset.x = asphDiff.offset.x;
      }
      car.setWheelMotion(spinAccum, steerRad, speedMs);

      if (rainLines.visible) {
        const attr = rainGeo.getAttribute("position") as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const fall = 11.5 * dt;
        for (let i = 0; i < rainCount; i++) {
          const idx = i * 6;
          arr[idx + 1] -= fall;
          arr[idx + 4] -= fall;
          if (arr[idx + 1] < 0) {
            const ny = 6.5 + Math.random() * 1.2;
            arr[idx + 1] = ny;
            arr[idx + 4] = ny - 0.28;
          }
        }
        attr.needsUpdate = true;
      }

      controls.update();
      postfx.setDynamics(now * 0.001, Math.min(1, wheelSpeedKmh / 280) * 0.25, activeMood === "dusk" ? 0.8 : 0);
      postfx.render();
    }

    // Project 3D Aero Spec Hotspots to screen space at ~30Hz
    if (onHotspotsUpdate && now - lastPinEmit >= 33) {
      lastPinEmit = now;
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      const pins: AeroHotspotProjection[] = AERO_HOTSPOTS.map((hs) => {
        _projVec.copy(hs.pos).project(camera);
        const visible =
          _projVec.z < 1 && _projVec.x > -0.95 && _projVec.x < 0.72 && _projVec.y > -0.88 && _projVec.y < 0.85;
        return {
          id: hs.id,
          label: hs.label,
          title: hs.title,
          detail: hs.detail,
          preset: hs.preset,
          x: (_projVec.x * 0.5 + 0.5) * cw,
          y: (-_projVec.y * 0.5 + 0.5) * ch,
          visible,
        };
      });
      onHotspotsUpdate(pins);
    }
  };

  onReady?.();
  rafId = requestAnimationFrame(tick);

  return {
    applyLivery: (cfg) => {
      const geoChanged = cfg.useOriginalMeshText !== lastMeshTextFlag || !cfg.useOriginalMeshText;
      lastMeshTextFlag = cfg.useOriginalMeshText;
      car.applyLivery(cfg);
      for (const tm of teamMats) tm.color.set(cfg.baseColor);
      if (ptEnabled && pathTracer && ptPhase !== "building") {
        if (geoChanged) {
          rebuildPathTracerScene();
        } else {
          pathTracer.updateMaterials();
          ptPhase = "rendering";
          emitPtStatus();
        }
      }
    },
    setMood,
    setCameraPreset,
    setWheelSpeedKmh: (kmh) => {
      wheelSpeedKmh = kmh;
    },
    setSteerDeg: (deg) => {
      steerRad = THREE.MathUtils.degToRad(deg);
      if (ptEnabled && pathTracer && ptPhase !== "building") {
        car.setWheelMotion(spinAccum, steerRad, 0);
        rebuildPathTracerScene();
      }
    },
    setAutoRotate: (enabled) => {
      controls.autoRotate = enabled;
      if (enabled) cinemaReel = false;
    },
    setCinemaReel: (enabled) => {
      cinemaReel = enabled;
      if (enabled) {
        controls.autoRotate = false;
        camAnim = null;
      }
    },
    setGarageBackdrop: (enabled) => {
      garageEnabled = enabled;
      applyStudioFloorAndLights(activeMood, ptEnabled);
      if (ptEnabled && pathTracer && ptPhase !== "building") {
        rebuildPathTracerScene();
      }
    },
    setPathTracingEnabled,
    setPathTracerLens: (opts) => {
      if (opts.fStop !== undefined) ptFStop = opts.fStop;
      if (opts.targetSamples !== undefined) ptTargetSamples = opts.targetSamples;
      if (opts.focusOffset !== undefined) ptFocusOffset = opts.focusOffset;
      if (opts.resetFocus) {
        ptLockedFocusDist = null;
        ptFocusOffset = 0;
        ptFocusReticle = null;
      }
      if (ptEnabled && pathTracer && ptCamera && ptPhase !== "building") {
        syncPhysicalCamera();
        pathTracer.updateCamera();
        ptPhase = "rendering";
        emitPtStatus();
      } else {
        emitPtStatus();
      }
    },
    capturePng: () => {
      if (!ptEnabled) {
        postfx.render();
      }
      return renderer.domElement.toDataURL("image/png");
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      controls.removeEventListener("start", onControlStart);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      safeDisposePathTracer(pathTracer);
      pathTracer = null;
      car.dispose();
      postfx.dispose();
      envRT?.dispose();
      rawHdrTex?.dispose();
      pmrem.dispose();
      asphDiff.dispose();
      asphNor.dispose();
      asphRough.dispose();
      reflectorGeo.dispose();
      mirrorFloor.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      for (const grp of [bayGroup, gantryGroup, garageBackdropGroup]) {
        grp.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.geometry?.dispose();
            if (grp === garageBackdropGroup) {
              if (Array.isArray(mesh.material)) mesh.material.forEach((mm) => mm.dispose());
              else mesh.material?.dispose();
            }
          }
        });
      }
      srDraco.dispose();
      lineMat.dispose();
      redMarkMat.dispose();
      trussMat.dispose();
      lampMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
