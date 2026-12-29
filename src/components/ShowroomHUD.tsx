import React, { useState } from "react";
import { Camera, Clapperboard, Crosshair, Download, Gamepad2, Play, RotateCcw, Share2, Shuffle, Sparkles } from "lucide-react";
import {
  DEFAULT_LIVERY,
  TYRE_COMPOUNDS,
  type LiveryConfig,
  type PaintFinish,
  type PathTracerStatus,
  type ShowroomCamPreset,
  type ShowroomMood,
  type TeamInfo,
  type TyreCompoundId,
} from "../types";
import type { AeroHotspotProjection } from "../three/showroomScene";

interface ShowroomHUDProps {
  livery: LiveryConfig;
  teams: TeamInfo[];
  mood: ShowroomMood;
  activePreset: ShowroomCamPreset;
  wheelKmh: number;
  steerDeg: number;
  autoRotate: boolean;
  cinemaReel: boolean;
  garageBackdrop: boolean;
  showHotspots: boolean;
  hotspots: AeroHotspotProjection[];
  ptStatus: PathTracerStatus;
  hidden: boolean;
  onChangeLivery: (next: LiveryConfig) => void;
  onChangeMood: (mood: ShowroomMood) => void;
  onSelectCam: (preset: ShowroomCamPreset) => void;
  onChangeWheelKmh: (kmh: number) => void;
  onChangeSteerDeg: (deg: number) => void;
  onToggleAutoRotate: () => void;
  onToggleCinemaReel: () => void;
  onToggleGarageBackdrop: () => void;
  onToggleHotspots: () => void;
  onTogglePathTracing: () => void;
  onChangePtLens: (opts: { fStop?: number; targetSamples?: number; focusOffset?: number; resetFocus?: boolean }) => void;
  onScreenshot: () => void;
  onShareLivery: () => void;
  onExportJson: () => void;
  onLaunchTrack: () => void;
  onLaunchDrive: () => void;
}

const FINISH_OPTIONS: { id: PaintFinish; label: string }[] = [
  { id: "gloss", label: "高光" },
  { id: "metallic", label: "金属" },
  { id: "satin", label: "缎面" },
  { id: "matte", label: "哑光" },
];

const MOOD_OPTIONS: { id: ShowroomMood; label: string }[] = [
  { id: "rain_pit", label: "雨战维修区" },
  { id: "overcast", label: "欧洲阴天" },
  { id: "dusk", label: "黄昏逆光" },
  { id: "studio", label: "棚拍白光" },
];

const CAM_OPTIONS: { id: ShowroomCamPreset; label: string }[] = [
  { id: "hero", label: "全车 3/4" },
  { id: "front", label: "车头前翼" },
  { id: "cockpit", label: "座舱头盔" },
  { id: "rear", label: "尾部扩散器" },
  { id: "wheel", label: "雨胎与刹车" },
  { id: "top", label: "气动俯视" },
];

/** Curated Collector Edition concept liveries inspired by classic motorsport icons. */
const SPECIAL_EDITIONS: { id: string; name: string; sub: string; patch: Partial<LiveryConfig> }[] = [
  {
    id: "carbon_stealth",
    name: "暗夜裸碳",
    sub: "Stealth #00",
    patch: {
      presetId: "carbon_stealth",
      teamName: "CARBON",
      tagline: "PROTOTYPE",
      carNumber: "00",
      baseColor: "#14181f",
      accentColor: "#11f2d7",
      darkColor: "#090c10",
      inkColor: "#e8f9ff",
      helmetColor: "#11f2d7",
      visorColor: "#11f2d7",
      rimColor: "#1a1f26",
      finish: "satin",
      useOriginalMeshText: false,
    },
  },
  {
    id: "gulf_heritage",
    name: "冰蓝勒芒",
    sub: "Heritage #07",
    patch: {
      presetId: "gulf_heritage",
      teamName: "ORNE GP",
      tagline: "HERITAGE",
      carNumber: "07",
      baseColor: "#5eb3e4",
      accentColor: "#ff6b1a",
      darkColor: "#152b3b",
      inkColor: "#ffffff",
      helmetColor: "#ff6b1a",
      visorColor: "#ff8c24",
      rimColor: "#202730",
      finish: "gloss",
      useOriginalMeshText: false,
    },
  },
  {
    id: "black_gold",
    name: "黑金莲花",
    sub: "Royale #77",
    patch: {
      presetId: "black_gold",
      teamName: "ROYALE",
      tagline: "EDITION",
      carNumber: "77",
      baseColor: "#121417",
      accentColor: "#e0b354",
      darkColor: "#0a0b0d",
      inkColor: "#f0cb73",
      helmetColor: "#e0b354",
      visorColor: "#d99b26",
      rimColor: "#c99f42",
      finish: "metallic",
      useOriginalMeshText: false,
    },
  },
];

