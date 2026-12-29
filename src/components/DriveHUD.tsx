import React, { useMemo } from "react";
import {
  Award,
  CloudRain,
  CornerUpLeft,
  CornerUpRight,
  Download,
  Flag,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Route,
  Trophy,
  Wind,
  Zap,
} from "lucide-react";
import { formatTimecode, type LoadedRaceData } from "../data/raceLoader";
import { CHALLENGES, CHALLENGE_MAP } from "../data/challenges";
import {
  TYRE_COMPOUNDS,
  type AiDifficulty,
  type ChallengeId,
  type ChallengeRecord,
  type DriveCamMode,
  type DriveHudSnapshot,
  type DriveReplayCam,
  type DriveSessionMode,
  type DriveWeather,
  type GraphicsQuality,
  type LiveryConfig,
  type MedalTier,
  type SteeringSensitivity,
  type TrackDirection,
  type TransmissionMode,
  type TyreCompoundId,
} from "../types";

interface DriveHUDProps {
  data: LoadedRaceData;
  snapshot: DriveHudSnapshot | null;
  playerLivery: LiveryConfig;
  camMode: DriveCamMode;
  racingLineOn: boolean;
  difficulty: AiDifficulty;
  weather: DriveWeather;
  quality: GraphicsQuality;
  sessionMode: DriveSessionMode;
  steeringSensitivity: SteeringSensitivity;
  realisticRules: boolean;
  transmission: TransmissionMode;
  trackDirection: TrackDirection;
  activeChallengeId: ChallengeId | null;
  challengePickerOpen: boolean;
  challengeRecords: Partial<Record<ChallengeId, ChallengeRecord>>;
  showFps: boolean;
  lensRainOn: boolean;
  paused: boolean;
  hidden: boolean;
  onChangeCamMode: (m: DriveCamMode) => void;
  onToggleRacingLine: () => void;
  onChangeDifficulty: (d: AiDifficulty) => void;
  onChangeSteeringSensitivity: (s: SteeringSensitivity) => void;
  onChangeWeather: (w: DriveWeather) => void;
  onChangeQuality: (q: GraphicsQuality) => void;
  onChangeSessionMode: (m: DriveSessionMode) => void;
  onChangeTrackDirection: (dir: TrackDirection) => void;
  onOpenChallengePicker: () => void;
  onCloseChallengePicker: () => void;
  onStartChallenge: (id: ChallengeId) => void;
  onEnterReplay: () => void;
  onExitReplay: () => void;
  onToggleReplayPlay: () => void;
  onSeekReplay: (timeSec: number) => void;
  onChangeReplayCam: (cam: DriveReplayCam) => void;
  onToggleLensRain: () => void;
  onToggleRealisticRules: () => void;
  onChangeTransmission: (t: TransmissionMode) => void;
  onToggleShowFps: () => void;
  onTogglePause: () => void;
  onResetTrack: () => void;
  onRestartRace: () => void;
  onGoShowroom: () => void;
  onGoReplay: () => void;
  onSelectPlannedCompound: (compound: TyreCompoundId) => void;
  onTogglePitRequest: () => void;
  onTouchControl: (key: "throttle" | "brake" | "left" | "right" | "ers", down: boolean) => void;
  onCapturePng?: () => string | null;
  onNotify?: (msg: string) => void;
}

const CAM_BUTTONS: { id: DriveCamMode; label: string; wide?: boolean }[] = [
  { id: "chase", label: "动态追拍" },
  { id: "onboard", label: "车载 T-Cam" },
  { id: "bumper", label: "前鼻贴地" },
  { id: "far", label: "远景追拍" },
  { id: "tv", label: "TV 赛道边长焦转播", wide: true },
];

const DIFFICULTIES: { id: AiDifficulty; label: string }[] = [
  { id: "amateur", label: "新手" },
  { id: "pro", label: "进阶" },
  { id: "legend", label: "雨神" },
];

const STEERING_MODES: { id: SteeringSensitivity; label: string }[] = [
  { id: "smooth", label: "柔和" },
  { id: "standard", label: "标准" },
  { id: "sharp", label: "灵敏" },
];

const WEATHERS: { id: DriveWeather; label: string }[] = [
  { id: "dynamic", label: "动态" },
  { id: "storm", label: "暴雨" },
  { id: "drizzle", label: "阴雨" },
  { id: "wet_dusk", label: "黄昏" },
  { id: "night_storm", label: "夜雨" },
];

const STRATEGY_COMPOUNDS: TyreCompoundId[] = ["wet", "inter", "soft", "medium", "hard"];

const SEVERITY_LABEL = {
  hairpin: "发夹急弯",
  tight: "重刹急弯",
  medium: "中速弯",
  fast: "高速弯",
};

const LAUNCH_GRADE_META = {
  perfect: { label: "完美弹射", color: "#2bd965" },
  good: { label: "稳健起步", color: "#7adfff" },
  wheelspin: { label: "打滑起步", color: "#ffba24" },
  slow: { label: "反应偏慢", color: "#ff7c75" },
} as const;

const MEDAL_META: Record<MedalTier, { label: string; short: string; color: string }> = {
  gold: { label: "金牌达成 · GOLD", short: "🥇 金牌", color: "#ffd11a" },
  silver: { label: "银牌达成 · SILVER", short: "🥈 银牌", color: "#dce7f2" },
  bronze: { label: "铜牌达成 · BRONZE", short: "🥉 铜牌", color: "#f0a060" },
  none: { label: "未获牌 · 再冲一次", short: "未通关", color: "#8ea3b8" },
};

const WEATHER_SHORT: Record<DriveWeather, string> = {
  dynamic: "动态",
  storm: "暴雨",
  drizzle: "阴雨",
  wet_dusk: "黄昏",
  night_storm: "夜雨",
};

