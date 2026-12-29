export type AppMode = "showroom" | "race" | "drive";

export type DriveCamMode = "chase" | "onboard" | "bumper" | "far" | "tv";

export type DriveWeather = "dynamic" | "storm" | "drizzle" | "wet_dusk" | "night_storm";

export type TransmissionMode = "auto" | "manual";

export type MarshalFlag = "green" | "yellow" | "checkered";

export type PitStopState = "track" | "entering" | "servicing" | "exiting";

export type DriveSessionMode = "race" | "time_trial" | "challenge";

export type TrackDirection = "forward" | "reverse";

export type ChallengeId =
  | "t1_t3_sprint"
  | "slicks_gamble"
  | "night_damaged_p1"
  | "p8_rain_comeback"
  | "reverse_dusk_hotlap";

export type MedalTier = "none" | "bronze" | "silver" | "gold";

export interface ChallengeDefinition {
  id: ChallengeId;
  code: string;
  tag: string;
  title: string;
  subtitle: string;
  goalSummary: string;
  kind: "sector_time" | "hotlap_time" | "race_position";
  direction: TrackDirection;
  weather: DriveWeather;
  compound: TyreCompoundId;
  difficulty: AiDifficulty;
  laps: number;
  startS: number;
  startLat: number;
  rollingSpeedKmh: number; // 0 = standing 5-red-lights start
  targetFinishS?: number; // for sector_time
  aiCount: number;
  playerGridSlot: number; // 1-based starting position (e.g. 1, 2, 8)
  initialWingHealthPct: number;
  forceRealisticRules?: boolean;
  aiCompounds?: TyreCompoundId;
  goldTarget: number; // max seconds for time kinds, or max position (e.g. 1) for race_position
  silverTarget: number;
  bronzeTarget: number;
  goldLabel: string;
  silverLabel: string;
  bronzeLabel: string;
}

export interface ChallengeRecord {
  bestMedal: MedalTier;
  bestValue: number; // seconds (lower is better) or position (lower is better)
  attempts: number;
}

export interface ChallengeResult {
  challengeId: ChallengeId;
  medal: MedalTier;
  isNewBest: boolean;
  value: number; // elapsed seconds or final position
  elapsedSec: number;
  position: number;
  totalCars: number;
  topSpeedKmh: number;
  trackLimitsPenaltySec: number;
}

export type DriveReplayCam = "tv" | "chase" | "onboard" | "heli";

export type GraphicsQuality = "high" | "performance";

export type SteeringSensitivity = "smooth" | "standard" | "sharp";

export type LaunchGrade = "perfect" | "good" | "wheelspin" | "slow";

export interface RaceFinishSummary {
  position: number;
  totalCars: number;
  totalRaceSec: number;
  bestLapSec: number | null;
  lapTimes: number[];
  bestSectorsSec: [number | null, number | null, number | null];
  topSpeedKmh: number;
  overtakesCount: number;
  pitStopsCompleted: number;
  compoundsUsed: TyreCompoundId[];
  launchGrade: LaunchGrade | null;
  launchReactionSec: number | null;
  trackLimitsWarnings: number;
  trackLimitsPenaltySec: number;
  standings: {
    carIndex: number;
    position: number;
    isPlayer: boolean;
    gapSec: number;
    compound: TyreCompoundId;
  }[];
}

export type SectorColor = "none" | "purple" | "green" | "yellow";

export type TyreCompoundId = "inter" | "wet" | "soft" | "medium" | "hard";

export type PaintFinish = "gloss" | "metallic" | "satin" | "matte";

export type ShowroomMood = "rain_pit" | "overcast" | "dusk" | "studio";

export type ShowroomCamPreset = "hero" | "front" | "cockpit" | "rear" | "top" | "wheel";

export interface PathTracerStatus {
  enabled: boolean;
  phase: "off" | "building" | "rendering" | "converged" | "error";
  samples: number;
  targetSamples: number;
  fStop: number;
  focusDistance: number;
  focusLocked: boolean;
  focusOffset: number;
  focusReticle?: { x: number; y: number; id: number } | null;
  errorMessage?: string;
}

export type RaceCamMode = "director" | "chase" | "onboard" | "battle" | "heli";

export interface LiveryConfig {
  presetId: string;
  teamName: string;
  tagline: string;
  carNumber: string;
  baseColor: string;
  accentColor: string;
  darkColor: string;
  inkColor: string;
  helmetColor: string;
  visorColor: string;
  rimColor: string;
  finish: PaintFinish;
  tyreCompound: TyreCompoundId;
  rainLightOn: boolean;
  useOriginalMeshText: boolean;
}

export interface TeamInfo {
  index: number;
  no: string;
  name: string;
  spaced: string;
  driver: string;
  base: string;
  accent: string;
  ink: string;
  dark: string;
  helmet: string;
  visor: string;
}

export interface ShotInfo {
  id: number;
  title: string;
  camName: string;
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
  carNo: string;
  maxKmh: number;
}

export interface RaceMoment {
  frame: number;
  time: number;
  label: string;
  detail: string;
  carIndex: number;
  camera: RaceCamMode;
}

export interface CornerInfo {
  index: number;
  start: number;
  apex: number;
  end: number;
  radius: number;
  angle: number;
}

