import * as THREE from "three";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { createOR25Car, type OR25CarInstance } from "./carFactory";
import { buildCircuitWorld } from "./circuitWorld";
import { createPostFxPipeline, type PostFxPipeline } from "./postfx";
import { EngineAudioSynth } from "../audio/engineSynth";
import { CHALLENGE_MAP, evaluateChallengeMedal, saveChallengeAttempt } from "../data/challenges";
import type { LoadedRaceData } from "../data/raceLoader";
import type {
  AiDifficulty,
  ChallengeDefinition,
  ChallengeId,
  ChallengeResult,
  DriveCamMode,
  DriveHudSnapshot,
  DriveReplayCam,
  DriveSessionMode,
  DriveWeather,
  GraphicsQuality,
  LaunchGrade,
  LiveryConfig,
  MarshalFlag,
  NextCornerCallout,
  PitStopState,
  RaceFinishSummary,
  SectorColor,
  SteeringSensitivity,
  TrackDirection,
  TransmissionMode,
  TyreCompoundId,
} from "../types";

export interface DriveController {
  setCameraMode: (mode: DriveCamMode) => void;
  setAudioEnabled: (enabled: boolean) => void;
  setRacingLineVisible: (visible: boolean) => void;
  setDifficulty: (diff: AiDifficulty) => void;
  setWeather: (weather: DriveWeather) => void;
  setGraphicsQuality: (quality: GraphicsQuality) => void;
  setSteeringSensitivity: (sens: SteeringSensitivity) => void;
  setRealisticRules: (enabled: boolean) => void;
  setTransmission: (mode: TransmissionMode) => void;
  setSessionMode: (mode: DriveSessionMode) => void;
  setTrackDirection: (dir: TrackDirection) => void;
  startChallenge: (id: ChallengeId | null) => void;
  setPaused: (paused: boolean) => void;
  setPlannedCompound: (compound: TyreCompoundId) => void;
  togglePitRequest: () => void;
  enterReplay: () => void;
  exitReplay: () => void;
  setReplayPlaying: (playing: boolean) => void;
  setReplayTime: (timeSec: number) => void;
  setReplayCam: (cam: DriveReplayCam) => void;
  updatePlayerLivery: (cfg: LiveryConfig) => void;
  resetCarOnTrack: () => void;
  restartRace: () => void;
  setTouchControl: (key: "throttle" | "brake" | "left" | "right" | "ers", down: boolean) => void;
  capturePng: () => string;
  dispose: () => void;
}

const GEAR_THRESHOLDS_KMH = [115, 146, 175, 204, 232, 260, 286, 325];

function computeGearAndRpm(speedKmh: number, throttle: number, launching: boolean): { gear: number; rpm: number } {
  if (launching) {
    return { gear: 1, rpm: 4600 + throttle * 5400 };
  }
  const km = Math.max(0, Math.abs(speedKmh));
  let g = 0;
  while (g < 7 && km > GEAR_THRESHOLDS_KMH[g]) g++;
  const lo = g === 0 ? 0 : GEAR_THRESHOLDS_KMH[g - 1] * 0.72;
  const hi = GEAR_THRESHOLDS_KMH[g];
  const frac = Math.max(0, Math.min(1, (km - lo) / Math.max(1, hi - lo)));
  const rpm = 4400 + frac * 7850;
  return { gear: g + 1, rpm };
}

function computeManualRpm(speedKmh: number, gearNum: number): number {
  const g = Math.max(1, Math.min(8, gearNum)) - 1;
  const lo = g === 0 ? 0 : GEAR_THRESHOLDS_KMH[g - 1] * 0.62;
  const hi = GEAR_THRESHOLDS_KMH[g];
  const frac = Math.max(0, (Math.abs(speedKmh) - lo) / Math.max(1, hi - lo));
  return Math.max(4300, Math.min(12650, 4400 + frac * 7850));
}

const TYRE_PHYSICS: Record<
  TyreCompoundId,
  { gripDry: number; gripWet: number; topDryKmh: number; topWetKmh: number; accel: number; wearPerSec: number; aquaThresh: number }
> = {
  wet:    { gripDry: 0.86, gripWet: 1.18, topDryKmh: 292, topWetKmh: 295, accel: 1.00, wearPerSec: 0.13, aquaThresh: 0.84 },
  inter:  { gripDry: 0.99, gripWet: 1.08, topDryKmh: 304, topWetKmh: 303, accel: 1.04, wearPerSec: 0.16, aquaThresh: 0.54 },
  medium: { gripDry: 1.17, gripWet: 0.74, topDryKmh: 313, topWetKmh: 298, accel: 1.06, wearPerSec: 0.17, aquaThresh: 0.34 },
  soft:   { gripDry: 1.24, gripWet: 0.68, topDryKmh: 318, topWetKmh: 294, accel: 1.09, wearPerSec: 0.26, aquaThresh: 0.34 },
  hard:   { gripDry: 1.11, gripWet: 0.78, topDryKmh: 310, topWetKmh: 297, accel: 1.01, wearPerSec: 0.11, aquaThresh: 0.34 },
};

const PIT_ENTRY_START = -125;
const PIT_ENTRY_END = -42;
const PIT_LANE_LAT = 18.8;
const PIT_BOX_S = 65;
const PIT_BOX_LAT = 21.4;
const PIT_EXIT_S = 325;
const PIT_LIMITER_MS = 80 / 3.6;
const PIT_SERVICE_DURATION = 2.5;
const CAR_LEN = 5.45;
const CAR_WID = 2.18;

const DIFFICULTY_MULT: Record<AiDifficulty, number> = {
  amateur: 0.78,
  pro: 0.91,
  legend: 1.02,
};

const STEERING_PRESETS: Record<SteeringSensitivity, { turnMult: number; rampMult: number }> = {
  smooth: { turnMult: 0.78, rampMult: 0.78 },
  standard: { turnMult: 1.0, rampMult: 1.0 },
  sharp: { turnMult: 1.26, rampMult: 1.32 },
};

const WEATHER_PRESETS: Record<
  Exclude<DriveWeather, "dynamic">,
  {
    fogColor: string;
    fogDensity: number;
    bgColor: string;
    bgIntensity: number;
    envIntensity: number;
    hemiSky: string;
    hemiGround: string;
    hemiInt: number;
    sunColor: string;
    sunInt: number;
    sunPos: [number, number, number];
    sprayOpacity: number;
    spraySize: number;
    rainOpacity: number;
    rainAudioFactor: number;
    wetness: number;
    dryLine: number;
    duskBlend: number;
    nightBlend: number;
    roadClearcoat: number;
    phaseLabel: string;
  }
> = {
  storm: {
    fogColor: "#465564",
    fogDensity: 0.00145,
    bgColor: "#445362",
    bgIntensity: 0.56,
    envIntensity: 1.02,
    hemiSky: "#aec2d4",
    hemiGround: "#1e2730",
    hemiInt: 0.86,
    sunColor: "#d6e4f2",
    sunInt: 1.48,
    sunPos: [140, 240, 110],
    sprayOpacity: 0.34,
    spraySize: 1.55,
    rainOpacity: 0.24,
    rainAudioFactor: 1.0,
    wetness: 0.96,
    dryLine: 0.0,
    duskBlend: 0.0,
    nightBlend: 0.0,
    roadClearcoat: 0.76,
    phaseLabel: "暴雨积水",
  },
  drizzle: {
    fogColor: "#5b6d7e",
    fogDensity: 0.00085,
    bgColor: "#586b7c",
    bgIntensity: 0.72,
    envIntensity: 1.18,
    hemiSky: "#ccdbe8",
    hemiGround: "#263039",
    hemiInt: 0.96,
    sunColor: "#e8f1fa",
    sunInt: 1.85,
    sunPos: [160, 260, 120],
    sprayOpacity: 0.22,
    spraySize: 1.25,
    rainOpacity: 0.13,
    rainAudioFactor: 0.55,
    wetness: 0.56,
    dryLine: 0.25,
    duskBlend: 0.0,
    nightBlend: 0.0,
    roadClearcoat: 0.58,
    phaseLabel: "阴雨湿滑",
  },
  wet_dusk: {
    fogColor: "#2d2534",
    fogDensity: 0.00105,
    bgColor: "#241d2b",
    bgIntensity: 0.42,
    envIntensity: 0.92,
    hemiSky: "#9d8cb0",
    hemiGround: "#1c1722",
    hemiInt: 0.72,
    sunColor: "#ff9b4a",
    sunInt: 3.25,
    sunPos: [-260, 72, 180],
    sprayOpacity: 0.26,
    spraySize: 1.35,
    rainOpacity: 0.10,
    rainAudioFactor: 0.42,
    wetness: 0.28,
    dryLine: 0.70,
    duskBlend: 0.85,
    nightBlend: 0.0,
    roadClearcoat: 0.84,
    phaseLabel: "雨后渐干",
  },
  night_storm: {
    fogColor: "#0a111c",
    fogDensity: 0.00185,
    bgColor: "#060b14",
    bgIntensity: 0.13,
    envIntensity: 0.52,
    hemiSky: "#334d72",
    hemiGround: "#080c14",
    hemiInt: 0.42,
    sunColor: "#98c2ff",
    sunInt: 0.72,
    sunPos: [-120, 175, 90],
    sprayOpacity: 0.36,
    spraySize: 1.50,
    rainOpacity: 0.28,
    rainAudioFactor: 1.0,
    wetness: 0.96,
    dryLine: 0.0,
    duskBlend: 0.0,
    nightBlend: 1.0,
    roadClearcoat: 0.94,
    phaseLabel: "午夜暴雨",
  },
};

const BEST_LAP_STORAGE_KEY = "orne_pluie_best_lap_sec";
const BEST_LAP_REV_STORAGE_KEY = "orne_pluie_best_lap_rev_sec";
const BEST_GHOST_STORAGE_KEY = "orne_pluie_best_ghost_v1";
const BEST_GHOST_REV_STORAGE_KEY = "orne_pluie_best_ghost_rev_v1";

interface AiCarState {
  carIndex: number;
  inst: OR25CarInstance;
  s: number;
  lat: number;
  targetLat: number;
  speed: number;
  basePace: number;
  totalProgress: number;
  wheelSpin: number;
  steer: number;
  brakeHeat: number;
  px: number;
  pz: number;
  prevDsRel: number;
  compound: TyreCompoundId;
  pitState: PitStopState;
  pitTimer: number;
  pittedForDry: boolean;
  laneOffset: number;
  yaw: number;
  latVel: number;
  yawVel: number;
  hitStunTimer: number;
  impactPitch: number;
  impactPitchVel: number;
  impactRoll: number;
  impactRollVel: number;
  impactHeave: number;
  impactHeaveVel: number;
  braking: boolean;
  liftY: number;
}

interface ReplayCarFrame {
  s: number;
  lat: number;
  yaw: number;
  speed: number;
  steer: number;
  brakeHeat: number;
  visible: boolean;
}

interface ReplayFrame {
  t: number;
  cars: ReplayCarFrame[];
}

function pickAiStartingCompound(idx: number, w: DriveWeather): TyreCompoundId {
  if (w === "storm" || w === "dynamic" || w === "night_storm") return idx % 2 === 0 ? "wet" : "inter";
  if (w === "drizzle") return "inter";
  return idx % 2 === 0 ? "medium" : "soft";
}

interface GhostSample {
  t: number;
  s: number;
  lat: number;
  yaw: number;
}

