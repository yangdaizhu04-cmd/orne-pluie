# ORNE // PLUIE — Web 3D Wet F1 Studio & Racing Sim (`v7.2.0`)

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Play%20Now-00d2be?style=for-the-badge)](https://orne-pluie.yy04521296.workers.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](./LICENSE)
[![Three.js](https://img.shields.io/badge/Three.js-r172-black?style=for-the-badge)](https://threejs.org/)
[![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge)](https://react.dev/)

> **在线即玩 / Live Demo**：https://orne-pluie.yy04521296.workers.dev/  
> 0 后端依赖 · 全静态部署仅约 11.3 MB · 支持键鼠 / 手柄 / 触控

将原 Blender 4K 雨战赛车短片工程 **ORNE / PLUIE**（8 辆原创 OR-25 地面效应 F1 赛车 + 3.944 km 10 弯虚构湿地赛道 *Circuit d'Orne*）盘活为一个三合一 **Web 3D 赛车交互平台**（Vite 6 + React 19 + TypeScript + Three.js r172）：

- **L1 涂装展厅（Showroom + GPU Path Tracing）**
  - 在线自定义车队主副色、哑光/金属/缎面/高亮漆面、5 种轮胎配方、车号与侧箱字标（`localStorage` 持久化）
  - Blender 原版实景维修间背景（车队色带联动 + 暗棚切换）、3D 气动解析标注、自动电影滑轨环拍
  - 按需懒加载 **GPU 实时路径追踪摄影棚**（`three-gpu-pathtracer`，9 叶片物理景深 `f/1.4–f/16`、Click-to-Focus 点击车身锁焦、焦距微调、PNG 一键导出）
- **L2 雨战回放（60s Telemetry Race Replay）**
  - 60 秒 8 车真实遥测 SLERP/LERP 回放，同步 48 kHz 原生混音时钟软同步（>30 ms 平滑收敛 / >250 ms 直接对齐）
  - **原片真 23 镜导演运镜**（`cameras.bin` 硬切保护 + 暂停切自由环绕无缝衔接）、看台观众与雨伞 `InstancedMesh` 实装
- **L3 亲自驾驶（Playable Wet F1 Simulator）**
  - **三赛事模式 + 正/逆向赛道**：3 圈雨战大奖赛（Grand Prix）、排位计时赛（Time Trial，带持久化青色幽灵车），以及 **5 大情景/赛段挑战关**（金/银/铜牌评定与本地记录）；支持一键切换 **Circuit d'Orne 正向 / 逆向**（弯角、维修区、刹车牌、行车线、幽灵车与发车龙门全联动镜像）
  - **动态湿地与午夜暴雨**：支持动态天气演变（`暴雨积水 → 雨势渐歇 → 干线显现`）、`午夜暴雨`（0 着色器开销叠加前照灯 + 赛控塔/龙门/灯柱自发光 + 跟随前车致盲水雾）、CPU/GLSL 同源水洼深积水水滑（Aquaplaning）、5 配方干湿胎抓地/磨损/胎温模型
  - **真实 F1 细节**：5 红灯弹射起步甜区、可动后翼 DRS、真实碰撞前翼损伤与端板脱落（进站换胎顺带修翼）、自动/手动拨片换挡（`Q`/`E` 或手柄 `LB`/`RB`）、赛道旗手 LED 绿/黄/方格旗、VHF 无线电提示音、手柄双马达震动、真实坡度重力与底板钛合金火花
  - **真 2D 刚体碰撞物理（`v7.2.0`）**：全赛道零穿模碰撞廊道（Armco 钢护栏 / 弯外 FIA TechPro 泡沫防撞块 / 维修区水泥护墙分材质弹性与吸能）、玩家与 7 台 AI 共享真 2D 横向速度与角动量（支持斜角 PIT 顶尾失控与顺滑贴墙刮擦，彻底告别卡顿抽搐）、6 自由度弹簧悬挂回弹、单 Draw Call `InstancedMesh` 碳纤维碎片飞溅、方向性镜头惯性冲击 + 光学色散脉冲、多层拟真碰撞与连续刮擦音效
  - **8 轨采样声景 & 个人电影回放**：24 kHz 无缝 WAV 引擎声轨 + 环境/拨片/多普勒超车样本；内置 20 Hz 轨迹录制（最多 3 分钟），随时切入 TV 长焦 / 低空追拍 / T-Cam / 航拍四机位回放

---

## 技术栈与版本锁定

| 层级 | 技术 / 依赖 | 说明 |
| :--- | :--- | :--- |
| 构建与 UI | Vite `^6.0.7` / React `^19.0.0` / TypeScript `^5.7.2` / `lucide-react` | 按需动态 `import()` + `manualChunks` 分包 |
| 实时 3D 渲染 | `three@^0.172.0` | ACES Filmic、HalfFloat MSAA PostFX、`UnrealBloomPass`、`GTAOPass`、`Reflector` |
| GPU 路径追踪 | `three-gpu-pathtracer@^0.0.23` + `three-mesh-bvh@^0.8.3` | 仅 L1 点击「光追摄影」时懒加载（`pathtracer-vendor`） |
| 资产与音频 | Blender 5.3.1 CLI + Python (`numpy`/`scipy`/`soundfile`) + `ffmpeg` | Draco 压缩 GLB、离线 WASM 解码器、无损 WAV 引擎循环 |

> 请保持 `three@^0.172.0` 与 `three-gpu-pathtracer@0.0.23` / `three-mesh-bvh@0.8.3` 锁定，避免破坏现有着色器 chunk 与光追补丁。

---

## 系统架构与资产流水线

```mermaid
flowchart LR
  subgraph Blender["离线资产导出 (Blender 5.3.1 / Python / ffmpeg)"]
    B1["scripts/export_car_glb.py · export_venue_glb.py · export_crowd_glb.py"]
    B2["scripts/export_web_data.py · export_v6_assets.py"]
  end

  subgraph Public["静态资源 (public/, ~10.1 MB)"]
    M["models/*.glb (12 个 Draco GLB)"]
    D["data/*.bin & race_meta.json"]
    A["audio/orne_race_60s.mp3 & sfx/* (11 个音频)"]
    T["textures/* (2K HDR + 1K PBR + 碳纤维)"]
    DR["draco/* (离线 WASM/JS 解码器)"]
  end

  subgraph Runtime["浏览器运行时 (Vite 分包 + 懒加载)"]
    APP["App.tsx + HUDs (Showroom / Race / Drive)"]
    L1["showroomScene.ts + pathtracer-vendor (按需)"]
    L2["circuitScene.ts + circuitWorld.ts"]
    L3["driveScene.ts + engineSynth.ts + postfx.ts"]
  end

  B1 --> M
  B2 --> D
  B2 --> A
  M & D & A & T & DR --> L1 & L2 & L3
  APP --> L1 & L2 & L3
```

---

## 核心图形与工程攻坚实录（Pitfalls Solved）

1. **`three-gpu-pathtracer@0.0.23` × Three.js r172 三个必留补丁**（`src/three/showroomScene.ts`）：
   - `patchPathTracerCompiler()`：源码 `compileMaterial()` 调 `renderer.compileAsync(mesh)` 漏传相机导致 0 SPP 卡死，已覆写显式传入 `OrthographicCamera`。
   - `safeDisposePathTracer()`：源码 `dispose()` 误写 `this._renderQuad`（实际字段为 `this._quad`），已改手动安全释放。
   - 原始 Equirectangular HDR + 位移阈值重置：避免 PMREM CubeUV 报错与 `OrbitControls` 阻尼每帧重置采样。
2. **Windows ANGLE / D3D11 下 GLSL `pow(<=0, y)` 产 NaN 炸穿 Bloom**：所有自定义着色器严禁对可能 `<= 0` 的值调用 `pow()`，统一改为 `x * x` 或 `max(0.0001, x)`。
3. **0 着色器开销午夜前照灯与 Shader 预热**：严禁向赛道 80+ PBR 材质场景动态注入 `SpotLight`/`PointLight`；采用贴地叠加光束 Mesh，并在场景初始化阶段并行预加载 2K HDRI 后一次性 `renderer.compile()`，冷启动 2.3 秒、发车与绕圈 0 卡顿。
4. **`GTAOPass` 透明物体剔除 & `Reflector` Uniform 同步**：覆写 `GTAOPass.overrideVisibility()` 跳过透明水雾/贴花/反射面；`Reflector` 克隆 uniforms 实时同步湿度与涟漪时间。
5. **全赛道物理碰撞廊道统一契约**：将 Armco 护栏（`w + 5.70m`）、10 弯外侧 TechPro 防撞块（`w + 4.73m`）和发车直道维修区水泥墙（`11.16m`）纳入统一的 `sampleWallInfo()` + 2D 刚体冲量/角动量解算与追拍镜头防穿墙约束，实现 0 穿模、0 抽搐的真实物理碰撞。

---

## 本地开发与部署

```bash
npm install
npm run dev            # 本地开发服务 http://127.0.0.1:5178/
npm run build          # TypeScript 类型检查 + 生产构建至 dist/
npm run verify:preview # 本地预览编译产物 http://127.0.0.1:4173/
```

### 一键静态部署（0 后端依赖）

- **Cloudflare Workers Static Assets**（仓库已内置 `cloudflare.config.ts`、`public/_headers`、`public/_redirects`）：
  ```bash
  npm run deploy:cf
  ```
- **Vercel**（仓库已内置 `vercel.json`）：
  ```bash
  npm run deploy:vercel
  ```

---

## 操作键位速查

| 按键 / 手柄 | 作用 |
| :--- | :--- |
| `W` / `S` 或 `↑` / `↓`（手柄 RT / LT） | 油门 / 刹车（静止按刹车可慢速倒车） |
| `A` / `D` 或 `←` / `→`（手柄左摇杆） | 转向 |
| `Space`（手柄 A） | 释放 ERS 电助力超车加速（L2 播放/暂停） |
| `E` / `Q` 或 `Shift`（手柄 RB / LB） | 手动挡模式下升挡 / 降挡 |
| `X` | 预约 / 取消本圈进站换胎（`BOX`） |
| `C`（手柄 Y） | 切换驾驶视角（追拍 / T-Cam / 前鼻 / 远景 / TV） |
| `B`（手柄 X） | 按住后视镜视角 |
| `R`（手柄 B） | 复位回赛道中心线（挑战关结束后一键重开） |
| `Esc` / `P`（手柄 Start） | 暂停与设置（或退出个人电影回放） |
| `H` | 隐藏 / 显示 HUD（纯净观影模式） |

---

## License

Released under the [MIT License](./LICENSE).