const RANDOM_PALETTES = [
  { base: "#c81d25", accent: "#ffb703", dark: "#2b090d", ink: "#fff8f0", helmet: "#ffd166", visor: "#ff7b00" },
  { base: "#0a4c3e", accent: "#c7f9cc", dark: "#05241d", ink: "#f0fff4", helmet: "#f4d35e", visor: "#38b000" },
  { base: "#2b2d42", accent: "#ef233c", dark: "#141624", ink: "#edf2f4", helmet: "#edf2f4", visor: "#ef233c" },
  { base: "#ff5400", accent: "#12161c", dark: "#2e1206", ink: "#ffffff", helmet: "#00b4d8", visor: "#ff9e00" },
  { base: "#3a0ca3", accent: "#f72585", dark: "#170540", ink: "#ffffff", helmet: "#4cc9f0", visor: "#f72585" },
  { base: "#d8e2dc", accent: "#0077b6", dark: "#1b263b", ink: "#0d1b2a", helmet: "#ff006e", visor: "#00b4d8" },
];

export const ShowroomHUD: React.FC<ShowroomHUDProps> = ({
  livery,
  teams,
  mood,
  activePreset,
  wheelKmh,
  steerDeg,
  autoRotate,
  cinemaReel,
  garageBackdrop,
  showHotspots,
  hotspots,
  ptStatus,
  hidden,
  onChangeLivery,
  onChangeMood,
  onSelectCam,
  onChangeWheelKmh,
  onChangeSteerDeg,
  onToggleAutoRotate,
  onToggleCinemaReel,
  onToggleGarageBackdrop,
  onToggleHotspots,
  onTogglePathTracing,
  onChangePtLens,
  onScreenshot,
  onShareLivery,
  onExportJson,
  onLaunchTrack,
  onLaunchDrive,
}) => {
  const [tab, setTab] = useState<"paint" | "tyre" | "stage">("paint");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);

  const factoryTeams = teams.slice(0, 6);

  const patch = (partial: Partial<LiveryConfig>) => {
    onChangeLivery({ ...livery, ...partial });
  };

  const applyTeam = (team: TeamInfo) => {
    onChangeLivery({
      ...livery,
      presetId: team.no,
      teamName: team.name,
      carNumber: team.no,
      baseColor: team.base,
      accentColor: team.accent,
      darkColor: team.dark,
      inkColor: team.ink,
      helmetColor: team.helmet,
      visorColor: team.visor,
      useOriginalMeshText: team.no === "28",
    });
  };

  const applyRandomLivery = () => {
    const pick = RANDOM_PALETTES[Math.floor(Math.random() * RANDOM_PALETTES.length)];
    const finishes: PaintFinish[] = ["gloss", "metallic", "satin"];
    const fin = finishes[Math.floor(Math.random() * finishes.length)];
    const num = String(Math.floor(10 + Math.random() * 89));
    onChangeLivery({
      ...livery,
      presetId: "custom",
      carNumber: num,
      baseColor: pick.base,
      accentColor: pick.accent,
      darkColor: pick.dark,
      inkColor: pick.ink,
      helmetColor: pick.helmet,
      visorColor: pick.visor,
      finish: fin,
      useOriginalMeshText: false,
    });
  };

  const selectedPin = hotspots.find((p) => p.id === selectedPinId) ?? null;

  return (
    <>
      {/* 3D Projected Aero Spec Hotspots */}
      {!hidden && showHotspots && (
        <div className="hotspots-layer">
          {hotspots.map((pin) =>
            pin.visible ? (
              <button
                key={pin.id}
                type="button"
                className={`aero-pin ${selectedPinId === pin.id ? "active" : ""}`}
                style={{ left: pin.x, top: pin.y }}
                onClick={() => {
                  const next = selectedPinId === pin.id ? null : pin.id;
                  setSelectedPinId(next);
                  if (next) onSelectCam(pin.preset);
                }}
              >
                <span className="aero-pin-dot" />
                <span className="aero-pin-tag">{pin.label}</span>
              </button>
            ) : null
          )}

          {selectedPin && (
            <div className="aero-spec-card">
              <div className="aero-spec-head">
                <strong>{selectedPin.title}</strong>
                <button
                  type="button"
                  className="speed-chip"
                  onClick={() => {
                    setSelectedPinId(null);
                    onSelectCam("hero");
                  }}
                >
                  关闭
                </button>
              </div>
              <p>{selectedPin.detail}</p>
            </div>
          )}
        </div>
      )}

      {/* Click-to-Focus Animated Reticle Ring */}
      {!hidden && ptStatus.enabled && ptStatus.focusReticle && (
        <div
          key={ptStatus.focusReticle.id}
          className="pt-focus-reticle"
          style={{ left: ptStatus.focusReticle.x, top: ptStatus.focusReticle.y }}
        />
      )}

      {/* Route B: GPU Real-Time Path Tracing Studio Floating Panel */}
      {!hidden && ptStatus.enabled && (
        <div className="pt-studio-card">
          <div className="pt-studio-head">
            <span className="pt-studio-title">
              <Sparkles size={13} />
              GPU 光追摄影棚 · PATH TRACING
            </span>
            <span className={`pt-phase-badge ${ptStatus.phase}`}>
              {ptStatus.phase === "building"
                ? "构建 BVH…"
                : ptStatus.phase === "converged"
                  ? `已收敛 ${ptStatus.samples} SPP`
                  : `${ptStatus.samples} / ${ptStatus.targetSamples} SPP`}
            </span>
          </div>

          <div className="pt-progress-track">
            <div
              className="pt-progress-fill"
              style={{
                width: `${Math.min(100, (ptStatus.samples / Math.max(1, ptStatus.targetSamples)) * 100)}%`,
              }}
            />
          </div>

          <div className="pt-row">
            <span>物理光圈景深 (f-stop)</span>
            <div className="pt-chips">
              {[1.4, 2.8, 5.6, 16].map((fs) => (
                <button
                  key={fs}
                  type="button"
                  className={`speed-chip ${ptStatus.fStop === fs ? "active" : ""}`}
                  onClick={() => onChangePtLens({ fStop: fs })}
                >
                  f/{fs}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-row">
            <span>采样上限 (SPP)</span>
            <div className="pt-chips">
              {[64, 128, 256].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`speed-chip ${ptStatus.targetSamples === sp ? "active" : ""}`}
                  onClick={() => onChangePtLens({ targetSamples: sp })}
                >
                  {sp}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-focus-row">
            <div className="pt-row">
              <span>
                焦距微调（{ptStatus.focusLocked ? "手动锁焦" : "自动对焦"} · {ptStatus.focusDistance.toFixed(2)} m）
              </span>
              {(ptStatus.focusLocked || Math.abs(ptStatus.focusOffset) > 0.01) && (
                <button
                  type="button"
                  className="speed-chip"
                  onClick={() => onChangePtLens({ resetFocus: true })}
                >
                  恢复自动
                </button>
              )}
            </div>
            <input
              className="range-slider"
              type="range"
              min={-2.0}
              max={2.0}
              step={0.05}
              value={ptStatus.focusOffset}
              onChange={(e) => onChangePtLens({ focusOffset: Number(e.target.value) })}
            />
          </div>

          <div className="pt-meta-line">
            点击车身任意部位拉焦 · 9 叶片光圈 · 拖动视角自动重采样
          </div>

          <div className="pt-actions">
            <button type="button" className="secondary-btn" onClick={onScreenshot}>
              <Camera size={12} />
              保存光追 PNG
            </button>
            <button type="button" className="secondary-btn" onClick={onTogglePathTracing}>
              退出光追 (60fps)
            </button>
          </div>
        </div>
      )}

      {/* Bottom-left identity badge */}
      {!hidden && (
        <div className="showroom-badge">
          <div className="showroom-car-title">
            <span className="showroom-no" style={{ color: livery.accentColor }}>
              #{livery.carNumber || "28"}
            </span>
            <span className="showroom-team">{(livery.teamName || "ORNE").toUpperCase()}</span>
          </div>
          <div className="showroom-sub">
            OR-25 地面效应赛车 · {TYRE_COMPOUNDS[livery.tyreCompound].label}
          </div>
        </div>
      )}

      {/* Bottom-center camera preset strip */}
      {!hidden && (
        <div className="cam-dock">
          {CAM_OPTIONS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`cam-pill ${activePreset === c.id ? "active" : ""}`}
              onClick={() => {
                setSelectedPinId(null);
                onSelectCam(c.id);
              }}
            >
              {c.label}
            </button>
          ))}
          <span className="brand-divider" style={{ margin: "0 2px" }} />
          <button
            type="button"
            className={`cam-pill ${showHotspots ? "active" : ""}`}
            onClick={onToggleHotspots}
            title="显示/隐藏 3D 气动技术标注"
          >
            <Crosshair size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            气动解析
          </button>
          <button
            type="button"
            className={`cam-pill ${cinemaReel ? "active" : ""}`}
            onClick={onToggleCinemaReel}
            title="自动滑轨电影级巡航展示"
          >
            <Clapperboard size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            电影环拍
          </button>
          <button
            type="button"
            className={`cam-pill pt-toggle-pill ${ptStatus.enabled ? "active" : ""}`}
            onClick={onTogglePathTracing}
            title="开启浏览器实时 GPU 路径追踪（接近 Blender Cycles 写实光影与物理景深）"
          >
            <Sparkles size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
            {ptStatus.enabled ? `光追中 ${ptStatus.samples}` : "光追摄影"}
          </button>
        </div>
      )}

      {/* Right Atelier Configurator Drawer */}
      <aside className={`atelier-panel ${hidden ? "hidden" : ""}`}>
        <div className="atelier-tabs">
          <button
            type="button"
            className={`atelier-tab ${tab === "paint" ? "active" : ""}`}
            onClick={() => setTab("paint")}
          >
            涂装与配色
          </button>
          <button
            type="button"
            className={`atelier-tab ${tab === "tyre" ? "active" : ""}`}
            onClick={() => setTab("tyre")}
          >
            轮胎与标贴
          </button>
          <button
            type="button"
            className={`atelier-tab ${tab === "stage" ? "active" : ""}`}
            onClick={() => setTab("stage")}
          >
            光影与动态
          </button>
        </div>

        <div className="atelier-body">
          {tab === "paint" && (
            <>
              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>原厂车队方案</span>
                  <div style={{ display: "inline-flex", gap: 4 }}>
                    <button
                      type="button"
                      className="speed-chip"
                      onClick={applyRandomLivery}
                      title="随机生成一组赛道涂装灵感"
                    >
                      <Shuffle size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                      灵感
                    </button>
                    <button
                      type="button"
                      className="speed-chip"
                      onClick={() => onChangeLivery({ ...DEFAULT_LIVERY })}
                      title="重置为 #28 VELA 默认方案"
                    >
                      <RotateCcw size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                      重置
                    </button>
                  </div>
                </div>
                <div className="preset-grid">
                  {factoryTeams.map((t) => (
                    <button
                      key={t.no}
                      type="button"
                      className={`preset-btn ${livery.presetId === t.no ? "active" : ""}`}
                      onClick={() => applyTeam(t)}
                    >
                      <span
                        className="swatch-dual"
                        style={{
                          background: `linear-gradient(135deg, ${t.base} 56%, ${t.accent} 56%)`,
                        }}
                      />
                      <span className="preset-info">
                        <span className="preset-name">{t.name}</span>
                        <span className="preset-no">#{t.no}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>典藏概念涂装</span>
                </div>
                <div className="special-grid">
                  {SPECIAL_EDITIONS.map((ed) => (
                    <button
                      key={ed.id}
                      type="button"
                      className={`special-btn ${livery.presetId === ed.id ? "active" : ""}`}
                      onClick={() => patch(ed.patch)}
                    >
                      <span
                        className="swatch-mini"
                        style={{
                          background: `linear-gradient(135deg, ${ed.patch.baseColor} 52%, ${ed.patch.accentColor} 52%)`,
                        }}
                      />
                      <span className="preset-name">{ed.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>自定义部位色盘</span>
                </div>
                <div className="color-grid">
                  <label className="color-cell">
                    <span>主车漆</span>
                    <input
                      type="color"
                      value={livery.baseColor}
                      onChange={(e) => patch({ presetId: "custom", baseColor: e.target.value })}
                    />
                  </label>
                  <label className="color-cell">
                    <span>荧光拉花</span>
                    <input
                      type="color"
                      value={livery.accentColor}
                      onChange={(e) => patch({ presetId: "custom", accentColor: e.target.value })}
                    />
                  </label>
                  <label className="color-cell">
                    <span>副色暗部</span>
                    <input
                      type="color"
                      value={livery.darkColor}
                      onChange={(e) => patch({ presetId: "custom", darkColor: e.target.value })}
                    />
                  </label>
                  <label className="color-cell">
                    <span>字标配色</span>
                    <input
                      type="color"
                      value={livery.inkColor}
                      onChange={(e) => patch({ presetId: "custom", inkColor: e.target.value })}
                    />
                  </label>
                  <label className="color-cell">
                    <span>头盔漆面</span>
                    <input
                      type="color"
                      value={livery.helmetColor}
                      onChange={(e) => patch({ presetId: "custom", helmetColor: e.target.value })}
                    />
                  </label>
                  <label className="color-cell">
                    <span>镀膜面罩</span>
                    <input
                      type="color"
                      value={livery.visorColor}
                      onChange={(e) => patch({ presetId: "custom", visorColor: e.target.value })}
                    />
                  </label>
                </div>
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>漆面清漆质感</span>
                </div>
                <div className="seg-row">
                  {FINISH_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`seg-btn ${livery.finish === f.id ? "active" : ""}`}
                      onClick={() => patch({ finish: f.id })}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === "tyre" && (
            <>
              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>品牌名称与车号定制</span>
                </div>
                <div className="field-row">
                  <input
                    className="field-input"
                    value={livery.teamName}
                    maxLength={12}
                    placeholder="车队 / 品牌名"
                    onChange={(e) =>
                      patch({
                        presetId: "custom",
                        teamName: e.target.value,
                        useOriginalMeshText: false,
                      })
                    }
                  />
                  <input
                    className="field-input"
                    value={livery.carNumber}
                    maxLength={3}
                    placeholder="车号"
                    onChange={(e) =>
                      patch({
                        presetId: "custom",
                        carNumber: e.target.value,
                        useOriginalMeshText: false,
                      })
                    }
                  />
                </div>
                <input
                  className="field-input"
                  value={livery.tagline}
                  maxLength={16}
                  placeholder="副标语（如 MOTORSPORT / RACING）"
                  onChange={(e) =>
                    patch({
                      presetId: "custom",
                      tagline: e.target.value,
                      useOriginalMeshText: false,
                    })
                  }
                />
                <div className="seg-row cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${livery.useOriginalMeshText ? "active" : ""}`}
                    onClick={() => patch({ useOriginalMeshText: true })}
                  >
                    原版 3D 雕刻铭牌
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${!livery.useOriginalMeshText ? "active" : ""}`}
                    onClick={() => patch({ useOriginalMeshText: false })}
                  >
                    自定义品牌拉花
                  </button>
                </div>
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>轮胎配方条纹（影响 L3 湿地抓地）</span>
                </div>
                <div className="tyre-list">
                  {(Object.keys(TYRE_COMPOUNDS) as TyreCompoundId[]).map((id) => {
                    const comp = TYRE_COMPOUNDS[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`tyre-btn ${livery.tyreCompound === id ? "active" : ""}`}
                        onClick={() => patch({ tyreCompound: id })}
                      >
                        <span className="tyre-ring" style={{ borderColor: comp.color }} />
                        <span className="preset-info">
                          <span className="preset-name">{comp.label}</span>
                          <span className="preset-no">{comp.desc}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ctrl-group">
                <label className="color-cell">
                  <span>锻造镁合金轮毂色</span>
                  <input
                    type="color"
                    value={livery.rimColor}
                    onChange={(e) => patch({ rimColor: e.target.value })}
                  />
                </label>
              </div>
            </>
          )}

          {tab === "stage" && (
            <>
              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>展厅环境光影</span>
                </div>
                <div className="seg-row cols-2">
                  {MOOD_OPTIONS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`seg-btn ${mood === m.id ? "active" : ""}`}
                      onClick={() => onChangeMood(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>动态轮速模拟</span>
                  <span className="ctrl-val">{wheelKmh} km/h</span>
                </div>
                <input
                  className="range-slider"
                  type="range"
                  min={0}
                  max={280}
                  step={5}
                  value={wheelKmh}
                  onChange={(e) => onChangeWheelKmh(Number(e.target.value))}
                />
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>前轮转向角演示</span>
                  <span className="ctrl-val">{steerDeg > 0 ? `+${steerDeg}°` : `${steerDeg}°`}</span>
                </div>
                <input
                  className="range-slider"
                  type="range"
                  min={-22}
                  max={22}
                  step={1}
                  value={steerDeg}
                  onChange={(e) => onChangeSteerDeg(Number(e.target.value))}
                />
              </div>

              <div className="ctrl-group">
                <div className="ctrl-label">
                  <span>展台控制</span>
                </div>
                <div className="seg-row cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${livery.rainLightOn ? "active" : ""}`}
                    onClick={() => patch({ rainLightOn: !livery.rainLightOn })}
                  >
                    尾灯雨灯：{livery.rainLightOn ? "开启" : "关闭"}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${autoRotate ? "active" : ""}`}
                    onClick={onToggleAutoRotate}
                  >
                    自动环绕：{autoRotate ? "开启" : "关闭"}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn span-2 ${garageBackdrop ? "active" : ""}`}
                    onClick={onToggleGarageBackdrop}
                  >
                    实景维修间背景：{garageBackdrop ? "Blender 原版车库" : "极简暗棚"}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="atelier-footer">
          <button type="button" className="primary-cta" onClick={onLaunchDrive}>
            <Gamepad2 size={15} />
            亲自驾驶这套涂装上赛道 (L3)
          </button>
          <div className="secondary-row">
            <button type="button" className="secondary-btn" onClick={onLaunchTrack}>
              <Play size={12} />
              观赛回放 (L2)
            </button>
            <button type="button" className="secondary-btn" onClick={onScreenshot}>
              <Camera size={12} />
              高清拍照
            </button>
          </div>
          <div className="secondary-row">
            <button type="button" className="secondary-btn active-line" onClick={onShareLivery}>
              <Share2 size={12} />
              复制分享链接
            </button>
            <button type="button" className="secondary-btn" onClick={onExportJson}>
              <Download size={12} />
              导出 JSON
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
