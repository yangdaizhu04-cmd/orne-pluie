import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Eye, EyeOff, Flag, Gamepad2, Palette, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { loadRaceData, type LoadedRaceData } from "./data/raceLoader";
import { CHALLENGE_MAP, loadChallengeRecords } from "./data/challenges";
import type { AeroHotspotProjection, ShowroomController } from "./three/showroomScene";
import type { CircuitController } from "./three/circuitScene";
import type { DriveController } from "./three/driveScene";
import { ShowroomHUD } from "./components/ShowroomHUD";
import { RaceHUD } from "./components/RaceHUD";
import { DriveHUD } from "./components/DriveHUD";
import { LensRainCanvas } from "./components/LensRainCanvas";
import {
  DEFAULT_LIVERY,
  type AiDifficulty,
  type AppMode,
  type ChallengeId,
  type ChallengeRecord,
  type DriveCamMode,
  type DriveHudSnapshot,
  type DriveSessionMode,
  type DriveWeather,
  type GraphicsQuality,
  type LiveryConfig,
  type PathTracerStatus,
  type RaceCamMode,
  type RaceHudSnapshot,
  type RaceMoment,
  type ShowroomCamPreset,
  type ShowroomMood,
  type SteeringSensitivity,
  type TrackDirection,
  type TransmissionMode,
} from "./types";

