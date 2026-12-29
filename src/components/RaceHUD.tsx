import React, { useMemo } from "react";
import { Pause, Play } from "lucide-react";
import { formatTimecode, type LoadedRaceData } from "../data/raceLoader";
import type { LiveryConfig, RaceCamMode, RaceHudSnapshot, RaceMoment } from "../types";

interface RaceHUDProps {
  data: LoadedRaceData;
  snapshot: RaceHudSnapshot | null;
  heroLivery: LiveryConfig;
  playing: boolean;
  playbackRate: number;
  focusedCar: number;
  camMode: RaceCamMode;
  hidden: boolean;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onChangeRate: (rate: number) => void;
  onSelectCar: (carIndex: number) => void;
  onChangeCamMode: (mode: RaceCamMode) => void;
  onJumpMoment: (moment: RaceMoment) => void;
}

const CAM_MODES: { id: RaceCamMode; label: string; wide?: boolean }[] = [
  { id: "director", label: "原片导演 23 镜", wide: true },
  { id: "chase", label: "低空追拍" },
  { id: "onboard", label: "车载 T-Cam" },
  { id: "battle", label: "双车并排 C3" },
  { id: "heli", label: "自由环绕拖拽" },
];

const RATES = [0.25, 0.5, 1, 2];

export const RaceHUD: React.FC<RaceHUDProps> = ({
  data,
  snapshot,
  heroLivery,
  playing,
  playbackRate,
  focusedCar,
  camMode,
  hidden,
  onTogglePlay,
  onSeek,
  onChangeRate,
  onSelectCar,
  onChangeCamMode,
  onJumpMoment,
}) => {
  // Precompute normalized SVG track loop path for the 2D Track Radar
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

  const heroIndex = useMemo(() => {
    if (heroLivery.presetId && heroLivery.presetId !== "custom") {
      const idx = data.meta.teams.findIndex((t) => t.no === heroLivery.presetId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [data.meta.teams, heroLivery.presetId]);

  if (hidden || !snapshot) return null;

  const fc = snapshot.focusedCar;
  const rpmRatio = Math.max(0, Math.min(1, (fc.rpm - 5500) / (12300 - 5500)));
  const activeLeds = Math.round(rpmRatio * 15);

  const throttlePct = Math.round(Math.max(0, Math.min(1, (fc.longG + 0.08) / 0.92)) * 100);
  const brakePct = Math.round(Math.max(0, Math.min(1, -fc.longG / 2.7)) * 100);

  // G-force circle dot coordinates (radius 34px represents 3.2G)
  const gScale = 34 / 3.2;
  const gx = Math.max(-34, Math.min(34, fc.latG * gScale));
  const gy = Math.max(-34, Math.min(34, -fc.longG * gScale));

  const getTeamColor = (idx: number) =>
    idx === heroIndex ? heroLivery.baseColor : data.meta.teams[idx].base;
  const getTeamName = (idx: number) =>
    idx === heroIndex ? (heroLivery.teamName || data.meta.teams[idx].name).toUpperCase() : data.meta.teams[idx].name;
  const getTeamNo = (idx: number) =>
    idx === heroIndex ? heroLivery.carNumber || data.meta.teams[idx].no : data.meta.teams[idx].no;

  return (
    <>
      {/* Left F1 Live Timing Tower */}
      <aside className="timing-tower">
        <div className="tower-header">
          <span>实时名次</span>
          <span className="tower-live-dot">
            <span>●</span>
            <span>WET · {data.meta.length.toFixed(0)}m</span>
          </span>
        </div>
        {snapshot.standings.map((row) => (
          <button
            key={row.carIndex}
            type="button"
            className={`tower-row ${focusedCar === row.carIndex ? "focused" : ""}`}
            onClick={() => onSelectCar(row.carIndex)}
          >
            <span className={`tower-pos ${row.position === 1 ? "p1" : ""}`}>{row.position}</span>
            <span className="tower-bar" style={{ background: getTeamColor(row.carIndex) }} />
            <span className="tower-no">{getTeamNo(row.carIndex)}</span>
            <span className="tower-name">{getTeamName(row.carIndex)}</span>
            <span className="tower-gap">
              {row.position === 1 ? "LEAD" : `+${row.gapSeconds.toFixed(2)}s`}
            </span>
          </button>
        ))}
      </aside>

      {/* Top-Right Camera Switcher + 2D Track Radar */}
      <div className="race-right-stack">
        <div className="pit-card">
          <div className="pit-card-title">
            <span>观赛机位</span>
            <span className="ctrl-val">#{getTeamNo(focusedCar)}</span>
          </div>
          <div className="race-cam-grid">
            {CAM_MODES.map((m) => (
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
          {camMode === "director" && (
            <div style={{ marginTop: 6, fontSize: 10.5, color: "var(--ink-muted)", lineHeight: 1.35 }}>
              暂停后切「自由环绕拖拽」可环看当前电影帧
            </div>
          )}
        </div>

        <div className="pit-card">
          <div className="pit-card-title">
            <span>赛道雷达</span>
            <span className="ctrl-val">10 弯 · 3.94 km</span>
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
              {snapshot.allCars.map((car) => {
                const [cx, cy] = radarGeometry.project(car.px, car.pz);
                const isFocus = car.index === focusedCar;
                return (
                  <g
                    key={car.index}
                    style={{ cursor: "pointer" }}
                    onClick={() => onSelectCar(car.index)}
                  >
                    {isFocus && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={8}
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="1.4"
                        opacity={0.9}
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isFocus ? 4.8 : 3.6}
                      fill={getTeamColor(car.index)}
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

      {/* Bottom Telemetry + Timeline Dock */}
      <div className="race-bottom-dock">
        {/* Live Telemetry Pod */}
        <div className="telemetry-pod">
          <div className="tel-main">
            <div className="tel-top-row">
              <div>
                <span className="tel-speed">{Math.round(fc.speedKmh)}</span>
                <span className="tel-unit">km/h</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="ctrl-val" style={{ color: "var(--ink-secondary)" }}>
                  {Math.round(fc.rpm)} rpm
                </span>
                <span className="tel-gear">{fc.gear}</span>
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
                  <div className="pedal-fill-thr" style={{ width: `${throttlePct}%` }} />
                </div>
                <span className="ctrl-val" style={{ textAlign: "right" }}>
                  {throttlePct}%
                </span>
              </div>
              <div className="pedal-row">
                <span>制动</span>
                <div className="pedal-track">
                  <div className="pedal-fill-brk" style={{ width: `${brakePct}%` }} />
                </div>
                <span className="ctrl-val" style={{ textAlign: "right" }}>
                  {brakePct}%
                </span>
              </div>
            </div>
          </div>

          {/* G-Force Friction Circle */}
          <div className="gforce-box">
            <svg width="82" height="82" viewBox="-41 -41 82 82">
              <circle cx="0" cy="0" r="35" fill="rgba(255,255,255,0.03)" stroke="rgba(188,206,220,0.22)" />
              <circle cx="0" cy="0" r="22" fill="none" stroke="rgba(188,206,220,0.12)" strokeDasharray="2 3" />
              <line x1="-35" y1="0" x2="35" y2="0" stroke="rgba(188,206,220,0.16)" />
              <line x1="0" y1="-35" x2="0" y2="35" stroke="rgba(188,206,220,0.16)" />
              <line x1="0" y1="0" x2={gx} y2={gy} stroke="rgba(17,242,215,0.65)" strokeWidth="1.6" />
              <circle cx={gx} cy={gy} r="4.2" fill="#11f2d7" />
            </svg>
            <div className="gforce-readout">
              {Math.abs(fc.latG).toFixed(1)}G 侧 · {fc.longG.toFixed(1)}G 纵
            </div>
          </div>
        </div>

        {/* Timeline Scrubber & Official Moments */}
        <div className="timeline-pod">
          <div className="timeline-controls">
            <div className="play-cluster">
              <button
                type="button"
                className="play-btn"
                onClick={onTogglePlay}
                title={playing ? "暂停 (Space)" : "播放 (Space)"}
              >
                {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              </button>
              <span className="timecode-readout">
                {formatTimecode(snapshot.time)} / 01:00.00
              </span>
              <span className="ctrl-val" style={{ color: "var(--ink-muted)" }}>
                F{String(snapshot.frame).padStart(4, "0")}
              </span>
              {snapshot.activeShot && (
                <span className="shot-pill">
                  镜 {snapshot.activeShot.id} · {snapshot.activeShot.title}
                </span>
              )}
            </div>

            <div className="speed-cluster">
              {RATES.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`speed-chip ${playbackRate === r ? "active" : ""}`}
                  onClick={() => onChangeRate(r)}
                >
                  {r}x
                </button>
              ))}
            </div>
          </div>

          <div className="scrubber-wrap">
            <input
              type="range"
              className="scrubber-input"
              min={0}
              max={data.meta.duration}
              step={0.04}
              value={snapshot.time}
              onChange={(e) => onSeek(Number(e.target.value))}
            />
          </div>

          <div className="moments-strip">
            {data.meta.moments.map((m) => (
              <button
                key={m.frame}
                type="button"
                className={`moment-chip ${m.frame === 1165 ? "highlight" : ""}`}
                title={m.detail}
                onClick={() => onJumpMoment(m)}
              >
                <span className="moment-time">{formatTimecode(m.time).slice(0, 5)}</span>
                <span>{m.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
};