export const DriveHUD: React.FC<DriveHUDProps> = React.memo(({
  data,
  snapshot,
  playerLivery,
  camMode,
  racingLineOn,
  difficulty,
  weather,
  quality,
  sessionMode,
  steeringSensitivity,
  realisticRules,
  transmission,
  trackDirection,
  activeChallengeId,
  challengePickerOpen,
  challengeRecords,
  showFps,
  lensRainOn,
  paused,
  hidden,
  onChangeCamMode,
  onToggleRacingLine,
  onChangeDifficulty,
  onChangeSteeringSensitivity,
  onChangeWeather,
  onChangeQuality,
  onChangeSessionMode,
  onChangeTrackDirection,
  onOpenChallengePicker,
  onCloseChallengePicker,
  onStartChallenge,
  onEnterReplay,
  onExitReplay,
  onToggleReplayPlay,
  onSeekReplay,
  onChangeReplayCam,
  onToggleLensRain,
  onToggleRealisticRules,
  onChangeTransmission,
  onToggleShowFps,
  onTogglePause,
  onResetTrack,
  onRestartRace,
  onGoShowroom,
  onGoReplay,
  onSelectPlannedCompound,
  onTogglePitRequest,
  onTouchControl,
  onCapturePng,
  onNotify,
}) => {
  const radarGeometry = useMemo(() => {
    const N = data.meta.trackStations;
    const stride = data.meta.trackStride;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const pts: [number, number][] = [];

    for (let i = 0; i < N; i += 4) {
      const x = data.track[i * stride + 1];
      const z = data.track[i * stride + 3];
      pts.push([x, z]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const pad = 16;
    const w = 220;
    const h = 176;
    const scale = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
    const ox = (w - (maxX - minX) * scale) * 0.5;
    const oy = (h - (maxZ - minZ) * scale) * 0.5;

    const project = (x: number, z: number): [number, number] => [
      ox + (x - minX) * scale,
      oy + (z - minZ) * scale,
    ];

    const pathD =
      pts
        .map(([x, z], idx) => {
          const [sx, sy] = project(x, z);
          return `${idx === 0 ? "M" : "L"}${sx.toFixed(1)},${sy.toFixed(1)}`;
        })
        .join(" ") + " Z";

    return { pathD, project, w, h };
  }, [data]);

  if (!snapshot) return null;

  const rpmRatio = Math.max(0, Math.min(1, (snapshot.rpm - 4600) / (12300 - 4600)));
  const activeLeds = Math.round(rpmRatio * 15);
  const gScale = 34 / 3.4;
  const gx = Math.max(-34, Math.min(34, snapshot.latG * gScale));
  const gy = Math.max(-34, Math.min(34, -snapshot.longG * gScale));

  const getTeamColor = (carIdx: number, isPlayer: boolean) =>
    isPlayer ? playerLivery.baseColor : data.meta.teams[carIdx].base;
  const getTeamName = (carIdx: number, isPlayer: boolean) =>
    isPlayer ? (playerLivery.teamName || "YOU").toUpperCase() : data.meta.teams[carIdx].name;
  const getTeamNo = (carIdx: number, isPlayer: boolean) =>
    isPlayer ? playerLivery.carNumber || "28" : data.meta.teams[carIdx].no;

  const tyre = TYRE_COMPOUNDS[snapshot.activeCompound];
  const launchRpmPct = Math.max(0, Math.min(100, ((snapshot.launchRpm - 4400) / (12400 - 4400)) * 100));
  const launchZoneLeftPct = ((8200 - 4400) / (12400 - 4400)) * 100;
  const launchZoneWidthPct = ((10400 - 8200) / (12400 - 4400)) * 100;
  const launchHigh = snapshot.launchRpm > 10400;

  const handleExportReportCard = async () => {
    const fs = snapshot.finishSummary;
    const pos = fs?.position ?? snapshot.position;
    const totalCars = fs?.totalCars ?? snapshot.totalCars;
    const teamUpper = (playerLivery.teamName || "VELA").toUpperCase();
    const carNo = playerLivery.carNumber || "28";
    const accent = playerLivery.baseColor || "#e91909";

    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const bgGrad = ctx.createLinearGradient(0, 0, 1280, 720);
    bgGrad.addColorStop(0, "#090e15");
    bgGrad.addColorStop(0.55, "#101925");
    bgGrad.addColorStop(1, "#0b1118");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 1280, 720);

    try {
      const snapUrl = onCapturePng?.();
      if (snapUrl) {
        const img = new Image();
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = snapUrl;
        });
        if (img.width > 0 && img.height > 0) {
          const scale = Math.max(1280 / img.width, 720 / img.height);
          const dw = img.width * scale;
          const dh = img.height * scale;
          ctx.globalAlpha = 0.42;
          ctx.drawImage(img, (1280 - dw) * 0.5, (720 - dh) * 0.5, dw, dh);
          ctx.globalAlpha = 1;
        }
      }
    } catch {
      // fallback to clean dark gradient
    }

    const scrim = ctx.createLinearGradient(0, 0, 1280, 0);
    scrim.addColorStop(0, "rgba(7, 11, 17, 0.94)");
    scrim.addColorStop(0.58, "rgba(8, 13, 20, 0.84)");
    scrim.addColorStop(1, "rgba(8, 13, 20, 0.92)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, 1280, 720);

    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 12, 720);
    ctx.fillRect(56, 48, 86, 5);

    ctx.fillStyle = "#9bb0c4";
    ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("ORNE / PLUIE  //  CIRCUIT D'ORNE  ·  3.944 KM WET GRAND PRIX", 56, 82);

    const podiumTag = pos === 1 ? "CHAMPION" : pos === 2 ? "RUNNER-UP" : pos === 3 ? "PODIUM" : "CLASSIFIED";
    ctx.fillStyle = pos === 1 ? "#ffd11a" : pos === 2 ? "#e2ebf2" : pos === 3 ? "#f0a060" : "#11f2d7";
    ctx.font = "800 22px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(`${podiumTag}  ·  P${pos} / ${totalCars}`, 56, 136);

    ctx.fillStyle = "#f4f7fa";
    ctx.font = "800 68px system-ui, -apple-system, sans-serif";
    ctx.fillText(`#${carNo} ${teamUpper}`, 56, 208);

    const kpis: [string, string][] = [
      ["总用时", formatTimecode(fs?.totalRaceSec ?? snapshot.totalRaceSec)],
      ["最快单圈", (fs?.bestLapSec ?? snapshot.bestLapSec) ? formatTimecode((fs?.bestLapSec ?? snapshot.bestLapSec) as number) : "--:--.--"],
      ["最高极速", `${fs?.topSpeedKmh ?? Math.round(snapshot.speedKmh)} km/h`],
      ["超车 / 进站", `+${fs?.overtakesCount ?? 0}  /  ${fs?.pitStopsCompleted ?? snapshot.pitStopsCompleted} 站`],
    ];
    kpis.forEach(([label, val], idx) => {
      const x = 56 + idx * 184;
      const y = 248;
      ctx.fillStyle = "rgba(18, 27, 38, 0.88)";
      ctx.strokeStyle = "rgba(188, 206, 220, 0.24)";
      ctx.lineWidth = 1;
      ctx.fillRect(x, y, 170, 92);
      ctx.strokeRect(x, y, 170, 92);
      ctx.fillStyle = "#8ea3b8";
      ctx.font = "600 15px system-ui, sans-serif";
      ctx.fillText(label, x + 16, y + 32);
      ctx.fillStyle = idx === 1 ? "#11f2d7" : "#f4f7fa";
      ctx.font = "700 26px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(val, x + 16, y + 70);
    });

    // Lap-by-lap & sectors
    const laps = fs?.lapTimes ?? [];
    const bestLap = fs?.bestLapSec ?? snapshot.bestLapSec;
    ctx.fillStyle = "#9bb0c4";
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillText("单圈分段", 56, 384);
    laps.slice(0, 4).forEach((lt, idx) => {
      const x = 56 + idx * 184;
      const isFast = bestLap !== null && Math.abs(lt - bestLap) < 0.01;
      ctx.fillStyle = isFast ? "rgba(182, 54, 255, 0.25)" : "rgba(255,255,255,0.05)";
      ctx.strokeStyle = isFast ? "#c97aff" : "rgba(188,206,220,0.18)";
      ctx.fillRect(x, 398, 170, 56);
      ctx.strokeRect(x, 398, 170, 56);
      ctx.fillStyle = isFast ? "#e4b5ff" : "#9bb0c4";
      ctx.font = "700 14px ui-monospace, monospace";
      ctx.fillText(`L${idx + 1}${isFast ? " ★" : ""}`, x + 14, 422);
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 20px ui-monospace, monospace";
      ctx.fillText(formatTimecode(lt), x + 14, 444);
    });

    const sectors = fs?.bestSectorsSec ?? [null, null, null];
    ctx.fillStyle = "#9bb0c4";
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillText("最佳赛段", 56, 496);
    sectors.forEach((sec, idx) => {
      const x = 56 + idx * 184;
      ctx.fillStyle = "rgba(182, 54, 255, 0.16)";
      ctx.fillRect(x, 510, 170, 46);
      ctx.fillStyle = "#e4b5ff";
      ctx.font = "700 18px ui-monospace, monospace";
      ctx.fillText(`S${idx + 1}  ${sec ? `${sec.toFixed(2)}s` : "--.--"}`, x + 14, 540);
    });

    const lGrade = fs?.launchGrade ?? snapshot.launchGrade;
    const lReact = fs?.launchReactionSec ?? snapshot.launchReactionSec;
    const lMeta = lGrade ? LAUNCH_GRADE_META[lGrade] : null;
    ctx.fillStyle = "#9bb0c4";
    ctx.font = "600 16px system-ui, sans-serif";
    const stints = (fs?.compoundsUsed ?? [snapshot.activeCompound]).map((c) => TYRE_COMPOUNDS[c].short).join(" → ");
    ctx.fillText(`轮胎配方：${stints}`, 56, 606);
    if (lMeta) {
      ctx.fillStyle = lMeta.color;
      ctx.fillText(`发车评级：${lMeta.label}${lReact !== null ? ` (${lReact.toFixed(2)}s)` : ""}`, 340, 606);
    }
    if ((fs?.trackLimitsPenaltySec ?? 0) > 0) {
      ctx.fillStyle = "#ff7c75";
      ctx.fillText(`切弯加罚：+${fs!.trackLimitsPenaltySec.toFixed(1)}s`, 56, 636);
    }

    // Right column: Final Classification
    ctx.fillStyle = "rgba(12, 19, 28, 0.88)";
    ctx.strokeStyle = "rgba(188, 206, 220, 0.2)";
    ctx.fillRect(838, 128, 386, 476);
    ctx.strokeRect(838, 128, 386, 476);
    ctx.fillStyle = "#11f2d7";
    ctx.font = "700 16px ui-monospace, monospace";
    ctx.fillText("FINAL CLASSIFICATION", 864, 168);

    const rows = fs?.standings ?? [];
    rows.slice(0, 8).forEach((row, idx) => {
      const y = 212 + idx * 46;
      const col = getTeamColor(row.carIndex, row.isPlayer);
      if (row.isPlayer) {
        ctx.fillStyle = "rgba(17, 242, 215, 0.14)";
        ctx.fillRect(852, y - 24, 358, 36);
      }
      ctx.fillStyle = row.position === 1 ? "#ffd11a" : "#e2ebf2";
      ctx.font = "700 18px ui-monospace, monospace";
      ctx.fillText(`P${row.position}`, 864, y);
      ctx.fillStyle = col;
      ctx.fillRect(906, y - 15, 5, 20);
      ctx.fillStyle = row.isPlayer ? "#ffffff" : "#cbd7e3";
      ctx.font = "700 17px system-ui, sans-serif";
      ctx.fillText(`#${getTeamNo(row.carIndex, row.isPlayer)} ${getTeamName(row.carIndex, row.isPlayer)}`, 922, y);
      ctx.fillStyle = TYRE_COMPOUNDS[row.compound].color;
      ctx.font = "700 14px ui-monospace, monospace";
      ctx.fillText(TYRE_COMPOUNDS[row.compound].short, 1084, y);
      ctx.fillStyle = "#9bb0c4";
      ctx.textAlign = "right";
      ctx.fillText(row.position === 1 ? "LEAD" : `+${row.gapSec.toFixed(2)}s`, 1198, y);
      ctx.textAlign = "left";
    });

    ctx.fillStyle = "#6f8295";
    ctx.font = "500 14px ui-monospace, monospace";
    ctx.fillText(`ORNE / PLUIE WEB STUDIO  ·  ${new Date().toLocaleString("zh-CN")}`, 56, 672);

    const link = document.createElement("a");
    link.download = `ORNE_RESULT_P${pos}_${teamUpper}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    onNotify?.("已导出 1280×720 赛后战报 PNG");
  };

  const REPLAY_CAMS: { id: DriveReplayCam; label: string }[] = [
    { id: "tv", label: "TV 长焦转播" },
    { id: "chase", label: "低空追拍" },
    { id: "onboard", label: "车载 T-Cam" },
    { id: "heli", label: "高空航拍" },
  ];

  // Cinema Personal Replay Mode Overlay
  if (snapshot.replayActive) {
    return hidden ? null : (
      <>
        <div className="replay-badge-top">
          <span className="replay-rec-dot" />
          <strong>PERSONAL REPLAY · 个人电影回放</strong>
          <span className="replay-live-speed">
            {Math.round(snapshot.speedKmh)} km/h · G{snapshot.gear}
          </span>
        </div>

        <div className="replay-dock">
          <div className="replay-top-row">
            <div className="play-cluster">
              <button type="button" className="play-btn" onClick={onToggleReplayPlay}>
                {snapshot.replayPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              </button>
              <span className="timecode-readout">
                {formatTimecode(snapshot.replayTimeSec)} / {formatTimecode(snapshot.replayDurationSec)}
              </span>
            </div>

            <div className="replay-cam-pills">
              {REPLAY_CAMS.map((rc) => (
                <button
                  key={rc.id}
                  type="button"
                  className={`speed-chip ${snapshot.replayCam === rc.id ? "active" : ""}`}
                  onClick={() => onChangeReplayCam(rc.id)}
                >
                  {rc.label}
                </button>
              ))}
            </div>

            <button type="button" className="secondary-btn" onClick={onExitReplay}>
              退出回放 (Esc)
            </button>
          </div>
          <div className="scrubber-wrap">
            <input
              type="range"
              className="scrubber-input"
              min={0}
              max={Math.max(0.1, snapshot.replayDurationSec)}
              step={0.05}
              value={snapshot.replayTimeSec}
              onChange={(e) => onSeekReplay(Number(e.target.value))}
            />
          </div>
        </div>
      </>
    );
  }

  const activeChallenge =
    sessionMode === "challenge" && (snapshot.activeChallengeId ?? activeChallengeId)
      ? CHALLENGE_MAP[(snapshot.activeChallengeId ?? activeChallengeId)!]
      : null;
  const earnedGoldCount = CHALLENGES.filter((c) => challengeRecords[c.id]?.bestMedal === "gold").length;
  const earnedAnyCount = CHALLENGES.filter((c) => {
    const m = challengeRecords[c.id]?.bestMedal;
    return m === "gold" || m === "silver" || m === "bronze";
  }).length;

  return (
    <>
      {/* Dynamic ERS Speed-Lines Vignette Aura */}
      {!paused && snapshot.ersActive && <div className="ers-speed-vignette" />}

      {/* Scenario & Sector Challenge Selector Modal */}
      {challengePickerOpen && (
        <div className="pause-backdrop" style={{ zIndex: 49 }}>
          <div className="challenge-modal">
            <div className="pause-header">
              <div className="pause-title-group">
                <Trophy size={18} color="#ffd11a" />
                <div>
                  <h3>情景与赛段挑战 · SCENARIO CHALLENGES</h3>
                  <span>
                    已通关 {earnedAnyCount} / {CHALLENGES.length} 关 · 金牌 {earnedGoldCount} 枚 · 本地自动存档
                  </span>
                </div>
              </div>
              <button type="button" className="speed-chip" onClick={onCloseChallengePicker}>
                关闭
              </button>
            </div>

            <div className="challenge-grid">
              {CHALLENGES.map((ch) => {
                const rec = challengeRecords[ch.id];
                const medal: MedalTier = rec?.bestMedal ?? "none";
                const mMeta = MEDAL_META[medal];
                const isCurrent = activeChallenge?.id === ch.id;
                const bestStr = rec
                  ? ch.kind === "race_position"
                    ? `最佳 P${rec.bestValue}`
                    : `最佳 ${formatTimecode(rec.bestValue)}`
                  : "尚无纪录";
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`challenge-card ${isCurrent ? "current" : ""} medal-${medal}`}
                    onClick={() => onStartChallenge(ch.id)}
                  >
                    <div className="challenge-card-top">
                      <span className="challenge-code">
                        {ch.code} · {ch.tag}
                      </span>
                      <span className="challenge-medal-pill" style={{ borderColor: mMeta.color, color: mMeta.color }}>
                        {mMeta.short}
                      </span>
                    </div>
                    <div className="challenge-title">{ch.title}</div>
                    <div className="challenge-desc">{ch.subtitle}</div>
                    <div className="challenge-meta-row">
                      <span className="challenge-tag">{WEATHER_SHORT[ch.weather]}</span>
                      <span className="challenge-tag">{ch.direction === "reverse" ? "逆向赛道 ↺" : "正向赛道 ↻"}</span>
                      <span
                        className="challenge-tag"
                        style={{ color: TYRE_COMPOUNDS[ch.compound].color, borderColor: TYRE_COMPOUNDS[ch.compound].color }}
                      >
                        {TYRE_COMPOUNDS[ch.compound].short}
                      </span>
                      <span className="challenge-best">{bestStr}</span>
                    </div>
                    <div className="challenge-cutoffs">
                      <span style={{ color: "#ffd11a" }}>🥇 {ch.goldLabel}</span>
                      <span style={{ color: "#dce7f2" }}>🥈 {ch.silverLabel}</span>
                      <span style={{ color: "#f0a060" }}>🥉 {ch.bronzeLabel}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Pit-Wall Pause & Live Settings Overlay (Esc / P) */}
      {paused && !challengePickerOpen && (
        <div className="pause-backdrop">
          <div className="pause-modal">
            <div className="pause-header">
              <div className="pause-title-group">
                <Pause size={18} />
                <div>
                  <h3>比赛已暂停</h3>
                  <span>
                    {activeChallenge
                      ? `${activeChallenge.code} · ${activeChallenge.title}`
                      : `LAP ${snapshot.lap}/${snapshot.totalLaps} · 当前第 ${snapshot.position} 名 · ${trackDirection === "reverse" ? "逆向赛道" : "正向赛道"}`}
                  </span>
                </div>
              </div>
              <button type="button" className="speed-chip" onClick={onTogglePause}>
                Esc
              </button>
            </div>

            <button type="button" className="primary-cta" onClick={onTogglePause}>
              <Play size={15} fill="currentColor" />
              继续比赛
            </button>

            <div className="pause-settings">
              <div className="pause-row">
                <span>赛事模式</span>
                <div className="diff-row">
                  <button
                    type="button"
                    className={`seg-btn ${sessionMode === "race" ? "active" : ""}`}
                    onClick={() => onChangeSessionMode("race")}
                  >
                    大奖赛 3 圈
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${sessionMode === "time_trial" ? "active" : ""}`}
                    onClick={() => onChangeSessionMode("time_trial")}
                  >
                    排位计时赛
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${sessionMode === "challenge" ? "active" : ""}`}
                    onClick={onOpenChallengePicker}
                  >
                    挑战关卡 ({earnedAnyCount}/5)
                  </button>
                </div>
              </div>

              <div className="pause-row">
                <span>赛道方向（3.944 km 弯角与刹车牌同步反转）</span>
                <div className="seg-row cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${trackDirection === "forward" ? "active" : ""}`}
                    onClick={() => onChangeTrackDirection("forward")}
                  >
                    正向标准 Circuit d&apos;Orne ↻
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${trackDirection === "reverse" ? "active" : ""}`}
                    onClick={() => onChangeTrackDirection("reverse")}
                  >
                    逆向反转 Reverse ↺
                  </button>
                </div>
              </div>

              <div className="pause-row">
                <span>天气与光影</span>
                <div className="diff-row cols-5">
                  {WEATHERS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      className={`seg-btn ${weather === w.id ? "active" : ""}`}
                      onClick={() => onChangeWeather(w.id)}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pause-row">
                <span>变速箱模式</span>
                <div className="seg-row cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${transmission === "auto" ? "active" : ""}`}
                    onClick={() => onChangeTransmission("auto")}
                  >
                    自动换挡 Auto
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${transmission === "manual" ? "active" : ""}`}
                    onClick={() => onChangeTransmission("manual")}
                  >
                    手动拨片 (Q / E)
                  </button>
                </div>
              </div>

              <div className="pause-row">
                <span>转向灵敏度</span>
                <div className="diff-row">
                  {STEERING_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`seg-btn ${steeringSensitivity === m.id ? "active" : ""}`}
                      onClick={() => onChangeSteeringSensitivity(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pause-row">
                <span>AI 对手难度</span>
                <div className="diff-row">
                  {DIFFICULTIES.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`seg-btn ${difficulty === d.id ? "active" : ""}`}
                      onClick={() => onChangeDifficulty(d.id)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pause-row">
                <span>图形画质档位</span>
                <div className="seg-row cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${quality === "high" ? "active" : ""}`}
                    onClick={() => onChangeQuality("high")}
                  >
                    极致高画质 (Bloom)
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${quality === "performance" ? "active" : ""}`}
                    onClick={() => onChangeQuality("performance")}
                  >
                    流畅性能模式
                  </button>
                </div>
              </div>

              <div className="seg-row cols-2">
                <button
                  type="button"
                  className={`secondary-btn ${racingLineOn ? "active-line" : ""}`}
                  onClick={onToggleRacingLine}
                >
                  <Route size={13} />
                  动态刹车线：{racingLineOn ? "开启" : "关闭"}
                </button>
                <button
                  type="button"
                  className={`secondary-btn ${lensRainOn ? "active-line" : ""}`}
                  onClick={onToggleLensRain}
                >
                  <CloudRain size={13} />
                  镜头雨滴：{lensRainOn ? "开启" : "关闭"}
                </button>
                <button
                  type="button"
                  className={`secondary-btn ${realisticRules ? "active-line" : ""}`}
                  onClick={onToggleRealisticRules}
                >
                  车损 / 切弯：{realisticRules ? "开启" : "关闭"}
                </button>
                <button
                  type="button"
                  className={`secondary-btn ${showFps ? "active-line" : ""}`}
                  onClick={onToggleShowFps}
                >
                  实时帧率：{showFps ? "显示" : "隐藏"}
                </button>
              </div>
            </div>

            {snapshot.replayAvailable && (
              <button type="button" className="secondary-btn" onClick={onEnterReplay}>
                <Play size={13} />
                回看刚才驾驶片段（电影机位回放）
              </button>
            )}

            <div className="pause-actions-grid">
              <button type="button" className="secondary-btn" onClick={onRestartRace}>
                <RotateCcw size={13} />
                重新发车
              </button>
              <button type="button" className="secondary-btn" onClick={onGoShowroom}>
                返回 L1 涂装展厅
              </button>
              <button type="button" className="secondary-btn" onClick={onGoReplay}>
                切换 L2 电影回放
              </button>
            </div>
          </div>
        </div>
      )}

      {hidden ? null : (
        <>
          {showFps && !paused && (
            <div className="fps-badge">{snapshot.fps} FPS</div>
          )}

          {/* FIA Marshal Flag Status Pill (Yellow / Checkered) */}
          {!paused && snapshot.marshalFlag !== "green" && (
            <div className={`marshal-flag-pill flag-${snapshot.marshalFlag}`}>
              <Flag size={12} />
              <span>
                {snapshot.marshalFlag === "yellow"
                  ? "YELLOW FLAG · 前方慢车/事故注意"
                  : "CHECKERED FLAG · 方格旗完赛"}
              </span>
            </div>
          )}

          {/* F1 5-Red-Lights Launch Banner */}
          {!paused && snapshot.countdownState !== "racing" && (
            <div className="start-lights-banner">
              {snapshot.countdownState === "lights" ? (
                <>
                  <div className="lights-row">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span key={n} className={`start-lamp ${snapshot.countdownLights >= n ? "lit" : ""}`} />
                    ))}
                  </div>
                  <div className="launch-rpm-wrap">
                    <div className="launch-rpm-track">
                      <span
                        className="launch-rpm-zone"
                        style={{ left: `${launchZoneLeftPct}%`, width: `${launchZoneWidthPct}%` }}
                      />
                      <span
                        className={`launch-rpm-fill ${snapshot.launchSweetSpot ? "sweet" : launchHigh ? "over" : ""}`}
                        style={{ width: `${launchRpmPct}%` }}
                      />
                      <span className="launch-rpm-needle" style={{ left: `${launchRpmPct}%` }} />
                    </div>
                    <span
                      className={`launch-rpm-val ${snapshot.launchSweetSpot ? "sweet" : launchHigh ? "over" : ""}`}
                    >
                      {Math.round(snapshot.launchRpm)} RPM
                    </span>
                  </div>
                  <div className="lights-hint">轻点/稳住 W 将转速卡在绿色弹射区（8200–10400 RPM）</div>
                </>
              ) : (
                <div className="lights-go">LIGHTS OUT · 发车！</div>
              )}
            </div>
          )}

          {/* Rear-view mirror indicator */}
          {!paused && snapshot.lookingBack && (
            <div className="event-broadcast-pill" style={{ top: 76 }}>
              后视镜视角（松开 B 键回正）
            </div>
          )}

          {/* Next-Corner Rally / F1 Callout Pill */}
          {!paused && !snapshot.lookingBack && snapshot.countdownState === "racing" && !snapshot.finished && snapshot.nextCorner && (
            <div className={`corner-callout ${snapshot.nextCorner.overspeed ? "brake-alert" : ""}`}>
              <span className="corner-arrow">
                {snapshot.nextCorner.direction === "left" ? <CornerUpLeft size={18} /> : <CornerUpRight size={18} />}
              </span>
              <div className="corner-text">
                <strong>
                  T{snapshot.nextCorner.index} {snapshot.nextCorner.direction === "left" ? "左" : "右"}
                  {SEVERITY_LABEL[snapshot.nextCorner.severity]} · {snapshot.nextCorner.distanceM}m
                </strong>
                <span>
                  {snapshot.nextCorner.overspeed
                    ? `准备重刹！建议弯速 ${snapshot.nextCorner.recommendedKmh} km/h`
                    : `建议入弯速度 ${snapshot.nextCorner.recommendedKmh} km/h`}
                </span>
              </div>
            </div>
          )}

          {/* Overtake / Purple Lap Event Banner */}
          {!paused && snapshot.eventBanner && <div className="event-broadcast-pill">{snapshot.eventBanner}</div>}

          {/* Slipstream Tow Badge */}
          {!paused && snapshot.slipstreamActive && !snapshot.finished && (
            <div className="slipstream-badge">
              <Wind size={13} />
              <span>
                {snapshot.blindSprayIntensity > 0.45
                  ? "尾流盲雾 · 抽头变线找视野！"
                  : snapshot.drsOpen
                    ? "DRS + SLIPSTREAM · 尾翼全开抽吸"
                    : "SLIPSTREAM · 尾流减阻抽吸中"}
              </span>
            </div>
          )}

          {/* Off-track warning pill */}
          {!paused && snapshot.surface === "offtrack" && !snapshot.finished && (
            <div className="surface-warn">偏离赛道 · 湿地抓地下降（按 R 复位）</div>
          )}

          {/* Aquaplaning warning pill */}
          {!paused && snapshot.aquaplaning && !snapshot.finished && (
            <div className="aquaplane-warn">
              AQUAPLANING · 积水水滑打滑（{Math.round(snapshot.puddleDepth * 100)}%）
            </div>
          )}

          {/* Pit Limiter Banner */}
          {!paused && (snapshot.pitState === "entering" || snapshot.pitState === "exiting") && (
            <div className="pit-limiter-pill">
              PIT LIMITER · 80 KM/H 维修区限速
            </div>
          )}

          {/* Pit-Stop Servicing Progress Card */}
          {!paused && snapshot.pitState === "servicing" && (
            <div className="pit-service-card">
              <div className="pit-service-head">
                <strong>
                  {realisticRules && snapshot.frontWingHealthPct < 99
                    ? "BOX · 换胎与前翼修复中"
                    : "BOX · 进站换胎作业中"}
                </strong>
                <span>{(snapshot.pitServiceTotalSec * (1 - snapshot.pitProgress01)).toFixed(1)}s</span>
              </div>
              <div className="pit-service-sub">
                目标配方：
                <b style={{ color: TYRE_COMPOUNDS[snapshot.plannedCompound].color }}>
                  {TYRE_COMPOUNDS[snapshot.plannedCompound].label}
                </b>
              </div>
              <div className="pt-progress-track">
                <div
                  className="pt-progress-fill"
                  style={{ width: `${Math.round(snapshot.pitProgress01 * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* Challenge Medal Result Overlay */}
          {snapshot.finished && !paused && snapshot.challengeResult && activeChallenge && (() => {
            const cr = snapshot.challengeResult;
            const mMeta = MEDAL_META[cr.medal];
            const metricDisplay =
              activeChallenge.kind === "race_position"
                ? `P${cr.position} / ${cr.totalCars}`
                : formatTimecode(cr.value);
            return (
              <div className="finish-modal challenge-result-modal">
                <div className="finish-head">
                  <span
                    className="finish-podium-badge"
                    style={{ borderColor: mMeta.color, color: mMeta.color, background: "rgba(255,255,255,0.06)" }}
                  >
                    <Award size={16} />
                    {mMeta.label}
                  </span>
                  <span className="finish-driver-tag">
                    {activeChallenge.code} · {activeChallenge.title}
                    {cr.isNewBest ? " · NEW BEST ★" : ""}
                  </span>
                </div>

                <div className="finish-kpi-grid">
                  <div>
                    <span>{activeChallenge.kind === "race_position" ? "完赛名次" : "挑战成绩"}</span>
                    <strong style={{ color: mMeta.color }}>{metricDisplay}</strong>
                  </div>
                  <div>
                    <span>用时</span>
                    <strong>{formatTimecode(cr.elapsedSec)}</strong>
                  </div>
                  <div>
                    <span>最高极速</span>
                    <strong>{cr.topSpeedKmh} km/h</strong>
                  </div>
                  <div>
                    <span>出界加罚</span>
                    <strong>{cr.trackLimitsPenaltySec > 0 ? `+${cr.trackLimitsPenaltySec.toFixed(1)}s` : "0.0s"}</strong>
                  </div>
                </div>

                <div className="challenge-ladder">
                  <div className={`ladder-tier ${cr.medal === "gold" ? "reached" : ""}`} style={{ borderColor: "#ffd11a" }}>
                    <span>🥇 金牌</span>
                    <strong>{activeChallenge.goldLabel}</strong>
                  </div>
                  <div className={`ladder-tier ${cr.medal === "silver" || cr.medal === "gold" ? "reached" : ""}`} style={{ borderColor: "#dce7f2" }}>
                    <span>🥈 银牌</span>
                    <strong>{activeChallenge.silverLabel}</strong>
                  </div>
                  <div className={`ladder-tier ${cr.medal !== "none" ? "reached" : ""}`} style={{ borderColor: "#f0a060" }}>
                    <span>🥉 铜牌</span>
                    <strong>{activeChallenge.bronzeLabel}</strong>
                  </div>
                </div>

                <button type="button" className="primary-cta" onClick={onRestartRace}>
                  <RotateCcw size={14} />
                  闪电重开本关 (R)
                </button>
                <div className="secondary-row">
                  <button type="button" className="secondary-btn active-line" onClick={onOpenChallengePicker}>
                    <Trophy size={13} />
                    切换其他挑战 ({earnedAnyCount}/5)
                  </button>
                  <button type="button" className="secondary-btn" onClick={() => onChangeSessionMode("race")}>
                    返回 3 圈大奖赛
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Race Finish Checkered Overlay */}
          {snapshot.finished && !paused && !snapshot.challengeResult && (() => {
            const fs = snapshot.finishSummary;
            const pos = fs?.position ?? snapshot.position;
            const totalCars = fs?.totalCars ?? snapshot.totalCars;
            const laps = fs?.lapTimes ?? [];
            const bestLap = fs?.bestLapSec ?? snapshot.bestLapSec;
            const podiumTitle =
              pos === 1 ? "P1 冠军" : pos === 2 ? "P2 亚军" : pos === 3 ? "P3 季军" : `P${pos} 完赛`;
            const lGrade = fs?.launchGrade ?? snapshot.launchGrade;
            const lReact = fs?.launchReactionSec ?? snapshot.launchReactionSec;
            const lMeta = lGrade ? LAUNCH_GRADE_META[lGrade] : null;
            const compounds = fs?.compoundsUsed ?? [snapshot.activeCompound];
            const bestSectors = fs?.bestSectorsSec ?? [null, null, null];
            return (
              <div className="finish-modal">
                <div className="finish-head">
                  <span className={`finish-podium-badge p${Math.min(4, pos)}`}>
                    <Flag size={16} />
                    {podiumTitle}
                  </span>
                  <span className="finish-driver-tag">
                    #{playerLivery.carNumber || "28"} {(playerLivery.teamName || "VELA").toUpperCase()} · {totalCars} 车完赛
                  </span>
                </div>

                <div className="finish-kpi-grid">
                  <div>
                    <span>总用时</span>
                    <strong>{formatTimecode(fs?.totalRaceSec ?? snapshot.totalRaceSec)}</strong>
                  </div>
                  <div>
                    <span>最快单圈</span>
                    <strong style={{ color: "var(--accent-axis)" }}>
                      {bestLap ? formatTimecode(bestLap) : "--:--.--"}
                    </strong>
                  </div>
                  <div>
                    <span>最高极速</span>
                    <strong>{fs?.topSpeedKmh ?? Math.round(snapshot.speedKmh)} km/h</strong>
                  </div>
                  <div>
                    <span>超车 / 进站</span>
                    <strong>+{fs?.overtakesCount ?? 0} / {fs?.pitStopsCompleted ?? snapshot.pitStopsCompleted}站</strong>
                  </div>
                </div>

                {laps.length > 0 && (
                  <div className="finish-laps-row">
                    {laps.map((lt, idx) => {
                      const isFastest = bestLap !== null && Math.abs(lt - bestLap) < 0.01;
                      return (
                        <div key={idx} className={`finish-lap-chip ${isFastest ? "fastest" : ""}`}>
                          <span>L{idx + 1}{isFastest ? " ★" : ""}</span>
                          <strong>{formatTimecode(lt)}</strong>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="finish-meta-strip">
                  <div className="finish-sectors">
                    {bestSectors.map((sec, idx) => (
                      <span key={idx} className="sector-pill sec-purple">
                        S{idx + 1} {sec ? `${sec.toFixed(2)}s` : "--"}
                      </span>
                    ))}
                  </div>
                  <div className="finish-badges">
                    {compounds.map((cid, idx) => (
                      <span
                        key={`${cid}-${idx}`}
                        className="finish-comp-badge"
                        style={{ borderColor: TYRE_COMPOUNDS[cid].color, color: TYRE_COMPOUNDS[cid].color }}
                      >
                        {TYRE_COMPOUNDS[cid].short}
                      </span>
                    ))}
                    {lMeta && (
                      <span
                        className="finish-comp-badge"
                        style={{ borderColor: lMeta.color, color: lMeta.color }}
                      >
                        {lMeta.label}{lReact !== null ? ` ${lReact.toFixed(2)}s` : ""}
                      </span>
                    )}
                    {fs && fs.trackLimitsPenaltySec > 0 && (
                      <span className="finish-comp-badge penalty">
                        出界加罚 +{fs.trackLimitsPenaltySec.toFixed(1)}s
                      </span>
                    )}
                  </div>
                </div>

                {fs && fs.standings.length > 0 && (
                  <div className="finish-table">
                    {fs.standings.map((row) => (
                      <div key={`${row.carIndex}-${row.isPlayer ? "p" : "a"}`} className={`finish-table-row ${row.isPlayer ? "is-player" : ""}`}>
                        <span className={`tower-pos ${row.position === 1 ? "p1" : ""}`}>P{row.position}</span>
                        <span className="tower-bar" style={{ background: getTeamColor(row.carIndex, row.isPlayer) }} />
                        <span className="tower-no">{getTeamNo(row.carIndex, row.isPlayer)}</span>
                        <span className="tower-name">
                          {getTeamName(row.carIndex, row.isPlayer)}
                          {row.isPlayer ? " (你)" : ""}
                        </span>
                        <span
                          className="tower-comp-dot"
                          style={{ color: TYRE_COMPOUNDS[row.compound].color }}
                        >
                          {TYRE_COMPOUNDS[row.compound].short.slice(0, 1)}
                        </span>
                        <span className="tower-gap">
                          {row.position === 1 ? "LEAD" : `+${row.gapSec.toFixed(2)}s`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <button type="button" className="primary-cta" onClick={onRestartRace}>
                  <RotateCcw size={14} />
                  再来一局（3 圈雨战）
                </button>
                <div className="secondary-row">
                  <button type="button" className="secondary-btn active-line" onClick={handleExportReportCard}>
                    <Download size={13} />
                    导出赛后战报 PNG
                  </button>
                  {snapshot.replayAvailable && (
                    <button type="button" className="secondary-btn" onClick={onEnterReplay}>
                      <Play size={13} />
                      观看本场回放
                    </button>
                  )}
                </div>
                <div className="secondary-row">
                  <button type="button" className="secondary-btn" onClick={onGoShowroom}>
                    换涂装 / 换轮胎
                  </button>
                  <button type="button" className="secondary-btn" onClick={onGoReplay}>
                    看 L2 雨战回放
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Left Live Standings, Lap Counter & 3-Sector Split Strip */}
          <aside className="timing-tower drive-timing-tower">
            <div className="tower-header">
              <span>
                {activeChallenge
                  ? `${activeChallenge.code} · ${activeChallenge.direction === "reverse" ? "REV" : "CH"}`
                  : sessionMode === "time_trial"
                    ? `${trackDirection === "reverse" ? "REV " : ""}TT · LAP ${snapshot.lap}`
                    : `${trackDirection === "reverse" ? "REV · " : ""}LAP ${snapshot.lap} / ${snapshot.totalLaps}`}
              </span>
              <span className="tower-live-dot" style={{ color: tyre.color }}>
                ● {tyre.short}
                {snapshot.ghostActive && !activeChallenge ? " · GHOST" : ""}
              </span>
            </div>

            {activeChallenge && (
              <div className="challenge-live-card">
                <div className="challenge-live-title">
                  <strong>{activeChallenge.title}</strong>
                  <span style={{ color: "#ffd11a" }}>🥇 {activeChallenge.goldLabel}</span>
                </div>
                <div className="challenge-live-sub">
                  <span>{activeChallenge.kind === "sector_time" ? "距冲线龙门" : `第 ${snapshot.lap}/${activeChallenge.laps} 圈 · 剩`}</span>
                  <b>{snapshot.challengeDistanceLeftM ?? 0}m</b>
                </div>
                <div className="tyre-wear-track">
                  <div
                    className="tyre-wear-fill"
                    style={{ width: `${Math.round(snapshot.challengeProgress01 * 100)}%`, background: "#11f2d7" }}
                  />
                </div>
                <div className="challenge-live-actions">
                  <button type="button" className="comp-mini-btn" onClick={onRestartRace}>
                    ⚡ 瞬时重开
                  </button>
                  <button type="button" className="comp-mini-btn" onClick={onOpenChallengePicker}>
                    🏆 换关
                  </button>
                </div>
              </div>
            )}

            <div className="drive-lap-box">
              <div className="drive-lap-row">
                <span>{activeChallenge?.kind === "sector_time" ? "赛段计时" : "当前圈速"}</span>
                <strong>{formatTimecode(snapshot.lapTimeSec)}</strong>
              </div>
              <div className="drive-lap-row">
                <span>{activeChallenge ? "本关纪录" : "最快纪录"}</span>
                <strong style={{ color: "var(--accent-axis)" }}>
                  {activeChallenge
                    ? (() => {
                        const r = challengeRecords[activeChallenge.id];
                        if (!r) return "--:--.--";
                        return activeChallenge.kind === "race_position"
                          ? `P${r.bestValue} ${MEDAL_META[r.bestMedal].short}`
                          : formatTimecode(r.bestValue);
                      })()
                    : snapshot.bestLapSec
                      ? formatTimecode(snapshot.bestLapSec)
                      : "--:--.--"}
                </strong>
              </div>
              {!activeChallenge && (
                <div className="sector-strip">
                  {snapshot.sectors.map((sec, idx) => (
                    <span key={idx} className={`sector-pill sec-${sec}`}>
                      S{idx + 1}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Compact Strategy: Tyre Wear / Temp / Track Wetness / Pit Box (compact in Challenges so all rows fit!) */}
            {!activeChallenge && (
              <div className="strategy-mini-box">
              <div className="strategy-stat-row">
                <span>胎面 {Math.round(snapshot.tyreHealthPct)}%</span>
                <span>{Math.round(snapshot.tyreTempC)}°C</span>
                <span style={{ color: "#7adfff" }}>
                  湿地 {snapshot.wetnessPct}%
                </span>
              </div>
              <div className="tyre-wear-track">
                <div
                  className="tyre-wear-fill"
                  style={{
                    width: `${Math.round(snapshot.tyreHealthPct)}%`,
                    background:
                      snapshot.tyreHealthPct > 55
                        ? "#2bd965"
                        : snapshot.tyreHealthPct > 30
                          ? "#ffba24"
                          : "#ff2d1f",
                  }}
                />
              </div>
              <div className="strategy-phase-line">{snapshot.weatherPhaseLabel}</div>
              {realisticRules && (
                <div className="rules-mini-row">
                  <span
                    style={{
                      color:
                        snapshot.frontWingHealthPct >= 85
                          ? "var(--ink-secondary)"
                          : snapshot.frontWingHealthPct >= 60
                            ? "#ffba24"
                            : "#ff5c54",
                    }}
                  >
                    前翼 {snapshot.frontWingHealthPct}%
                  </span>
                  <span
                    style={{
                      color:
                        snapshot.trackLimitsWarnings === 0
                          ? "var(--ink-muted)"
                          : snapshot.trackLimitsWarnings < 3
                            ? "#ffba24"
                            : "#ff5c54",
                    }}
                  >
                    出界 {snapshot.trackLimitsWarnings}/3
                    {snapshot.trackLimitsPenaltySec > 0 ? ` (+${snapshot.trackLimitsPenaltySec.toFixed(0)}s)` : ""}
                  </span>
                </div>
              )}
              <div className="compound-chip-row">
                {STRATEGY_COMPOUNDS.map((cid) => {
                  const c = TYRE_COMPOUNDS[cid];
                  const selected = snapshot.plannedCompound === cid;
                  return (
                    <button
                      key={cid}
                      type="button"
                      className={`comp-mini-btn ${selected ? "active" : ""}`}
                      style={selected ? { borderColor: c.color, color: c.color } : undefined}
                      onClick={() => onSelectPlannedCompound(cid)}
                      title={`预选进站更换 ${c.label}`}
                    >
                      {c.short}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`pit-box-btn ${snapshot.pitRequested || snapshot.pitState !== "track" ? "armed" : ""}`}
                onClick={onTogglePitRequest}
              >
                {snapshot.pitState !== "track"
                  ? "进站作业中…"
                  : snapshot.pitRequested
                    ? `已预约进站 (X) → ${TYRE_COMPOUNDS[snapshot.plannedCompound].short}`
                    : "BOX · 预约进站换胎 (X)"}
              </button>
            </div>
            )}

            {activeChallenge && (
              <div className="strategy-mini-box" style={{ padding: "5px 10px" }}>
                <div className="strategy-stat-row">
                  <span>湿地 {snapshot.wetnessPct}%</span>
                  <span style={{ color: snapshot.frontWingHealthPct < 85 ? "#ffba24" : "var(--ink-secondary)" }}>
                    前翼 {snapshot.frontWingHealthPct}%
                  </span>
                </div>
              </div>
            )}

            {(sessionMode === "race" || (sessionMode === "challenge" && snapshot.standings.length > 1)) && snapshot.standings.map((row) => (
              <div
                key={`${row.carIndex}-${row.isPlayer ? "p" : "a"}`}
                className={`tower-row ${row.isPlayer ? "focused" : ""}`}
                style={{ cursor: "default" }}
              >
                <span className={`tower-pos ${row.position === 1 ? "p1" : ""}`}>{row.position}</span>
                <span className="tower-bar" style={{ background: getTeamColor(row.carIndex, row.isPlayer) }} />
                <span className="tower-no">{getTeamNo(row.carIndex, row.isPlayer)}</span>
                <span className="tower-name">
                  {getTeamName(row.carIndex, row.isPlayer)}
                  {row.isPlayer ? " (你)" : ""}
                </span>
                {row.inPit ? (
                  <span className="tower-pit-badge">PIT</span>
                ) : (
                  <span
                    className="tower-comp-dot"
                    style={{ color: TYRE_COMPOUNDS[row.compound].color }}
                    title={TYRE_COMPOUNDS[row.compound].label}
                  >
                    {TYRE_COMPOUNDS[row.compound].short.slice(0, 1)}
                  </span>
                )}
                <span className="tower-gap">
                  {row.position === 1 ? "LEAD" : `-${Math.round(row.gapMeters)}m`}
                </span>
              </div>
            ))}
          </aside>

          {/* Top-Right Camera, Session, Weather & 2D Radar */}
          <div className="race-right-stack">
            <div className="pit-card">
              <div className="diff-row" style={{ marginBottom: 8 }}>
                <button
                  type="button"
                  className={`seg-btn ${sessionMode === "race" ? "active" : ""}`}
                  onClick={() => onChangeSessionMode("race")}
                >
                  大奖赛
                </button>
                <button
                  type="button"
                  className={`seg-btn ${sessionMode === "time_trial" ? "active" : ""}`}
                  onClick={() => onChangeSessionMode("time_trial")}
                >
                  计时赛
                </button>
                <button
                  type="button"
                  className={`seg-btn ${sessionMode === "challenge" ? "active" : ""}`}
                  onClick={onOpenChallengePicker}
                >
                  挑战关
                </button>
              </div>
              <div className="pit-card-title">
                <span>驾驶视角 (C)</span>
                <span className="ctrl-val">P{snapshot.position} / {snapshot.totalCars}</span>
              </div>
              <div className="race-cam-grid">
                {CAM_BUTTONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`seg-btn ${m.wide ? "span-2" : ""} ${camMode === m.id ? "active" : ""}`}
                    onClick={() => onChangeCamMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="pit-card-title" style={{ marginTop: 9, marginBottom: 5 }}>
                <span>天气光影</span>
                {snapshot.gamepadConnected && (
                  <span className="ctrl-val" style={{ color: "var(--accent-axis)" }}>
                    <Gamepad2 size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                    手柄
                  </span>
                )}
              </div>
              <div className="diff-row cols-5">
                {WEATHERS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`seg-btn ${weather === w.id ? "active" : ""}`}
                    onClick={() => onChangeWeather(w.id)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              <div className="pit-card-title" style={{ marginTop: 7, marginBottom: 4 }}>
                <span>转向灵敏度</span>
              </div>
              <div className="diff-row">
                {STEERING_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`seg-btn ${steeringSensitivity === m.id ? "active" : ""}`}
                    onClick={() => onChangeSteeringSensitivity(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="secondary-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className={`secondary-btn ${racingLineOn ? "active-line" : ""}`}
                  onClick={onToggleRacingLine}
                >
                  <Route size={12} />
                  刹车线：{racingLineOn ? "开" : "关"}
                </button>
                <button type="button" className="secondary-btn" onClick={onTogglePause}>
                  <Pause size={12} />
                  暂停 / 设置
                </button>
              </div>
            </div>

            <div className="pit-card">
              <div className="pit-card-title">
                <span>实时赛道雷达</span>
                <div className="radar-head-btns">
                  <button
                    type="button"
                    className={`speed-chip ${trackDirection === "reverse" ? "active" : ""}`}
                    onClick={() => onChangeTrackDirection(trackDirection === "reverse" ? "forward" : "reverse")}
                    title="一键切换正向 / 逆向 Circuit d'Orne 赛道"
                  >
                    {trackDirection === "reverse" ? "逆向 ↺" : "正向 ↻"}
                  </button>
                  <button type="button" className="speed-chip" onClick={onResetTrack}>
                    复位 (R)
                  </button>
                </div>
              </div>
              <div className="radar-wrap">
                <svg viewBox={`0 0 ${radarGeometry.w} ${radarGeometry.h}`} width="100%" height="100%">
                  <path
                    d={radarGeometry.pathD}
                    fill="none"
                    stroke="rgba(188, 206, 220, 0.25)"
                    strokeWidth="4.5"
                    strokeLinejoin="round"
                  />
                  <path
                    d={radarGeometry.pathD}
                    fill="none"
                    stroke="rgba(238, 242, 245, 0.6)"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  {snapshot.carDots.map((dot) => {
                    const [cx, cy] = radarGeometry.project(dot.px, dot.pz);
                    return (
                      <g key={`${dot.carIndex}-${dot.isPlayer ? "p" : "a"}`}>
                        {dot.isPlayer && (
                          <circle cx={cx} cy={cy} r={8.5} fill="none" stroke="#11f2d7" strokeWidth="1.6" />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={dot.isPlayer ? 5 : 3.5}
                          fill={getTeamColor(dot.carIndex, dot.isPlayer)}
                          stroke="#0c1118"
                          strokeWidth="1"
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>
          </div>

          {/* Bottom Driving Telemetry + ERS + Key Guide */}
          <div className="drive-bottom-dock">
            <div className="telemetry-pod">
              <div className="tel-main">
                <div className="tel-top-row">
                  <div className="tel-speed-group">
                    <span className="tel-speed">{Math.round(snapshot.speedKmh)}</span>
                    <span className="tel-unit">km/h</span>
                  </div>
                  <span
                    className="tel-gear"
                    style={snapshot.isReverse ? { color: "#ff5520", borderColor: "#ff5520" } : undefined}
                  >
                    {snapshot.isReverse ? "R" : snapshot.gear}
                  </span>
                </div>

                <div className="tel-meta-row">
                  <span className="ctrl-val tel-rpm-text">{Math.round(snapshot.rpm)} rpm</span>
                  <div className="tel-badges-inline">
                    {snapshot.drsOpen && <span className="drs-pill">DRS</span>}
                    {transmission === "manual" && snapshot.manualShiftHint && (
                      <span className={`shift-hint-pill shift-${snapshot.manualShiftHint}`}>
                        {snapshot.manualShiftHint === "up" ? "升挡 E↑" : "降挡 Q↓"}
                      </span>
                    )}
                    {Math.abs(snapshot.slopePct) >= 2 && (
                      <span className={`slope-pill ${snapshot.slopePct > 0 ? "slope-up" : "slope-down"}`}>
                        {snapshot.slopePct > 0 ? `↗ +${snapshot.slopePct}%` : `↘ ${snapshot.slopePct}%`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rpm-strip">
                  {Array.from({ length: 15 }, (_, i) => {
                    const lit = i < activeLeds;
                    const color = i < 5 ? "#2bd965" : i < 10 ? "#ffba24" : "#e91909";
                    return (
                      <span
                        key={i}
                        className="rpm-led"
                        style={lit ? { background: color, boxShadow: `0 0 6px ${color}` } : undefined}
                      />
                    );
                  })}
                </div>

                <div className="pedal-bars">
                  <div className="pedal-row">
                    <span>油门</span>
                    <div className="pedal-track">
                      <div className="pedal-fill-thr" style={{ width: `${Math.round(snapshot.throttle * 100)}%` }} />
                    </div>
                    <span className="ctrl-val" style={{ textAlign: "right" }}>
                      {Math.round(snapshot.throttle * 100)}%
                    </span>
                  </div>
                  <div className="pedal-row">
                    <span>
                      制动
                      {snapshot.lockupActive && <em className="lockup-tag">锁死</em>}
                    </span>
                    <div className="pedal-track">
                      <div
                        className={`pedal-fill-brk ${snapshot.lockupActive ? "lockup" : ""}`}
                        style={{ width: `${Math.round(snapshot.brake * 100)}%` }}
                      />
                    </div>
                    <span className="ctrl-val" style={{ textAlign: "right" }}>
                      {Math.round(snapshot.brake * 100)}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="gforce-box">
                <svg width="82" height="82" viewBox="-41 -41 82 82">
                  <circle cx="0" cy="0" r="35" fill="rgba(255,255,255,0.03)" stroke="rgba(188,206,220,0.22)" />
                  <circle cx="0" cy="0" r="22" fill="none" stroke="rgba(188,206,220,0.12)" strokeDasharray="2 3" />
                  <line x1="-35" y1="0" x2="35" y2="0" stroke="rgba(188,206,220,0.16)" />
                  <line x1="0" y1="-35" x2="0" y2="35" stroke="rgba(188,206,220,0.16)" />
                  <line x1="0" y1="0" x2={gx} y2={gy} stroke="rgba(17,242,215,0.65)" strokeWidth="1.6" />
                  <circle cx={gx} cy={gy} r="4.2" fill={snapshot.slipIntensity > 0.2 ? "#ffba24" : "#11f2d7"} />
                </svg>
                <div className="gforce-readout">
                  {Math.abs(snapshot.latG).toFixed(1)}G 侧 · {snapshot.longG.toFixed(1)}G 纵
                </div>
              </div>
            </div>

            {/* ERS Boost + Controls */}
            <div className="drive-controls-pod">
              <div className="ers-row">
                <div className="ers-label">
                  <Zap size={14} color={snapshot.ersActive ? "#11f2d7" : "#a8b7c6"} />
                  <span>ERS 超车电助力</span>
                  <strong style={{ color: snapshot.ersActive ? "#11f2d7" : "var(--ink-primary)" }}>
                    {Math.round(snapshot.ersPct)}%
                  </strong>
                </div>
                <div className="ers-track">
                  <div
                    className={`ers-fill ${snapshot.ersActive ? "boosting" : ""}`}
                    style={{ width: `${snapshot.ersPct}%` }}
                  />
                </div>
              </div>

              <div className="drive-keys-row">
                <div className="key-guide">
                  <span><kbd>W</kbd>/<kbd>S</kbd> 加减速</span>
                  <span><kbd>A</kbd><kbd>D</kbd> 转向</span>
                  <span><kbd>Space</kbd> ERS</span>
                  {transmission === "manual" && <span><kbd>Q</kbd><kbd>E</kbd> 换挡</span>}
                  <span><kbd>C</kbd> 视角</span>
                  <span><kbd>B</kbd> 后视</span>
                  <span><kbd>X</kbd> 进站</span>
                  <span><kbd>Esc</kbd> 暂停</span>
                </div>

                <div className="touch-pad">
                  <button
                    type="button"
                    className="pad-btn"
                    onPointerDown={() => onTouchControl("left", true)}
                    onPointerUp={() => onTouchControl("left", false)}
                    onPointerLeave={() => onTouchControl("left", false)}
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    className="pad-btn"
                    onPointerDown={() => onTouchControl("right", true)}
                    onPointerUp={() => onTouchControl("right", false)}
                    onPointerLeave={() => onTouchControl("right", false)}
                  >
                    ▶
                  </button>
                  <button
                    type="button"
                    className="pad-btn brk"
                    onPointerDown={() => onTouchControl("brake", true)}
                    onPointerUp={() => onTouchControl("brake", false)}
                    onPointerLeave={() => onTouchControl("brake", false)}
                  >
                    刹
                  </button>
                  <button
                    type="button"
                    className="pad-btn gas"
                    onPointerDown={() => onTouchControl("throttle", true)}
                    onPointerUp={() => onTouchControl("throttle", false)}
                    onPointerLeave={() => onTouchControl("throttle", false)}
                  >
                    油门
                  </button>
                  <button
                    type="button"
                    className="pad-btn ers"
                    onPointerDown={() => onTouchControl("ers", true)}
                    onPointerUp={() => onTouchControl("ers", false)}
                    onPointerLeave={() => onTouchControl("ers", false)}
                  >
                    ERS
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
});