export interface RaceMeta {
  circuitName: string;
  length: number;
  fps: number;
  duration: number;
  totalFrames: number;
  keyframeCount: number;
  keyframeStride: number;
  frames: number[];
  trackStations: number;
  trackStride: number;
  hills: {
    nx: number;
    ny: number;
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
    xs: number[];
    ys: number[];
  };
  corners: CornerInfo[];
  teams: TeamInfo[];
  shots: ShotInfo[];
  moments: RaceMoment[];
}

export interface CarLiveTelemetry {
  index: number;
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  speedMs: number;
  speedKmh: number;
  longG: number;
  latG: number;
  steer: number;
  station: number;
  lane: number;
  gear: number;
  rpm: number;
}

export interface StandingEntry {
  carIndex: number;
  position: number;
  gapSeconds: number;
  speedKmh: number;
  station: number;
}

export interface RaceHudSnapshot {
  time: number;
  frame: number;
  activeShot: ShotInfo | null;
  focusedCar: CarLiveTelemetry;
  standings: StandingEntry[];
  allCars: CarLiveTelemetry[];
}

export type AiDifficulty = "amateur" | "pro" | "legend";

export interface NextCornerCallout {
  index: number;
  distanceM: number;
  direction: "left" | "right";
  severity: "hairpin" | "tight" | "medium" | "fast";
  recommendedKmh: number;
  overspeed: boolean;
}

export interface DriveHudSnapshot {
  speedKmh: number;
  gear: number;
  isReverse: boolean;
  rpm: number;
  throttle: number;
  brake: number;
  steer: number;
  longG: number;
  latG: number;
  brakeHeat: number;
  ersPct: number;
  ersActive: boolean;
  slipstreamActive: boolean;
  lookingBack: boolean;
  paused: boolean;
  gamepadConnected: boolean;
  ghostActive: boolean;
  sectors: [SectorColor, SectorColor, SectorColor];
  nextCorner: NextCornerCallout | null;
  eventBanner: string | null;
  lap: number;
  totalLaps: number;
  lapTimeSec: number;
  bestLapSec: number | null;
  lastLapSec: number | null;
  position: number;
  totalCars: number;
  surface: "asphalt" | "kerb" | "offtrack";
  slipIntensity: number;
  countdownState: "lights" | "go" | "racing";
  countdownLights: number; // 0..5
  standings: {
    carIndex: number;
    position: number;
    isPlayer: boolean;
    gapMeters: number;
    speedKmh: number;
    compound: TyreCompoundId;
    inPit: boolean;
  }[];
  carDots: { carIndex: number; isPlayer: boolean; px: number; pz: number }[];
  finished: boolean;
  totalRaceSec: number;
  activeCompound: TyreCompoundId;
  plannedCompound: TyreCompoundId;
  tyreHealthPct: number;
  tyreTempC: number;
  wetnessPct: number;
  weatherPhaseLabel: string;
  liveRainIntensity: number;
  aquaplaning: boolean;
  puddleDepth: number;
  pitState: PitStopState;
  pitRequested: boolean;
  pitProgress01: number;
  pitServiceTotalSec: number;
  pitStopsCompleted: number;
  sessionMode: DriveSessionMode;
  replayAvailable: boolean;
  replayActive: boolean;
  replayPlaying: boolean;
  replayTimeSec: number;
  replayDurationSec: number;
  replayCam: DriveReplayCam;
  slopePct: number;
  launchRpm: number;
  launchSweetSpot: boolean;
  launchGrade: LaunchGrade | null;
  launchReactionSec: number | null;
  finishSummary: RaceFinishSummary | null;
  frontWingHealthPct: number;
  trackLimitsWarnings: number;
  trackLimitsPenaltySec: number;
  lockupActive: boolean;
  fps: number;
  drsOpen: boolean;
  blindSprayIntensity: number;
  marshalFlag: MarshalFlag;
  manualShiftHint: "up" | "down" | null;
  trackDirection: TrackDirection;
  activeChallengeId: ChallengeId | null;
  challengeDistanceLeftM: number | null;
  challengeProgress01: number;
  challengeResult: ChallengeResult | null;
}

export const TYRE_COMPOUNDS: Record<
  TyreCompoundId,
  { label: string; short: string; color: string; desc: string }
> = {
  inter: { label: "半雨胎 Intermediate", short: "INT", color: "#3adc4a", desc: "湿地标配排水胎" },
  wet: { label: "全雨胎 Full Wet", short: "WET", color: "#199cff", desc: "暴雨深积水胎" },
  soft: { label: "软胎 Soft C5", short: "SOFT", color: "#ef233c", desc: "排位冲刺高抓地" },
  medium: { label: "中性胎 Medium C3", short: "MED", color: "#ffd11a", desc: "均衡耐久配方" },
  hard: { label: "硬胎 Hard C1", short: "HARD", color: "#eef2f5", desc: "长距离低衰减" },
};

export const DEFAULT_LIVERY: LiveryConfig = {
  presetId: "28",
  teamName: "VELA",
  tagline: "MOTORSPORT",
  carNumber: "28",
  baseColor: "#e91909",
  accentColor: "#ff5520",
  darkColor: "#380906",
  inkColor: "#f6ede2",
  helmetColor: "#ffdc25",
  visorColor: "#db6d10",
  rimColor: "#3c4048",
  finish: "gloss",
  tyreCompound: "inter",
  rainLightOn: true,
  useOriginalMeshText: true,
};