const LIVERY_STORAGE_KEY = "orne_pluie_livery_v1";
const STEER_SENS_STORAGE_KEY = "orne_pluie_steer_sens_v1";
const REALISTIC_RULES_STORAGE_KEY = "orne_pluie_realistic_rules_v1";
const SHOW_FPS_STORAGE_KEY = "orne_pluie_show_fps_v1";
const TRANSMISSION_STORAGE_KEY = "orne_pluie_transmission_v1";
const TRACK_DIR_STORAGE_KEY = "orne_pluie_track_dir_v1";
const VALID_STEER_SENS = new Set(["smooth", "standard", "sharp"]);
const VALID_FINISHES = new Set(["gloss", "metallic", "satin", "matte"]);
const VALID_COMPOUNDS = new Set(["inter", "wet", "soft", "medium", "hard"]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeLiveryObject(parsed: Partial<LiveryConfig> | null | undefined): LiveryConfig {
  if (!parsed || typeof parsed !== "object") return { ...DEFAULT_LIVERY };
  const str = (v: unknown, fb: string, maxLen = 24) =>
    typeof v === "string" && v.trim().length > 0 ? v.trim().slice(0, maxLen) : fb;
  const hex = (v: unknown, fb: string) =>
    typeof v === "string" && HEX_COLOR_RE.test(v) ? v : fb;
  const bool = (v: unknown, fb: boolean) => (typeof v === "boolean" ? v : fb);
  return {
    presetId: str(parsed.presetId, DEFAULT_LIVERY.presetId, 32),
    teamName: str(parsed.teamName, DEFAULT_LIVERY.teamName, 12),
    tagline: str(parsed.tagline, DEFAULT_LIVERY.tagline, 16),
    carNumber: str(parsed.carNumber, DEFAULT_LIVERY.carNumber, 3),
    baseColor: hex(parsed.baseColor, DEFAULT_LIVERY.baseColor),
    accentColor: hex(parsed.accentColor, DEFAULT_LIVERY.accentColor),
    darkColor: hex(parsed.darkColor, DEFAULT_LIVERY.darkColor),
    inkColor: hex(parsed.inkColor, DEFAULT_LIVERY.inkColor),
    helmetColor: hex(parsed.helmetColor, DEFAULT_LIVERY.helmetColor),
    visorColor: hex(parsed.visorColor, DEFAULT_LIVERY.visorColor),
    rimColor: hex(parsed.rimColor, DEFAULT_LIVERY.rimColor),
    finish: VALID_FINISHES.has(parsed.finish as string)
      ? (parsed.finish as LiveryConfig["finish"])
      : DEFAULT_LIVERY.finish,
    tyreCompound: VALID_COMPOUNDS.has(parsed.tyreCompound as string)
      ? (parsed.tyreCompound as LiveryConfig["tyreCompound"])
      : DEFAULT_LIVERY.tyreCompound,
    rainLightOn: bool(parsed.rainLightOn, DEFAULT_LIVERY.rainLightOn),
    useOriginalMeshText: bool(parsed.useOriginalMeshText, DEFAULT_LIVERY.useOriginalMeshText),
  };
}

function encodeLiveryShareParam(cfg: LiveryConfig): string {
  const json = JSON.stringify(cfg);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function loadSharedLiveryFromUrl(): LiveryConfig | null {
  try {
    const raw = new URLSearchParams(window.location.search).get("livery");
    if (!raw || raw.length > 1200) return null;
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "===".slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return sanitizeLiveryObject(JSON.parse(json) as Partial<LiveryConfig>);
  } catch {
    return null;
  }
}

function loadSavedBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function loadInitialMode(): AppMode {
  try {
    const m = new URLSearchParams(window.location.search).get("mode");
    if (m === "drive" || m === "race" || m === "showroom") return m;
  } catch {
    // ignore
  }
  return "showroom";
}

function loadSavedSteeringSensitivity(): SteeringSensitivity {
  try {
    const raw = localStorage.getItem(STEER_SENS_STORAGE_KEY);
    if (raw && VALID_STEER_SENS.has(raw)) return raw as SteeringSensitivity;
  } catch {
    // ignore storage errors
  }
  return "standard";
}

function loadSavedLivery(): LiveryConfig {
  const shared = loadSharedLiveryFromUrl();
  if (shared) return shared;
  try {
    const raw = localStorage.getItem(LIVERY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIVERY };
    return sanitizeLiveryObject(JSON.parse(raw) as Partial<LiveryConfig>);
  } catch {
    return { ...DEFAULT_LIVERY };
  }
}

export const App: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const showroomRef = useRef<ShowroomController | null>(null);
  const circuitRef = useRef<CircuitController | null>(null);
  const driveRef = useRef<DriveController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const liveryMountedRef = useRef(false);

  const [raceData, setRaceData] = useState<LoadedRaceData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sceneLoading, setSceneLoading] = useState(true);

  const [mode, setMode] = useState<AppMode>(loadInitialMode);
  const [hudHidden, setHudHidden] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [audioHintDismissed, setAudioHintDismissed] = useState(false);

  // L1 Showroom state
  const [livery, setLivery] = useState<LiveryConfig>(loadSavedLivery);
  const [mood, setMood] = useState<ShowroomMood>("rain_pit");
  const [camPreset, setCamPreset] = useState<ShowroomCamPreset>("hero");
  const [wheelKmh, setWheelKmh] = useState(0);
  const [steerDeg, setSteerDeg] = useState(0);
  const [autoRotate, setAutoRotate] = useState(false);
  const [cinemaReel, setCinemaReel] = useState(false);
  const [garageBackdrop, setGarageBackdrop] = useState(true);
  const [showHotspots, setShowHotspots] = useState(false);
  const [hotspots, setHotspots] = useState<AeroHotspotProjection[]>([]);
  const [ptStatus, setPtStatus] = useState<PathTracerStatus>({
    enabled: false,
    phase: "off",
    samples: 0,
    targetSamples: 128,
    fStop: 2.8,
    focusDistance: 6.0,
    focusLocked: false,
    focusOffset: 0,
    focusReticle: null,
  });

  // L2 Race Replay state
  const [playing, setPlaying] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [focusedCar, setFocusedCar] = useState(0);
  const [raceCamMode, setRaceCamMode] = useState<RaceCamMode>("director");
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [snapshot, setSnapshot] = useState<RaceHudSnapshot | null>(null);

  // L3 Playable Drive state
  const [driveCamMode, setDriveCamMode] = useState<DriveCamMode>("chase");
  const [racingLineOn, setRacingLineOn] = useState(true);
  const [difficulty, setDifficulty] = useState<AiDifficulty>("pro");
  const [weather, setWeather] = useState<DriveWeather>("storm");
  const [quality, setQuality] = useState<GraphicsQuality>("high");
  const [driveSessionMode, setDriveSessionMode] = useState<DriveSessionMode>("race");
  const [steeringSensitivity, setSteeringSensitivity] = useState<SteeringSensitivity>(loadSavedSteeringSensitivity);
  const [realisticRules, setRealisticRules] = useState<boolean>(() => loadSavedBool(REALISTIC_RULES_STORAGE_KEY, true));
  const [transmission, setTransmission] = useState<TransmissionMode>(() => {
    try {
      return localStorage.getItem(TRANSMISSION_STORAGE_KEY) === "manual" ? "manual" : "auto";
    } catch {
      return "auto";
    }
  });
  const [trackDirection, setTrackDirection] = useState<TrackDirection>(() => {
    try {
      return localStorage.getItem(TRACK_DIR_STORAGE_KEY) === "reverse" ? "reverse" : "forward";
    } catch {
      return "forward";
    }
  });
  const [activeChallengeId, setActiveChallengeId] = useState<ChallengeId | null>(null);
  const [challengePickerOpen, setChallengePickerOpen] = useState(false);
  const [challengeRecords, setChallengeRecords] = useState<Partial<Record<ChallengeId, ChallengeRecord>>>(() =>
    loadChallengeRecords()
  );
  const [showFps, setShowFps] = useState<boolean>(() => loadSavedBool(SHOW_FPS_STORAGE_KEY, false));
  const [lensRainOn, setLensRainOn] = useState(true);
  const [drivePaused, setDrivePaused] = useState(false);
  const [driveSnapshot, setDriveSnapshot] = useState<DriveHudSnapshot | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  // Load shared race metadata + binary telemetry once
  useEffect(() => {
    loadRaceData()
      .then(setRaceData)
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
  }, []);

  // Mount active 3D scene (L1 Showroom or L2 Circuit)
  useEffect(() => {
    if (!raceData || !viewportRef.current) return;
    let cancelled = false;
    setSceneLoading(true);

    // Clean up any existing scene before mounting the next
    showroomRef.current?.dispose();
    showroomRef.current = null;
    circuitRef.current?.dispose();
    circuitRef.current = null;
    driveRef.current?.dispose();
    driveRef.current = null;

    if (mode === "showroom") {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setPtStatus({
        enabled: false,
        phase: "off",
        samples: 0,
        targetSamples: 128,
        fStop: 2.8,
        focusDistance: 6.0,
        focusLocked: false,
        focusOffset: 0,
        focusReticle: null,
      });
      import("./three/showroomScene")
        .then(({ mountShowroomScene }) => {
          if (cancelled || !viewportRef.current) return null;
          return mountShowroomScene(
            viewportRef.current,
            livery,
            mood,
            (pins) => {
              if (!cancelled) setHotspots(pins);
            },
            (st) => {
              if (!cancelled) setPtStatus(st);
            },
            () => {
              if (!cancelled) setSceneLoading(false);
            },
            garageBackdrop
          );
        })
        .then((ctrl) => {
          if (!ctrl) return;
          if (cancelled) {
            ctrl.dispose();
            return;
          }
          showroomRef.current = ctrl;
          ctrl.setWheelSpeedKmh(wheelKmh);
          ctrl.setSteerDeg(steerDeg);
          ctrl.setAutoRotate(autoRotate);
          ctrl.setCinemaReel(cinemaReel);
        })
        .catch((err) => {
          if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
        });
    } else if (mode === "race") {
      import("./three/circuitScene")
        .then(({ mountCircuitScene }) => {
          if (cancelled || !viewportRef.current) return null;
          return mountCircuitScene(
            viewportRef.current,
            raceData,
            livery,
            focusedCar,
            raceCamMode,
            (snap) => {
              if (!cancelled) setSnapshot(snap);
            },
            () => {
              const a = audioRef.current;
              return a && !a.paused && !a.ended && Number.isFinite(a.currentTime) ? a.currentTime : null;
            },
            () => {
              if (!cancelled) setSceneLoading(false);
            }
          );
        })
        .then((ctrl) => {
          if (!ctrl) return;
          if (cancelled) {
            ctrl.dispose();
            return;
          }
          circuitRef.current = ctrl;
          ctrl.setPlaying(playing);
          ctrl.setPlaybackRate(playbackRate);
        })
        .catch((err) => {
          if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
        });
    } else {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setDrivePaused(false);
      import("./three/driveScene")
        .then(({ mountDriveScene }) => {
          if (cancelled || !viewportRef.current) return null;
          return mountDriveScene(
            viewportRef.current,
            raceData,
            livery,
            driveCamMode,
            audioEnabled,
            racingLineOn,
            difficulty,
            weather,
            quality,
            driveSessionMode,
            steeringSensitivity,
            realisticRules,
            transmission,
            trackDirection,
            activeChallengeId,
            (snap) => {
              if (!cancelled) setDriveSnapshot(snap);
            },
            (p) => {
              if (!cancelled) {
                setDrivePaused(p);
                if (!p) setChallengePickerOpen(false);
              }
            },
            (m) => {
              if (!cancelled) setDriveCamMode(m);
            },
            (comp) => {
              if (!cancelled) setLivery((prev) => ({ ...prev, tyreCompound: comp }));
            },
            () => {
              if (!cancelled) setChallengeRecords(loadChallengeRecords());
            },
            () => {
              if (!cancelled) setSceneLoading(false);
            }
          );
        })
        .then((ctrl) => {
          if (!ctrl) return;
          if (cancelled) {
            ctrl.dispose();
            return;
          }
          driveRef.current = ctrl;
        })
        .catch((err) => {
          if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
        });
    }

    return () => {
      cancelled = true;
      showroomRef.current?.dispose();
      showroomRef.current = null;
      circuitRef.current?.dispose();
      circuitRef.current = null;
      driveRef.current?.dispose();
      driveRef.current = null;
    };
    // Intentionally re-mount only on mode change or initial data arrival
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, raceData]);

  // Sync L1 changes live & persist livery across reloads
  useEffect(() => {
    try {
      localStorage.setItem(LIVERY_STORAGE_KEY, JSON.stringify(livery));
    } catch {
      // ignore storage quota errors
    }
    if (!liveryMountedRef.current) {
      liveryMountedRef.current = true;
    } else {
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has("livery")) {
          u.searchParams.delete("livery");
          window.history.replaceState(null, "", u.pathname + u.search + u.hash);
        }
      } catch {
        // ignore URL errors
      }
    }
    showroomRef.current?.applyLivery(livery);
    circuitRef.current?.updateHeroLivery(livery);
    driveRef.current?.updatePlayerLivery(livery);
  }, [livery]);

  useEffect(() => {
    showroomRef.current?.setMood(mood);
  }, [mood]);

  useEffect(() => {
    showroomRef.current?.setWheelSpeedKmh(wheelKmh);
  }, [wheelKmh]);

  useEffect(() => {
    showroomRef.current?.setSteerDeg(steerDeg);
  }, [steerDeg]);

  useEffect(() => {
    showroomRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  useEffect(() => {
    showroomRef.current?.setCinemaReel(cinemaReel);
  }, [cinemaReel]);

  useEffect(() => {
    showroomRef.current?.setGarageBackdrop(garageBackdrop);
  }, [garageBackdrop]);

  // Sync L2 playback & audio
  useEffect(() => {
    circuitRef.current?.setPlaying(playing);
    const audio = audioRef.current;
    if (audio && mode === "race") {
      if (playing && audioEnabled) {
        const syncT = circuitRef.current?.getTime();
        if (syncT !== undefined && Math.abs(audio.currentTime - syncT) > 0.12) {
          audio.currentTime = Math.max(0, Math.min(59.95, syncT));
        }
        audio.playbackRate = playbackRate;
        audio.play().catch(() => {});
      } else {
        audio.pause();
      }
    }
  }, [playing, audioEnabled, playbackRate, mode]);

  useEffect(() => {
    circuitRef.current?.setPlaybackRate(playbackRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    circuitRef.current?.setFocusedCar(focusedCar);
  }, [focusedCar]);

  useEffect(() => {
    circuitRef.current?.setCameraMode(raceCamMode);
  }, [raceCamMode]);

  useEffect(() => {
    driveRef.current?.setCameraMode(driveCamMode);
  }, [driveCamMode]);

  useEffect(() => {
    driveRef.current?.setRacingLineVisible(racingLineOn);
  }, [racingLineOn]);

  useEffect(() => {
    driveRef.current?.setDifficulty(difficulty);
  }, [difficulty]);

  useEffect(() => {
    driveRef.current?.setWeather(weather);
  }, [weather]);

  useEffect(() => {
    driveRef.current?.setGraphicsQuality(quality);
  }, [quality]);

  useEffect(() => {
    if (driveSessionMode !== "challenge") {
      driveRef.current?.setSessionMode(driveSessionMode);
    }
  }, [driveSessionMode]);

  useEffect(() => {
    try {
      localStorage.setItem(TRACK_DIR_STORAGE_KEY, trackDirection);
    } catch {
      // ignore
    }
  }, [trackDirection]);

  useEffect(() => {
    try {
      localStorage.setItem(STEER_SENS_STORAGE_KEY, steeringSensitivity);
    } catch {
      // ignore storage quota errors
    }
    driveRef.current?.setSteeringSensitivity(steeringSensitivity);
  }, [steeringSensitivity]);

  useEffect(() => {
    try {
      localStorage.setItem(REALISTIC_RULES_STORAGE_KEY, realisticRules ? "1" : "0");
    } catch {
      // ignore
    }
    driveRef.current?.setRealisticRules(realisticRules);
  }, [realisticRules]);

  useEffect(() => {
    try {
      localStorage.setItem(TRANSMISSION_STORAGE_KEY, transmission);
    } catch {
      // ignore
    }
    driveRef.current?.setTransmission(transmission);
  }, [transmission]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_FPS_STORAGE_KEY, showFps ? "1" : "0");
    } catch {
      // ignore
    }
  }, [showFps]);

  useEffect(() => {
    if (loadSharedLiveryFromUrl()) {
      showToast(`已载入分享涂装：#${livery.carNumber || "28"} ${(livery.teamName || "VELA").toUpperCase()}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    driveRef.current?.setAudioEnabled(audioEnabled && mode === "drive");
  }, [audioEnabled, mode]);

  // Keyboard shortcuts: Space to play/pause in Race mode, H to toggle HUD
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "KeyH") {
        setHudHidden((v) => !v);
      } else if (e.code === "Space" && mode === "race") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const handleSelectShowroomCam = (preset: ShowroomCamPreset) => {
    setCinemaReel(false);
    setCamPreset(preset);
    showroomRef.current?.setCameraPreset(preset);
  };

  const handleSeek = (timeSec: number) => {
    circuitRef.current?.setTime(timeSec);
    if (audioRef.current) {
      audioRef.current.currentTime = Math.max(0, Math.min(59.95, timeSec));
    }
  };

  const handleJumpMoment = (moment: RaceMoment) => {
    setFocusedCar(moment.carIndex);
    setRaceCamMode(moment.camera);
    circuitRef.current?.setFocusedCar(moment.carIndex);
    circuitRef.current?.setCameraMode(moment.camera);
    handleSeek(moment.time);
    setPlaying(true);
    showToast(`跳转：${moment.label} — ${moment.detail}`);
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (next) setAudioHintDismissed(true);
    if (mode === "drive") {
      driveRef.current?.setAudioEnabled(next);
      if (next) showToast("已开启 8 轨真实赛车声景引擎");
      return;
    }
    const audio = audioRef.current;
    if (audio) {
      if (next && mode === "race") {
        const targetTime = circuitRef.current?.getTime() ?? snapshot?.time ?? 0;
        audio.currentTime = Math.max(0, Math.min(59.95, targetTime));
        audio.playbackRate = playbackRate;
        if (playing) audio.play().catch(() => {});
        showToast("已开启雨战原生混音（ORNE.wav 同步）");
      } else {
        audio.pause();
      }
    }
  };

  const handleScreenshot = () => {
    const dataUrl =
      mode === "showroom"
        ? showroomRef.current?.capturePng()
        : mode === "race"
          ? circuitRef.current?.capturePng()
          : driveRef.current?.capturePng();
    if (!dataUrl) return;
    const link = document.createElement("a");
    link.download = `ORNE_${mode}_${livery.teamName || "VELA"}_${livery.carNumber || "28"}.png`;
    link.href = dataUrl;
    link.click();
    showToast("已保存当前视角高清截图 PNG");
  };

  const handleExportJson = () => {
    const payload = {
      schema: "orne-livery-v1",
      exportedAt: new Date().toISOString(),
      blenderTeamTuple: [
        livery.carNumber || "28",
        (livery.teamName || "VELA").toUpperCase().split("").join(" "),
        (livery.teamName || "VELA").toUpperCase(),
        livery.baseColor.replace("#", ""),
        livery.accentColor.replace("#", ""),
        livery.inkColor.replace("#", ""),
        livery.darkColor.replace("#", ""),
        livery.helmetColor.replace("#", ""),
      ],
      livery,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = `orne_livery_${(livery.teamName || "custom").toLowerCase()}.json`;
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
    showToast("已导出涂装 JSON（兼容 Blender car.py 车队格式）");
  };

  const handleShareLivery = () => {
    const encoded = encodeLiveryShareParam(livery);
    const u = new URL(window.location.href);
    u.searchParams.set("livery", encoded);
    const shareUrl = u.toString();
    try {
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch {
      // ignore
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(shareUrl)
        .then(() => showToast("已复制涂装分享链接，发给好友即可同款出战！"))
        .catch(() => showToast("链接已写入地址栏，直接复制浏览器 URL 即可分享"));
    } else {
      showToast("链接已写入地址栏，直接复制浏览器 URL 即可分享");
    }
  };

  const handleLaunchTrack = () => {
    let targetIdx = 0;
    if (raceData && livery.presetId && livery.presetId !== "custom") {
      const found = raceData.meta.teams.findIndex((t) => t.no === livery.presetId);
      if (found >= 0) targetIdx = found;
    }
    setMode("race");
    setFocusedCar(targetIdx);
    setRaceCamMode("chase");
    setPlaying(true);
    showToast(`#${livery.carNumber || "28"} ${(livery.teamName || "VELA").toUpperCase()} 已驶入 Circuit d'Orne 雨战赛道`);
  };

  const handleLaunchDrive = () => {
    setMode("drive");
    showToast(`#${livery.carNumber || "28"} ${(livery.teamName || "VELA").toUpperCase()} 进入发车格 · 准备起跑！`);
  };

  return (
    <div className="studio-shell" data-build="v7.2.0">
      {/* Synced 60s original race audio track (only preload in L2 Race Replay) */}
      <audio ref={audioRef} src="/audio/orne_race_60s.mp3" loop preload={mode === "race" ? "auto" : "none"} />

      {/* Full-bleed WebGL 3D Viewport */}
      <div ref={viewportRef} className="viewport-layer" />

      {/* Screen-space Refractive Lens Raindrops & Blinding Follow-Spray (active in L2 & L3 wet modes) */}
      <LensRainCanvas
        active={lensRainOn && (mode === "drive" || mode === "race")}
        paused={mode === "drive" ? drivePaused : !playing}
        intensity={
          mode === "race"
            ? 0.55
            : driveSnapshot?.liveRainIntensity ??
              (weather === "storm" || weather === "night_storm"
                ? 0.96
                : weather === "drizzle"
                  ? 0.45
                  : weather === "dynamic"
                    ? 0.95
                    : 0.16)
        }
        speedKmh={
          mode === "drive"
            ? (driveSnapshot?.speedKmh ?? 0)
            : (snapshot?.focusedCar.speedKmh ?? 160)
        }
        blindSpray={mode === "drive" ? (driveSnapshot?.blindSprayIntensity ?? 0) : 0}
      />

      {/* Loading Veil */}
      {(sceneLoading || !raceData) && !loadError && (
        <div className="loading-veil">
          <div className="loading-title">ORNE // PLUIE</div>
          <div className="loading-bar-track">
            <div className="loading-bar-fill" />
          </div>
          <div className="loading-sub">
            {mode === "showroom"
              ? "正在加载高精 OR-25 实体车模与雨战展厅光影…"
              : mode === "race"
                ? "正在构建 3.944 km 湿地赛道、山地地形与 8 车遥测回放…"
                : "正在初始化发车格、湿地物理与 7 台 AI 竞速对手…"}
          </div>
        </div>
      )}

      {loadError && (
        <div className="loading-veil">
          <div className="loading-title">加载异常</div>
          <div className="loading-sub">{loadError}</div>
        </div>
      )}

      {/* Toast feedback */}
      {toast && <div className="toast-banner">{toast}</div>}

      {/* Dismissible First-Entry Audio Unlock Hint */}
      {!hudHidden && !sceneLoading && !audioEnabled && !audioHintDismissed && (mode === "race" || mode === "drive") && (
        <div className="audio-unlock-pill">
          <button type="button" className="audio-unlock-main" onClick={handleToggleAudio}>
            <Volume2 size={13} />
            <span>{mode === "race" ? "点击开启原声混音同步" : "点击开启引擎与雨声"}</span>
          </button>
          <button
            type="button"
            className="audio-unlock-close"
            onClick={() => setAudioHintDismissed(true)}
            aria-label="关闭声音提示"
          >
            ×
          </button>
        </div>
      )}

      {/* Unified Top Pit-Wall Bar */}
      <header className="topbar">
        <div className="brand-lockup" style={{ opacity: hudHidden ? 0 : 1, transition: "opacity 0.2s" }}>
          <span className="brand-stripe">
            <span />
            <span />
            <span />
          </span>
          <span className="brand-name">ORNE / PLUIE</span>
          <span className="brand-divider" />
          <span className="brand-meta">
            {mode === "showroom"
              ? "OR-25 涂装工坊"
              : mode === "race"
                ? "Circuit d'Orne · 3.944 km"
                : "湿地竞速 · 玩家驾驶"}
          </span>
        </div>

        <nav className="mode-switch" style={{ opacity: hudHidden ? 0.25 : 1, transition: "opacity 0.2s" }}>
          <button
            type="button"
            className={`mode-btn ${mode === "showroom" ? "active" : ""}`}
            onClick={() => setMode("showroom")}
          >
            <Palette size={14} />
            L1 涂装展厅
          </button>
          <button
            type="button"
            className={`mode-btn ${mode === "race" ? "active" : ""}`}
            onClick={() => setMode("race")}
          >
            <Flag size={14} />
            L2 雨战回放
          </button>
          <button
            type="button"
            className={`mode-btn ${mode === "drive" ? "active" : ""}`}
            onClick={() => setMode("drive")}
          >
            <Gamepad2 size={14} />
            L3 亲自驾驶
          </button>
        </nav>

        <div className="topbar-actions">
          {mode === "drive" && (
            <button
              type="button"
              className={`icon-btn ${drivePaused ? "active-accent" : ""}`}
              onClick={() => driveRef.current?.setPaused(!drivePaused)}
              title="暂停 / 设置 (Esc 或 P)"
            >
              {drivePaused ? <Play size={15} /> : <Pause size={15} />}
              {drivePaused ? "继续" : "暂停"}
            </button>
          )}
          {(mode === "race" || mode === "drive") && (
            <button
              type="button"
              className={`icon-btn ${audioEnabled ? "active-accent" : ""}`}
              onClick={handleToggleAudio}
              title={mode === "drive" ? "开启实时 V6 引擎与雨声合成" : "切换赛场 48kHz 原生混音"}
            >
              {audioEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              {audioEnabled ? (mode === "drive" ? "引擎声开" : "原声开") : "静音"}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={handleScreenshot} title="高清截图 PNG">
            <Camera size={15} />
            截图
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setHudHidden((v) => !v)}
            title="隐藏/显示界面 (快捷键 H)"
          >
            {hudHidden ? <Eye size={15} /> : <EyeOff size={15} />}
            {hudHidden ? "显示界面" : "纯净观影"}
          </button>
        </div>
      </header>

      {/* Mode-specific HUD */}
      {raceData && mode === "showroom" && (
        <ShowroomHUD
          livery={livery}
          teams={raceData.meta.teams}
          mood={mood}
          activePreset={camPreset}
          wheelKmh={wheelKmh}
          steerDeg={steerDeg}
          autoRotate={autoRotate}
          cinemaReel={cinemaReel}
          garageBackdrop={garageBackdrop}
          showHotspots={showHotspots}
          hotspots={hotspots}
          ptStatus={ptStatus}
          hidden={hudHidden}
          onChangeLivery={setLivery}
          onChangeMood={setMood}
          onSelectCam={handleSelectShowroomCam}
          onChangeWheelKmh={setWheelKmh}
          onChangeSteerDeg={setSteerDeg}
          onToggleAutoRotate={() => {
            setCinemaReel(false);
            setAutoRotate((v) => !v);
          }}
          onToggleCinemaReel={() => {
            setAutoRotate(false);
            setCinemaReel((v) => {
              const next = !v;
              if (next) showToast("已开启电影环拍滑轨巡航（拖动鼠标即退回手动视角）");
              return next;
            });
          }}
          onToggleGarageBackdrop={() => setGarageBackdrop((v) => !v)}
          onToggleHotspots={() => setShowHotspots((v) => !v)}
          onTogglePathTracing={() => {
            const next = !ptStatus.enabled;
            if (next) {
              setAutoRotate(false);
              setCinemaReel(false);
              setWheelKmh(0);
              showToast("正在启动浏览器 GPU 实时路径追踪（Cycles 级物理光影与景深）…");
            } else {
              showToast("已退回 60 FPS 实时光栅展厅并释放 BVH 显存");
            }
            showroomRef.current?.setPathTracingEnabled(next);
          }}
          onChangePtLens={(opts) => showroomRef.current?.setPathTracerLens(opts)}
          onScreenshot={handleScreenshot}
          onShareLivery={handleShareLivery}
          onExportJson={handleExportJson}
          onLaunchTrack={handleLaunchTrack}
          onLaunchDrive={handleLaunchDrive}
        />
      )}

      {raceData && mode === "race" && (
        <RaceHUD
          data={raceData}
          snapshot={snapshot}
          heroLivery={livery}
          playing={playing}
          playbackRate={playbackRate}
          focusedCar={focusedCar}
          camMode={raceCamMode}
          hidden={hudHidden}
          onTogglePlay={() => setPlaying((p) => !p)}
          onSeek={handleSeek}
          onChangeRate={setPlaybackRate}
          onSelectCar={setFocusedCar}
          onChangeCamMode={setRaceCamMode}
          onJumpMoment={handleJumpMoment}
        />
      )}

      {raceData && mode === "drive" && (
        <DriveHUD
          data={raceData}
          snapshot={driveSnapshot}
          playerLivery={livery}
          camMode={driveCamMode}
          racingLineOn={racingLineOn}
          difficulty={difficulty}
          weather={weather}
          quality={quality}
          sessionMode={driveSessionMode}
          steeringSensitivity={steeringSensitivity}
          realisticRules={realisticRules}
          transmission={transmission}
          trackDirection={trackDirection}
          activeChallengeId={activeChallengeId}
          challengePickerOpen={challengePickerOpen}
          challengeRecords={challengeRecords}
          showFps={showFps}
          lensRainOn={lensRainOn}
          paused={drivePaused}
          hidden={hudHidden}
          onChangeCamMode={(m) => {
            setDriveCamMode(m);
            driveRef.current?.setCameraMode(m);
          }}
          onToggleRacingLine={() => setRacingLineOn((v) => !v)}
          onChangeDifficulty={(d) => {
            setDifficulty(d);
            showToast(`AI 难度已切换：${d === "amateur" ? "新手" : d === "pro" ? "进阶" : "雨神"}`);
          }}
          onChangeSteeringSensitivity={(s) => {
            setSteeringSensitivity(s);
            showToast(`转向灵敏度已切换：${s === "smooth" ? "柔和" : s === "standard" ? "标准" : "灵敏"}`);
          }}
          onChangeWeather={(w) => {
            setWeather(w);
            showToast(
              `天气光影已切换：${
                w === "dynamic"
                  ? "动态天气 Dynamic（暴雨→阴雨→渐干）"
                  : w === "storm"
                    ? "暴雨 Storm"
                    : w === "drizzle"
                      ? "阴雨 Drizzle"
                      : w === "night_storm"
                        ? "午夜暴雨 Night Storm（灯塔光柱 + 刹车红热）"
                        : "雨后黄昏 Dusk"
              }`
            );
          }}
          onSelectPlannedCompound={(c) => {
            driveRef.current?.setPlannedCompound(c);
            showToast(`已预选下一次进站配方：${c.toUpperCase()}`);
          }}
          onTogglePitRequest={() => driveRef.current?.togglePitRequest()}
          onChangeSessionMode={(m) => {
            if (m === "challenge") {
              setChallengePickerOpen(true);
              driveRef.current?.setPaused(true);
              return;
            }
            setActiveChallengeId(null);
            setChallengePickerOpen(false);
            setDriveSessionMode(m);
            driveRef.current?.setSessionMode(m);
            showToast(
              m === "time_trial"
                ? `已切换：${trackDirection === "reverse" ? "逆向" : ""}排位计时赛 Time Trial（追击幽灵车）`
                : `已切换：${trackDirection === "reverse" ? "逆向" : ""} 3 圈雨战大奖赛 Grand Prix`
            );
          }}
          onChangeTrackDirection={(dir) => {
            setTrackDirection(dir);
            if (driveSessionMode === "challenge") {
              setActiveChallengeId(null);
              setDriveSessionMode("race");
            }
            driveRef.current?.setTrackDirection(dir);
            showToast(
              dir === "reverse"
                ? "赛道方向已切换：逆向 Circuit d'Orne（反向 10 弯 + 反向刹车牌）"
                : "赛道方向已切换：正向 Circuit d'Orne（标准方向）"
            );
          }}
          onOpenChallengePicker={() => {
            setChallengePickerOpen(true);
            driveRef.current?.setPaused(true);
          }}
          onCloseChallengePicker={() => {
            setChallengePickerOpen(false);
            driveRef.current?.setPaused(false);
          }}
          onStartChallenge={(id) => {
            const def = CHALLENGE_MAP[id];
            setActiveChallengeId(id);
            setDriveSessionMode("challenge");
            setTrackDirection(def.direction);
            setWeather(def.weather);
            setChallengePickerOpen(false);
            driveRef.current?.startChallenge(id);
            showToast(`已启动 ${def.code} · ${def.title}`);
          }}
          onEnterReplay={() => driveRef.current?.enterReplay()}
          onExitReplay={() => driveRef.current?.exitReplay()}
          onToggleReplayPlay={() => driveRef.current?.setReplayPlaying(!(driveSnapshot?.replayPlaying ?? true))}
          onSeekReplay={(t) => driveRef.current?.setReplayTime(t)}
          onChangeReplayCam={(c) => driveRef.current?.setReplayCam(c)}
          onChangeQuality={(q) => {
            setQuality(q);
            showToast(`图形画质已切换：${q === "high" ? "极致高画质 (Bloom)" : "流畅性能模式"}`);
          }}
          onToggleLensRain={() => setLensRainOn((v) => !v)}
          onToggleRealisticRules={() =>
            setRealisticRules((v) => {
              const next = !v;
              showToast(`拟真规则已${next ? "开启（前翼车损 + 切弯追踪）" : "关闭（纯粹娱乐竞速）"}`);
              return next;
            })
          }
          onChangeTransmission={(t) => {
            setTransmission(t);
            showToast(t === "manual" ? "已切换手动换挡（Q 降挡 / E 升挡，手柄 LB/RB）" : "已切换自动换挡 Auto");
          }}
          onToggleShowFps={() => setShowFps((v) => !v)}
          onTogglePause={() => driveRef.current?.setPaused(!drivePaused)}
          onResetTrack={() => {
            driveRef.current?.resetCarOnTrack();
            showToast("已复位回赛道中心线");
          }}
          onRestartRace={() => {
            driveRef.current?.restartRace();
            showToast(driveSessionMode === "challenge" ? "已闪电重开当前挑战！" : "重新发车 · 准备起步！");
          }}
          onGoShowroom={() => {
            setDrivePaused(false);
            setMode("showroom");
          }}
          onGoReplay={() => {
            setDrivePaused(false);
            setMode("race");
          }}
          onTouchControl={(k, down) => driveRef.current?.setTouchControl(k, down)}
          onCapturePng={() => driveRef.current?.capturePng() ?? null}
          onNotify={showToast}
        />
      )}
    </div>
  );
};
