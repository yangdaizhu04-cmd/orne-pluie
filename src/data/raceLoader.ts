import * as THREE from "three";
import type { CarLiveTelemetry, RaceMeta, ShotInfo, StandingEntry } from "../types";

export interface LoadedRaceData {
  meta: RaceMeta;
  telemetry: Float32Array;
  track: Float32Array;
  hills: Float32Array;
  cameras: Float32Array | null;
}

let cachedPromise: Promise<LoadedRaceData> | null = null;

export function loadRaceData(): Promise<LoadedRaceData> {
  if (!cachedPromise) {
    cachedPromise = (async () => {
      const [metaRes, telRes, trackRes, hillsRes, camRes] = await Promise.all([
        fetch("/data/race_meta.json"),
        fetch("/data/telemetry.bin"),
        fetch("/data/track.bin"),
        fetch("/data/hills.bin"),
        fetch("/data/cameras.bin").catch(() => null),
      ]);
      if (!metaRes.ok || !telRes.ok || !trackRes.ok || !hillsRes.ok) {
        throw new Error("无法加载赛道或遥测数据文件，请确认 public/data 目录完整。");
      }
      const [meta, telBuf, trackBuf, hillsBuf, camBuf] = await Promise.all([
        metaRes.json() as Promise<RaceMeta>,
        telRes.arrayBuffer(),
        trackRes.arrayBuffer(),
        hillsRes.arrayBuffer(),
        camRes && camRes.ok ? camRes.arrayBuffer() : Promise.resolve(null),
      ]);
      return {
        meta,
        telemetry: new Float32Array(telBuf),
        track: new Float32Array(trackBuf),
        hills: new Float32Array(hillsBuf),
        cameras: camBuf ? new Float32Array(camBuf) : null,
      };
    })();
  }
  return cachedPromise;
}

/**
 * Sample the authentic 23-shot Blender film camera track at timeSec.
 * Enforces hard-cut protection: never interpolates across an editorial cut boundary.
 */
export function sampleFilmCamera(
  data: LoadedRaceData,
  timeSec: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion
): { fov: number; shotIndex: number } | null {
  const cams = data.cameras;
  if (!cams || cams.length < 9) return null;
  const STRIDE = 9;
  const N = Math.floor(cams.length / STRIDE);
  const fFloat = Math.max(0, Math.min(N - 1, timeSec * data.meta.fps));
  const k0 = Math.floor(fFloat);
  const k1 = Math.min(N - 1, k0 + 1);
  const alpha = fFloat - k0;

  const shot0 = Math.round(cams[k0 * STRIDE + 8]);
  const shot1 = Math.round(cams[k1 * STRIDE + 8]);

  // Hard cut guard: snap cleanly to the active side of an edit cut
  if (shot0 !== shot1) {
    const idx = alpha < 0.5 ? k0 : k1;
    const base = idx * STRIDE;
    outPos.set(cams[base], cams[base + 1], cams[base + 2]);
    outQuat.set(cams[base + 3], cams[base + 4], cams[base + 5], cams[base + 6]);
    return { fov: cams[base + 7], shotIndex: alpha < 0.5 ? shot0 : shot1 };
  }

  const b0 = k0 * STRIDE;
  const b1 = k1 * STRIDE;
  outPos.set(
    cams[b0] + (cams[b1] - cams[b0]) * alpha,
    cams[b0 + 1] + (cams[b1 + 1] - cams[b0 + 1]) * alpha,
    cams[b0 + 2] + (cams[b1 + 2] - cams[b0 + 2]) * alpha
  );
  _qA.set(cams[b0 + 3], cams[b0 + 4], cams[b0 + 5], cams[b0 + 6]);
  _qB.set(cams[b1 + 3], cams[b1 + 4], cams[b1 + 5], cams[b1 + 6]);
  outQuat.slerpQuaternions(_qA, _qB, alpha);
  const fov = cams[b0 + 7] + (cams[b1 + 7] - cams[b0 + 7]) * alpha;
  return { fov, shotIndex: shot0 };
}

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();