function loadSavedBestLap(dir: TrackDirection): number | null {
  try {
    const saved = localStorage.getItem(dir === "reverse" ? BEST_LAP_REV_STORAGE_KEY : BEST_LAP_STORAGE_KEY);
    if (!saved) return null;
    const v = parseFloat(saved);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

function saveBestLapValue(lapSec: number, dir: TrackDirection) {
  try {
    localStorage.setItem(dir === "reverse" ? BEST_LAP_REV_STORAGE_KEY : BEST_LAP_STORAGE_KEY, lapSec.toFixed(3));
  } catch {
    // ignore
  }
}

function loadSavedGhost(dir: TrackDirection): GhostSample[] | null {
  try {
    const raw = localStorage.getItem(dir === "reverse" ? BEST_GHOST_REV_STORAGE_KEY : BEST_GHOST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { lapSec?: unknown; data?: unknown };
    if (!parsed || !Array.isArray(parsed.data) || parsed.data.length < 40 || parsed.data.length % 4 !== 0) {
      return null;
    }
    const arr = parsed.data;
    const out: GhostSample[] = [];
    for (let i = 0; i < arr.length; i += 4) {
      const t = arr[i];
      const s = arr[i + 1];
      const lat = arr[i + 2];
      const yaw = arr[i + 3];
      if (
        typeof t !== "number" || !Number.isFinite(t) ||
        typeof s !== "number" || !Number.isFinite(s) ||
        typeof lat !== "number" || !Number.isFinite(lat) ||
        typeof yaw !== "number" || !Number.isFinite(yaw)
      ) {
        return null;
      }
      out.push({ t, s, lat, yaw });
    }
    return out;
  } catch {
    return null;
  }
}

function saveBestGhost(lapSec: number, trace: GhostSample[], dir: TrackDirection) {
  try {
    const data: number[] = [];
    for (let i = 0; i < trace.length; i++) {
      const g = trace[i];
      data.push(
        Math.round(g.t * 100) / 100,
        Math.round(g.s * 100) / 100,
        Math.round(g.lat * 1000) / 1000,
        Math.round(g.yaw * 1000) / 1000
      );
    }
    localStorage.setItem(
      dir === "reverse" ? BEST_GHOST_REV_STORAGE_KEY : BEST_GHOST_STORAGE_KEY,
      JSON.stringify({ lapSec: Number(lapSec.toFixed(3)), data })
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function mountDriveScene(
  container: HTMLElement,
  data: LoadedRaceData,
  playerLivery: LiveryConfig,
  initialCamMode: DriveCamMode,
  initialAudio: boolean,
  initialRacingLine: boolean,
  initialDifficulty: AiDifficulty,
  initialWeather: DriveWeather,
  initialQuality: GraphicsQuality,
  initialSessionMode: DriveSessionMode,
  initialSteeringSensitivity: SteeringSensitivity,
  initialRealisticRules: boolean,
  initialTransmission: TransmissionMode,
  initialTrackDirection: TrackDirection,
  initialChallengeId: ChallengeId | null,
  onHudUpdate: (snap: DriveHudSnapshot) => void,
  onPauseChange?: (paused: boolean) => void,
  onCamModeChange?: (mode: DriveCamMode) => void,
  onCompoundChanged?: (compound: TyreCompoundId) => void,
  onChallengeComplete?: (result: ChallengeResult) => void,
  onReady?: () => void
): Promise<DriveController> {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: false,
  });
  let graphicsQuality: GraphicsQuality = initialQuality;
  let postfx: PostFxPipeline | null = null;
  const applyDpr = () => {
    const cap = graphicsQuality === "high" ? 1.5 : 1.0;
    const dpr = Math.min(window.devicePixelRatio, cap);
    renderer.setPixelRatio(dpr);
    postfx?.setPixelRatio(dpr);
  };
  applyDpr();
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = graphicsQuality === "high";
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = "viewport-canvas";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2("#465564", 0.00145);
  scene.background = new THREE.Color("#445362");
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(56, container.clientWidth / container.clientHeight, 0.12, 1200);
  const initDpr = Math.min(window.devicePixelRatio, graphicsQuality === "high" ? 1.5 : 1.0);
  postfx = createPostFxPipeline(
    renderer,
    scene,
    camera,
    container.clientWidth,
    container.clientHeight,
    {
      strength: 0.38,
      radius: 0.46,
      threshold: 0.95,
      enableGtao: false,
      msaaSamples: 2,
      bloomScale: 0.5,
      pixelRatio: initDpr,
    }
  );
  const postfxPipeline = postfx;

  // Real Overcast Storm Sky Dome + IBL Reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  let envRT: THREE.WebGLRenderTarget | null = null;
  let currentWeather: DriveWeather = initialWeather;

  const hemiLight = new THREE.HemisphereLight("#aec2d4", "#1e2730", 0.86);
  scene.add(hemiLight);
  const sunLight = new THREE.DirectionalLight("#d6e4f2", 1.55);
  sunLight.position.set(55, 88, 42);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -24;
  sunLight.shadow.camera.right = 24;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -24;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Zero-shader-cost additive forward road illumination beam attached to player car (active only in Night Storm)
  const makeHeadlightBeamTexture = () => {
    const w = 256;
    const h = 128;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(w, h);
    const px = img.data;
    for (let y = 0; y < h; y++) {
      const ny = (y / (h - 1)) * 2 - 1; // -1..1 lateral
      for (let x = 0; x < w; x++) {
        const nx = x / (w - 1); // 0 = near nose (+X start), 1 = far ahead
        const spread = 0.24 + nx * 0.72;
        const lat = ny / spread;
        const beamL = Math.exp(-Math.pow((lat - 0.26) * 2.4, 2));
        const beamR = Math.exp(-Math.pow((lat + 0.26) * 2.4, 2));
        const centerFill = Math.exp(-lat * lat * 1.9) * 0.55;
        const edgeClip = Math.max(0, 1 - ny * ny);
        const nearFade = Math.min(1, nx / 0.08);
        const farFade = Math.max(0, 1 - nx) * Math.max(0, 1 - nx);
        const val = Math.min(1, (beamL + beamR + centerFill) * 0.52 * edgeClip * nearFade * farFade);
        const idx = (y * w + x) * 4;
        px[idx + 0] = 212;
        px[idx + 1] = 232;
        px[idx + 2] = 255;
        px[idx + 3] = Math.round(val * 185);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const headlightTex = makeHeadlightBeamTexture();
  const headlightGeo = new THREE.PlaneGeometry(34, 8.6);
  const headlightMat = new THREE.MeshBasicMaterial({
    map: headlightTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    toneMapped: false,
  });
  const headlightMesh = new THREE.Mesh(headlightGeo, headlightMat);
  headlightMesh.rotation.x = -Math.PI / 2;
  headlightMesh.position.set(19.2, 0.048, 0);
  headlightMesh.visible = false;
  headlightMesh.userData.noGtao = true;

  // Pre-load Overcast 2K HDR environment in parallel with 3D world so renderer.compile compiles final envMap shaders once!
  const [world, preloadedHdr] = await Promise.all([
    buildCircuitWorld(data),
    new RGBELoader().loadAsync("/textures/overcast_sky_2k.hdr").catch(() => null),
  ]);
  if (preloadedHdr) {
    envRT = pmrem.fromEquirectangular(preloadedHdr);
    scene.environment = envRT.texture;
    preloadedHdr.dispose();
  }
  let trackDirection: TrackDirection =
    initialSessionMode === "challenge" && initialChallengeId
      ? CHALLENGE_MAP[initialChallengeId].direction
      : initialTrackDirection;
  let activeChallengeId: ChallengeId | null = initialSessionMode === "challenge" ? initialChallengeId : null;
  world.setRacingLineVisible(initialRacingLine);
  world.setTrackDirection(trackDirection);
  world.setReflectionsEnabled(graphicsQuality === "high");
  world.setCrowdDensity(graphicsQuality);
  scene.add(world.group);

  const L = data.meta.length;
  const TOTAL_LAPS = 3;
  const reverseCorners = data.meta.corners
    .map((c) => ({
      index: 0,
      start: ((L - c.end) % L + L) % L,
      apex: ((L - c.apex) % L + L) % L,
      end: ((L - c.start) % L + L) % L,
      radius: c.radius,
      angle: -c.angle,
    }))
    .sort((a, b) => a.start - b.start)
    .map((c, idx) => ({ ...c, index: idx + 1 }));

  const getPitParams = () =>
    trackDirection === "reverse"
      ? {
          sideSign: -1 as const,
          entryStart: -395,
          entryEnd: -315,
          laneLat: -PIT_LANE_LAT,
          boxS: -PIT_BOX_S,
          boxLat: -PIT_BOX_LAT,
          exitS: 115,
          mergeS: 75,
          mergeLat: -4.5,
        }
      : {
          sideSign: 1 as const,
          entryStart: PIT_ENTRY_START,
          entryEnd: PIT_ENTRY_END,
          laneLat: PIT_LANE_LAT,
          boxS: PIT_BOX_S,
          boxLat: PIT_BOX_LAT,
          exitS: PIT_EXIT_S,
          mergeS: 285,
          mergeLat: 4.5,
        };

  const getActiveChallengeDef = (): ChallengeDefinition | null =>
    sessionMode === "challenge" && activeChallengeId ? CHALLENGE_MAP[activeChallengeId] : null;

  const getActiveAiCount = (): number => {
    if (sessionMode === "time_trial") return 0;
    const cDef = getActiveChallengeDef();
    if (cDef) return Math.min(aiList.length, cDef.aiCount);
    return aiList.length;
  };

  const getActiveTotalLaps = (): number => {
    if (sessionMode === "time_trial") return 0;
    const cDef = getActiveChallengeDef();
    return cDef ? cDef.laps : TOTAL_LAPS;
  };

  // TV Trackside fixed broadcast stations around the 3.944 km circuit (built in forward coordinates)
  world.setTrackDirection("forward");
  const tvStations = Array.from({ length: 18 }, (_, i) => {
    const s = (i * L) / 18;
    const tmp = {
      pos: new THREE.Vector3(),
      fwd: new THREE.Vector3(),
      left: new THREE.Vector3(),
      up: new THREE.Vector3(),
      w: 7,
      kappa: 0,
    };
    world.sampleTrackAt(s, tmp);
    const side = i % 2 === 0 ? 1 : -1;
    const camPos = tmp.pos
      .clone()
      .addScaledVector(tmp.left, side * (tmp.w + 9.5))
      .addScaledVector(tmp.up, 4.4);
    return { s, camPos };
  });
  world.setTrackDirection(trackDirection);
  const getTvStationS = (tv: { s: number }) => (trackDirection === "reverse" ? ((L - tv.s) % L + L) % L : tv.s);

  let currentLivery = { ...playerLivery };
  let aiDifficulty: AiDifficulty = initialDifficulty;
  let steeringSensitivity: SteeringSensitivity = initialSteeringSensitivity;
  const resolvePlayerIndex = (cfg: LiveryConfig) => {
    if (cfg.presetId && cfg.presetId !== "custom") {
      const idx = data.meta.teams.findIndex((t) => t.no === cfg.presetId);
      if (idx >= 0) return idx;
    }
    return 0;
  };
  const playerTeamIdx = resolvePlayerIndex(currentLivery);

  // Player's own car uses FULL 0%-decimation Blender hero geometry for razor-sharp close-ups!
  const playerCar = await createOR25Car("race", { highDetailMesh: true, enableCustomDecals: true });
  playerCar.applyLivery(currentLivery);
  playerCar.root.add(headlightMesh);
  world.registerReflectExcluded(headlightMesh);
  scene.add(playerCar.root);

  // Translucent Cyan Ghost Car for racing your own personal best lap!
  const ghostCar = await createOR25Car("race");
  ghostCar.setGhostMode(true, "#11f2d7");
  ghostCar.root.visible = false;
  scene.add(ghostCar.root);
  world.registerReflectExcluded(ghostCar.root);

  // Spawn 7 AI Rivals
  const aiList: AiCarState[] = [];
  const otherIndices = data.meta.teams.map((_, i) => i).filter((i) => i !== playerTeamIdx);
  const aiGridSlots = [
    { s: -4, lat: 2.6, pace: 1.0 },
    { s: -10, lat: -2.6, pace: 0.96 },
    { s: -16, lat: 2.6, pace: 0.93 },
    { s: -28, lat: 2.6, pace: 0.90 },
    { s: -34, lat: -2.6, pace: 0.87 },
    { s: -40, lat: 2.6, pace: 0.84 },
    { s: -46, lat: -2.6, pace: 0.81 },
  ];

  let sessionMode: DriveSessionMode = initialSessionMode;

  for (let i = 0; i < otherIndices.length; i++) {
    const teamIdx = otherIndices[i];
    const startComp = pickAiStartingCompound(i, initialWeather);
    const inst = await createOR25Car("race");
    inst.applyTeamPreset(data.meta.teams[teamIdx], startComp);
    inst.root.visible = sessionMode === "race";
    scene.add(inst.root);
    const slot = aiGridSlots[i];
    aiList.push({
      carIndex: teamIdx,
      inst,
      s: ((slot.s % L) + L) % L,
      lat: slot.lat,
      targetLat: slot.lat,
      speed: 0,
      basePace: slot.pace,
      totalProgress: slot.s,
      wheelSpin: 0,
      steer: 0,
      brakeHeat: 0,
      px: 0,
      pz: 0,
      prevDsRel: slot.s + 22,
      compound: startComp,
      pitState: "track",
      pitTimer: 0,
      pittedForDry: startComp === "soft" || startComp === "medium" || startComp === "hard",
      laneOffset: 0,
      yaw: 0,
      latVel: 0,
      yawVel: 0,
      hitStunTimer: 0,
      impactPitch: 0,
      impactPitchVel: 0,
      impactRoll: 0,
      impactRollVel: 0,
      impactHeave: 0,
      impactHeaveVel: 0,
      braking: false,
      liftY: 0,
    });
  }

  // Refined tighter particle spray wakes (does not wash out the car in milky white cloud!)
  const PARTICLES_PER_CAR = 36;
  const totalCarsCount = 8;
  const totalParticles = totalCarsCount * PARTICLES_PER_CAR;
  const pPos = new Float32Array(totalParticles * 3);
  const pVel = new Float32Array(totalParticles * 3);
  const pAge = new Float32Array(totalParticles);
  const pLife = new Float32Array(totalParticles);
  for (let i = 0; i < totalParticles; i++) {
    pAge[i] = Math.random();
    pLife[i] = i < PARTICLES_PER_CAR ? 0.11 + Math.random() * 0.11 : 0.16 + Math.random() * 0.24;
    pPos[i * 3 + 1] = -9999;
  }
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const sprayMat = new THREE.PointsMaterial({
    map: world.sprayTex,
    size: 1.15,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    sizeAttenuation: true,
    color: new THREE.Color("#cfdce8"),
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;
  scene.add(sprayPoints);
  world.registerReflectExcluded(sprayPoints);

  // Camera-following rain streaks
  const rainCount = 460;
  const rainOffsets = new Float32Array(rainCount * 3);
  const rainVerts = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    rainOffsets[i * 3] = (Math.random() - 0.5) * 30;
    rainOffsets[i * 3 + 1] = (Math.random() - 0.3) * 16;
    rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 30;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainVerts, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: "#d4e4f2",
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  scene.add(rainMesh);
  world.registerReflectExcluded(rainMesh);

  // Titanium floor / kerb / collision sparks (single LineSegments draw call, zero-alloc ring buffer)
  const MAX_SPARKS = 140;
  const sparkVerts = new Float32Array(MAX_SPARKS * 6);
  const sparkColors = new Float32Array(MAX_SPARKS * 6);
  const sparkVel = new Float32Array(MAX_SPARKS * 3);
  const sparkAge = new Float32Array(MAX_SPARKS);
  const sparkLife = new Float32Array(MAX_SPARKS);
  const sparkGroundY = new Float32Array(MAX_SPARKS);
  const sparkBright = new Float32Array(MAX_SPARKS);
  let sparkCursor = 0;
  let sparkDirty = false;
  let playerSparkAccum = 0;
  let aiSparkAccum = 0;
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkAge[i] = 99;
    sparkLife[i] = 0.2;
    sparkVerts[i * 6 + 1] = -9999;
    sparkVerts[i * 6 + 4] = -9999;
  }
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkVerts, 3);
  sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
  const sparkColAttr = new THREE.BufferAttribute(sparkColors, 3);
  sparkColAttr.setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute("position", sparkPosAttr);
  sparkGeo.setAttribute("color", sparkColAttr);
  const sparkMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sparkMesh = new THREE.LineSegments(sparkGeo, sparkMat);
  sparkMesh.frustumCulled = false;
  sparkMesh.userData.noGtao = true;
  scene.add(sparkMesh);
  world.registerReflectExcluded(sparkMesh);

  const spawnSparks = (
    ox: number,
    oy: number,
    oz: number,
    vxBase: number,
    vyBase: number,
    vzBase: number,
    count: number,
    groundY: number,
    spread = 2.8,
    upward = 2.4,
    bright = 1.0
  ) => {
    for (let k = 0; k < count; k++) {
      const idx = sparkCursor;
      sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
      const sx = ox + (Math.random() - 0.5) * 0.22;
      const sy = oy + Math.random() * 0.05;
      const sz = oz + (Math.random() - 0.5) * 0.22;
      sparkVerts[idx * 6 + 0] = sx;
      sparkVerts[idx * 6 + 1] = sy;
      sparkVerts[idx * 6 + 2] = sz;
      sparkVerts[idx * 6 + 3] = sx;
      sparkVerts[idx * 6 + 4] = sy;
      sparkVerts[idx * 6 + 5] = sz;
      sparkVel[idx * 3 + 0] = vxBase + (Math.random() - 0.5) * spread * 2;
      sparkVel[idx * 3 + 1] = vyBase + upward * (0.4 + Math.random() * 0.9);
      sparkVel[idx * 3 + 2] = vzBase + (Math.random() - 0.5) * spread * 2;
      sparkAge[idx] = 0;
      sparkLife[idx] = 0.16 + Math.random() * 0.24;
      sparkGroundY[idx] = groundY;
      sparkBright[idx] = bright;
      sparkColors[idx * 6 + 0] = 1.6 * bright;
      sparkColors[idx * 6 + 1] = 1.2 * bright;
      sparkColors[idx * 6 + 2] = 0.52 * bright;
      sparkColors[idx * 6 + 3] = 0.9 * bright;
      sparkColors[idx * 6 + 4] = 0.34 * bright;
      sparkColors[idx * 6 + 5] = 0.06 * bright;
    }
    sparkDirty = true;
  };

  const resetSparks = () => {
    for (let i = 0; i < MAX_SPARKS; i++) {
      sparkAge[i] = 99;
      sparkVerts[i * 6 + 1] = -9999;
      sparkVerts[i * 6 + 4] = -9999;
    }
    sparkPosAttr.needsUpdate = true;
    sparkColAttr.needsUpdate = true;
    sparkDirty = false;
    playerSparkAccum = 0;
    aiSparkAccum = 0;
  };

  const stepSparks = (dt: number) => {
    let anyActive = false;
    const drag = Math.exp(-1.4 * dt);
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (sparkAge[i] >= sparkLife[i]) {
        if (sparkVerts[i * 6 + 1] > -5000) {
          sparkVerts[i * 6 + 1] = -9999;
          sparkVerts[i * 6 + 4] = -9999;
          sparkDirty = true;
        }
        continue;
      }
      sparkAge[i] += dt;
      if (sparkAge[i] >= sparkLife[i]) {
        sparkVerts[i * 6 + 1] = -9999;
        sparkVerts[i * 6 + 4] = -9999;
        sparkDirty = true;
        continue;
      }
      anyActive = true;
      let vx = sparkVel[i * 3 + 0] * drag;
      let vy = sparkVel[i * 3 + 1] - 13.5 * dt;
      let vz = sparkVel[i * 3 + 2] * drag;
      let hx = sparkVerts[i * 6 + 0] + vx * dt;
      let hy = sparkVerts[i * 6 + 1] + vy * dt;
      let hz = sparkVerts[i * 6 + 2] + vz * dt;
      const gY = sparkGroundY[i] + 0.025;
      if (hy < gY) {
        hy = gY;
        vy = Math.abs(vy) * 0.42;
        vx *= 0.86;
        vz *= 0.86;
      }
      sparkVel[i * 3 + 0] = vx;
      sparkVel[i * 3 + 1] = vy;
      sparkVel[i * 3 + 2] = vz;

      const tailDt = 0.028;
      sparkVerts[i * 6 + 0] = hx;
      sparkVerts[i * 6 + 1] = hy;
      sparkVerts[i * 6 + 2] = hz;
      sparkVerts[i * 6 + 3] = hx - vx * tailDt;
      sparkVerts[i * 6 + 4] = Math.max(gY, hy - vy * tailDt);
      sparkVerts[i * 6 + 5] = hz - vz * tailDt;

      const fade = Math.max(0, 1 - sparkAge[i] / sparkLife[i]);
      const br = sparkBright[i] * fade;
      sparkColors[i * 6 + 0] = 1.65 * br;
      sparkColors[i * 6 + 1] = 1.22 * br;
      sparkColors[i * 6 + 2] = 0.54 * br;
      sparkColors[i * 6 + 3] = 0.88 * br * fade;
      sparkColors[i * 6 + 4] = 0.30 * br * fade;
      sparkColors[i * 6 + 5] = 0.04 * br * fade;
    }
    if (anyActive || sparkDirty) {
      sparkPosAttr.needsUpdate = true;
      sparkColAttr.needsUpdate = true;
      sparkDirty = false;
    }
  };

  // Zero-alloc InstancedMesh Carbon-Fiber Impact Debris Shards (1 draw call, tumbles & bounces off tarmac!)
  const MAX_DEBRIS = 64;
  const debrisGeo = new THREE.TetrahedronGeometry(0.115, 0);
  debrisGeo.scale(1.85, 0.16, 1.05);
  const debrisMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.44,
    metalness: 0.24,
  });
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
  debrisMesh.frustumCulled = false;
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  debrisMesh.userData.noGtao = true;
  scene.add(debrisMesh);
  world.registerReflectExcluded(debrisMesh);

  const debrisPos = new Float32Array(MAX_DEBRIS * 3);
  const debrisVel = new Float32Array(MAX_DEBRIS * 3);
  const debrisRot = new Float32Array(MAX_DEBRIS * 3);
  const debrisAngVel = new Float32Array(MAX_DEBRIS * 3);
  const debrisAge = new Float32Array(MAX_DEBRIS);
  const debrisLife = new Float32Array(MAX_DEBRIS);
  const debrisGroundY = new Float32Array(MAX_DEBRIS);
  const debrisScale = new Float32Array(MAX_DEBRIS);
  let debrisCursor = 0;
  let debrisDirty = false;
  const _debDummy = new THREE.Object3D();
  const _debColor = new THREE.Color();

  for (let i = 0; i < MAX_DEBRIS; i++) {
    debrisAge[i] = 99;
    debrisLife[i] = 1.0;
    debrisPos[i * 3 + 1] = -9999;
    _debDummy.position.set(0, -9999, 0);
    _debDummy.scale.setScalar(0.0001);
    _debDummy.updateMatrix();
    debrisMesh.setMatrixAt(i, _debDummy.matrix);
    debrisMesh.setColorAt(i, _debColor.set("#1c2026"));
  }
  debrisMesh.instanceMatrix.needsUpdate = true;
  if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;

  const spawnDebris = (
    ox: number,
    oy: number,
    oz: number,
    vxBase: number,
    vyBase: number,
    vzBase: number,
    count: number,
    groundY: number,
    accentHex: string
  ) => {
    for (let k = 0; k < count; k++) {
      const idx = debrisCursor;
      debrisCursor = (debrisCursor + 1) % MAX_DEBRIS;
      debrisPos[idx * 3 + 0] = ox + (Math.random() - 0.5) * 0.45;
      debrisPos[idx * 3 + 1] = oy + Math.random() * 0.25;
      debrisPos[idx * 3 + 2] = oz + (Math.random() - 0.5) * 0.45;
      debrisVel[idx * 3 + 0] = vxBase + (Math.random() - 0.5) * 8.5;
      debrisVel[idx * 3 + 1] = vyBase + 2.4 + Math.random() * 4.2;
      debrisVel[idx * 3 + 2] = vzBase + (Math.random() - 0.5) * 8.5;
      debrisRot[idx * 3 + 0] = Math.random() * Math.PI * 2;
      debrisRot[idx * 3 + 1] = Math.random() * Math.PI * 2;
      debrisRot[idx * 3 + 2] = Math.random() * Math.PI * 2;
      debrisAngVel[idx * 3 + 0] = (Math.random() - 0.5) * 20;
      debrisAngVel[idx * 3 + 1] = (Math.random() - 0.5) * 20;
      debrisAngVel[idx * 3 + 2] = (Math.random() - 0.5) * 20;
      debrisAge[idx] = 0;
      debrisLife[idx] = 1.5 + Math.random() * 1.3;
      debrisGroundY[idx] = groundY;
      debrisScale[idx] = 0.65 + Math.random() * 0.95;
      debrisMesh.setColorAt(idx, _debColor.set(k % 3 === 0 ? accentHex : "#1b2026"));
    }
    if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
    debrisDirty = true;
  };

  const resetDebris = () => {
    for (let i = 0; i < MAX_DEBRIS; i++) {
      debrisAge[i] = 99;
      debrisPos[i * 3 + 1] = -9999;
      _debDummy.position.set(0, -9999, 0);
      _debDummy.scale.setScalar(0.0001);
      _debDummy.updateMatrix();
      debrisMesh.setMatrixAt(i, _debDummy.matrix);
    }
    debrisMesh.instanceMatrix.needsUpdate = true;
    debrisDirty = false;
  };

  const stepDebris = (dt: number) => {
    let anyActive = false;
    const airDrag = Math.exp(-0.9 * dt);
    for (let i = 0; i < MAX_DEBRIS; i++) {
      if (debrisAge[i] >= debrisLife[i]) {
        if (debrisPos[i * 3 + 1] > -5000) {
          debrisPos[i * 3 + 1] = -9999;
          _debDummy.position.set(0, -9999, 0);
          _debDummy.scale.setScalar(0.0001);
          _debDummy.updateMatrix();
          debrisMesh.setMatrixAt(i, _debDummy.matrix);
          debrisDirty = true;
        }
        continue;
      }
      debrisAge[i] += dt;
      if (debrisAge[i] >= debrisLife[i]) {
        debrisPos[i * 3 + 1] = -9999;
        _debDummy.position.set(0, -9999, 0);
        _debDummy.scale.setScalar(0.0001);
        _debDummy.updateMatrix();
        debrisMesh.setMatrixAt(i, _debDummy.matrix);
        debrisDirty = true;
        continue;
      }
      anyActive = true;
      let vx = debrisVel[i * 3 + 0] * airDrag;
      let vy = debrisVel[i * 3 + 1] - 13.8 * dt;
      let vz = debrisVel[i * 3 + 2] * airDrag;
      let px = debrisPos[i * 3 + 0] + vx * dt;
      let py = debrisPos[i * 3 + 1] + vy * dt;
      let pz = debrisPos[i * 3 + 2] + vz * dt;
      const gY = debrisGroundY[i] + 0.03;
      if (py < gY) {
        py = gY;
        if (Math.abs(vy) > 0.7) {
          vy = Math.abs(vy) * 0.34;
          vx *= 0.66;
          vz *= 0.66;
          debrisAngVel[i * 3 + 0] *= 0.58;
          debrisAngVel[i * 3 + 1] *= 0.58;
          debrisAngVel[i * 3 + 2] *= 0.58;
        } else {
          vy = 0;
          vx *= Math.exp(-6.5 * dt);
          vz *= Math.exp(-6.5 * dt);
          debrisAngVel[i * 3 + 0] *= Math.exp(-8 * dt);
          debrisAngVel[i * 3 + 1] *= Math.exp(-8 * dt);
          debrisAngVel[i * 3 + 2] *= Math.exp(-8 * dt);
        }
      }
      debrisPos[i * 3 + 0] = px;
      debrisPos[i * 3 + 1] = py;
      debrisPos[i * 3 + 2] = pz;
      debrisVel[i * 3 + 0] = vx;
      debrisVel[i * 3 + 1] = vy;
      debrisVel[i * 3 + 2] = vz;
      debrisRot[i * 3 + 0] += debrisAngVel[i * 3 + 0] * dt;
      debrisRot[i * 3 + 1] += debrisAngVel[i * 3 + 1] * dt;
      debrisRot[i * 3 + 2] += debrisAngVel[i * 3 + 2] * dt;

      const timeLeft = debrisLife[i] - debrisAge[i];
      const sc = debrisScale[i] * Math.min(1, timeLeft / 0.38);
      _debDummy.position.set(px, py, pz);
      _debDummy.rotation.set(debrisRot[i * 3 + 0], debrisRot[i * 3 + 1], debrisRot[i * 3 + 2]);
      _debDummy.scale.setScalar(Math.max(0.001, sc));
      _debDummy.updateMatrix();
      debrisMesh.setMatrixAt(i, _debDummy.matrix);
    }
    if (anyActive || debrisDirty) {
      debrisMesh.instanceMatrix.needsUpdate = true;
      debrisDirty = false;
    }
  };

  // Dynamic atmosphere state (interpolated every frame in "dynamic" mode)
  let liveWetness = 0.96;
  let liveDryLine = 0.0;
  let liveRainAudio = 1.0;
  let liveRainVisual = 0.95;
  let liveDuskBlend = 0.0;
  let liveNightBlend = 0.0;
  let weatherPhaseLabel = "暴雨积水";
  let radioSentLap2 = false;
  let radioSentLap3 = false;
  let pausedRenderDirty = true;

  const _colA = new THREE.Color();
  const _colB = new THREE.Color();
  const _sunPosA = new THREE.Vector3();
  const _sunPosB = new THREE.Vector3();
  const _curSunDir = new THREE.Vector3(140, 240, 110);

  const applyInterpolatedAtmosphere = (
    pA: (typeof WEATHER_PRESETS)["storm"],
    pB: (typeof WEATHER_PRESETS)["storm"],
    t: number,
    phaseLbl: string
  ) => {
    const k = Math.max(0, Math.min(1, t));
    _colA.set(pA.fogColor);
    _colB.set(pB.fogColor);
    fog.color.copy(_colA).lerp(_colB, k);
    fog.density = THREE.MathUtils.lerp(pA.fogDensity, pB.fogDensity, k);
    if (envRT) {
      scene.background = envRT.texture;
      scene.backgroundBlurriness = THREE.MathUtils.lerp(pA.duskBlend > 0.4 ? 0.08 : 0.05, pB.duskBlend > 0.4 ? 0.08 : 0.05, k);
      scene.backgroundIntensity = THREE.MathUtils.lerp(pA.bgIntensity, pB.bgIntensity, k);
    } else {
      _colA.set(pA.bgColor);
      _colB.set(pB.bgColor);
      scene.background = _colA.clone().lerp(_colB, k);
    }
    scene.environmentIntensity = THREE.MathUtils.lerp(pA.envIntensity, pB.envIntensity, k);
    _colA.set(pA.hemiSky);
    _colB.set(pB.hemiSky);
    hemiLight.color.copy(_colA).lerp(_colB, k);
    _colA.set(pA.hemiGround);
    _colB.set(pB.hemiGround);
    hemiLight.groundColor.copy(_colA).lerp(_colB, k);
    hemiLight.intensity = THREE.MathUtils.lerp(pA.hemiInt, pB.hemiInt, k);
    _colA.set(pA.sunColor);
    _colB.set(pB.sunColor);
    sunLight.color.copy(_colA).lerp(_colB, k);
    sunLight.intensity = THREE.MathUtils.lerp(pA.sunInt, pB.sunInt, k);
    _sunPosA.set(...pA.sunPos);
    _sunPosB.set(...pB.sunPos);
    _curSunDir.lerpVectors(_sunPosA, _sunPosB, k);
    sunLight.position.copy(_curSunDir);

    sprayMat.opacity = THREE.MathUtils.lerp(pA.sprayOpacity, pB.sprayOpacity, k) * 0.78;
    sprayMat.size = THREE.MathUtils.lerp(pA.spraySize, pB.spraySize, k) * 0.72;
    const rainOp = THREE.MathUtils.lerp(pA.rainOpacity, pB.rainOpacity, k);
    rainMat.opacity = rainOp;
    rainMesh.visible = rainOp > 0.03;
    world.roadMat.clearcoat = THREE.MathUtils.lerp(pA.roadClearcoat, pB.roadClearcoat, k);

    liveWetness = THREE.MathUtils.lerp(pA.wetness, pB.wetness, k);
    liveDryLine = THREE.MathUtils.lerp(pA.dryLine, pB.dryLine, k);
    liveRainAudio = THREE.MathUtils.lerp(pA.rainAudioFactor, pB.rainAudioFactor, k);
    liveRainVisual = Math.max(0, Math.min(1, rainOp / 0.25));
    liveDuskBlend = THREE.MathUtils.lerp(pA.duskBlend, pB.duskBlend, k);
    liveNightBlend = THREE.MathUtils.lerp(pA.nightBlend, pB.nightBlend, k);
    weatherPhaseLabel = phaseLbl;

    headlightMesh.visible = liveNightBlend > 0.04;
    headlightMat.opacity = liveNightBlend * 0.58;
    world.setNightMode(liveNightBlend);
    world.setSurfaceWetness(liveWetness, liveDryLine);
    world.updateAtmosphere(fog.color, 0.42 + liveWetness * 0.46);
    pausedRenderDirty = true;
  };

  let lastDynamicAtmoUpdate = 0;
  const applyWeather = (w: DriveWeather) => {
    currentWeather = w;
    lastDynamicAtmoUpdate = 0;
    if (w !== "dynamic") {
      const cfg = WEATHER_PRESETS[w];
      applyInterpolatedAtmosphere(cfg, cfg, 0, cfg.phaseLabel);
    } else {
      applyInterpolatedAtmosphere(WEATHER_PRESETS.storm, WEATHER_PRESETS.storm, 0, "动态 · 暴雨积水");
    }
  };

  applyWeather(currentWeather);

  const synth = new EngineAudioSynth();
  synth.setEnabled(initialAudio);

  const keys = { throttle: false, brake: false, left: false, right: false, ers: false, lookBack: false };
  const touch = { throttle: false, brake: false, left: false, right: false, ers: false };

  let camMode: DriveCamMode = initialCamMode;
  const camCycle: DriveCamMode[] = ["chase", "onboard", "bumper", "far", "tv"];
  let paused = false;

  const setPausedState = (next: boolean) => {
    if (paused === next) return;
    paused = next;
    pausedRenderDirty = true;
    synth.setPaused(paused);
    onPauseChange?.(paused);
  };

  // Player state
  let pS = sessionMode === "time_trial" ? L - 160 : L - 22;
  let pLat = sessionMode === "time_trial" ? 0 : -2.6;
  let pSpeed = 0; // can be slightly negative for slow pit reverse!
  let pYaw = 0;
  let pLatImpulseVel = 0;
  let pYawVel = 0;
  let pImpactPitch = 0;
  let pImpactPitchVel = 0;
  let pImpactRoll = 0;
  let pImpactRollVel = 0;
  let pImpactHeave = 0;
  let pImpactHeaveVel = 0;
  let wallScrapeIntensity = 0;
  let wallScrapeMetallic = true;
  let scrapeSparkAccum = 0;
  let impactFlash = 0;
  let camKickLat = 0;
  let camKickLatVel = 0;
  let camKickBack = 0;
  let camKickBackVel = 0;
  let camKickUp = 0;
  let camKickUpVel = 0;
  let camRollKick = 0;
  let camRollKickVel = 0;
  let camFovPunch = 0;
  let pSteerSmooth = 0;
  let pWheelSpin = 0;
  let pBrakeHeat = 0;
  let pVisualSlip = 0;
  let reverseHoldTimer = 0;
  let lastCarImpactMs = 0;
  let lastWallImpactMs = 0;
  let pTotalProgress = sessionMode === "time_trial" ? -160 : -22;
  let pErs = 100;
  let pLap = 1;
  let pLapTime = 0;
  let pLastLap: number | null = null;
  let pBestLap: number | null = loadSavedBestLap(trackDirection);
  let pDistanceThisLap = 0;
  let pFinished = false;
  let pTotalRaceSec = 0;
  let lightsOutTime = sessionMode === "time_trial" ? 2.15 : 2.0 + 0.35 + Math.random() * 0.75;
  let countdownTimer = sessionMode === "time_trial" ? lightsOutTime : 0;
  let lastBeepLight = sessionMode === "time_trial" ? 5 : 0;
  let goBeeped = sessionMode === "time_trial";
  let launchRpm = 4400;
  let launchResolved = sessionMode === "time_trial";
  let launchGrade: LaunchGrade | null = null;
  let launchReactionSec: number | null = null;
  let launchBoostTimer = 0;
  let launchTractionMult = 1.0;
  let launchSpinTimer = 0;
  let lastSlopePct = 0;
  let lapTimes: number[] = [];
  let topSpeedKmh = 0;
  let overtakesCount = 0;
  let compoundsUsed: TyreCompoundId[] = [currentLivery.tyreCompound];
  let finishSummary: RaceFinishSummary | null = null;
  let challengeResult: ChallengeResult | null = null;
  let realisticRules = initialRealisticRules;
  let transmission: TransmissionMode = initialTransmission;
  let manualGear = 1;
  let manualShiftHint: "up" | "down" | null = null;
  let frontWingHealth = 100;
  let wingDamageSide: -1 | 1 = 1;
  let drsSmooth = 0;
  let blindSprayIntensity = 0;
  let yellowFlagUntil = 0;
  let activeGamepad: Gamepad | null = null;
  let lastRumbleMs = 0;
  let lastGamepadUpPressed = false;
  let lastGamepadDownPressed = false;
  let trackLimitsWarnings = 0;
  let trackLimitsPenaltySec = 0;
  let offtrackCutTimer = 0;
  let lastTrackLimitMs = 0;
  let lockupActive = false;
  let pitServiceDurationCurrent = PIT_SERVICE_DURATION;
  let fpsAccumTime = 0;
  let fpsFrames = 0;
  let currentFps = 60;
  let cameraShake = 0;
  let shiftKick = 0;
  let lastPlayerGear = 1;
  let prevRank = 4;
  let eventBanner: string | null = null;
  let eventBannerUntil = 0;
  let lastGamepadCamPressed = false;
  let lastGamepadResetPressed = false;
  let lastGamepadPausePressed = false;

  // 3-Sector Timing state (S1: 0..L/3, S2: L/3..2L/3, S3: 2L/3..L)
  let currentSectorIdx = 0;
  let sectorStartTime = 0;
  const bestSectorTimes: [number | null, number | null, number | null] = [null, null, null];
  let sectorColors: [SectorColor, SectorColor, SectorColor] = ["none", "none", "none"];

  // Ghost Lap recording & playback
  let currentLapTrace: GhostSample[] = [];
  let bestLapTrace: GhostSample[] | null = loadSavedGhost(trackDirection);
  let ghostSampleTimer = 0;

  // v6.1 Tyre Strategy, Aquaplaning & Pit-Stop state
  let activeCompound: TyreCompoundId = currentLivery.tyreCompound;
  let plannedCompound: TyreCompoundId = currentLivery.tyreCompound;
  let tyreHealth = 100;
  let tyreTempC = 76;
  let aquaplaningNow = false;
  let currentPuddleDepth = 0;
  let pitState: PitStopState = "track";
  let pitRequested = false;
  let pitServiceTimer = 0;
  let pitSecondTickDone = false;
  let pitStopsCompleted = 0;

  // v6.2 Personal Cinema Replay recorder & player (20Hz up to 3 minutes = 3600 frames)
  const MAX_REPLAY_FRAMES = 3600;
  let replayFrames: ReplayFrame[] = [];
  let replayRecordTimer = 0;
  let replayClock = 0;
  let replayActive = false;
  let replayPlaying = true;
  let replayTimeSec = 0;
  let replayCam: DriveReplayCam = "tv";
  let replayHeliAngle = 0;

  const camFwdSmooth = new THREE.Vector3(1, 0, 0);
  const camRightSmooth = new THREE.Vector3(0, 0, 1);
  let camDistSmooth = 6.2;
  let camHeightSmooth = 1.92;
  let camLatSwingSmooth = 0;
  let camRollSmooth = 0;
  let camInitialized = false;

  const triggerBanner = (msg: string, nowMs: number, durationMs = 2200, radio = true, urgent = false) => {
    eventBanner = msg;
    eventBannerUntil = nowMs + durationMs;
    if (radio) synth.playRadioSquelch(urgent);
  };

  const pulseHaptics = (strong: number, weak: number, duration: number, minGapMs = 80) => {
    if (!activeGamepad) return;
    const now = performance.now();
    if (now - lastRumbleMs < minGapMs) return;
    lastRumbleMs = now;
    try {
      const act = (activeGamepad as Gamepad & {
        vibrationActuator?: { playEffect?: (type: string, params: Record<string, number>) => Promise<void> };
      }).vibrationActuator;
      act?.playEffect?.("dual-rumble", {
        startDelay: 0,
        duration,
        strongMagnitude: Math.max(0, Math.min(1, strong)),
        weakMagnitude: Math.max(0, Math.min(1, weak)),
      })?.catch(() => {});
    } catch {
      // ignore unsupported haptics
    }
  };

  const resetCarOnTrack = () => {
    pLat = 0;
    pYaw = 0;
    pLatImpulseVel = 0;
    pYawVel = 0;
    pImpactPitch = 0;
    pImpactPitchVel = 0;
    pImpactRoll = 0;
    pImpactRollVel = 0;
    pImpactHeave = 0;
    pImpactHeaveVel = 0;
    wallScrapeIntensity = 0;
    impactFlash = 0;
    camKickLat = 0;
    camKickLatVel = 0;
    camKickBack = 0;
    camKickBackVel = 0;
    camKickUp = 0;
    camKickUpVel = 0;
    camRollKick = 0;
    camRollKickVel = 0;
    camFovPunch = 0;
    pVisualSlip = 0;
    pSpeed = Math.max(0, Math.min(pSpeed, 18));
    pSteerSmooth = 0;
    cameraShake = 0;
    camInitialized = false;
  };

  const restartRace = () => {
    const cDef = getActiveChallengeDef();
    const isTT = sessionMode === "time_trial";
    const isRolling = isTT || Boolean(cDef && cDef.rollingSpeedKmh > 0);
    if (cDef) {
      trackDirection = cDef.direction;
      world.setTrackDirection(trackDirection);
      applyWeather(cDef.weather);
      world.setSectorFinishGate(cDef.kind === "sector_time" && cDef.targetFinishS !== undefined ? cDef.targetFinishS : null);
    } else {
      world.setTrackDirection(trackDirection);
      world.setSectorFinishGate(null);
    }
    pBestLap = loadSavedBestLap(trackDirection);
    bestLapTrace = loadSavedGhost(trackDirection);

    if (cDef) {
      pS = ((cDef.startS % L) + L) % L;
      pLat = cDef.startLat;
      pSpeed = cDef.rollingSpeedKmh / 3.6;
      pTotalProgress = cDef.kind === "sector_time" ? 0 : cDef.startS > L * 0.5 ? cDef.startS - L : cDef.startS;
    } else {
      pS = isTT ? L - 160 : L - 22;
      pLat = isTT ? 0 : -2.6;
      pSpeed = 0;
      pTotalProgress = isTT ? -160 : -22;
    }
    pYaw = 0;
    pLatImpulseVel = 0;
    pYawVel = 0;
    pImpactPitch = 0;
    pImpactPitchVel = 0;
    pImpactRoll = 0;
    pImpactRollVel = 0;
    pImpactHeave = 0;
    pImpactHeaveVel = 0;
    wallScrapeIntensity = 0;
    scrapeSparkAccum = 0;
    impactFlash = 0;
    camKickLat = 0;
    camKickLatVel = 0;
    camKickBack = 0;
    camKickBackVel = 0;
    camKickUp = 0;
    camKickUpVel = 0;
    camRollKick = 0;
    camRollKickVel = 0;
    camFovPunch = 0;
    pSteerSmooth = 0;
    pWheelSpin = 0;
    pBrakeHeat = 0;
    pVisualSlip = 0;
    reverseHoldTimer = 0;
    lastCarImpactMs = 0;
    lastWallImpactMs = 0;
    pErs = 100;
    pLap = 1;
    pLapTime = 0;
    pLastLap = null;
    pDistanceThisLap = 0;
    pFinished = false;
    pTotalRaceSec = 0;
    lightsOutTime = isRolling ? 2.15 : 2.0 + 0.35 + Math.random() * 0.75;
    countdownTimer = isRolling ? lightsOutTime + 1.0 : 0;
    lastBeepLight = isRolling ? 5 : 0;
    goBeeped = isRolling;
    launchRpm = 4400;
    launchResolved = isRolling;
    launchGrade = null;
    launchReactionSec = null;
    launchBoostTimer = 0;
    launchTractionMult = 1.0;
    launchSpinTimer = 0;
    lastSlopePct = 0;
    lapTimes = [];
    topSpeedKmh = cDef ? cDef.rollingSpeedKmh : 0;
    overtakesCount = 0;
    const startPlayerComp: TyreCompoundId = cDef ? cDef.compound : currentLivery.tyreCompound;
    activeCompound = startPlayerComp;
    plannedCompound = startPlayerComp;
    if (cDef && currentLivery.tyreCompound !== startPlayerComp) {
      currentLivery = { ...currentLivery, tyreCompound: startPlayerComp };
      playerCar.applyLivery(currentLivery);
      onCompoundChanged?.(startPlayerComp);
    }
    compoundsUsed = [startPlayerComp];
    finishSummary = null;
    challengeResult = null;
    manualGear = isRolling && pSpeed > 45 ? 5 : 1;
    manualShiftHint = null;
    frontWingHealth = cDef ? cDef.initialWingHealthPct : 100;
    wingDamageSide = 1;
    drsSmooth = 0;
    blindSprayIntensity = 0;
    yellowFlagUntil = 0;
    playerCar.setWingDamageVisual(frontWingHealth, wingDamageSide);
    playerCar.setDrsOpen(0);
    trackLimitsWarnings = 0;
    trackLimitsPenaltySec = 0;
    offtrackCutTimer = 0;
    lastTrackLimitMs = 0;
    lockupActive = false;
    pitServiceDurationCurrent = PIT_SERVICE_DURATION;
    cameraShake = 0;
    resetSparks();
    resetDebris();
    shiftKick = 0;
    prevRank = isTT ? 1 : cDef ? cDef.playerGridSlot : 4;
    eventBanner = cDef
      ? `${cDef.code} · ${cDef.title} — ${cDef.goalSummary}`
      : isTT
        ? trackDirection === "reverse"
          ? "逆向排位计时赛 · 全油门冲刺飞驰圈！"
          : "排位计时赛 · 全油门冲刺飞驰圈！"
        : trackDirection === "reverse"
          ? "逆向 Circuit d'Orne · 3 圈反向大奖赛！"
          : null;
    eventBannerUntil = eventBanner ? performance.now() + 3000 : 0;
    currentSectorIdx = 0;
    sectorStartTime = 0;
    sectorColors = ["none", "none", "none"];
    currentLapTrace = [];
    ghostSampleTimer = 0;
    camInitialized = false;
    tyreHealth = 100;
    tyreTempC = isRolling ? 84 : 76;
    aquaplaningNow = false;
    currentPuddleDepth = 0;
    pitState = "track";
    pitRequested = false;
    pitServiceTimer = 0;
    pitSecondTickDone = false;
    pitStopsCompleted = 0;
    radioSentLap2 = false;
    radioSentLap3 = false;
    lastDynamicAtmoUpdate = 0;
    replayFrames = [];
    replayRecordTimer = 0;
    replayClock = 0;
    replayActive = false;
    replayTimeSec = 0;
    world.setPitBoxHighlight(false);
    setPausedState(false);

    const activeAi = getActiveAiCount();
    const p8Slots = [
      { s: -4, lat: 2.6, pace: 1.0 },
      { s: -10, lat: -2.6, pace: 0.97 },
      { s: -16, lat: 2.6, pace: 0.94 },
      { s: -22, lat: -2.6, pace: 0.91 },
      { s: -28, lat: 2.6, pace: 0.88 },
      { s: -34, lat: -2.6, pace: 0.85 },
      { s: -40, lat: 2.6, pace: 0.82 },
    ];

    for (let i = 0; i < aiList.length; i++) {
      const visible = i < activeAi;
      const startComp = cDef?.aiCompounds ?? pickAiStartingCompound(i, cDef ? cDef.weather : currentWeather);
      let sVal: number;
      let latVal: number;
      let spdVal = 0;
      let progVal: number;

      if (cDef && cDef.rollingSpeedKmh > 0) {
        const aheadCount = Math.max(0, cDef.playerGridSlot - 1);
        const deltaM = i < aheadCount ? (aheadCount - i) * 16 : -(i - aheadCount + 1) * 13;
        sVal = ((cDef.startS + deltaM) % L + L) % L;
        latVal = i % 2 === 0 ? 2.2 : -2.2;
        spdVal = (cDef.rollingSpeedKmh * (i < aheadCount ? 0.96 : 1.02)) / 3.6;
        progVal = pTotalProgress + deltaM;
      } else if (cDef && cDef.playerGridSlot === 8) {
        const sl = p8Slots[i] ?? aiGridSlots[i];
        sVal = ((sl.s % L) + L) % L;
        latVal = sl.lat;
        progVal = sl.s;
      } else {
        const slot = aiGridSlots[i];
        sVal = ((slot.s % L) + L) % L;
        latVal = slot.lat;
        progVal = slot.s;
      }

      aiList[i].s = sVal;
      aiList[i].lat = latVal;
      aiList[i].targetLat = latVal;
      aiList[i].speed = spdVal;
      aiList[i].totalProgress = progVal;
      aiList[i].steer = 0;
      aiList[i].brakeHeat = 0;
      aiList[i].compound = startComp;
      aiList[i].pitState = "track";
      aiList[i].pitTimer = 0;
      aiList[i].pittedForDry = startComp === "soft" || startComp === "medium" || startComp === "hard";
      aiList[i].laneOffset = 0;
      aiList[i].yaw = 0;
      aiList[i].latVel = 0;
      aiList[i].yawVel = 0;
      aiList[i].hitStunTimer = 0;
      aiList[i].impactPitch = 0;
      aiList[i].impactPitchVel = 0;
      aiList[i].impactRoll = 0;
      aiList[i].impactRollVel = 0;
      aiList[i].impactHeave = 0;
      aiList[i].impactHeaveVel = 0;
      aiList[i].braking = false;
      aiList[i].liftY = 0;
      aiList[i].prevDsRel = progVal - pTotalProgress;
      aiList[i].inst.applyTeamPreset(data.meta.teams[aiList[i].carIndex], startComp);
      aiList[i].inst.root.visible = visible;
    }
  };

  const enterReplay = () => {
    if (replayFrames.length < 20) return;
    paused = false;
    onPauseChange?.(false);
    replayActive = true;
    replayPlaying = true;
    replayTimeSec = 0;
    replayCam = "tv";
    camInitialized = false;
    synth.setPaused(false);
  };

  const exitReplay = () => {
    if (!replayActive) return;
    replayActive = false;
    camInitialized = false;
    const activeAi = getActiveAiCount();
    for (let i = 0; i < aiList.length; i++) aiList[i].inst.root.visible = i < activeAi;
    if (!pFinished) setPausedState(true);
    else synth.setPaused(true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.code === "Escape") {
      e.preventDefault();
      if (replayActive) {
        exitReplay();
        return;
      }
      setPausedState(!paused);
      return;
    }
    if (e.code === "KeyP" && !replayActive) {
      e.preventDefault();
      setPausedState(!paused);
      return;
    }
    if (replayActive || paused) return;
    switch (e.code) {
      case "KeyW":
      case "ArrowUp":
        keys.throttle = true;
        break;
      case "KeyS":
      case "ArrowDown":
        keys.brake = true;
        break;
      case "KeyA":
      case "ArrowLeft":
        keys.left = true;
        break;
      case "KeyD":
      case "ArrowRight":
        keys.right = true;
        break;
      case "Space":
        e.preventDefault();
        keys.ers = true;
        break;
      case "KeyB":
        keys.lookBack = true;
        break;
      case "KeyR":
        if (sessionMode === "challenge" && pFinished) {
          restartRace();
        } else {
          resetCarOnTrack();
        }
        break;
      case "KeyX":
        pitRequested = !pitRequested;
        world.setPitBoxHighlight(pitRequested || pitState !== "track");
        triggerBanner(
          pitRequested
            ? `已预约本圈进站 · 目标换胎：${plannedCompound.toUpperCase()}`
            : "已取消本圈进站预约",
          performance.now(),
          2000
        );
        break;
      case "KeyC":
        camMode = camCycle[(camCycle.indexOf(camMode) + 1) % camCycle.length];
        camInitialized = false;
        onCamModeChange?.(camMode);
        break;
      case "KeyE":
      case "ShiftRight":
        if (transmission === "manual" && countdownTimer >= lightsOutTime && manualGear < 8) {
          manualGear++;
          pulseHaptics(0.12, 0.25, 45, 40);
        }
        break;
      case "KeyQ":
      case "ShiftLeft":
        if (transmission === "manual" && countdownTimer >= lightsOutTime && manualGear > 1) {
          manualGear--;
          pulseHaptics(0.18, 0.30, 55, 40);
        }
        break;
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    switch (e.code) {
      case "KeyW":
      case "ArrowUp":
        keys.throttle = false;
        break;
      case "KeyS":
      case "ArrowDown":
        keys.brake = false;
        break;
      case "KeyA":
      case "ArrowLeft":
        keys.left = false;
        break;
      case "KeyD":
      case "ArrowRight":
        keys.right = false;
        break;
      case "Space":
        keys.ers = false;
        break;
      case "KeyB":
        keys.lookBack = false;
        break;
    }
  };

  // Auto-pause cleanly when the user switches browser tabs or loses window focus!
  const onVisibilityChange = () => {
    if (document.hidden && !pFinished && countdownTimer > lightsOutTime + 0.2) {
      keys.throttle = keys.brake = keys.left = keys.right = keys.ers = keys.lookBack = false;
      setPausedState(true);
    }
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const onResize = () => {
    if (!container.clientWidth || !container.clientHeight) return;
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
    postfxPipeline.resize(container.clientWidth, container.clientHeight);
    pausedRenderDirty = true;
  };
  window.addEventListener("resize", onResize);

  const trSample = {
    pos: new THREE.Vector3(),
    fwd: new THREE.Vector3(),
    left: new THREE.Vector3(),
    up: new THREE.Vector3(),
    w: 7,
    kappa: 0,
  };
  const lookAheadSample = {
    pos: new THREE.Vector3(),
    fwd: new THREE.Vector3(),
    left: new THREE.Vector3(),
    up: new THREE.Vector3(),
    w: 7,
    kappa: 0,
  };
  const _basis = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _tiltQuat = new THREE.Quaternion();
  const _carFwd = new THREE.Vector3();
  const _carLeft = new THREE.Vector3();
  const _carRight = new THREE.Vector3();
  const _carPos = new THREE.Vector3();
  const _desiredCam = new THREE.Vector3();
  const _desiredLook = new THREE.Vector3();
  const _tmpEuler = new THREE.Euler(0, 0, 0, "XYZ");
  const _aiPos = new THREE.Vector3();
  const _aiRight = new THREE.Vector3();
  const _gFwd = new THREE.Vector3();
  const _gRight = new THREE.Vector3();
  const _repFwd = new THREE.Vector3();
  const _repLeft = new THREE.Vector3();
  const _repRight = new THREE.Vector3();
  const _repPos = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _camUpTmp = new THREE.Vector3();
  const _jitterTmp = new THREE.Vector3();
  const _targetCamFwd = new THREE.Vector3();
  const _aiFwdTmp = new THREE.Vector3();
  const _aiLeftTmp = new THREE.Vector3();

  const wrapDeltaS = (a: number, b: number) => {
    let d = a - b;
    if (d > L * 0.5) d -= L;
    if (d < -L * 0.5) d += L;
    return d;
  };

  const applyWingDamage = (dmg: number, nowMs: number, side: -1 | 1 = 1) => {
    const rulesOn = realisticRules || Boolean(getActiveChallengeDef()?.forceRealisticRules);
    if (!rulesOn || pitState !== "track" || dmg <= 0.5) return;
    const prev = frontWingHealth;
    wingDamageSide = side;
    frontWingHealth = Math.max(35, frontWingHealth - dmg);
    playerCar.setWingDamageVisual(frontWingHealth, wingDamageSide);
    if (prev >= 55 && frontWingHealth < 55) {
      triggerBanner("前翼端板脱落！高速下压力锐减，请尽快进站修翼！", nowMs, 3000, true, true);
    } else if (frontWingHealth < prev && frontWingHealth < 85 && Math.floor(prev / 15) > Math.floor(frontWingHealth / 15)) {
      triggerBanner(`前翼受损 ${Math.round(frontWingHealth)}% · 进站换胎可顺带修复`, nowMs, 2600, true, false);
    }
  };

  type WallSurfaceType = "armco" | "techpro" | "concrete";
  const _wallInfo: { posFace: number; negFace: number; posType: WallSurfaceType; negType: WallSurfaceType } = {
    posFace: 12.56,
    negFace: 12.56,
    posType: "armco",
    negType: "armco",
  };

  // Exact physical inner barrier faces + surface types on +left (posFace) and -left (negFace) at station sNow!
  // Matches Armco guardrails (w + 5.70), Corner FIA TechPro blocks (w + 4.73), and Concrete Pit Wall (11.16) so 0 clipping!
  const sampleWallInfo = (sNow: number, halfW: number) => {
    let posFace = halfW + 5.56;
    let negFace = halfW + 5.56;
    let posType: WallSurfaceType = "armco";
    let negType: WallSurfaceType = "armco";

    const normS = ((sNow % L) + L) % L;
    const sFwd = trackDirection === "reverse" ? ((L - normS) % L + L) % L : normS;
    const wFwd = ((sFwd + L * 0.5) % L + L) % L - L * 0.5;
    if (wFwd >= -48 && wFwd <= 318) {
      if (trackDirection === "reverse") {
        if (11.08 < negFace) {
          negFace = 11.08;
          negType = "concrete";
        }
      } else if (11.08 < posFace) {
        posFace = 11.08;
        posType = "concrete";
      }
    }

    const cornersList = trackDirection === "reverse" ? reverseCorners : data.meta.corners;
    for (let ci = 0; ci < cornersList.length; ci++) {
      const c = cornersList[ci];
      let dApex = normS - c.apex;
      if (dApex > L * 0.5) dApex -= L;
      if (dApex < -L * 0.5) dApex += L;
      if (Math.abs(dApex) <= 21.5) {
        const tEdge = Math.max(0, Math.min(1, (21.5 - Math.abs(dApex)) / 3.0));
        const blockFace = halfW + 5.56 - tEdge * 0.90; // tapers smoothly to w + 4.66 (flush with TechPro inner face 4.73!)
        if (c.angle > 0) {
          if (blockFace < negFace) {
            negFace = blockFace;
            negType = "techpro";
          }
        } else if (blockFace < posFace) {
          posFace = blockFace;
          posType = "techpro";
        }
      }
    }
    _wallInfo.posFace = posFace;
    _wallInfo.negFace = negFace;
    _wallInfo.posType = posType;
    _wallInfo.negType = negType;
    return _wallInfo;
  };

  const resolvePlayerWall = (dt: number, nowMs: number) => {
    world.sampleTrackAt(pS, trSample);
    // Exact yaw-aware car lateral footprint (nose +2.68m, tyres ±1.08m) so zero clipping into blocks/walls!
    const yawAbs = Math.min(1.1, Math.abs(pYaw) + Math.abs(pVisualSlip) * 0.72);
    const carHalfLat = 1.08 * Math.cos(yawAbs) + 2.68 * Math.sin(yawAbs);
    let maxPosBound = 24.0;
    let maxNegBound = 24.0;
    let posType: WallSurfaceType = "armco";
    let negType: WallSurfaceType = "armco";
    if (pitState === "track") {
      const wi = sampleWallInfo(pS, trSample.w);
      maxPosBound = Math.max(trSample.w, wi.posFace - carHalfLat);
      maxNegBound = Math.max(trSample.w, wi.negFace - carHalfLat);
      posType = wi.posType;
      negType = wi.negType;
    }

    let wallSign = 0;
    let contactLat = pLat;
    let wallType: WallSurfaceType = "armco";
    if (pLat > maxPosBound) {
      wallSign = 1;
      pLat = maxPosBound;
      contactLat = maxPosBound + carHalfLat;
      wallType = posType;
    } else if (pLat < -maxNegBound) {
      wallSign = -1;
      pLat = -maxNegBound;
      contactLat = -maxNegBound - carHalfLat;
      wallType = negType;
    }

    if (wallSign !== 0) {
      // True 2D normal velocity into barrier (includes both yawed forward velocity AND rebound lateral velocity)
      const vLTotal = pSpeed * Math.sin(pYaw) + pLatImpulseVel;
      const vIntoWall = wallSign * vLTotal;

      // Apply smooth physical contact torque into pYawVel (NO harsh 1-frame yaw teleport snap!)
      if (wallSign * pYaw > 0.01) {
        const alignTorque = Math.min(
          5.2,
          (Math.max(0, vIntoWall) * 0.28 + Math.abs(pYaw) * 5.8) * (wallType === "techpro" ? 0.85 : 1.05)
        );
        pYawVel = Math.max(-5.2, Math.min(5.2, pYawVel - wallSign * alignTorque * Math.min(1, dt * 14 + 0.28)));
        // Smooth continuous angular alignment rate so nose glides parallel without jittering
        pYaw -= wallSign * Math.min(Math.abs(pYaw), (3.2 + Math.max(0, vIntoWall) * 0.34) * dt);
      }
      if (wallSign * pYawVel > 0) {
        pYawVel *= 0.12;
      }

      if (pitState === "track" && vIntoWall > 1.35) {
        // Real elastic + foam-damped barrier restitution!
        const restitution = wallType === "techpro" ? 0.24 : wallType === "concrete" ? 0.38 : 0.32;
        const tangLoss = wallType === "techpro" ? 0.34 : wallType === "concrete" ? 0.19 : 0.24;
        const bounceOut = Math.min(11.0, vIntoWall * restitution + (vIntoWall > 2.8 ? 0.72 : 0.0));
        // Guarantee net lateral velocity cleanly rebounds AWAY from wall instead of rattling back into it!
        pLatImpulseVel = Math.max(
          -14,
          Math.min(14, -wallSign * bounceOut - pSpeed * Math.sin(pYaw) * 0.96)
        );
        const speedDrop = Math.min(pSpeed * 0.56, vIntoWall * (0.44 + tangLoss));
        pSpeed = Math.max(0, pSpeed - speedDrop);

        if (nowMs - lastWallImpactMs > 190) {
          lastWallImpactMs = nowMs;
          const sev = Math.min(1.0, vIntoWall / 19.0);
          // 6-DOF Chassis Suspension Recoil
          pImpactRollVel += wallSign * (0.95 + sev * 2.35);
          pImpactPitchVel -= (0.48 + sev * 1.55) * Math.min(1, Math.abs(pYaw) * 2.2 + 0.35);
          pImpactHeaveVel += 0.38 + sev * 1.35;
          // Spring-damped Directional Camera Recoil + Optical Pulse
          camKickLatVel -= wallSign * (2.4 + sev * 6.0);
          camKickBackVel -= 1.6 + sev * 4.8;
          camKickUpVel += 0.35 + sev * 1.05;
          camRollKickVel += wallSign * (0.36 + sev * 0.92);
          camFovPunch = Math.max(camFovPunch, sev * 5.0);
          impactFlash = Math.max(impactFlash, Math.min(1.0, (vIntoWall - 3.2) / 14.0));
          cameraShake = Math.max(cameraShake, Math.min(0.11, 0.022 + sev * 0.092));

          synth.playImpactThud(Math.min(1.0, 0.24 + sev * 0.86), wallType);
          pulseHaptics(Math.min(1.0, 0.32 + sev * 0.68), Math.min(0.9, 0.25 + sev * 0.65), 165, 110);
          if (vIntoWall > 7.0) {
            yellowFlagUntil = Math.max(yellowFlagUntil, nowMs + 3400);
            applyWingDamage(Math.min(28, (vIntoWall - 5.2) * 2.1), nowMs, wallSign > 0 ? 1 : -1);
          }

          const wx = trSample.pos.x + trSample.left.x * contactLat;
          const wy = trSample.pos.y + 0.32;
          const wz = trSample.pos.z + trSample.left.z * contactLat;
          const sparkN = Math.round(12 + sev * 18);
          spawnSparks(
            wx,
            wy,
            wz,
            trSample.fwd.x * pSpeed * 0.34 - trSample.left.x * wallSign * (2.8 + sev * 3.2),
            1.4 + sev * 1.6,
            trSample.fwd.z * pSpeed * 0.34 - trSample.left.z * wallSign * (2.8 + sev * 3.2),
            sparkN,
            trSample.pos.y,
            3.8,
            3.4,
            1.45
          );
          if (vIntoWall > 4.8) {
            const debN = Math.min(16, Math.round(5 + sev * 12));
            spawnDebris(
              wx,
              wy + 0.14,
              wz,
              trSample.fwd.x * pSpeed * 0.42 - trSample.left.x * wallSign * (3.2 + sev * 3.0),
              1.6 + sev * 2.6,
              trSample.fwd.z * pSpeed * 0.42 - trSample.left.z * wallSign * (3.2 + sev * 3.0),
              debN,
              trSample.pos.y,
              currentLivery.baseColor
            );
          }
        }
      } else {
        // Smooth wall-riding / barrier scrape (zero step-bouncing, continuous friction + sparks + audio!)
        const slideDrag = wallType === "techpro" ? 1.55 : wallType === "concrete" ? 0.72 : 0.88;
        pSpeed *= Math.exp(-slideDrag * dt);
        if (vIntoWall > 0) {
          pLatImpulseVel = Math.max(-12, Math.min(12, -pSpeed * Math.sin(pYaw) * 0.96 - wallSign * 0.25));
        }
      }

      // Continuous barrier scrape sparks, vibration & sound whenever sliding along a barrier at speed
      if (pitState === "track" && Math.abs(pSpeed) > 4.5) {
        const scrapeFrac = Math.min(1, Math.abs(pSpeed) / 38);
        wallScrapeIntensity = Math.max(wallScrapeIntensity, scrapeFrac * (wallType === "techpro" ? 0.58 : 0.95));
        wallScrapeMetallic = wallType !== "techpro";
        cameraShake = Math.max(cameraShake, Math.min(0.026, scrapeFrac * 0.022));
        pulseHaptics(0.14 * scrapeFrac, 0.34 * scrapeFrac, 65, 95);
        scrapeSparkAccum += (16 + Math.abs(pSpeed) * 0.85) * dt;
        if (scrapeSparkAccum >= 1) {
          const emitN = Math.min(4, Math.floor(scrapeSparkAccum));
          scrapeSparkAccum -= emitN;
          const wx = trSample.pos.x + trSample.left.x * contactLat;
          const wy = trSample.pos.y + 0.28;
          const wz = trSample.pos.z + trSample.left.z * contactLat;
          spawnSparks(
            wx,
            wy,
            wz,
            trSample.fwd.x * pSpeed * 0.30 - trSample.left.x * wallSign * 1.9,
            1.1,
            trSample.fwd.z * pSpeed * 0.30 - trSample.left.z * wallSign * 1.9,
            emitN,
            trSample.pos.y,
            2.4,
            2.2,
            1.25
          );
        }
      }
    }
  };

  const findNextCorner = (sNow: number, speedKmhNow: number): NextCornerCallout | null => {
    const cornersList = trackDirection === "reverse" ? reverseCorners : data.meta.corners;
    let best: { corner: (typeof cornersList)[number]; dist: number } | null = null;
    for (const c of cornersList) {
      let dist = c.start - sNow;
      if (dist < -25) dist += L;
      if (dist >= -25 && dist <= 220) {
        if (!best || dist < best.dist) {
          best = { corner: c, dist: Math.max(0, dist) };
        }
      }
    }
    if (!best) return null;
    const r = best.corner.radius;
    const severity: NextCornerCallout["severity"] =
      r < 68 ? "hairpin" : r < 95 ? "tight" : r < 120 ? "medium" : "fast";
    const recommendedKmh = Math.round(Math.min(245, Math.max(92, Math.sqrt(18.5 * r) * 3.55)));
    const overspeed = speedKmhNow > recommendedKmh + 42 && best.dist < 155;
    return {
      index: best.corner.index,
      distanceM: Math.round(best.dist),
      direction: best.corner.angle > 0 ? "left" : "right",
      severity,
      recommendedKmh,
      overspeed,
    };
  };

  const emitSprayForCar = (
    slotIdx: number,
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    up: THREE.Vector3,
    right: THREE.Vector3,
    speedMs: number,
    dt: number
  ) => {
    const tooFar = slotIdx > 0 && pos.distanceToSquared(camera.position) > 110 * 110;
    const active = speedMs > 14 && !tooFar;
    for (let p = 0; p < PARTICLES_PER_CAR; p++) {
      const idx = slotIdx * PARTICLES_PER_CAR + p;
      pAge[idx] += dt;
      if (pAge[idx] >= pLife[idx]) {
        pAge[idx] = 0;
        pLife[idx] = slotIdx === 0 ? 0.11 + Math.random() * 0.11 : 0.16 + Math.random() * 0.24;
        if (!active) {
          pPos[idx * 3 + 1] = -9999;
          continue;
        }
        const emitter = p % 3;
        const frontLockEmitter = slotIdx === 0 && lockupActive && p % 4 === 0;
        const latOff = frontLockEmitter
          ? (p % 8 === 0 ? -0.88 : 0.88)
          : emitter === 0
            ? -0.78
            : emitter === 1
              ? 0.78
              : (Math.random() - 0.5) * 0.55;
        const backOff = frontLockEmitter ? 1.35 : emitter === 2 ? -2.45 : -2.05;
        const emitUp = frontLockEmitter ? 0.24 : 0.34;
        pPos[idx * 3 + 0] = pos.x + fwd.x * backOff + right.x * latOff + up.x * emitUp;
        pPos[idx * 3 + 1] = pos.y + fwd.y * backOff + right.y * latOff + up.y * emitUp;
        pPos[idx * 3 + 2] = pos.z + fwd.z * backOff + right.z * latOff + up.z * emitUp;

        const wakeSpeed = speedMs * (frontLockEmitter ? 0.14 : 0.24 + Math.random() * 0.14);
        pVel[idx * 3 + 0] = fwd.x * wakeSpeed + (Math.random() - 0.5) * 1.6;
        pVel[idx * 3 + 1] = (frontLockEmitter ? 1.85 : 1.15) + Math.random() * 1.9;
        pVel[idx * 3 + 2] = fwd.z * wakeSpeed + (Math.random() - 0.5) * 1.6;
      } else if (pPos[idx * 3 + 1] > -5000) {
        pPos[idx * 3 + 0] += pVel[idx * 3 + 0] * dt;
        pPos[idx * 3 + 1] += pVel[idx * 3 + 1] * dt;
        pPos[idx * 3 + 2] += pVel[idx * 3 + 2] * dt;
        pVel[idx * 3 + 1] *= 0.95;
      }
    }
  };

  let rafId = 0;
  let lastTs = performance.now();
  let lastHudEmit = 0;
  let disposed = false;

  const renderFrame = () => {
    if (graphicsQuality === "high") {
      postfxPipeline.render();
    } else {
      renderer.render(scene, camera);
    }
  };

  const tick = (now: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);
    const frameMs = now - lastTs;
    const rawDt = Math.min(0.05, frameMs / 1000);
    lastTs = now;
    if (frameMs > 0 && frameMs < 2000) {
      fpsAccumTime += frameMs;
      fpsFrames++;
      if (fpsAccumTime >= 450) {
        currentFps = Math.max(1, Math.round((fpsFrames * 1000) / fpsAccumTime));
        fpsAccumTime = 0;
        fpsFrames = 0;
      }
    }

    // Poll Gamepad pause button even while paused
    let gpConnected = false;
    let gpThrottle = 0;
    let gpBrake = 0;
    let gpSteer = 0;
    let gpErs = false;
    let gpLookBack = false;
    if (typeof navigator !== "undefined" && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      const pad = pads.find((p) => p && p.connected) ?? null;
      activeGamepad = pad;
      if (pad) {
        gpConnected = true;
        const pauseBtn = Boolean(pad.buttons[9]?.pressed); // Start / Options
        if (pauseBtn && !lastGamepadPausePressed) {
          setPausedState(!paused);
        }
        lastGamepadPausePressed = pauseBtn;

        if (!paused) {
          gpThrottle = pad.buttons[7]?.value ?? 0;
          gpBrake = pad.buttons[6]?.value ?? 0;
          const ax = pad.axes[0] ?? 0;
          gpSteer = Math.abs(ax) > 0.08 ? -ax : 0;
          gpErs = Boolean(pad.buttons[0]?.pressed);
          gpLookBack = Boolean(pad.buttons[2]?.pressed); // X / Square
          const upBtn = Boolean(pad.buttons[5]?.pressed); // RB upshift
          const downBtn = Boolean(pad.buttons[4]?.pressed); // LB downshift
          if (transmission === "manual" && countdownTimer >= lightsOutTime) {
            if (upBtn && !lastGamepadUpPressed && manualGear < 8) {
              manualGear++;
              pulseHaptics(0.12, 0.25, 45, 40);
            }
            if (downBtn && !lastGamepadDownPressed && manualGear > 1) {
              manualGear--;
              pulseHaptics(0.18, 0.30, 55, 40);
            }
          }
          lastGamepadUpPressed = upBtn;
          lastGamepadDownPressed = downBtn;
          const camBtn = Boolean(pad.buttons[3]?.pressed);
          if (camBtn && !lastGamepadCamPressed) {
            camMode = camCycle[(camCycle.indexOf(camMode) + 1) % camCycle.length];
            camInitialized = false;
            onCamModeChange?.(camMode);
          }
          lastGamepadCamPressed = camBtn;
          const resetBtn = Boolean(pad.buttons[1]?.pressed);
          if (resetBtn && !lastGamepadResetPressed) {
            resetCarOnTrack();
          }
          lastGamepadResetPressed = resetBtn;
        }
      }
    }

    const buildStandingsPayload = (speedKmhNow: number) => {
      const activeAi = getActiveAiCount();
      if (activeAi === 0) {
        return [
          {
            carIndex: playerTeamIdx,
            position: 1,
            isPlayer: true,
            gapMeters: 0,
            speedKmh: speedKmhNow,
            compound: activeCompound,
            inPit: pitState !== "track",
          },
        ];
      }
      const allEntries = [
        {
          carIndex: playerTeamIdx,
          isPlayer: true,
          progress: pTotalProgress,
          speedKmh: speedKmhNow,
          compound: activeCompound,
          inPit: pitState !== "track",
        },
        ...aiList.slice(0, activeAi).map((a) => ({
          carIndex: a.carIndex,
          isPlayer: false,
          progress: a.totalProgress,
          speedKmh: a.speed * 3.6,
          compound: a.compound,
          inPit: a.pitState !== "track",
        })),
      ].sort((a, b) => b.progress - a.progress);
      const leaderProg = allEntries[0].progress;
      return allEntries.map((e, idx) => ({
        carIndex: e.carIndex,
        position: idx + 1,
        isPlayer: e.isPlayer,
        gapMeters: Math.max(0, leaderProg - e.progress),
        speedKmh: e.speedKmh,
        compound: e.compound,
        inPit: e.inPit,
      }));
    };

    const getChallengeProgressMetrics = () => {
      const cDef = getActiveChallengeDef();
      if (!cDef) return { distLeft: null as number | null, progress01: 0 };
      if (cDef.kind === "sector_time" && cDef.targetFinishS !== undefined) {
        const span = Math.max(100, cDef.targetFinishS - cDef.startS);
        const left = Math.max(0, Math.round(span - pDistanceThisLap));
        return { distLeft: left, progress01: Math.max(0, Math.min(1, pDistanceThisLap / span)) };
      }
      const totalDist = L * Math.max(1, cDef.laps);
      const done = Math.max(0, pTotalProgress);
      return {
        distLeft: Math.max(0, Math.round(totalDist - done)),
        progress01: Math.max(0, Math.min(1, done / totalDist)),
      };
    };

    const finalizeChallenge = (cDef: ChallengeDefinition, elapsedSec: number, finalPos: number, nowMs: number) => {
      const value = cDef.kind === "race_position" ? finalPos : Number(elapsedSec.toFixed(2));
      const medal = evaluateChallengeMedal(cDef, value);
      const { isNewBest } = saveChallengeAttempt(cDef.id, value, medal);
      const res: ChallengeResult = {
        challengeId: cDef.id,
        medal,
        isNewBest,
        value,
        elapsedSec,
        position: finalPos,
        totalCars: 1 + getActiveAiCount(),
        topSpeedKmh: Math.round(topSpeedKmh),
        trackLimitsPenaltySec,
      };
      challengeResult = res;
      pFinished = true;
      const medalText =
        medal === "gold"
          ? "金牌达成！"
          : medal === "silver"
            ? "银牌达成！"
            : medal === "bronze"
              ? "铜牌达成！"
              : "挑战结束 · 再冲一次！";
      triggerBanner(`${cDef.code} ${cDef.title} · ${medalText}`, nowMs, 3400, true, false);
      spawnSparks(
        _carPos.x,
        _carPos.y + 1.8,
        _carPos.z,
        _carFwd.x * pSpeed * 0.3,
        4.2,
        _carFwd.z * pSpeed * 0.3,
        28,
        _carPos.y,
        5.5,
        5.2,
        1.6
      );
      onChallengeComplete?.(res);
    };

    const getReplayDuration = () =>
      replayFrames.length > 1 ? replayFrames[replayFrames.length - 1].t - replayFrames[0].t : 0;

    // Personal Cinema Replay Mode!
    if (replayActive && replayFrames.length >= 2) {
      const dur = Math.max(0.1, getReplayDuration());
      if (replayPlaying) {
        replayTimeSec += rawDt;
        if (replayTimeSec > dur) replayTimeSec = replayTimeSec % dur;
      }
      const baseT = replayFrames[0].t;
      const targetT = baseT + replayTimeSec;
      let ri = 0;
      while (ri < replayFrames.length - 2 && replayFrames[ri + 1].t < targetT) ri++;
      const rf0 = replayFrames[ri];
      const rf1 = replayFrames[ri + 1];
      const alpha = Math.max(0, Math.min(1, (targetT - rf0.t) / Math.max(1e-4, rf1.t - rf0.t)));

      const lerpWrapS = (s0: number, s1: number) => {
        let d = s1 - s0;
        if (d < -L * 0.5) d += L;
        if (d > L * 0.5) d -= L;
        return ((s0 + d * alpha) % L + L) % L;
      };

      const weatherSprayMult = 0.2 + liveWetness * 0.85;
      let repPlayerSpeed = 0;
      let repPlayerSteer = 0;
      let repPlayerSlopePct = 0;
      const carDots: DriveHudSnapshot["carDots"] = [];

      for (let ci = 0; ci < 1 + aiList.length; ci++) {
        const c0 = rf0.cars[ci];
        const c1 = rf1.cars[ci];
        const inst = ci === 0 ? playerCar : aiList[ci - 1].inst;
        if (!c0 || !c1 || !c0.visible) {
          inst.root.visible = false;
          continue;
        }
        inst.root.visible = true;
        const rS = lerpWrapS(c0.s, c1.s);
        const rLat = c0.lat + (c1.lat - c0.lat) * alpha;
        const rYaw = c0.yaw + (c1.yaw - c0.yaw) * alpha;
        const rSpd = c0.speed + (c1.speed - c0.speed) * alpha;
        const rSteer = c0.steer + (c1.steer - c0.steer) * alpha;
        const rHeat = c0.brakeHeat + (c1.brakeHeat - c0.brakeHeat) * alpha;

        world.sampleTrackAt(rS, trSample);
        const cY = Math.cos(rYaw);
        const sY = Math.sin(rYaw);
        _repFwd.copy(trSample.fwd).multiplyScalar(cY).addScaledVector(trSample.left, sY).normalize();
        _repLeft.copy(trSample.left).multiplyScalar(cY).addScaledVector(trSample.fwd, -sY).normalize();
        _repRight.copy(_repLeft).negate();
        _repPos.copy(trSample.pos).addScaledVector(trSample.left, rLat);

        _basis.makeBasis(_repFwd, trSample.up, _repRight);
        _quat.setFromRotationMatrix(_basis);
        inst.root.position.copy(_repPos);
        inst.root.quaternion.copy(_quat);
        inst.setWheelMotion((replayTimeSec * rSpd) / 0.358, rSteer, rSpd);
        inst.setSprayDynamics(rSpd, now * 0.001, weatherSprayMult, camera.position.distanceToSquared(_repPos));
        inst.setBrakeHeat(rHeat);
        inst.setRainLightIntensity(rHeat > 0.25 ? 9.5 : 4.8);
        emitSprayForCar(ci, _repPos, _repFwd, trSample.up, _repRight, rSpd, replayPlaying ? rawDt : 0);
        if (replayPlaying && rSpd * 3.6 > 215 && _repPos.distanceToSquared(camera.position) < 90 * 90 && Math.random() < 0.35) {
          spawnSparks(
            _repPos.x - _repFwd.x * 1.6,
            _repPos.y + 0.08,
            _repPos.z - _repFwd.z * 1.6,
            _repFwd.x * rSpd * 0.35,
            0.65,
            _repFwd.z * rSpd * 0.35,
            2,
            _repPos.y,
            2.1,
            2.1,
            1.0
          );
        }

        carDots.push({
          carIndex: ci === 0 ? playerTeamIdx : aiList[ci - 1].carIndex,
          isPlayer: ci === 0,
          px: _repPos.x,
          pz: _repPos.z,
        });

        if (ci === 0) {
          repPlayerSpeed = rSpd;
          repPlayerSteer = rSteer;
          repPlayerSlopePct = Math.round(trSample.fwd.y * 100);
          _carPos.copy(_repPos);
          _carFwd.copy(_repFwd);
          _carLeft.copy(_repLeft);
          _carRight.copy(_repRight);
        }
      }
      if (replayPlaying) stepSparks(rawDt);
      (sprayGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

      // Replay cinema camera
      if (replayCam === "tv") {
        let bestTv = tvStations[0];
        let bestDist = 1e9;
        const pRepS = lerpWrapS(rf0.cars[0].s, rf1.cars[0].s);
        for (const tv of tvStations) {
          let d = getTvStationS(tv) - pRepS;
          if (d < -60) d += L;
          if (d >= -60 && d < bestDist) {
            bestDist = d;
            bestTv = tv;
          }
        }
        camera.position.copy(bestTv.camPos);
        camera.up.set(0, 1, 0);
        camera.lookAt(_carPos.x, _carPos.y + 0.65, _carPos.z);
        const distCam = bestTv.camPos.distanceTo(_carPos);
        camera.fov = THREE.MathUtils.lerp(camera.fov, Math.max(16, Math.min(48, 860 / Math.max(18, distCam))), 0.16);
      } else if (replayCam === "onboard") {
        camera.position
          .copy(_carPos)
          .addScaledVector(_carFwd, -0.34)
          .addScaledVector(trSample.up, 1.15)
          .addScaledVector(_carRight, 0.04);
        camera.up.copy(trSample.up);
        camera.lookAt(_carPos.clone().addScaledVector(_carFwd, 24).addScaledVector(trSample.up, 0.48));
        camera.fov = 64;
      } else if (replayCam === "heli") {
        if (replayPlaying) replayHeliAngle += rawDt * 0.28;
        camera.position.set(
          _carPos.x + Math.cos(replayHeliAngle) * 24,
          _carPos.y + 16,
          _carPos.z + Math.sin(replayHeliAngle) * 24
        );
        camera.up.set(0, 1, 0);
        camera.lookAt(_carPos.x, _carPos.y + 0.5, _carPos.z);
        camera.fov = 44;
      } else {
        camera.position
          .copy(_carPos)
          .addScaledVector(_carFwd, -6.8)
          .addScaledVector(trSample.up, 2.05)
          .addScaledVector(_carRight, 0.85);
        camera.up.set(0, 1, 0);
        camera.lookAt(_carPos.clone().addScaledVector(_carFwd, 10).addScaledVector(trSample.up, 0.6));
        camera.fov = 52;
      }
      camera.updateProjectionMatrix();

      if (graphicsQuality === "high") {
        const sLen = _curSunDir.length() || 1;
        sunLight.position.set(
          _carPos.x + (_curSunDir.x / sLen) * 95,
          _carPos.y + (_curSunDir.y / sLen) * 95,
          _carPos.z + (_curSunDir.z / sLen) * 95
        );
        sunLight.target.position.copy(_carPos);
        sunLight.target.updateMatrixWorld();
      }

      const repKmh = Math.abs(repPlayerSpeed) * 3.6;
      const { gear: repGear, rpm: repRpm } = computeGearAndRpm(repKmh, repPlayerSpeed > 15 ? 0.75 : 0.2, false);
      const liveMarshalFlag: MarshalFlag = pFinished ? "checkered" : now < yellowFlagUntil ? "yellow" : "green";
      world.setMarshalFlag(liveMarshalFlag, now * 0.001);
      world.updateTime(now * 0.001, Math.max(0.15, liveRainVisual), camera.position);
      postfxPipeline.setDynamics(now * 0.001, Math.max(0, (repKmh - 195) / 115), liveDuskBlend);
      synth.setPaused(!replayPlaying);
      synth.updateScrape(0, 0, true);
      synth.update(repRpm, repPlayerSpeed > 15 ? 0.75 : 0.2, repKmh, repGear, false, "asphalt", liveRainAudio, 0.35);
      renderFrame();

      if (now - lastHudEmit >= 66) {
        lastHudEmit = now;
        const standings = buildStandingsPayload(repKmh);
        onHudUpdate({
          speedKmh: repKmh,
          gear: repGear,
          isReverse: repPlayerSpeed < -0.5,
          rpm: repRpm,
          throttle: repPlayerSpeed > 15 ? 0.8 : 0.1,
          brake: 0,
          steer: repPlayerSteer,
          longG: 0,
          latG: 0,
          brakeHeat: 0,
          ersPct: pErs,
          ersActive: false,
          slipstreamActive: false,
          lookingBack: false,
          paused: false,
          gamepadConnected: gpConnected,
          ghostActive: Boolean(bestLapTrace),
          sectors: sectorColors,
          nextCorner: null,
          eventBanner: null,
          lap: pLap,
          totalLaps: getActiveTotalLaps(),
          lapTimeSec: pLapTime,
          bestLapSec: pBestLap,
          lastLapSec: pLastLap,
          position: standings.find((s) => s.isPlayer)?.position ?? 1,
          totalCars: 1 + getActiveAiCount(),
          surface: "asphalt",
          slipIntensity: 0,
          countdownState: "racing",
          countdownLights: 0,
          standings,
          carDots,
          finished: pFinished,
          totalRaceSec: pTotalRaceSec,
          activeCompound,
          plannedCompound,
          tyreHealthPct: tyreHealth,
          tyreTempC,
          wetnessPct: Math.round(liveWetness * 100),
          weatherPhaseLabel,
          liveRainIntensity: liveRainVisual,
          aquaplaning: false,
          puddleDepth: 0,
          pitState: "track",
          pitRequested: false,
          pitProgress01: 0,
          pitServiceTotalSec: PIT_SERVICE_DURATION,
          pitStopsCompleted,
          sessionMode,
          replayAvailable: replayFrames.length >= 20,
          replayActive: true,
          replayPlaying,
          replayTimeSec,
          replayDurationSec: dur,
          replayCam,
          slopePct: repPlayerSlopePct,
          launchRpm,
          launchSweetSpot: launchRpm >= 8200 && launchRpm <= 10400,
          launchGrade,
          launchReactionSec,
          finishSummary,
          frontWingHealthPct: Math.round(frontWingHealth),
          trackLimitsWarnings,
          trackLimitsPenaltySec,
          lockupActive: false,
          fps: currentFps,
          drsOpen: false,
          blindSprayIntensity: 0,
          marshalFlag: "green",
          manualShiftHint: null,
          trackDirection,
          activeChallengeId,
          challengeDistanceLeftM: getChallengeProgressMetrics().distLeft,
          challengeProgress01: getChallengeProgressMetrics().progress01,
          challengeResult,
        });
      }
      return;
    }

    // If paused, freeze physics cleanly and only re-render static paused frame when dirty (0% idle GPU!)
    if (paused) {
      if (pausedRenderDirty) {
        renderFrame();
        pausedRenderDirty = false;
      }
      if (now - lastHudEmit >= 200) {
        lastHudEmit = now;
        const speedKmh = Math.abs(pSpeed) * 3.6;
        const pauseCountingDown = countdownTimer < lightsOutTime;
        const { gear, rpm } = computeGearAndRpm(speedKmh, 0, pauseCountingDown);
        const standings = buildStandingsPayload(speedKmh);
        onHudUpdate({
          speedKmh,
          gear,
          isReverse: pSpeed < -0.5,
          rpm: pauseCountingDown ? launchRpm : rpm,
          throttle: 0,
          brake: 0,
          steer: pSteerSmooth,
          longG: 0,
          latG: 0,
          brakeHeat: pBrakeHeat,
          ersPct: pErs,
          ersActive: false,
          slipstreamActive: false,
          lookingBack: false,
          paused: true,
          gamepadConnected: gpConnected,
          ghostActive: Boolean(bestLapTrace),
          sectors: sectorColors,
          nextCorner: findNextCorner(pS, speedKmh),
          eventBanner,
          lap: pLap,
          totalLaps: getActiveTotalLaps(),
          lapTimeSec: pLapTime,
          bestLapSec: pBestLap,
          lastLapSec: pLastLap,
          position: standings.find((s) => s.isPlayer)?.position ?? 1,
          totalCars: 1 + getActiveAiCount(),
          surface: "asphalt",
          slipIntensity: 0,
          countdownState: countdownTimer < lightsOutTime ? "lights" : countdownTimer < lightsOutTime + 0.9 ? "go" : "racing",
          countdownLights: countdownTimer < lightsOutTime ? Math.min(5, Math.floor(countdownTimer / 0.4) + 1) : 0,
          standings,
          carDots:
            getActiveAiCount() === 0
              ? [{ carIndex: playerTeamIdx, isPlayer: true, px: playerCar.root.position.x, pz: playerCar.root.position.z }]
              : [
                  { carIndex: playerTeamIdx, isPlayer: true, px: playerCar.root.position.x, pz: playerCar.root.position.z },
                  ...aiList.slice(0, getActiveAiCount()).map((a) => ({ carIndex: a.carIndex, isPlayer: false, px: a.px, pz: a.pz })),
                ],
          finished: pFinished,
          totalRaceSec: pTotalRaceSec,
          activeCompound,
          plannedCompound,
          tyreHealthPct: tyreHealth,
          tyreTempC,
          wetnessPct: Math.round(liveWetness * 100),
          weatherPhaseLabel,
          liveRainIntensity: liveRainVisual,
          aquaplaning: false,
          puddleDepth: currentPuddleDepth,
          pitState,
          pitRequested,
          pitProgress01: pitState === "servicing" ? Math.min(1, pitServiceTimer / pitServiceDurationCurrent) : 0,
          pitServiceTotalSec: pitServiceDurationCurrent,
          pitStopsCompleted,
          sessionMode,
          replayAvailable: replayFrames.length >= 20,
          replayActive: false,
          replayPlaying,
          replayTimeSec,
          replayDurationSec: getReplayDuration(),
          replayCam,
          slopePct: lastSlopePct,
          launchRpm,
          launchSweetSpot: launchRpm >= 8200 && launchRpm <= 10400,
          launchGrade,
          launchReactionSec,
          finishSummary,
          frontWingHealthPct: Math.round(frontWingHealth),
          trackLimitsWarnings,
          trackLimitsPenaltySec,
          lockupActive: false,
          fps: currentFps,
          drsOpen: drsSmooth > 0.4,
          blindSprayIntensity,
          marshalFlag: pFinished ? "checkered" : now < yellowFlagUntil ? "yellow" : "green",
          manualShiftHint,
          trackDirection,
          activeChallengeId,
          challengeDistanceLeftM: getChallengeProgressMetrics().distLeft,
          challengeProgress01: getChallengeProgressMetrics().progress01,
          challengeResult,
        });
      }
      return;
    }

    const dt = rawDt;
    wallScrapeIntensity = 0;
    if (eventBanner && now > eventBannerUntil) {
      eventBanner = null;
    }

    countdownTimer += dt;
    const isCountingDown = countdownTimer < lightsOutTime;
    const countdownLights = isCountingDown ? Math.min(5, Math.floor(countdownTimer / 0.4) + 1) : 0;
    const countdownState: DriveHudSnapshot["countdownState"] = isCountingDown
      ? "lights"
      : countdownTimer < lightsOutTime + 0.9
        ? "go"
        : "racing";

    // Sync physical 3D start gantry + authentic F1 start countdown beeps!
    if (isCountingDown && countdownLights > lastBeepLight) {
      lastBeepLight = countdownLights;
      synth.playStartBeep(false);
    }
    if (!isCountingDown && !goBeeped) {
      goBeeped = true;
      synth.playStartBeep(true);
    }
    world.setStartLights(countdownLights, countdownState === "go");

    const throttleIn = Math.max(keys.throttle || touch.throttle ? 1 : 0, gpThrottle);
    const brakeIn = Math.max(keys.brake || touch.brake ? 1 : 0, gpBrake);
    const kbSteer = (keys.left || touch.left ? 1 : 0) - (keys.right || touch.right ? 1 : 0);
    const steerTarget = kbSteer !== 0 ? kbSteer : gpSteer;
    const ersWanted = (keys.ers || touch.ers || gpErs) && throttleIn > 0.2 && !isCountingDown && !pFinished;
    const lookingBack = keys.lookBack || gpLookBack;

    // F1 5-Red-Lights Launch Sweet-Spot Revving & Reaction Evaluation
    if (isCountingDown) {
      if (throttleIn > 0.05) {
        launchRpm = Math.min(12400, launchRpm + 5200 * throttleIn * dt);
      } else {
        launchRpm = Math.max(4400, launchRpm - 3800 * dt);
      }
    } else if (!launchResolved) {
      const react = Math.max(0.01, countdownTimer - lightsOutTime);
      if (throttleIn > 0.25 && react < 0.14) {
        launchResolved = true;
        launchReactionSec = Number(react.toFixed(2));
        if (launchRpm >= 8200 && launchRpm <= 10400) {
          launchGrade = "perfect";
          launchTractionMult = 1.28;
          launchBoostTimer = 1.8;
          triggerBanner("PERFECT LAUNCH · 完美弹射起步！", now, 2200);
        } else if (launchRpm > 10400) {
          launchGrade = "wheelspin";
          launchTractionMult = 0.80;
          launchBoostTimer = 1.15;
          launchSpinTimer = 0.85;
          triggerBanner("WHEELSPIN · 转速过高后轮打滑！", now, 2200);
        } else {
          launchGrade = "good";
          launchTractionMult = 1.04;
          launchBoostTimer = 1.0;
          triggerBanner("GOOD LAUNCH · 稳健起步", now, 1800);
        }
      } else if (throttleIn > 0.25) {
        launchResolved = true;
        launchReactionSec = Number(react.toFixed(2));
        if (react < 0.30) {
          launchGrade = "perfect";
          launchTractionMult = 1.18;
          launchBoostTimer = 1.4;
          triggerBanner(`PERFECT REACTION · ${react.toFixed(2)}s 极速反应！`, now, 2200);
        } else if (react < 0.60) {
          launchGrade = "good";
          launchTractionMult = 1.0;
          launchBoostTimer = 0.8;
          triggerBanner(`GOOD START · 反应 ${react.toFixed(2)}s`, now, 1800);
        } else {
          launchGrade = "slow";
          launchTractionMult = 0.88;
          launchBoostTimer = 1.0;
          triggerBanner(`SLOW LAUNCH · 反应偏慢 ${react.toFixed(2)}s`, now, 1800);
        }
      } else if (react > 2.4) {
        launchResolved = true;
        launchGrade = "slow";
        launchReactionSec = Number(react.toFixed(2));
        launchTractionMult = 0.88;
        launchBoostTimer = 1.0;
      }
    }
    if (launchBoostTimer > 0) launchBoostTimer = Math.max(0, launchBoostTimer - dt);
    if (launchSpinTimer > 0) launchSpinTimer = Math.max(0, launchSpinTimer - dt);

    const sensCfg = STEERING_PRESETS[steeringSensitivity];
    const preSpeedNorm = Math.min(1, Math.abs(pSpeed) / 78);
    const isCounterSteer = steerTarget !== 0 && steerTarget * pSteerSmooth < 0;
    const steerRate =
      steerTarget !== 0
        ? (11.8 - 2.8 * preSpeedNorm) * sensCfg.rampMult * (isCounterSteer ? 1.45 : 1.0)
        : 15.0;
    pSteerSmooth += (steerTarget - pSteerSmooth) * (1 - Math.exp(-steerRate * dt));

    world.sampleTrackAt(pS, trSample);

    const activeAiNow = getActiveAiCount();
    const activeChallengeDef = getActiveChallengeDef();
    const rulesActiveNow = realisticRules || Boolean(activeChallengeDef?.forceRealisticRules);
    const pitP = getPitParams();

    // Slipstream tow + Dirty-air Blind Spray + Yellow Flag hazard detection
    let slipstreamActive = false;
    let targetBlindSpray = 0;
    if (activeAiNow > 0 && pSpeed > 26 && !isCountingDown) {
      for (let i = 0; i < activeAiNow; i++) {
        let dsAhead = aiList[i].s - pS;
        if (dsAhead < -L * 0.5) dsAhead += L;
        if (dsAhead > L * 0.5) dsAhead -= L;
        const absDLat = Math.abs(aiList[i].lat - pLat);
        if (pSpeed > 32 && dsAhead > 5.0 && dsAhead < 28.0 && absDLat < 2.3) {
          slipstreamActive = true;
        }
        if (
          pitState === "track" &&
          liveWetness > 0.3 &&
          pSpeed > 30 &&
          dsAhead > 3.5 &&
          dsAhead < 24.0 &&
          absDLat < 2.35 &&
          aiList[i].speed > 26
        ) {
          const prox = 1 - (dsAhead - 3.5) / 20.5;
          const latAlign = 1 - absDLat / 2.35;
          targetBlindSpray = Math.max(targetBlindSpray, prox * latAlign * liveWetness * Math.min(1, pSpeed / 64));
        }
        if (aiList[i].pitState === "track" && dsAhead > 8 && dsAhead < 145 && aiList[i].speed < 18 && countdownTimer > lightsOutTime + 4.0) {
          yellowFlagUntil = Math.max(yellowFlagUntil, now + 1400);
        }
      }
    }
    blindSprayIntensity += (targetBlindSpray - blindSprayIntensity) * (1 - Math.exp(-5.5 * dt));

    // Dynamic weather evolution across the 3-lap race (throttled to 4 Hz)
    if (currentWeather === "dynamic" && now - lastDynamicAtmoUpdate >= 250) {
      lastDynamicAtmoUpdate = now;
      const raceFrac = Math.max(0, Math.min(1, pTotalProgress / (L * TOTAL_LAPS)));
      if (raceFrac < 0.34) {
        applyInterpolatedAtmosphere(WEATHER_PRESETS.storm, WEATHER_PRESETS.storm, 0, "动态 · 暴雨积水");
      } else if (raceFrac < 0.68) {
        const subT = (raceFrac - 0.34) / 0.34;
        applyInterpolatedAtmosphere(WEATHER_PRESETS.storm, WEATHER_PRESETS.drizzle, subT, "动态 · 雨势渐歇");
        if (!radioSentLap2 && raceFrac >= 0.38) {
          radioSentLap2 = true;
          triggerBanner("车队电台：雨势减弱，第 2 圈末可按 X 进站换半雨/干胎！", now, 3400);
        }
      } else {
        const subT = (raceFrac - 0.68) / 0.32;
        applyInterpolatedAtmosphere(WEATHER_PRESETS.drizzle, WEATHER_PRESETS.wet_dusk, subT, "动态 · 干线显现");
        if (!radioSentLap3 && raceFrac >= 0.69) {
          radioSentLap3 = true;
          triggerBanner("车队电台：赛道干线显现！干胎速度大幅占优！", now, 3400);
        }
      }
    }

    const wSignedNow = ((pS + L * 0.5) % L + L) % L - L * 0.5;
    const absLat = Math.abs(pLat);
    let surface: DriveHudSnapshot["surface"] = "asphalt";
    let surfaceGrip = 1.0;
    let surfaceDrag = 1.0;
    aquaplaningNow = false;
    currentPuddleDepth = 0;

    // Pit-lane entry trigger (supports both Forward left-side and Reverse right-side pit entry!)
    if (
      pitState === "track" &&
      !isCountingDown &&
      !pFinished &&
      pDistanceThisLap > 400 &&
      wSignedNow >= pitP.entryStart &&
      wSignedNow <= pitP.entryEnd &&
      (pitRequested || pLat * pitP.sideSign > trSample.w + 2.0)
    ) {
      pitState = "entering";
      world.setPitBoxHighlight(true);
      triggerBanner("进入维修区 · 限速 80 km/h", now, 2200);
    }

    const latNorm01 = Math.min(1, absLat / Math.max(1, trSample.w));
    const grooveD = latNorm01 * 1.55;
    const localWet = Math.max(0, Math.min(1, liveWetness * (1 - liveDryLine * Math.exp(-(grooveD * grooveD)) * 0.72)));

    if (pitState === "track") {
      if (absLat > trSample.w + 1.05) {
        surface = "offtrack";
        surfaceGrip = 0.62;
        surfaceDrag = 2.6;
        cameraShake = Math.max(cameraShake, Math.min(0.036, Math.abs(pSpeed) * 0.00055));
        if (rulesActiveNow && !isCountingDown && !pFinished && absLat > trSample.w + 1.55 && Math.abs(pSpeed) * 3.6 > 75) {
          offtrackCutTimer += dt;
          if (offtrackCutTimer >= 0.38 && now - lastTrackLimitMs > 4500) {
            lastTrackLimitMs = now;
            offtrackCutTimer = 0;
            trackLimitsWarnings++;
            if (trackLimitsWarnings >= 3) {
              if (sessionMode === "race" || (activeChallengeDef && activeChallengeDef.kind !== "race_position")) {
                trackLimitsPenaltySec += 2.0;
                pTotalRaceSec += 2.0;
                triggerBanner(`TRACK LIMITS · 第 ${trackLimitsWarnings} 次出界，加罚 +2.0s！`, now, 2800);
              } else {
                triggerBanner(`TRACK LIMITS · 当前圈出界，请保持在白线内！`, now, 2400);
              }
            } else {
              triggerBanner(`TRACK LIMITS · 警告 (${trackLimitsWarnings}/3) 请保持在白线内`, now, 2400);
            }
          }
        } else {
          offtrackCutTimer = Math.max(0, offtrackCutTimer - dt * 1.5);
        }
      } else if (absLat > trSample.w - 0.45) {
        offtrackCutTimer = Math.max(0, offtrackCutTimer - dt * 1.5);
        surface = "kerb";
        surfaceGrip = 0.92;
        surfaceDrag = 1.12;
        cameraShake = Math.max(cameraShake, Math.min(0.018, Math.abs(pSpeed) * 0.00028));
        if (Math.abs(pSpeed) > 16) pulseHaptics(0.14, 0.36, 75, 95);
      } else {
        offtrackCutTimer = Math.max(0, offtrackCutTimer - dt * 1.5);
        const worldX = trSample.pos.x + trSample.left.x * pLat;
        const worldZ = trSample.pos.z + trSample.left.z * pLat;
        currentPuddleDepth = world.samplePuddleDepth(worldX, worldZ, liveWetness, liveDryLine, latNorm01);
      }
    } else {
      offtrackCutTimer = 0;
    }

    const tyreCfg = TYRE_PHYSICS[activeCompound];
    const speedKmhPre = Math.abs(pSpeed) * 3.6;

    // Aquaplaning destabilization when hitting deep puddles at high speed (smooth, no high-freq jitter)
    if (pitState === "track" && surface === "asphalt" && speedKmhPre > 135 && currentPuddleDepth > tyreCfg.aquaThresh) {
      const aquaDepth = (currentPuddleDepth - tyreCfg.aquaThresh) / Math.max(0.05, 1 - tyreCfg.aquaThresh);
      const aquaSpeed = Math.min(1, (speedKmhPre - 135) / 120);
      const aquaInt = Math.max(0, Math.min(1, aquaDepth * aquaSpeed));
      aquaplaningNow = aquaInt > 0.08;
      surfaceGrip *= 1 - aquaInt * 0.34;
      surfaceDrag += aquaInt * 0.55;
      pYaw += Math.sign(pYaw || pSteerSmooth || 1) * aquaInt * 0.14 * dt;
    }

    // Compound grip & top speed interpolated by local surface wetness + wear cliff + temp window
    const compoundGrip = THREE.MathUtils.lerp(tyreCfg.gripDry, tyreCfg.gripWet, localWet);
    const compoundTopKmh = THREE.MathUtils.lerp(tyreCfg.topDryKmh, tyreCfg.topWetKmh, localWet);
    const healthFactor =
      tyreHealth > 35 ? 1.0 - (100 - tyreHealth) * 0.0012 : Math.max(0.68, 0.922 - (35 - tyreHealth) * 0.0068);
    const tempFactor = tyreTempC < 65 ? 0.94 + (tyreTempC - 45) * 0.003 : tyreTempC > 106 ? Math.max(0.91, 1 - (tyreTempC - 106) * 0.0045) : 1.0;

    const ersActive = pitState === "track" && ersWanted && pErs > 1.5;
    if (ersActive) {
      pErs = Math.max(0, pErs - 21 * dt);
    } else {
      const regen = (brakeIn > 0.15 ? 26 : 8.0) * (sessionMode === "time_trial" ? 1.5 : 1.0);
      pErs = Math.min(100, pErs + regen * dt);
    }

    // Longitudinal acceleration, braking, reverse, OR pit-lane autopilot state machine
    const maxSpeedMs = (compoundTopKmh + (ersActive ? 28 : 0) + (slipstreamActive ? 14 : 0)) / 3.6;
    let longAccel = 0;
    let pitLiftY = 0;
    lockupActive = false;

    if (pitState === "entering") {
      const distToBox = pitP.boxS - wSignedNow;
      const targetV = Math.max(2.6, Math.min(PIT_LIMITER_MS, distToBox * 0.9));
      const vDiff = targetV - pSpeed;
      longAccel = Math.max(-24, Math.min(9.5, vDiff * 3.8));
      pSpeed = Math.max(0, pSpeed + longAccel * dt);
      const targetLat = wSignedNow < pitP.boxS - 47 ? pitP.laneLat : pitP.boxLat;
      pLat += (targetLat - pLat) * Math.min(1, dt * 3.6);
      pYaw *= Math.pow(0.05, dt);
      if (wSignedNow >= pitP.boxS - 1.5) {
        pSpeed = 0;
        pLat = pitP.boxLat;
        pYaw = 0;
        pitState = "servicing";
        pitServiceTimer = 0;
        pitSecondTickDone = false;
        const needsWingRepair = rulesActiveNow && frontWingHealth < 99;
        pitServiceDurationCurrent = needsWingRepair
          ? PIT_SERVICE_DURATION + Math.min(1.8, (100 - frontWingHealth) * 0.028)
          : PIT_SERVICE_DURATION;
        synth.playImpactThud(0.26);
        triggerBanner(
          needsWingRepair
            ? `进站换胎 + 修复前翼（${plannedCompound.toUpperCase()}）`
            : `进站换胎作业中 · 更换 ${plannedCompound.toUpperCase()}`,
          now,
          2600
        );
      }
    } else if (pitState === "servicing") {
      pSpeed = 0;
      longAccel = 0;
      pitServiceTimer += dt;
      pitLiftY = 0.09 * Math.sin(Math.min(1, pitServiceTimer / pitServiceDurationCurrent) * Math.PI);
      if (!pitSecondTickDone && pitServiceTimer >= 1.2) {
        pitSecondTickDone = true;
        synth.playImpactThud(0.22);
      }
      if (pitServiceTimer >= pitServiceDurationCurrent) {
        activeCompound = plannedCompound;
        if (compoundsUsed[compoundsUsed.length - 1] !== activeCompound) {
          compoundsUsed.push(activeCompound);
        }
        currentLivery = { ...currentLivery, tyreCompound: activeCompound };
        playerCar.applyLivery(currentLivery);
        onCompoundChanged?.(activeCompound);
        tyreHealth = 100;
        tyreTempC = 78;
        const repaired = rulesActiveNow && frontWingHealth < 99;
        if (rulesActiveNow) {
          frontWingHealth = 100;
          playerCar.setWingDamageVisual(100, 1);
        }
        pitRequested = false;
        pitStopsCompleted++;
        pitState = "exiting";
        synth.playStartBeep(true);
        triggerBanner(repaired ? "换胎 & 前翼修复完成！出站限速 80 km/h" : "换胎完成！出站限速 80 km/h", now, 2200);
      }
    } else if (pitState === "exiting") {
      const vDiff = PIT_LIMITER_MS - pSpeed;
      longAccel = Math.max(-12, Math.min(11.5, vDiff * 3.2));
      pSpeed = Math.max(0, Math.min(PIT_LIMITER_MS, pSpeed + longAccel * dt));
      const targetLat = wSignedNow < pitP.mergeS ? pitP.laneLat : pitP.mergeLat;
      pLat += (targetLat - pLat) * Math.min(1, dt * 2.8);
      pYaw *= Math.pow(0.05, dt);
      if (wSignedNow >= pitP.exitS) {
        pitState = "track";
        world.setPitBoxHighlight(false);
        triggerBanner("离开维修区 · 全力推进！", now, 2000);
      }
    } else if (!isCountingDown && !pFinished) {
      if (pSpeed <= 0.4 && brakeIn > 0.25 && throttleIn < 0.1) {
        reverseHoldTimer += dt;
        if (reverseHoldTimer >= 0.22) {
          longAccel = -6.5 * brakeIn;
          pSpeed = Math.max(-6.8, pSpeed + longAccel * dt);
        } else {
          pSpeed = Math.max(0, pSpeed - 12 * dt);
        }
      } else if (pSpeed < 0 && throttleIn > 0.1) {
        reverseHoldTimer = 0;
        longAccel = 12.0;
        pSpeed = Math.min(0.5, pSpeed + longAccel * dt);
      } else {
        reverseHoldTimer = 0;
        const speedFrac = Math.min(1, Math.max(0, pSpeed) / maxSpeedMs);
        const launchMult = launchBoostTimer > 0 ? launchTractionMult : 1.0;
        lockupActive =
          pitState === "track" &&
          brakeIn > 0.72 &&
          pSpeed * 3.6 > 110 &&
          brakeIn * (0.65 + localWet * 0.45 + Math.abs(pSteerSmooth) * 0.35) > 0.96;
        if (lockupActive) {
          cameraShake = Math.max(cameraShake, 0.015);
          pulseHaptics(0.12, 0.45, 70, 90);
        }
        let manualTorqueMult = 1.0;
        if (transmission === "manual") {
          const curManRpm = computeManualRpm(pSpeed * 3.6, manualGear);
          if (curManRpm > 12150) {
            manualTorqueMult = 0.28; // soft rev limiter encourages crisp upshifts!
          } else if (manualGear > 1 && curManRpm < 5300) {
            manualTorqueMult = 0.72; // lugging penalty rewards downshifts!
          }
        }
        const enginePush =
          throttleIn *
          (14.8 * tyreCfg.accel * (1 - 0.60 * speedFrac) + (ersActive ? 5.2 : 0) + (slipstreamActive ? 2.2 : 0)) *
          launchMult *
          manualTorqueMult;
        const brakePull =
          brakeIn * (29.0 * surfaceGrip * healthFactor * (0.82 + 0.35 * speedFrac)) * (lockupActive ? 0.88 : 1.0);
        const dragFactor = slipstreamActive ? 0.72 : 1.0;
        const aeroDrag = (0.00054 * pSpeed * pSpeed * dragFactor + 0.52) * surfaceDrag;
        const slopeSin = pitState === "track" ? Math.max(-0.18, Math.min(0.18, trSample.fwd.y * Math.cos(pYaw))) : 0;
        const slopeGravity = -9.81 * slopeSin * 1.45;

        longAccel = enginePush - brakePull - aeroDrag + slopeGravity;
        pSpeed = Math.max(0, Math.min(maxSpeedMs + 4, pSpeed + longAccel * dt));
      }
    } else if (pFinished) {
      longAccel = -3.8;
      pSpeed = Math.max(18, pSpeed + longAccel * dt);
    }

    // Carbon-ceramic brake thermal model
    const absSpeed = Math.abs(pSpeed);
    const speedNorm = Math.min(1, absSpeed / 78);
    if (brakeIn > 0.15 && pSpeed > 14 && pitState === "track") {
      pBrakeHeat = Math.min(1, pBrakeHeat + brakeIn * (0.65 + 1.55 * speedNorm) * dt);
    } else {
      pBrakeHeat = Math.max(0, pBrakeHeat - (0.35 + 0.55 * speedNorm) * dt);
    }

    // Steering & wet grip limit (nimble speed-progressive F1 feel with live sensitivity preset)
    const maxTurnRate =
      (2.45 - 1.48 * Math.pow(speedNorm, 1.15)) *
      sensCfg.turnMult *
      (absSpeed > 0.4 ? Math.min(1, absSpeed / 6.0) : 0);
    const steerSign = pSpeed < -0.5 ? -1 : 1;
    const desiredTurnRate = pitState === "track" ? pSteerSmooth * maxTurnRate * steerSign : 0;

    const aeroDownforceGrip = 1.0 + 0.95 * speedNorm * speedNorm;
    const wingFactor = rulesActiveNow ? 0.72 + 0.28 * (frontWingHealth / 100) : 1.0;
    const maxLatAccel = 26.5 * compoundGrip * surfaceGrip * healthFactor * tempFactor * aeroDownforceGrip * wingFactor;
    const desiredLatAccel = desiredTurnRate * absSpeed;
    let effectiveTurnRate = desiredTurnRate;
    let slipIntensity = 0;

    if (pitState === "track" && Math.abs(desiredLatAccel) > maxLatAccel && pSpeed > 10) {
      const ratio = maxLatAccel / Math.abs(desiredLatAccel);
      effectiveTurnRate = desiredTurnRate * (0.42 + 0.58 * ratio);
      slipIntensity = Math.min(1, (Math.abs(desiredLatAccel) - maxLatAccel) / 14);
      pSpeed = Math.max(0, pSpeed - slipIntensity * 2.4 * dt);
    }
    if (launchSpinTimer > 0) {
      slipIntensity = Math.max(slipIntensity, 0.38 * (launchSpinTimer / 0.85));
    }
    const targetSlip = slipIntensity * Math.sign(effectiveTurnRate || 1) * 0.11;
    pVisualSlip += (targetSlip - pVisualSlip) * (1 - Math.exp(-8 * dt));

    const actualLatG = (effectiveTurnRate * pSpeed) / 9.81;
    const actualLongG = longAccel / 9.81;

    // Tyre thermal & wear update while racing on track (Time Trial keeps ideal fresh tyres!)
    if (sessionMode === "time_trial") {
      tyreHealth = 100;
      tyreTempC = 84;
    } else if (!isCountingDown && !pFinished && pitState === "track") {
      const dryMismatchWear =
        activeCompound === "wet" && localWet < 0.25 ? 2.2 : activeCompound === "inter" && localWet < 0.22 ? 1.6 : 1.0;
      const wearRate =
        tyreCfg.wearPerSec * dryMismatchWear +
        slipIntensity * 0.45 +
        (brakeIn > 0.3 && pSpeed > 25 ? 0.14 : 0);
      tyreHealth = Math.max(0, tyreHealth - wearRate * dt);

      const mismatchHeat = activeCompound === "wet" && localWet < 0.28 ? 28 : activeCompound === "inter" && localWet < 0.22 ? 16 : 0;
      const targetTemp = Math.min(
        125,
        Math.max(46, 56 + speedNorm * 24 + Math.abs(actualLatG) * 7.5 + brakeIn * 9 + mismatchHeat - currentPuddleDepth * 16)
      );
      tyreTempC += (targetTemp - tyreTempC) * Math.min(1, dt * 0.65);
    }

    if (!isCountingDown) {
      const vFwd = pSpeed * Math.cos(pYaw);
      const vLat = pitState === "track" ? pSpeed * Math.sin(pYaw) + pLatImpulseVel : 0;

      const ds = (vFwd / Math.max(0.45, 1 - trSample.kappa * (pitState === "track" ? pLat : 0))) * dt;
      const prevS = pS;
      pS = ((pS + ds) % L + L) % L;
      if (pitState === "track") {
        pLat += vLat * dt;
        // Integrate steering + smooth angular impact momentum (zero 1-frame snap!)
        pYaw += (effectiveTurnRate - trSample.kappa * vFwd + pYawVel) * dt;
        const yawDamp = Math.exp(-(4.2 + surfaceGrip * 2.2) * dt);
        pYawVel *= yawDamp;
        if (Math.abs(pYawVel) < 0.004) pYawVel = 0;

        // Wet/dry tyre lateral friction smoothly scrubs off post-impact bounce velocity
        const latDamp = Math.exp(-(3.4 + surfaceGrip * 3.0) * dt);
        pLatImpulseVel *= latDamp;
        if (Math.abs(pLatImpulseVel) < 0.015) pLatImpulseVel = 0;

        if (Math.abs(pSteerSmooth) < 0.05 && Math.abs(trSample.kappa) < 0.004 && pSpeed > 10 && Math.abs(pYawVel) < 0.14) {
          pYaw *= Math.exp(-1.4 * dt);
        }
        pYaw = Math.max(-0.92, Math.min(0.92, pYaw));
      } else {
        pLatImpulseVel = 0;
        pYawVel = 0;
      }

      pTotalProgress += ds;
      pDistanceThisLap += ds;
      pTotalRaceSec += dt;
      if (!pFinished) pLapTime += dt;

      // Record current lap ghost trace every 0.1s (only outside pit lane)
      if (pitState === "track") {
        ghostSampleTimer += dt;
        if (!pFinished && ghostSampleTimer >= 0.1) {
          ghostSampleTimer = 0;
          currentLapTrace.push({ t: pLapTime, s: pS, lat: pLat, yaw: pYaw });
        }
      }

      // Guardrail wall bounds (smooth physical slide + impact cooldown)
      resolvePlayerWall(dt, now);

      // 3-Sector transitions (S1 -> S2 at L/3, S2 -> S3 at 2L/3)
      const s1Line = L / 3;
      const s2Line = (2 * L) / 3;
      if (currentSectorIdx === 0 && prevS < s1Line && pS >= s1Line && pDistanceThisLap > 600) {
        const secDur = pLapTime - sectorStartTime;
        const col: SectorColor =
          bestSectorTimes[0] === null || secDur < bestSectorTimes[0] ? "purple" : "yellow";
        if (bestSectorTimes[0] === null || secDur < bestSectorTimes[0]) bestSectorTimes[0] = secDur;
        sectorColors = [col, sectorColors[1], sectorColors[2]];
        sectorStartTime = pLapTime;
        currentSectorIdx = 1;
      } else if (currentSectorIdx === 1 && prevS < s2Line && pS >= s2Line) {
        const secDur = pLapTime - sectorStartTime;
        const col: SectorColor =
          bestSectorTimes[1] === null || secDur < bestSectorTimes[1] ? "purple" : "yellow";
        if (bestSectorTimes[1] === null || secDur < bestSectorTimes[1]) bestSectorTimes[1] = secDur;
        sectorColors = [sectorColors[0], col, sectorColors[2]];
        sectorStartTime = pLapTime;
        currentSectorIdx = 2;
      }

      // Sector Challenge finish gate trigger
      if (
        !pFinished &&
        activeChallengeDef &&
        activeChallengeDef.kind === "sector_time" &&
        activeChallengeDef.targetFinishS !== undefined &&
        pDistanceThisLap >= activeChallengeDef.targetFinishS - activeChallengeDef.startS
      ) {
        finalizeChallenge(activeChallengeDef, pLapTime + trackLimitsPenaltySec, 1, now);
      }

      // Start/finish crossing (handles Time Trial & Hotlap Challenge flying-lap out-lap start!)
      if (prevS > L - 120 && pS < 120) {
        const isFlyingOutLap =
          (sessionMode === "time_trial" || (activeChallengeDef && activeChallengeDef.kind === "hotlap_time")) &&
          pDistanceThisLap <= L * 0.55;
        if (isFlyingOutLap) {
          pLapTime = 0;
          pDistanceThisLap = 0;
          currentSectorIdx = 0;
          sectorStartTime = 0;
          sectorColors = ["none", "none", "none"];
          currentLapTrace = [];
          triggerBanner(
            activeChallengeDef ? `${activeChallengeDef.code} 计时开始！全力冲刺！` : "计时飞驰圈开始！追击青色幽灵车！",
            now,
            2600
          );
        } else if (pDistanceThisLap > L * 0.55) {
          const s3Dur = pLapTime - sectorStartTime;
          const s3Col: SectorColor =
            bestSectorTimes[2] === null || s3Dur < bestSectorTimes[2] ? "purple" : "yellow";
          if (bestSectorTimes[2] === null || s3Dur < bestSectorTimes[2]) bestSectorTimes[2] = s3Dur;
          sectorColors = [sectorColors[0], sectorColors[1], s3Col];

          const completedLapSec = pLapTime;
          pLastLap = completedLapSec;
          lapTimes.push(completedLapSec);
          if (pBestLap === null || completedLapSec < pBestLap) {
            pBestLap = completedLapSec;
            bestLapTrace = currentLapTrace.slice();
            const bestSnap = pBestLap;
            const traceSnap = bestLapTrace;
            const dirSnap = trackDirection;
            if (!activeChallengeDef) {
              triggerBanner(`新个人最快紫圈！ ${completedLapSec.toFixed(2)}s（已生成幽灵车）`, now, 3200);
            }
            window.setTimeout(() => {
              saveBestGhost(bestSnap, traceSnap, dirSnap);
              saveBestLapValue(bestSnap, dirSnap);
            }, 0);
          }
          pLapTime = 0;
          pDistanceThisLap = 0;
          currentSectorIdx = 0;
          sectorStartTime = 0;
          currentLapTrace = [];

          if (activeChallengeDef && !pFinished && pLap >= activeChallengeDef.laps) {
            const finStandings = buildStandingsPayload(Math.abs(pSpeed) * 3.6);
            const pPos = finStandings.find((s) => s.isPlayer)?.position ?? 1;
            const elapsedMetric =
              activeChallengeDef.kind === "hotlap_time"
                ? completedLapSec + trackLimitsPenaltySec
                : pTotalRaceSec;
            finalizeChallenge(activeChallengeDef, elapsedMetric, pPos, now);
          } else if (sessionMode === "race" && pLap >= TOTAL_LAPS) {
            pFinished = true;
            triggerBanner("CHECKERED FLAG · 冲线完赛！", now, 3200, true, false);
            spawnSparks(
              _carPos.x,
              _carPos.y + 1.8,
              _carPos.z,
              _carFwd.x * pSpeed * 0.3,
              4.2,
              _carFwd.z * pSpeed * 0.3,
              28,
              _carPos.y,
              5.5,
              5.2,
              1.6
            );
            const finStandings = buildStandingsPayload(Math.abs(pSpeed) * 3.6);
            const pStanding = finStandings.find((s) => s.isPlayer);
            finishSummary = {
              position: pStanding?.position ?? prevRank,
              totalCars: totalCarsCount,
              totalRaceSec: pTotalRaceSec,
              bestLapSec: pBestLap,
              lapTimes: lapTimes.slice(),
              bestSectorsSec: [bestSectorTimes[0], bestSectorTimes[1], bestSectorTimes[2]],
              topSpeedKmh: Math.round(topSpeedKmh),
              overtakesCount,
              pitStopsCompleted,
              compoundsUsed: compoundsUsed.slice(),
              launchGrade,
              launchReactionSec,
              trackLimitsWarnings,
              trackLimitsPenaltySec,
              standings: finStandings.map((s) => ({
                carIndex: s.carIndex,
                position: s.position,
                isPlayer: s.isPlayer,
                gapSec: Number(Math.max(0, s.gapMeters / 58).toFixed(2)),
                compound: s.compound,
              })),
            };
          } else {
            pLap++;
            setTimeout(() => {
              sectorColors = ["none", "none", "none"];
            }, 2600);
          }
        }
      }
    }

    // Phase 2: Update Active AI Rivals Physics (before solid MTV collision solver & 3D mesh orient!)
    const diffMult = DIFFICULTY_MULT[activeChallengeDef ? activeChallengeDef.difficulty : aiDifficulty];
    const launchRamp = Math.min(1, Math.max(0, (countdownTimer - lightsOutTime) / 3.2));
    const weatherSprayMult = 0.2 + liveWetness * 0.85;

    for (let i = activeAiNow; i < aiList.length; i++) {
      aiList[i].inst.root.visible = false;
    }
    if (activeAiNow > 0) {
      for (let i = 0; i < activeAiNow; i++) {
        const ai = aiList[i];
        ai.inst.root.visible = true;
        world.sampleTrackAt(ai.s, trSample);
        world.sampleTrackAt(ai.s + 72, lookAheadSample);

        const aiTyreCfg = TYRE_PHYSICS[ai.compound];
        const aiTyrePace = Math.max(
          0.84,
          Math.min(1.12, THREE.MathUtils.lerp(aiTyreCfg.gripDry, aiTyreCfg.gripWet, liveWetness))
        );
        const peakKappa = Math.max(Math.abs(trSample.kappa), Math.abs(lookAheadSample.kappa) * 1.18);
        const cornerLimit = Math.sqrt(18.5 / Math.max(peakKappa, 0.0028));
        const effectivePace = ai.basePace * diffMult * aiTyrePace;
        const aiSlope = Math.max(-0.15, Math.min(0.15, trSample.fwd.y));
        let desiredSpeed = Math.min(82.0, cornerLimit) * effectivePace * (1 - aiSlope * 0.42);
        let aiBraking = desiredSpeed < ai.speed - 4;
        let aiLiftY = 0;

        if (!isCountingDown) {
          const aiWS = ((ai.s + L * 0.5) % L + L) % L - L * 0.5;
          const aiBoxS = trackDirection === "reverse" ? -20 - i * 24 : 20 + i * 24;

          // Staggered weather-aware AI pit stop trigger when drying out (disabled in short Challenges & Reverse)
          const pitThresholdWet = i % 2 === 0 ? 0.45 : 0.34;
          if (
            sessionMode === "race" &&
            trackDirection === "forward" &&
            ai.pitState === "track" &&
            !ai.pittedForDry &&
            (ai.compound === "wet" || ai.compound === "inter") &&
            (liveWetness < pitThresholdWet || (liveWetness < 0.5 && ai.totalProgress > L * 1.6)) &&
            ai.totalProgress > L * 0.72 &&
            aiWS >= -118 &&
            aiWS <= -44
          ) {
            ai.pitState = "entering";
            ai.pitTimer = 0;
          }

          if (ai.pitState === "entering") {
            const distBox = aiBoxS - aiWS;
            const targetV = Math.max(2.6, Math.min(PIT_LIMITER_MS, distBox * 0.9));
            ai.speed = Math.max(0, ai.speed + Math.max(-24 * dt, Math.min(10 * dt, (targetV - ai.speed) * 3.8 * dt)));
            aiBraking = ai.speed > targetV + 1.5;
            const tLat = aiWS < aiBoxS - 28 ? 18.8 : 21.2;
            ai.lat += (tLat - ai.lat) * Math.min(1, dt * 3.5);
            const ds = ai.speed * dt;
            ai.s = ((ai.s + ds) % L + L) % L;
            ai.totalProgress += ds;
            ai.yaw *= Math.exp(-8 * dt);
            if (aiWS >= aiBoxS - 1.5) {
              ai.speed = 0;
              ai.lat = 21.2;
              ai.pitState = "servicing";
              ai.pitTimer = 0;
            }
          } else if (ai.pitState === "servicing") {
            ai.speed = 0;
            aiBraking = false;
            ai.pitTimer += dt;
            ai.yaw = 0;
            aiLiftY = 0.08 * Math.sin(Math.min(1, ai.pitTimer / PIT_SERVICE_DURATION) * Math.PI);
            if (ai.pitTimer >= PIT_SERVICE_DURATION) {
              ai.compound = i % 2 === 0 ? "soft" : "medium";
              ai.pittedForDry = true;
              ai.inst.applyTeamPreset(data.meta.teams[ai.carIndex], ai.compound);
              const tm = data.meta.teams[ai.carIndex];
              triggerBanner(`进站快讯：#${tm.no} ${tm.name} 换装 ${ai.compound.toUpperCase()} 干胎！`, now, 2800);
              ai.pitState = "exiting";
            }
          } else if (ai.pitState === "exiting") {
            ai.speed = Math.max(0, Math.min(PIT_LIMITER_MS, ai.speed + (PIT_LIMITER_MS - ai.speed) * Math.min(1, dt * 3.2)));
            const tLat = aiWS < 285 ? 18.8 : 4.2;
            ai.lat += (tLat - ai.lat) * Math.min(1, dt * 2.8);
            const ds = ai.speed * dt;
            ai.s = ((ai.s + ds) % L + L) % L;
            ai.totalProgress += ds;
            ai.yaw *= Math.exp(-8 * dt);
            if (aiWS >= PIT_EXIT_S) ai.pitState = "track";
          } else {
            // Overtaking slipstream scan + rear-end braking avoidance + defensive line!
            let targetLaneOff = 0;
            let nearestAheadDist = 999;
            let aheadLat = 0;
            let aheadSpeed = 999;

            const checkAhead = (otherS: number, otherLat: number, otherSpd: number) => {
              const dsA = wrapDeltaS(otherS, ai.s);
              if (dsA > 1.0 && dsA < 32.0 && Math.abs(otherLat - ai.lat) < 2.45 && dsA < nearestAheadDist) {
                nearestAheadDist = dsA;
                aheadLat = otherLat;
                aheadSpeed = otherSpd;
              }
            };
            if (pitState === "track") checkAhead(pS, pLat, pSpeed);
            for (let j = 0; j < aiList.length; j++) {
              if (j === i || aiList[j].pitState !== "track") continue;
              checkAhead(aiList[j].s, aiList[j].lat, aiList[j].speed);
            }

            if (nearestAheadDist < 32.0) {
              const clearRight = aheadLat > -trSample.w + 3.2;
              const passOff = aheadLat >= 0 ? (clearRight ? -3.0 : 2.6) : aheadLat < trSample.w - 3.2 ? 3.0 : -2.6;
              targetLaneOff = passOff;
              if (nearestAheadDist < 15.0 && Math.abs(aheadLat - ai.lat) < 2.25) {
                desiredSpeed = Math.min(desiredSpeed, Math.max(0, aheadSpeed - (15.0 - nearestAheadDist) * 1.35));
                aiBraking = true;
              } else if (nearestAheadDist >= 11.0 && ai.speed > aheadSpeed - 2.0) {
                desiredSpeed *= 1.04; // slipstream overtake tow boost when clear to pass
              }
            } else if (aiDifficulty !== "amateur" && pitState === "track" && Math.abs(trSample.kappa) < 0.004) {
              const dsBehind = wrapDeltaS(ai.s, pS);
              if (dsBehind > 5 && dsBehind < 22 && Math.abs(pLat - ai.lat) < 3.4) {
                targetLaneOff = Math.sign(lookAheadSample.kappa || 1) * 1.6;
              }
            }

            ai.laneOffset += (targetLaneOff - ai.laneOffset) * (1 - Math.exp(-2.2 * dt));

            const launchAccel = (7.5 + 4.5 * launchRamp) * effectivePace;
            const accel = desiredSpeed > ai.speed ? launchAccel : -26.0;
            ai.speed = Math.max(
              0,
              ai.speed + Math.max(-28 * dt, Math.min(launchAccel * dt, (desiredSpeed - ai.speed) * 1.9 * dt + accel * 0.14 * dt))
            );
            const ds = ai.speed * dt;
            ai.s = ((ai.s + ds) % L + L) % L;
            ai.totalProgress += ds;

            const prevLat = ai.lat;
            if (ai.hitStunTimer > 0) ai.hitStunTimer = Math.max(0, ai.hitStunTimer - dt);
            const stunFrac = Math.min(1, ai.hitStunTimer / 0.65);

            ai.targetLat =
              -Math.sign(lookAheadSample.kappa) * Math.min(trSample.w * 0.45, Math.abs(lookAheadSample.kappa) * 240) +
              ai.laneOffset;
            // While stunned from a collision, AI genuinely slides & recovers instead of snapping back onto invisible rails!
            const centerRate = 2.1 * (1 - stunFrac * 0.82);
            ai.lat += (ai.targetLat - ai.lat) * (1 - Math.exp(-centerRate * dt)) + ai.latVel * dt;
            ai.latVel *= Math.exp(-3.6 * dt);
            if (Math.abs(ai.latVel) < 0.015) ai.latVel = 0;

            const aiWi = sampleWallInfo(ai.s, trSample.w);
            const aiMaxPos = Math.max(trSample.w - 0.5, aiWi.posFace - 1.25);
            const aiMaxNeg = Math.max(trSample.w - 0.5, aiWi.negFace - 1.25);
            if (ai.lat > aiMaxPos) {
              ai.lat = aiMaxPos;
              if (ai.latVel > 1.8) {
                ai.impactRollVel += Math.min(2.2, ai.latVel * 0.28);
                ai.impactHeaveVel += Math.min(0.9, ai.latVel * 0.12);
                ai.yawVel -= Math.min(2.4, ai.latVel * 0.25);
                ai.speed *= 0.88;
                const wx = trSample.pos.x + trSample.left.x * (aiMaxPos + 1.05);
                const wz = trSample.pos.z + trSample.left.z * (aiMaxPos + 1.05);
                spawnSparks(wx, trSample.pos.y + 0.3, wz, trSample.fwd.x * ai.speed * 0.3, 1.4, trSample.fwd.z * ai.speed * 0.3, 10, trSample.pos.y, 3.0, 2.8, 1.3);
                if (ai.latVel > 4.2) {
                  spawnDebris(wx, trSample.pos.y + 0.38, wz, trSample.fwd.x * ai.speed * 0.38, 2.2, trSample.fwd.z * ai.speed * 0.38, 6, trSample.pos.y, data.meta.teams[ai.carIndex].base);
                  yellowFlagUntil = Math.max(yellowFlagUntil, now + 3000);
                }
              }
              ai.latVel = -Math.abs(ai.latVel) * 0.34;
            } else if (ai.lat < -aiMaxNeg) {
              ai.lat = -aiMaxNeg;
              if (ai.latVel < -1.8) {
                ai.impactRollVel -= Math.min(2.2, -ai.latVel * 0.28);
                ai.impactHeaveVel += Math.min(0.9, -ai.latVel * 0.12);
                ai.yawVel += Math.min(2.4, -ai.latVel * 0.25);
                ai.speed *= 0.88;
                const wx = trSample.pos.x - trSample.left.x * (aiMaxNeg + 1.05);
                const wz = trSample.pos.z - trSample.left.z * (aiMaxNeg + 1.05);
                spawnSparks(wx, trSample.pos.y + 0.3, wz, trSample.fwd.x * ai.speed * 0.3, 1.4, trSample.fwd.z * ai.speed * 0.3, 10, trSample.pos.y, 3.0, 2.8, 1.3);
                if (ai.latVel < -4.2) {
                  spawnDebris(wx, trSample.pos.y + 0.38, wz, trSample.fwd.x * ai.speed * 0.38, 2.2, trSample.fwd.z * ai.speed * 0.38, 6, trSample.pos.y, data.meta.teams[ai.carIndex].base);
                  yellowFlagUntil = Math.max(yellowFlagUntil, now + 3000);
                }
              }
              ai.latVel = Math.abs(ai.latVel) * 0.34;
            } else if (stunFrac < 0.05) {
              ai.lat = Math.max(-(trSample.w - 1.05), Math.min(trSample.w - 1.05, ai.lat));
            }

            const aiLatVelTot = (ai.lat - prevLat) / Math.max(0.004, dt);
            const targetAiYaw = Math.max(-0.26, Math.min(0.26, Math.atan2(aiLatVelTot, Math.max(8, ai.speed))));
            ai.yaw += (targetAiYaw - ai.yaw) * (1 - Math.exp(-(8 * (1 - stunFrac * 0.65)) * dt)) + ai.yawVel * dt;
            ai.yawVel *= Math.exp(-4.8 * dt);
            if (Math.abs(ai.yawVel) < 0.004) ai.yawVel = 0;
            ai.yaw = Math.max(-0.78, Math.min(0.78, ai.yaw));

            // Player Doppler passby audio detection
            const dsRel = wrapDeltaS(ai.s, pS);
            const dLatRel = ai.lat - pLat;
            if (
              Math.abs(ai.prevDsRel) < 25 &&
              Math.abs(dsRel) < 25 &&
              ((ai.prevDsRel > 0 && dsRel <= 0) || (ai.prevDsRel < 0 && dsRel >= 0)) &&
              Math.abs(dLatRel) < 6.5 &&
              Math.abs(ai.speed - pSpeed) > 7
            ) {
              synth.playPassby(Math.min(1, Math.abs(ai.speed - pSpeed) / 28));
            }
            ai.prevDsRel = dsRel;
          }
        }

        ai.braking = aiBraking;
        ai.liftY = aiLiftY;
        ai.brakeHeat = aiBraking
          ? Math.min(1, ai.brakeHeat + 1.5 * dt)
          : Math.max(0, ai.brakeHeat - 0.65 * dt);
      }
    }

    // Phase 3: 2-Iteration True 2D Rigid-Body Impulse Collision Solver (Player↔AI & AI↔AI)
    // Smooth positional separation + elastic momentum exchange + off-center PIT torque + chassis recoil + carbon debris!
    if (activeAiNow > 0 && !isCountingDown) {
      for (let iter = 0; iter < 2; iter++) {
        // Player ↔ AI
        if (pitState === "track") {
          for (let i = 0; i < activeAiNow; i++) {
            const ai = aiList[i];
            if (ai.pitState !== "track") continue;
            const ds = wrapDeltaS(ai.s, pS);
            const dLat = ai.lat - pLat;
            const penS = CAR_LEN - Math.abs(ds);
            const penLat = CAR_WID - Math.abs(dLat);
            if (penS > 0.01 && penLat > 0.01) {
              // Aspect-normalized contact normal prevents corner branch flip-flopping!
              const isLongHit = penS / CAR_LEN < penLat / CAR_WID;
              const pVs = pSpeed * Math.cos(pYaw);
              const pVl = pSpeed * Math.sin(pYaw) + pLatImpulseVel;
              const aVs = ai.speed * Math.cos(ai.yaw);
              const aVl = ai.speed * Math.sin(ai.yaw) + ai.latVel;

              if (isLongHit) {
                // Nose-to-tail / rear-end longitudinal separation + elastic momentum transfer + off-center PIT spin!
                const signS = ds >= 0 ? 1 : -1;
                const sep = Math.max(0, penS - 0.015) * 0.82;
                if (signS > 0) {
                  const pShift = -sep * 0.56;
                  const aiShift = sep * 0.44;
                  pS = ((pS + pShift) % L + L) % L;
                  pTotalProgress += pShift;
                  pDistanceThisLap += pShift;
                  ai.s = ((ai.s + aiShift) % L + L) % L;
                  ai.totalProgress += aiShift;
                } else {
                  const aiShift = -sep * 0.56;
                  const pShift = sep * 0.44;
                  ai.s = ((ai.s + aiShift) % L + L) % L;
                  ai.totalProgress += aiShift;
                  pS = ((pS + pShift) % L + L) % L;
                  pTotalProgress += pShift;
                  pDistanceThisLap += pShift;
                }

                const closingV = signS > 0 ? pVs - aVs : aVs - pVs;
                if (closingV > 0.25) {
                  const restitution = 0.36;
                  const imp = (1 + restitution) * closingV * 0.52;
                  if (signS > 0) {
                    pSpeed = Math.max(0, pSpeed - imp * 0.94);
                    ai.speed = Math.min(95, ai.speed + imp * 0.86);
                  } else {
                    ai.speed = Math.max(0, ai.speed - imp * 0.94);
                    pSpeed = Math.min(95, pSpeed + imp * 0.86);
                  }

                  // Off-center PIT-maneuver torque & lateral knock!
                  const offSign = dLat >= 0 ? 1 : -1;
                  const offRatio = Math.min(1, Math.abs(dLat) / (CAR_WID * 0.72));
                  if (offRatio > 0.18) {
                    ai.latVel = Math.max(-11, Math.min(11, ai.latVel + offSign * Math.min(5.8, closingV * 0.30 * offRatio)));
                    ai.yawVel = Math.max(-4.5, Math.min(4.5, ai.yawVel - offSign * signS * Math.min(2.8, closingV * 0.16 * offRatio)));
                    pLatImpulseVel = Math.max(-10, Math.min(10, pLatImpulseVel - offSign * Math.min(3.4, closingV * 0.18 * offRatio)));
                    pYawVel = Math.max(-3.6, Math.min(3.6, pYawVel + offSign * signS * Math.min(1.6, closingV * 0.09 * offRatio)));
                  }
                  ai.hitStunTimer = Math.max(ai.hitStunTimer, Math.min(0.95, 0.32 + closingV * 0.042));

                  if (closingV > 1.8 && now - lastCarImpactMs > 190) {
                    lastCarImpactMs = now;
                    const sev = Math.min(1.0, closingV / 18.0);
                    // Dual-car 6-DOF suspension jolt!
                    pImpactPitchVel += (signS > 0 ? -1 : 1) * (0.85 + sev * 2.35);
                    pImpactHeaveVel += 0.38 + sev * 1.15;
                    pImpactRollVel += offSign * (0.25 + sev * 0.95) * offRatio;
                    ai.impactPitchVel += (signS > 0 ? 1 : -1) * (0.95 + sev * 2.5);
                    ai.impactHeaveVel += 0.42 + sev * 1.25;
                    ai.impactRollVel -= offSign * (0.35 + sev * 1.15) * offRatio;

                    // Directional camera shock + FOV punch + chromatic pulse
                    camKickBackVel += (signS > 0 ? -1 : 1) * (2.5 + sev * 6.4);
                    camKickLatVel -= offSign * sev * 2.6 * offRatio;
                    camKickUpVel += 0.42 + sev * 1.25;
                    camFovPunch = Math.max(camFovPunch, sev * 5.2);
                    impactFlash = Math.max(impactFlash, Math.min(1.0, (closingV - 3.2) / 14.0));
                    cameraShake = Math.max(cameraShake, Math.min(0.12, 0.025 + sev * 0.095));

                    synth.playImpactThud(Math.min(1.0, 0.25 + sev * 0.85), "car");
                    pulseHaptics(Math.min(1.0, 0.32 + sev * 0.68), Math.min(0.9, 0.24 + sev * 0.66), 175, 115);
                    if (closingV > 5.0) yellowFlagUntil = Math.max(yellowFlagUntil, now + 3400);
                    if (signS > 0 && closingV > 6.2) {
                      applyWingDamage(Math.min(26, (closingV - 4.4) * 1.95), now, offSign);
                    }

                    const midS = ((pS + ds * 0.5) % L + L) % L;
                    world.sampleTrackAt(midS, lookAheadSample);
                    const midLat = (pLat + ai.lat) * 0.5;
                    const cx = lookAheadSample.pos.x + lookAheadSample.left.x * midLat;
                    const cy = lookAheadSample.pos.y + 0.36;
                    const cz = lookAheadSample.pos.z + lookAheadSample.left.z * midLat;
                    const midSpd = (pSpeed + ai.speed) * 0.5;
                    spawnSparks(
                      cx,
                      cy,
                      cz,
                      lookAheadSample.fwd.x * midSpd * 0.38,
                      1.6 + sev * 1.4,
                      lookAheadSample.fwd.z * midSpd * 0.38,
                      Math.round(12 + sev * 16),
                      lookAheadSample.pos.y,
                      3.6,
                      3.2,
                      1.48
                    );
                    if (closingV > 4.0) {
                      spawnDebris(
                        cx,
                        cy + 0.12,
                        cz,
                        lookAheadSample.fwd.x * midSpd * 0.45,
                        2.0 + sev * 2.8,
                        lookAheadSample.fwd.z * midSpd * 0.45,
                        Math.min(18, Math.round(6 + sev * 12)),
                        lookAheadSample.pos.y,
                        signS > 0 ? currentLivery.baseColor : data.meta.teams[ai.carIndex].base
                      );
                    }
                  }
                }
              } else {
                // Side-by-side wheel-to-wheel impact & rub — smooth lateral separation impulse, ZERO yaw snap!
                const pushDir = dLat >= 0 ? 1 : -1;
                const sepLat = Math.max(0, penLat - 0.015) * 0.80;
                pLat -= pushDir * sepLat * 0.48;
                ai.lat += pushDir * sepLat * 0.52;
                world.sampleTrackAt(ai.s, lookAheadSample);
                const aiWi = sampleWallInfo(ai.s, lookAheadSample.w);
                ai.lat = Math.max(-(aiWi.negFace - 1.2), Math.min(aiWi.posFace - 1.2, ai.lat));

                const closingLat = pushDir * (pVl - aVl);
                if (closingLat > -0.4) {
                  const latBounce = Math.max(1.25, Math.max(0, closingLat) * 0.74 + 1.05);
                  // Cleanly push BOTH cars apart with real lateral velocity so they never rattle frame-by-frame!
                  pLatImpulseVel = Math.max(
                    -11,
                    Math.min(11, -pushDir * Math.min(6.4, latBounce * 0.58) - pSpeed * Math.sin(pYaw) * 0.42)
                  );
                  ai.latVel = Math.max(-11, Math.min(11, ai.latVel + pushDir * Math.min(7.6, latBounce * 0.72)));
                  ai.laneOffset = Math.max(-4.2, Math.min(4.2, ai.laneOffset + pushDir * 0.85));
                  ai.hitStunTimer = Math.max(ai.hitStunTimer, Math.min(0.75, 0.28 + Math.max(0, closingLat) * 0.045));

                  // Smooth rotational lever torque based on longitudinal contact offset (NO 1-frame yaw teleport!)
                  const lever = Math.max(-1, Math.min(1, ds / 2.2));
                  const twist = 0.55 + Math.min(2.2, Math.max(0, closingLat) * 0.18);
                  pYawVel = Math.max(-3.6, Math.min(3.6, pYawVel - pushDir * twist * (0.55 + 0.35 * Math.abs(lever))));
                  ai.yawVel = Math.max(-4.2, Math.min(4.2, ai.yawVel + pushDir * twist * (lever >= 0 ? -0.9 : 0.9)));
                }

                // Light tyre-rub friction & continuous wheel-rub scrape audio
                pSpeed *= 0.996;
                ai.speed *= 0.996;
                const rubFrac = Math.min(1, Math.max(Math.abs(pSpeed), Math.abs(ai.speed)) / 42);
                wallScrapeIntensity = Math.max(wallScrapeIntensity, 0.52 * rubFrac);
                wallScrapeMetallic = false;

                if (now - lastCarImpactMs > 210) {
                  lastCarImpactMs = now;
                  const sev = Math.min(1.0, Math.max(0.22, Math.max(0, closingLat) / 11.0));
                  pImpactRollVel += pushDir * (0.9 + sev * 1.9);
                  pImpactHeaveVel += 0.28 + sev * 0.75;
                  ai.impactRollVel -= pushDir * (1.0 + sev * 2.1);
                  ai.impactHeaveVel += 0.32 + sev * 0.85;

                  camKickLatVel -= pushDir * (2.0 + sev * 4.8);
                  camRollKickVel += pushDir * (0.36 + sev * 0.78);
                  camFovPunch = Math.max(camFovPunch, sev * 3.0);
                  impactFlash = Math.max(impactFlash, Math.min(0.75, (closingLat - 2.2) / 10.0));
                  cameraShake = Math.max(cameraShake, Math.min(0.085, 0.02 + sev * 0.062));

                  synth.playImpactThud(Math.min(0.95, 0.26 + sev * 0.68), "car");
                  pulseHaptics(0.28 + sev * 0.55, 0.25 + sev * 0.55, 130, 105);

                  const midS = ((pS + ds * 0.5) % L + L) % L;
                  world.sampleTrackAt(midS, lookAheadSample);
                  const midLat = (pLat + ai.lat) * 0.5;
                  const cx = lookAheadSample.pos.x + lookAheadSample.left.x * midLat;
                  const cy = lookAheadSample.pos.y + 0.30;
                  const cz = lookAheadSample.pos.z + lookAheadSample.left.z * midLat;
                  spawnSparks(
                    cx,
                    cy,
                    cz,
                    lookAheadSample.fwd.x * pSpeed * 0.34,
                    1.2 + sev,
                    lookAheadSample.fwd.z * pSpeed * 0.34,
                    Math.round(8 + sev * 10),
                    lookAheadSample.pos.y,
                    2.8,
                    2.6,
                    1.32
                  );
                  if (closingLat > 3.2) {
                    spawnDebris(
                      cx,
                      cy + 0.1,
                      cz,
                      lookAheadSample.fwd.x * pSpeed * 0.4,
                      1.8 + sev * 2.0,
                      lookAheadSample.fwd.z * pSpeed * 0.4,
                      Math.round(4 + sev * 7),
                      lookAheadSample.pos.y,
                      data.meta.teams[ai.carIndex].base
                    );
                  }
                }
              }
            }
          }
        }

        // AI ↔ AI (smooth elastic separation + recoil)
        for (let i = 0; i < activeAiNow; i++) {
          const a = aiList[i];
          if (a.pitState !== "track") continue;
          for (let j = i + 1; j < activeAiNow; j++) {
            const b = aiList[j];
            if (b.pitState !== "track") continue;
            const dsPair = wrapDeltaS(b.s, a.s);
            const dLatPair = b.lat - a.lat;
            const penS = CAR_LEN - Math.abs(dsPair);
            const penLat = CAR_WID - Math.abs(dLatPair);
            if (penS > 0.01 && penLat > 0.01) {
              if (penS / CAR_LEN < penLat / CAR_WID) {
                const signS = dsPair >= 0 ? 1 : -1;
                const shift = Math.max(0, penS - 0.015) * 0.44;
                a.s = ((a.s - signS * shift) % L + L) % L;
                a.totalProgress -= signS * shift;
                b.s = ((b.s + signS * shift) % L + L) % L;
                b.totalProgress += signS * shift;
                const closingV = signS > 0 ? a.speed - b.speed : b.speed - a.speed;
                if (closingV > 0.25) {
                  const imp = 1.32 * closingV * 0.5;
                  if (signS > 0) {
                    a.speed = Math.max(0, a.speed - imp * 0.9);
                    b.speed = Math.min(94, b.speed + imp * 0.8);
                  } else {
                    b.speed = Math.max(0, b.speed - imp * 0.9);
                    a.speed = Math.min(94, a.speed + imp * 0.8);
                  }
                  a.impactPitchVel += (signS > 0 ? -1 : 1) * Math.min(1.6, closingV * 0.12);
                  b.impactPitchVel += (signS > 0 ? 1 : -1) * Math.min(1.6, closingV * 0.12);
                }
              } else {
                const dir = dLatPair >= 0 ? 1 : -1;
                const sep = Math.max(0, penLat - 0.015) * 0.42;
                a.lat -= dir * sep;
                b.lat += dir * sep;
                a.latVel -= dir * 1.1;
                b.latVel += dir * 1.1;
                a.hitStunTimer = Math.max(a.hitStunTimer, 0.25);
                b.hitStunTimer = Math.max(b.hitStunTimer, 0.25);
                world.sampleTrackAt(a.s, lookAheadSample);
                const aiWi = sampleWallInfo(a.s, lookAheadSample.w);
                a.lat = Math.max(-(aiWi.negFace - 1.2), Math.min(aiWi.posFace - 1.2, a.lat));
                b.lat = Math.max(-(aiWi.negFace - 1.2), Math.min(aiWi.posFace - 1.2, b.lat));
              }
            }
          }
        }

        // Prevent collision pushes from shoving the player through Armco / TechPro / Pit Wall
        resolvePlayerWall(dt, now);
      }
    }

    // Phase 4: Orient ALL 3D Car Meshes AFTER Collision Resolution (Zero 1-Frame Clipping Desync!)
    // Integrate 6-DOF spring-mass chassis suspension recoil (crisp bounce & settle on impacts!)
    const subDt = Math.min(0.033, dt);
    const springK = 148;
    const springC = 14.2;
    pImpactPitchVel += (-springK * pImpactPitch - springC * pImpactPitchVel) * subDt;
    pImpactPitch = Math.max(-0.11, Math.min(0.11, pImpactPitch + pImpactPitchVel * subDt));
    pImpactRollVel += (-springK * pImpactRoll - springC * pImpactRollVel) * subDt;
    pImpactRoll = Math.max(-0.13, Math.min(0.13, pImpactRoll + pImpactRollVel * subDt));
    pImpactHeaveVel += (-185 * pImpactHeave - 15.5 * pImpactHeaveVel) * subDt;
    pImpactHeave = Math.max(-0.04, Math.min(0.18, pImpactHeave + pImpactHeaveVel * subDt));

    world.sampleTrackAt(pS, trSample);
    lastSlopePct = Math.round(trSample.fwd.y * 100);
    const pVisualYaw = pYaw + pVisualSlip;
    const cosY = Math.cos(pVisualYaw);
    const sinY = Math.sin(pVisualYaw);
    _carFwd.copy(trSample.fwd).multiplyScalar(cosY).addScaledVector(trSample.left, sinY).normalize();
    _carLeft.copy(trSample.left).multiplyScalar(cosY).addScaledVector(trSample.fwd, -sinY).normalize();
    _carRight.copy(_carLeft).negate();

    _carPos.copy(trSample.pos).addScaledVector(trSample.left, pLat);
    _carPos.y += pitLiftY + Math.max(0, pImpactHeave);
    _basis.makeBasis(_carFwd, trSample.up, _carRight);
    _quat.setFromRotationMatrix(_basis);

    const pitchTilt = Math.max(-0.036, Math.min(0.028, actualLongG * 0.012)) + pImpactPitch;
    const rollTilt = Math.max(-0.038, Math.min(0.038, -actualLatG * 0.013)) + pImpactRoll;
    _tmpEuler.set(rollTilt, 0, pitchTilt, "XYZ");
    _tiltQuat.setFromEuler(_tmpEuler);
    _quat.multiply(_tiltQuat);

    playerCar.root.position.copy(_carPos);
    playerCar.root.quaternion.copy(_quat);
    pWheelSpin += (pSpeed * dt) / 0.358;
    const visualSteer = pSteerSmooth * (0.34 - 0.16 * speedNorm);
    playerCar.setWheelMotion(pWheelSpin, visualSteer, pSpeed);
    playerCar.setCockpitDynamics(visualSteer, actualLatG, actualLongG);
    const playerKmhForDrs = Math.abs(pSpeed) * 3.6;
    const drsOpenNow = !isCountingDown && pitState === "track" && (ersActive || slipstreamActive) && playerKmhForDrs > 155;
    drsSmooth += ((drsOpenNow ? 1 : 0) - drsSmooth) * (1 - Math.exp(-12 * dt));
    playerCar.setDrsOpen(drsSmooth);
    playerCar.setSprayDynamics(pSpeed, now * 0.001, weatherSprayMult, camera.position.distanceToSquared(_carPos));
    playerCar.setBrakeHeat(pBrakeHeat);

    const strobe = Math.sin(now * (brakeIn > 0.1 ? 0.055 : 0.02)) > 0 ? 1 : 0.25;
    playerCar.setRainLightIntensity(brakeIn > 0.1 ? 10.5 * strobe : 4.2 + 2.8 * strobe);

    emitSprayForCar(0, _carPos, _carFwd, trSample.up, _carRight, pSpeed, dt);

    const playerKmhLive = Math.abs(pSpeed) * 3.6;
    if (!isCountingDown && !pFinished && playerKmhLive > topSpeedKmh) {
      topSpeedKmh = playerKmhLive;
    }
    // Titanium skid-block / floor plank sparks on high-speed compression, kerbs, or ERS push
    if (
      !isCountingDown &&
      pitState === "track" &&
      (playerKmhLive > 210 || (surface === "kerb" && playerKmhLive > 95) || (ersActive && playerKmhLive > 185))
    ) {
      const sparkRate =
        (playerKmhLive > 245 ? 52 : 34) * (ersActive ? 1.35 : 1.0) * (surface === "kerb" ? 1.35 : 1.0);
      playerSparkAccum += sparkRate * dt;
      if (playerSparkAccum >= 1) {
        const emitN = Math.min(4, Math.floor(playerSparkAccum));
        playerSparkAccum -= emitN;
        const latOff = (Math.random() - 0.5) * 0.68;
        spawnSparks(
          _carPos.x - _carFwd.x * 1.65 + _carRight.x * latOff + trSample.up.x * 0.08,
          _carPos.y - _carFwd.y * 1.65 + trSample.up.y * 0.08,
          _carPos.z - _carFwd.z * 1.65 + _carRight.z * latOff + trSample.up.z * 0.08,
          _carFwd.x * (pSpeed * 0.36 - 4.5),
          0.65,
          _carFwd.z * (pSpeed * 0.36 - 4.5),
          emitN,
          _carPos.y,
          2.2,
          2.2,
          ersActive ? 1.25 : 1.05
        );
      }
    } else {
      playerSparkAccum = 0;
    }

    const playerPx = _carPos.x;
    const playerPz = _carPos.z;

    // Orient Ghost Car
    if (bestLapTrace && bestLapTrace.length > 2 && !isCountingDown && !pFinished) {
      ghostCar.root.visible = true;
      let gi = 0;
      while (gi < bestLapTrace.length - 2 && bestLapTrace[gi + 1].t < pLapTime) gi++;
      const g0 = bestLapTrace[gi];
      const g1 = bestLapTrace[gi + 1];
      const gt = Math.max(0, Math.min(1, (pLapTime - g0.t) / Math.max(1e-4, g1.t - g0.t)));
      let gs0 = g0.s;
      let gs1 = g1.s;
      if (gs1 - gs0 < -L * 0.5) gs1 += L;
      const gS = ((gs0 + (gs1 - gs0) * gt) % L + L) % L;
      const gLat = g0.lat + (g1.lat - g0.lat) * gt;
      const gYaw = g0.yaw + (g1.yaw - g0.yaw) * gt;

      world.sampleTrackAt(gS, lookAheadSample);
      const gc = Math.cos(gYaw);
      const gs = Math.sin(gYaw);
      _gFwd.copy(lookAheadSample.fwd).multiplyScalar(gc).addScaledVector(lookAheadSample.left, gs).normalize();
      _gRight.copy(lookAheadSample.left).multiplyScalar(gc).addScaledVector(lookAheadSample.fwd, -gs).normalize().negate();
      ghostCar.root.position.copy(lookAheadSample.pos).addScaledVector(lookAheadSample.left, gLat);
      _basis.makeBasis(_gFwd, lookAheadSample.up, _gRight);
      ghostCar.root.quaternion.setFromRotationMatrix(_basis);
    } else {
      ghostCar.root.visible = false;
    }

    // Orient Active AI Cars (with 6-DOF spring-mass impact recoil!)
    if (activeAiNow > 0) {
      for (let i = 0; i < activeAiNow; i++) {
        const ai = aiList[i];
        ai.impactPitchVel += (-springK * ai.impactPitch - springC * ai.impactPitchVel) * subDt;
        ai.impactPitch = Math.max(-0.11, Math.min(0.11, ai.impactPitch + ai.impactPitchVel * subDt));
        ai.impactRollVel += (-springK * ai.impactRoll - springC * ai.impactRollVel) * subDt;
        ai.impactRoll = Math.max(-0.14, Math.min(0.14, ai.impactRoll + ai.impactRollVel * subDt));
        ai.impactHeaveVel += (-185 * ai.impactHeave - 15.5 * ai.impactHeaveVel) * subDt;
        ai.impactHeave = Math.max(-0.04, Math.min(0.18, ai.impactHeave + ai.impactHeaveVel * subDt));

        world.sampleTrackAt(ai.s, trSample);
        const ac = Math.cos(ai.yaw);
        const as = Math.sin(ai.yaw);
        _aiFwdTmp.copy(trSample.fwd).multiplyScalar(ac).addScaledVector(trSample.left, as).normalize();
        _aiLeftTmp.copy(trSample.left).multiplyScalar(ac).addScaledVector(trSample.fwd, -as).normalize();
        _aiRight.copy(_aiLeftTmp).negate();
        _aiPos.copy(trSample.pos).addScaledVector(trSample.left, ai.lat);
        _aiPos.y += ai.liftY + Math.max(0, ai.impactHeave);
        ai.px = _aiPos.x;
        ai.pz = _aiPos.z;
        _basis.makeBasis(_aiFwdTmp, trSample.up, _aiRight);
        _quat.setFromRotationMatrix(_basis);
        if (Math.abs(ai.impactRoll) > 0.001 || Math.abs(ai.impactPitch) > 0.001) {
          _tmpEuler.set(ai.impactRoll, 0, ai.impactPitch, "XYZ");
          _tiltQuat.setFromEuler(_tmpEuler);
          _quat.multiply(_tiltQuat);
        }

        ai.inst.root.position.copy(_aiPos);
        ai.inst.root.quaternion.copy(_quat);
        ai.wheelSpin += (ai.speed * dt) / 0.358;
        ai.steer = ai.pitState === "track" ? Math.max(-0.22, Math.min(0.22, trSample.kappa * 18 + ai.yaw * 0.8)) : 0;
        ai.inst.setWheelMotion(ai.wheelSpin, ai.steer, ai.speed);
        ai.inst.setDrsOpen(!isCountingDown && ai.pitState === "track" && ai.speed > 56 && Math.abs(trSample.kappa) < 0.003 ? 1 : 0);
        ai.inst.setSprayDynamics(ai.speed, now * 0.001, weatherSprayMult, camera.position.distanceToSquared(_aiPos));
        ai.inst.setRainLightIntensity(ai.braking ? 9.5 : 4.5);
        ai.inst.setBrakeHeat(ai.brakeHeat);

        emitSprayForCar(i + 1, _aiPos, _aiFwdTmp, trSample.up, _aiRight, ai.speed, dt);
        if (
          !isCountingDown &&
          ai.pitState === "track" &&
          ai.speed * 3.6 > 215 &&
          _aiPos.distanceToSquared(camera.position) < 85 * 85
        ) {
          aiSparkAccum += 12 * dt;
          if (aiSparkAccum >= 1) {
            aiSparkAccum -= 1;
            spawnSparks(
              _aiPos.x - _aiFwdTmp.x * 1.6,
              _aiPos.y + 0.08,
              _aiPos.z - _aiFwdTmp.z * 1.6,
              _aiFwdTmp.x * ai.speed * 0.36,
              0.55,
              _aiFwdTmp.z * ai.speed * 0.36,
              1,
              _aiPos.y,
              2.0,
              2.0,
              0.95
            );
          }
        }
      }
    }
    stepSparks(dt);
    stepDebris(dt);
    (sprayGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    // Record Personal Cinema Replay frame at 20Hz during live driving
    if (!isCountingDown) {
      replayClock += dt;
      replayRecordTimer += dt;
      if (replayRecordTimer >= 0.05) {
        replayRecordTimer -= 0.05;
        replayFrames.push({
          t: replayClock,
          cars: [
            {
              s: pS,
              lat: pLat,
              yaw: pYaw,
              speed: pSpeed,
              steer: pSteerSmooth,
              brakeHeat: pBrakeHeat,
              visible: true,
            },
            ...aiList.map((a, idx) => ({
              s: a.s,
              lat: a.lat,
              yaw: a.yaw,
              speed: a.speed,
              steer: a.steer,
              brakeHeat: a.brakeHeat,
              visible: idx < activeAiNow,
            })),
          ],
        });
        if (replayFrames.length > MAX_REPLAY_FRAMES) replayFrames.shift();
      }
    }

    // Gear calculation (Auto OR Manual) + gearshift micro-kick cinematography!
    const speedKmh = absSpeed * 3.6;
    let gear: number;
    let rpm: number;
    manualShiftHint = null;
    if (isCountingDown) {
      gear = 1;
      manualGear = 1;
      rpm = launchRpm;
    } else if (transmission === "manual") {
      if (pSpeed < 1.5 && manualGear > 1) manualGear = 1;
      gear = manualGear;
      rpm = computeManualRpm(speedKmh, gear);
      if (rpm > 11650 && gear < 8) manualShiftHint = "up";
      else if (gear > 1 && rpm < 5500 && throttleIn > 0.35) manualShiftHint = "down";
    } else {
      const autoRes = computeGearAndRpm(speedKmh, throttleIn, false);
      gear = autoRes.gear;
      manualGear = gear;
      rpm = autoRes.rpm;
    }
    if (gear !== lastPlayerGear && pSpeed > 15) {
      shiftKick = gear > lastPlayerGear ? 0.32 : -0.18;
      pulseHaptics(0.10, 0.22, 42, 45);
      lastPlayerGear = gear;
    }
    shiftKick *= Math.pow(0.002, dt);

    // AAA Dynamic Cinematography Camera!
    world.sampleTrackAt(pS, trSample);
    const cosCam = Math.cos(pYaw);
    const sinCam = Math.sin(pYaw);
    _carFwd.copy(trSample.fwd).multiplyScalar(cosCam).addScaledVector(trSample.left, sinCam).normalize();
    _carLeft.copy(trSample.left).multiplyScalar(cosCam).addScaledVector(trSample.fwd, -sinCam).normalize();
    _carRight.copy(_carLeft).negate();
    _carPos.copy(trSample.pos).addScaledVector(trSample.left, pLat);

    // Spring-damped directional camera recoil (weighty impact inertia + crisp spring-back!)
    const camK = 74;
    const camC = 11.8;
    camKickLatVel += (-camK * camKickLat - camC * camKickLatVel) * subDt;
    camKickLat = Math.max(-0.55, Math.min(0.55, camKickLat + camKickLatVel * subDt));
    camKickBackVel += (-camK * camKickBack - camC * camKickBackVel) * subDt;
    camKickBack = Math.max(-0.75, Math.min(0.75, camKickBack + camKickBackVel * subDt));
    camKickUpVel += (-camK * camKickUp - camC * camKickUpVel) * subDt;
    camKickUp = Math.max(-0.20, Math.min(0.32, camKickUp + camKickUpVel * subDt));
    camRollKickVel += (-86 * camRollKick - 12.2 * camRollKickVel) * subDt;
    camRollKick = Math.max(-0.075, Math.min(0.075, camRollKick + camRollKickVel * subDt));
    camFovPunch *= Math.exp(-9.5 * dt);
    if (camFovPunch < 0.02) camFovPunch = 0;
    impactFlash *= Math.exp(-7.5 * dt);
    if (impactFlash < 0.01) impactFlash = 0;

    cameraShake = Math.min(0.13, cameraShake * Math.exp(-10.5 * dt));
    const jx = (Math.sin(now * 0.062) * 0.65 + Math.sin(now * 0.113) * 0.35) * cameraShake;
    const jy = (Math.cos(now * 0.079) * 0.6 + Math.sin(now * 0.131) * 0.4) * cameraShake * 0.7;

    const targetRoll = Math.max(-0.024, Math.min(0.024, actualLatG * 0.008));
    camRollSmooth += (targetRoll - camRollSmooth) * (1 - Math.exp(-8.0 * dt));

    if (lookingBack && camMode !== "tv") {
      // Instant rear-view mirror cam (Hold B)
      _desiredCam
        .copy(_carPos)
        .addScaledVector(_carFwd, -0.5)
        .addScaledVector(trSample.up, 1.38);
      _desiredLook.copy(_carPos).addScaledVector(_carFwd, -26).addScaledVector(trSample.up, 0.7);
      camera.position.copy(_desiredCam);
      camera.up.copy(trSample.up);
      camera.lookAt(_desiredLook);
      camera.fov = THREE.MathUtils.lerp(camera.fov, 66, 0.25);
    } else if (camMode === "tv") {
      // Trackside F1 TV Broadcast Telephoto Camera — picks nearest camera ahead & zooms smoothly!
      let bestTv = tvStations[0];
      let bestDist = 1e9;
      for (const tv of tvStations) {
        let d = getTvStationS(tv) - pS;
        if (d < -60) d += L;
        if (d >= -60 && d < bestDist) {
          bestDist = d;
          bestTv = tv;
        }
      }
      camera.position.copy(bestTv.camPos);
      camera.up.set(0, 1, 0);
      _desiredLook.copy(_carPos).addScaledVector(trSample.up, 0.6);
      camera.lookAt(_desiredLook);
      const distCam = bestTv.camPos.distanceTo(_carPos);
      const teleFov = Math.max(16, Math.min(48, 860 / Math.max(18, distCam)));
      camera.fov = THREE.MathUtils.lerp(camera.fov, teleFov, 0.14);
    } else if (camMode === "onboard") {
      _desiredCam
        .copy(_carPos)
        .addScaledVector(_carFwd, -0.34 - shiftKick * 0.08 - camKickBack * 0.14)
        .addScaledVector(trSample.up, 1.15 + camKickUp * 0.22)
        .addScaledVector(_carRight, 0.04 + camKickLat * 0.16);
      _desiredLook
        .copy(_carPos)
        .addScaledVector(_carFwd, 26)
        .addScaledVector(_carLeft, pSteerSmooth * 2.2)
        .addScaledVector(trSample.up, 0.48 + pImpactPitch * 2.2);
      camera.position.copy(_desiredCam).add(_jitterTmp.set(jx * 0.35, jy * 0.35, 0));
      _camUpTmp.copy(trSample.up).addScaledVector(_carRight, camRollSmooth * 0.7 + camRollKick * 0.85).normalize();
      camera.up.copy(_camUpTmp);
      camera.lookAt(_desiredLook);
      camera.fov = THREE.MathUtils.lerp(camera.fov, 64 + (ersActive ? 7 : 0) + camFovPunch * 0.7, 0.18);
    } else if (camMode === "bumper") {
      _desiredCam
        .copy(_carPos)
        .addScaledVector(_carFwd, 1.75 - camKickBack * 0.12)
        .addScaledVector(trSample.up, 0.62 + camKickUp * 0.18)
        .addScaledVector(_carRight, camKickLat * 0.12);
      _desiredLook.copy(_carPos).addScaledVector(_carFwd, 30).addScaledVector(trSample.up, 0.52 + pImpactPitch * 2.0);
      camera.position.copy(_desiredCam).add(_jitterTmp.set(jx * 0.35, jy * 0.35, 0));
      _camUpTmp.copy(trSample.up).addScaledVector(_carRight, camRollKick * 0.7).normalize();
      camera.up.copy(_camUpTmp);
      camera.lookAt(_desiredLook);
      camera.fov = THREE.MathUtils.lerp(camera.fov, 68 + (ersActive ? 8 : 0) + camFovPunch * 0.7, 0.18);
    } else {
      // Rock-solid Car-Anchored Chase Cam (zero high-speed world-space lerp lag or rubber-banding!)
      const isFar = camMode === "far";
      const thrustOffset = (ersActive ? 0.65 : throttleIn * 0.25) - brakeIn * 0.55 + shiftKick * 0.65;
      const backDistTarget = (isFar ? 9.2 : 6.2) + thrustOffset;
      const heightTarget = (isFar ? 3.1 : 1.92) - brakeIn * 0.10;
      const latSwingTarget = -pSteerSmooth * 0.55;

      _targetCamFwd.copy(_carFwd).multiplyScalar(0.88).addScaledVector(trSample.fwd, 0.12);
      if (_targetCamFwd.lengthSq() < 1e-6) _targetCamFwd.copy(trSample.fwd);
      _targetCamFwd.normalize();

      if (!camInitialized) {
        camFwdSmooth.copy(_targetCamFwd);
        camDistSmooth = backDistTarget;
        camHeightSmooth = heightTarget;
        camLatSwingSmooth = latSwingTarget;
        camInitialized = true;
      } else {
        camFwdSmooth.lerp(_targetCamFwd, 1 - Math.exp(-11.5 * dt)).normalize();
        camDistSmooth += (backDistTarget - camDistSmooth) * (1 - Math.exp(-7.5 * dt));
        camHeightSmooth += (heightTarget - camHeightSmooth) * (1 - Math.exp(-8.0 * dt));
        camLatSwingSmooth += (latSwingTarget - camLatSwingSmooth) * (1 - Math.exp(-9.5 * dt));
      }
      camRightSmooth.crossVectors(camFwdSmooth, trSample.up).normalize();

      camera.position
        .copy(_carPos)
        .addScaledVector(camFwdSmooth, -(camDistSmooth + camKickBack))
        .addScaledVector(trSample.up, camHeightSmooth + camKickUp)
        .addScaledVector(camRightSmooth, camLatSwingSmooth + camKickLat)
        .add(_jitterTmp.set(jx, jy, 0));

      // Keep Chase/Far camera lens strictly INSIDE Armco walls, TechPro blocks & Pit Wall (zero wall-clipping!)
      if (pitState === "track") {
        const camTrackS = ((pS - camDistSmooth) % L + L) % L;
        world.sampleTrackAt(camTrackS, lookAheadSample);
        const camWi = sampleWallInfo(camTrackS, lookAheadSample.w);
        const camLat = _jitterTmp.subVectors(camera.position, lookAheadSample.pos).dot(lookAheadSample.left);
        const camMargin = 0.90;
        const maxCamPos = camWi.posFace - camMargin;
        const maxCamNeg = -(camWi.negFace - camMargin);
        if (camLat > maxCamPos) {
          const push = camLat - maxCamPos;
          camera.position.addScaledVector(lookAheadSample.left, -push);
          camera.position.y += Math.min(0.68, push * 0.35);
        } else if (camLat < maxCamNeg) {
          const push = maxCamNeg - camLat;
          camera.position.addScaledVector(lookAheadSample.left, push);
          camera.position.y += Math.min(0.68, push * 0.35);
        }
      }

      _desiredLook
        .copy(_carPos)
        .addScaledVector(camFwdSmooth, 14.0)
        .addScaledVector(camRightSmooth, -pSteerSmooth * 1.4 - camKickLat * 0.65)
        .addScaledVector(trSample.up, 0.64 + camKickUp * 0.35);
      _camUpTmp.copy(_worldUp).addScaledVector(camRightSmooth, camRollSmooth + camRollKick).normalize();
      camera.up.copy(_camUpTmp);
      camera.lookAt(_desiredLook);
      const speedFov = (isFar ? 50 : 52) + speedNorm * 13 + (ersActive ? 7 : 0) - brakeIn * 3 + camFovPunch;
      camera.fov = THREE.MathUtils.lerp(camera.fov, speedFov, 1 - Math.exp(-9.5 * dt));
    }
    camera.updateProjectionMatrix();

    // Falling rain streaks around camera
    if (rainMesh.visible) {
      const rArr = (rainGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
      const fallSpeed = 24 * dt;
      for (let i = 0; i < rainCount; i++) {
        rainOffsets[i * 3 + 1] -= fallSpeed;
        if (rainOffsets[i * 3 + 1] < -6) rainOffsets[i * 3 + 1] += 16;
        const rx = camera.position.x + rainOffsets[i * 3];
        const ry = camera.position.y + rainOffsets[i * 3 + 1];
        const rz = camera.position.z + rainOffsets[i * 3 + 2];
        rArr[i * 6 + 0] = rx;
        rArr[i * 6 + 1] = ry;
        rArr[i * 6 + 2] = rz;
        rArr[i * 6 + 3] = rx - 0.06;
        rArr[i * 6 + 4] = ry - 0.52;
        rArr[i * 6 + 5] = rz + 0.04;
      }
      (rainGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    }

    // Track tight 2048x2048 directional shadow frustum to Player Car for crisp cockpit/wing/gantry shadows!
    if (graphicsQuality === "high") {
      const sLen = _curSunDir.length() || 1;
      sunLight.position.set(
        _carPos.x + (_curSunDir.x / sLen) * 95,
        _carPos.y + (_curSunDir.y / sLen) * 95,
        _carPos.z + (_curSunDir.z / sLen) * 95
      );
      sunLight.target.position.copy(_carPos);
      sunLight.target.updateMatrixWorld();
    }

    const liveMarshalFlag: MarshalFlag = pFinished ? "checkered" : now < yellowFlagUntil ? "yellow" : "green";
    world.setMarshalFlag(liveMarshalFlag, now * 0.001);
    world.updateTime(now * 0.001, Math.max(0.15, liveRainVisual), camera.position);
    const speedBlur = Math.max(0, (speedKmh - 195) / 115) + (ersActive ? 0.28 : 0);
    postfxPipeline.setDynamics(now * 0.001, speedBlur, liveDuskBlend, impactFlash);

    // Compute crowd proximity along main grandstand & key spectator corners
    const wS = ((pS + L * 0.5) % L + L) % L - L * 0.5;
    let crowdProx = 0;
    if (wS > -110 && wS < 390) crowdProx = 1.0;
    else {
      for (const gs of [674, 1111, 1505, 2485, 2821, 3277]) {
        const dStand = Math.abs(pS - gs);
        if (dStand < 130) crowdProx = Math.max(crowdProx, 1 - dStand / 130);
      }
    }
    synth.updateScrape(wallScrapeIntensity, speedKmh, wallScrapeMetallic);
    synth.update(rpm, throttleIn, speedKmh, gear, ersActive, surface, liveRainAudio, crowdProx);
    renderFrame();

    if (now - lastHudEmit >= 66) {
      lastHudEmit = now;
      const standings = buildStandingsPayload(speedKmh);
      const playerPos = standings.find((s) => s.isPlayer)?.position ?? 1;

      if (activeAiNow > 0 && !isCountingDown && countdownTimer > lightsOutTime + 1.5 && playerPos < prevRank) {
        overtakesCount += prevRank - playerPos;
        triggerBanner(
          playerPos === 1 ? "OVERTAKE · 夺得全场领跑 P1!" : `OVERTAKE · 超车上升至 P${playerPos}`,
          now,
          2200
        );
      }
      prevRank = playerPos;
      const chProg = getChallengeProgressMetrics();

      onHudUpdate({
        speedKmh,
        gear,
        isReverse: pSpeed < -0.5,
        rpm,
        throttle: throttleIn,
        brake: brakeIn,
        steer: pSteerSmooth,
        longG: actualLongG,
        latG: actualLatG,
        brakeHeat: pBrakeHeat,
        ersPct: pErs,
        ersActive,
        slipstreamActive,
        lookingBack,
        paused: false,
        gamepadConnected: gpConnected,
        ghostActive: Boolean(bestLapTrace),
        sectors: sectorColors,
        nextCorner: findNextCorner(pS, speedKmh),
        eventBanner,
        lap: pLap,
        totalLaps: getActiveTotalLaps(),
        lapTimeSec: pLapTime,
        bestLapSec: pBestLap,
        lastLapSec: pLastLap,
        position: playerPos,
        totalCars: 1 + activeAiNow,
        surface,
        slipIntensity,
        countdownState,
        countdownLights,
        standings,
        carDots:
          activeAiNow === 0
            ? [{ carIndex: playerTeamIdx, isPlayer: true, px: playerPx, pz: playerPz }]
            : [
                { carIndex: playerTeamIdx, isPlayer: true, px: playerPx, pz: playerPz },
                ...aiList.slice(0, activeAiNow).map((a) => ({ carIndex: a.carIndex, isPlayer: false, px: a.px, pz: a.pz })),
              ],
        finished: pFinished,
        totalRaceSec: pTotalRaceSec,
        activeCompound,
        plannedCompound,
        tyreHealthPct: tyreHealth,
        tyreTempC,
        wetnessPct: Math.round(liveWetness * 100),
        weatherPhaseLabel,
        liveRainIntensity: liveRainVisual,
        aquaplaning: aquaplaningNow,
        puddleDepth: currentPuddleDepth,
        pitState,
        pitRequested,
        pitProgress01: pitState === "servicing" ? Math.min(1, pitServiceTimer / pitServiceDurationCurrent) : 0,
        pitServiceTotalSec: pitServiceDurationCurrent,
        pitStopsCompleted,
        sessionMode,
        replayAvailable: replayFrames.length >= 20,
        replayActive: false,
        replayPlaying,
        replayTimeSec,
        replayDurationSec: getReplayDuration(),
        replayCam,
        slopePct: lastSlopePct,
        launchRpm,
        launchSweetSpot: launchRpm >= 8200 && launchRpm <= 10400,
        launchGrade,
        launchReactionSec,
        finishSummary,
        frontWingHealthPct: Math.round(frontWingHealth),
        trackLimitsWarnings,
        trackLimitsPenaltySec,
        lockupActive,
        fps: currentFps,
        drsOpen: drsSmooth > 0.4,
        blindSprayIntensity,
        marshalFlag: liveMarshalFlag,
        manualShiftHint,
        trackDirection,
        activeChallengeId,
        challengeDistanceLeftM: chProg.distLeft,
        challengeProgress01: chProg.progress01,
        challengeResult,
      });
    }
  };

  // Initialize exact starting grid / challenge / reverse orientation before pre-compiling GPU shaders
  restartRace();

  // Pre-compile all GPU shaders (cars, rooster-tail, wheel blur, ghost car, wet reflector) with final HDR envMap!
  world.sampleTrackAt(pS, trSample);
  _carPos.copy(trSample.pos).addScaledVector(trSample.left, pLat);
  _carRight.copy(trSample.left).negate();
  _basis.makeBasis(trSample.fwd, trSample.up, _carRight);
  playerCar.root.position.copy(_carPos);
  playerCar.root.quaternion.setFromRotationMatrix(_basis);
  ghostCar.root.position.copy(_carPos);
  ghostCar.root.quaternion.copy(playerCar.root.quaternion);
  camera.position.copy(_carPos).addScaledVector(trSample.fwd, -6.2).addScaledVector(trSample.up, 1.92);
  camera.up.set(0, 1, 0);
  camera.lookAt(_carPos.x + trSample.fwd.x * 13.5, _carPos.y + 0.62, _carPos.z + trSample.fwd.z * 13.5);
  camera.updateMatrixWorld();
  playerCar.prewarmVisuals(true);
  ghostCar.root.visible = true;
  world.updateTime(0, Math.max(0.15, liveRainVisual), camera.position);
  renderer.compile(scene, camera);
  renderFrame();
  playerCar.prewarmVisuals(false);
  ghostCar.root.visible = false;

  onReady?.();
  rafId = requestAnimationFrame(tick);

  return {
    setCameraMode: (m) => {
      camMode = m;
      camInitialized = false;
    },
    setAudioEnabled: (on) => synth.setEnabled(on),
    setRacingLineVisible: (v) => world.setRacingLineVisible(v),
    setDifficulty: (d) => {
      aiDifficulty = d;
    },
    setSteeringSensitivity: (s) => {
      steeringSensitivity = s;
    },
    setRealisticRules: (on) => {
      realisticRules = on;
      if (!on) {
        frontWingHealth = 100;
        offtrackCutTimer = 0;
        playerCar.setWingDamageVisual(100, 1);
      }
    },
    setTransmission: (mode) => {
      transmission = mode;
      manualShiftHint = null;
      if (mode === "manual") {
        manualGear = Math.max(1, lastPlayerGear);
      }
    },
    setWeather: (w) => applyWeather(w),
    setGraphicsQuality: (q) => {
      graphicsQuality = q;
      renderer.shadowMap.enabled = q === "high";
      postfxPipeline.setGtaoEnabled(false);
      world.setReflectionsEnabled(q === "high");
      world.setCrowdDensity(q);
      applyDpr();
      renderer.setSize(container.clientWidth, container.clientHeight);
      postfxPipeline.resize(container.clientWidth, container.clientHeight);
      pausedRenderDirty = true;
    },
    setPaused: setPausedState,
    setSessionMode: (mode) => {
      if (mode === sessionMode && mode !== "challenge") return;
      sessionMode = mode;
      if (mode !== "challenge") {
        activeChallengeId = null;
      } else if (!activeChallengeId) {
        activeChallengeId = "t1_t3_sprint";
      }
      restartRace();
    },
    setTrackDirection: (dir) => {
      if (dir === trackDirection && sessionMode !== "challenge") return;
      trackDirection = dir;
      if (sessionMode === "challenge") {
        sessionMode = "race";
        activeChallengeId = null;
      }
      restartRace();
    },
    startChallenge: (id) => {
      if (!id) {
        activeChallengeId = null;
        if (sessionMode === "challenge") sessionMode = "race";
        restartRace();
        return;
      }
      activeChallengeId = id;
      sessionMode = "challenge";
      restartRace();
    },
    setPlannedCompound: (compound) => {
      plannedCompound = compound;
    },
    togglePitRequest: () => {
      pitRequested = !pitRequested;
      world.setPitBoxHighlight(pitRequested || pitState !== "track");
      triggerBanner(
        pitRequested
          ? `已预约本圈进站 · 目标换胎：${plannedCompound.toUpperCase()}`
          : "已取消本圈进站预约",
        performance.now(),
        2000
      );
    },
    enterReplay,
    exitReplay,
    setReplayPlaying: (p) => {
      replayPlaying = p;
      synth.setPaused(!p);
    },
    setReplayTime: (t) => {
      const dur = replayFrames.length > 1 ? replayFrames[replayFrames.length - 1].t - replayFrames[0].t : 0;
      replayTimeSec = Math.max(0, Math.min(dur, t));
    },
    setReplayCam: (c) => {
      replayCam = c;
    },
    updatePlayerLivery: (cfg) => {
      currentLivery = { ...cfg };
      if (pitState === "track") {
        activeCompound = cfg.tyreCompound;
        plannedCompound = cfg.tyreCompound;
        if (lapTimes.length === 0 && pLapTime < 1.0 && !pFinished) {
          compoundsUsed = [cfg.tyreCompound];
        }
      }
      playerCar.applyLivery(cfg);
      pausedRenderDirty = true;
    },
    resetCarOnTrack,
    restartRace,
    setTouchControl: (key, down) => {
      touch[key] = down;
    },
    capturePng: () => {
      renderFrame();
      return renderer.domElement.toDataURL("image/png");
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", onResize);
      synth.dispose();
      playerCar.dispose();
      ghostCar.dispose();
      for (const a of aiList) a.inst.dispose();
      world.dispose();
      postfxPipeline.dispose();
      envRT?.dispose();
      pmrem.dispose();
      sprayGeo.dispose();
      sprayMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      debrisGeo.dispose();
      debrisMat.dispose();
      headlightGeo.dispose();
      headlightMat.dispose();
      headlightTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