/** Sample smoothly interpolated 8-car telemetry at any time t in [0, duration]. */
export function sampleAllCars(data: LoadedRaceData, timeSec: number): CarLiveTelemetry[] {
  const { meta, telemetry } = data;
  const clamped = Math.max(0, Math.min(meta.duration, timeSec));
  const frameF = 1 + clamped * meta.fps; // 1 .. 1441
  const K = meta.keyframeCount;
  const stride = meta.keyframeStride;
  const frames = meta.frames;

  // Binary search or linear index (keyframes are spaced every 2 frames: 1, 3, 5, ...)
  let k0 = Math.floor((frameF - frames[0]) / 2);
  if (k0 < 0) k0 = 0;
  if (k0 >= K - 1) k0 = K - 2;
  while (k0 > 0 && frames[k0] > frameF) k0--;
  while (k0 < K - 2 && frames[k0 + 1] < frameF) k0++;
  const k1 = Math.min(K - 1, k0 + 1);
  const denom = Math.max(1e-5, frames[k1] - frames[k0]);
  const alpha = Math.max(0, Math.min(1, (frameF - frames[k0]) / denom));

  const nCars = meta.teams.length;
  const out: CarLiveTelemetry[] = new Array(nCars);

  for (let c = 0; c < nCars; c++) {
    const base0 = (c * K + k0) * stride;
    const base1 = (c * K + k1) * stride;

    const px = telemetry[base0] + (telemetry[base1] - telemetry[base0]) * alpha;
    const py = telemetry[base0 + 1] + (telemetry[base1 + 1] - telemetry[base0 + 1]) * alpha;
    const pz = telemetry[base0 + 2] + (telemetry[base1 + 2] - telemetry[base0 + 2]) * alpha;

    _qA.set(telemetry[base0 + 3], telemetry[base0 + 4], telemetry[base0 + 5], telemetry[base0 + 6]);
    _qB.set(telemetry[base1 + 3], telemetry[base1 + 4], telemetry[base1 + 5], telemetry[base1 + 6]);
    _qOut.slerpQuaternions(_qA, _qB, alpha);

    const v = telemetry[base0 + 7] + (telemetry[base1 + 7] - telemetry[base0 + 7]) * alpha;
    const a = telemetry[base0 + 8] + (telemetry[base1 + 8] - telemetry[base0 + 8]) * alpha;
    const lat = telemetry[base0 + 9] + (telemetry[base1 + 9] - telemetry[base0 + 9]) * alpha;
    const steer = telemetry[base0 + 10] + (telemetry[base1 + 10] - telemetry[base0 + 10]) * alpha;

    // Handle periodic station wrap cleanly around circuit length
    let s0 = telemetry[base0 + 11];
    let s1 = telemetry[base1 + 11];
    const L = meta.length;
    if (s1 - s0 < -L * 0.5) s1 += L;
    else if (s1 - s0 > L * 0.5) s0 += L;
    const station = s0 + (s1 - s0) * alpha;

    const lane = telemetry[base0 + 12] + (telemetry[base1 + 12] - telemetry[base0 + 12]) * alpha;
    const gear = Math.round(telemetry[base0 + 13] + (telemetry[base1 + 13] - telemetry[base0 + 13]) * alpha);
    const rpm = telemetry[base0 + 14] + (telemetry[base1 + 14] - telemetry[base0 + 14]) * alpha;

    out[c] = {
      index: c,
      px,
      py,
      pz,
      qx: _qOut.x,
      qy: _qOut.y,
      qz: _qOut.z,
      qw: _qOut.w,
      speedMs: v,
      speedKmh: v * 3.6,
      longG: a / 9.81,
      latG: lat / 9.81,
      steer,
      station,
      lane,
      gear: Math.max(1, Math.min(8, gear)),
      rpm,
    };
  }
  return out;
}

/** Unwrap stations relative to leader #63/#28 to compute live race order and gaps. */
export function computeStandings(cars: CarLiveTelemetry[], circuitLength: number): StandingEntry[] {
  // Reference car 0 & 1 are the lead pair; unwrap everyone into a continuous distance window
  const refS = cars[0].station;
  const scored = cars.map((car) => {
    let rel = car.station - refS;
    while (rel > circuitLength * 0.5) rel -= circuitLength;
    while (rel < -circuitLength * 0.5) rel += circuitLength;
    return { car, progress: refS + rel };
  });
  scored.sort((a, b) => b.progress - a.progress);
  const leaderProgress = scored[0].progress;
  const leaderSpeed = Math.max(30, scored[0].car.speedMs);

  return scored.map((entry, idx) => ({
    carIndex: entry.car.index,
    position: idx + 1,
    gapSeconds: idx === 0 ? 0 : Math.max(0, (leaderProgress - entry.progress) / leaderSpeed),
    speedKmh: entry.car.speedKmh,
    station: ((entry.car.station % circuitLength) + circuitLength) % circuitLength,
  }));
}

export function findActiveShot(shots: ShotInfo[], frame: number): ShotInfo | null {
  for (let i = 0; i < shots.length; i++) {
    if (frame >= shots[i].startFrame && frame <= shots[i].endFrame) {
      return shots[i];
    }
  }
  return shots[shots.length - 1] ?? null;
}

export function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}
