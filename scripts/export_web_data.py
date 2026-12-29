"""Export compact web-ready circuit, terrain, 8-car telemetry, textures, HDRI & audio for ORNE Web Studio."""
import csv
import json
import math
import subprocess
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[2]
WEB_PUBLIC = ROOT / "web-studio" / "public"
DATA_DIR = WEB_PUBLIC / "data"
TEX_DIR = WEB_PUBLIC / "textures"
AUDIO_DIR = WEB_PUBLIC / "audio"
for d in (DATA_DIR, TEX_DIR, AUDIO_DIR):
    d.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "production"))
from drivetrain import revs


def blender_to_three_pos(p: np.ndarray) -> np.ndarray:
    """Convert Blender Z-up (x, y, z) to Three.js / glTF Y-up (x, z, -y)."""
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], axis=-1)


def blender_mat_to_three_quat(mats: np.ndarray) -> np.ndarray:
    """Convert Blender Z-up 3x3 rotation matrices to Three.js Y-up quaternions [qx, qy, qz, qw].
    Basis transform T maps v_three = T @ v_blender:
      T = [[1, 0, 0],
           [0, 0, 1],
           [0,-1, 0]]
    Then R_three = T @ R_blender @ T^T.
    """
    T = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]], dtype=np.float64)
    shape = mats.shape[:-2]
    flat = mats.reshape(-1, 3, 3)
    r_three = np.einsum("ij,njk,lk->nil", T, flat, T)
    quats = Rotation.from_matrix(r_three).as_quat()  # scipy returns [x, y, z, w]
    return quats.reshape(*shape, 4).astype(np.float32)


def export_telemetry_and_circuit():
    with np.load(ROOT / "cache" / "drive.npz") as raw:
        d = {k: raw[k] for k in raw.files}

    # Filter frames 1..1440 (exact 60s at 24fps)
    frames = d["frames"]
    mask = (frames >= 1) & (frames <= 1440)
    idx = np.where(mask)[0]
    # Keep every 2nd frame (720 keyframes at 12fps -> smoothly SLERP/LERPed to 60fps in WebGL)
    # Plus exact last frame 1440
    sub = idx[::2]
    if sub[-1] != idx[-1]:
        sub = np.append(sub, idx[-1])

    sample_frames = frames[sub].astype(np.float32)  # (K,)
    K = len(sub)
    n_cars = d["p"].shape[0]

    # Convert positions & rotations to Three.js Y-up coordinates
    pos_three = blender_to_three_pos(d["p"][:, sub, :]).astype(np.float32)  # (8, K, 3)
    quat_three = blender_mat_to_three_quat(d["mat"][:, sub, :, :])          # (8, K, 4)
    vel = d["v"][:, sub].astype(np.float32)                                 # m/s
    acc = d["a"][:, sub].astype(np.float32)                                 # m/s^2
    lat = d["lat"][:, sub].astype(np.float32)                               # m/s^2
    steer = d["steer"][:, sub].astype(np.float32)                           # rad
    station = d["s"][:, sub].astype(np.float32)                             # m
    lane = d["y"][:, sub].astype(np.float32)                                # m

    gears = np.zeros((n_cars, K), dtype=np.float32)
    rpms = np.zeros((n_cars, K), dtype=np.float32)
    t_arr = (sample_frames - 1.0) / 24.0
    for ci in range(n_cars):
        g, r = revs(vel[ci], t_arr)
        gears[ci] = g.astype(np.float32)
        rpms[ci] = r.astype(np.float32)

    # Pack car telemetry into one compact Float32 binary:
    # Per car per keyframe: 15 floats = [px, py, pz, qx, qy, qz, qw, v, a, lat, steer, s, lane, gear, rpm]
    STRIDE = 15
    packed = np.zeros((n_cars, K, STRIDE), dtype=np.float32)
    packed[:, :, 0:3] = pos_three
    packed[:, :, 3:7] = quat_three
    packed[:, :, 7] = vel
    packed[:, :, 8] = acc
    packed[:, :, 9] = lat
    packed[:, :, 10] = steer
    packed[:, :, 11] = station
    packed[:, :, 12] = lane
    packed[:, :, 13] = gears
    packed[:, :, 14] = rpms

    bin_path = DATA_DIR / "telemetry.bin"
    packed.tofile(bin_path)

    # Track centerline: downsample 19,721 rows -> ~986 stations (~4m spacing, super crisp curves)
    track = d["track"]
    step = 20
    tr = track[::step]
    # Columns in track: [s, x, y, z, fwd_x, fwd_y, bank, width, dry_lane, kappa, slope, speed]
    tr_pos = blender_to_three_pos(tr[:, 1:4])
    # Blender left vector is (-fwd_y, fwd_x, bank). In Three.js Y-up: (-fwd_y, bank, -fwd_x)
    tr_left = np.stack([-tr[:, 5], tr[:, 6], -tr[:, 4]], axis=-1)
    tr_left /= np.linalg.norm(tr_left, axis=-1, keepdims=True)

    track_compact = np.column_stack([
        tr[:, 0],          # station (m)
        tr_pos[:, 0],      # x
        tr_pos[:, 1],      # y (up)
        tr_pos[:, 2],      # z
        tr_left[:, 0],     # left_x
        tr_left[:, 1],     # left_y
        tr_left[:, 2],     # left_z
        tr[:, 7],          # half-width (m)
        tr[:, 9],          # curvature kappa
    ]).astype(np.float32)
    track_path = DATA_DIR / "track.bin"
    track_compact.tofile(track_path)

    # Terrain heightmap from cache/hills.npz: downsample 616x664 -> 154x166 (~100 KB)
    with np.load(ROOT / "cache" / "hills.npz") as h:
        hx = h["x"][::4].astype(np.float32)
        hy = h["y"][::4].astype(np.float32)
        hz = h["z"][::4, ::4].astype(np.float32)  # shape (len(hy), len(hx))
    hills_path = DATA_DIR / "hills.bin"
    hz.tofile(hills_path)

    # Shots from delivery/镜头表.csv
    shots = []
    with (ROOT / "delivery" / "镜头表.csv").open("r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            shots.append({
                "id": int(row["镜头"]),
                "title": row["内容"],
                "camName": row["Blender 摄像机名"],
                "startFrame": int(row["起始帧"]),
                "endFrame": int(row["结束帧（含）"]),
                "startTime": round((int(row["起始帧"]) - 1) / 24.0, 3),
                "endTime": round(int(row["结束帧（含）"]) / 24.0, 3),
                "carNo": row["跟踪车号"],
                "maxKmh": float(row["最高车速（km/h）"]),
            })

    # Teams from production/car.py
    teams = [
        {"index": 0, "no": "28", "name": "VELA",  "spaced": "V E L A",  "driver": "L. Moretti",   "base": "#e91909", "accent": "#ff5520", "ink": "#f6ede2", "dark": "#380906", "helmet": "#ffdc25", "visor": "#db6d10"},
        {"index": 1, "no": "63", "name": "AXIS",  "spaced": "A X I S",  "driver": "H. Lindqvist", "base": "#00616a", "accent": "#11f2d7", "ink": "#e9ffff", "dark": "#06152a", "helmet": "#ffba24", "visor": "#4bd6e7"},
        {"index": 2, "no": "17", "name": "FLUX",  "spaced": "F L U X",  "driver": "M. Laurent",   "base": "#f0eeeb", "accent": "#eb182f", "ink": "#111620", "dark": "#191f31", "helmet": "#ff122c", "visor": "#db6d10"},
        {"index": 3, "no": "82", "name": "GRID",  "spaced": "G R I D",  "driver": "K. Takahashi", "base": "#ffac00", "accent": "#f2340b", "ink": "#0c1021", "dark": "#191921", "helmet": "#00b8fc", "visor": "#4bd6e7"},
        {"index": 4, "no": "45", "name": "ALTO",  "spaced": "A L T O",  "driver": "R. Alvarez",   "base": "#063aba", "accent": "#19a9fd", "ink": "#ffffff", "dark": "#040a33", "helmet": "#ff4118", "visor": "#db6d10"},
        {"index": 5, "no": "91", "name": "DELTA", "spaced": "D E L T A","driver": "E. Novak",     "base": "#6f093c", "accent": "#fc1c77", "ink": "#ffffff", "dark": "#1b1023", "helmet": "#feec04", "visor": "#4bd6e7"},
        {"index": 6, "no": "36", "name": "VELA",  "spaced": "V E L A",  "driver": "D. Rossi",     "base": "#e91909", "accent": "#ff5520", "ink": "#f6ede2", "dark": "#380906", "helmet": "#3ae1ff", "visor": "#db6d10"},
        {"index": 7, "no": "54", "name": "AXIS",  "spaced": "A X I S",  "driver": "N. Berg",      "base": "#00616a", "accent": "#11f2d7", "ink": "#e9ffff", "dark": "#06152a", "helmet": "#6cff23", "visor": "#4bd6e7"},
    ]

    moments = [
        {"frame": 139,  "time": 5.75,  "label": "穿过水幕",   "detail": "28 号贴尾流穿过前车排水带", "carIndex": 0, "camera": "onboard"},
        {"frame": 326,  "time": 13.54, "label": "并排制动",   "detail": "28 与 63 第一次并排入弯",   "carIndex": 0, "camera": "battle"},
        {"frame": 545,  "time": 22.67, "label": "中游换位",   "detail": "82 号 GRID 强吃 17 号 FLUX","carIndex": 3, "camera": "chase"},
        {"frame": 743,  "time": 30.92, "label": "扩散器水雾", "detail": "后轮喷流与湿滑路面镜面反光", "carIndex": 0, "camera": "chase"},
        {"frame": 1047, "time": 43.58, "label": "尾流逼近",   "detail": "28 号 239 km/h 抽离尾流",   "carIndex": 0, "camera": "onboard"},
        {"frame": 1165, "time": 48.50, "label": "制动反超",   "detail": "第 49 秒制动点里程交叉夺 P1","carIndex": 0, "camera": "battle"},
        {"frame": 1312, "time": 54.62, "label": "青车反攻",   "detail": "63 号出弯紧咬前车雨灯反攻",  "carIndex": 1, "camera": "onboard"},
    ]

    corners = [
        {"index": i + 1, "start": float(c[0]), "apex": float(c[1]), "end": float(c[2]), "radius": float(c[3]), "angle": float(c[4])}
        for i, c in enumerate(d["corners"])
    ]

    meta = {
        "circuitName": "Circuit d'Orne",
        "length": float(d["length"]),
        "fps": 24,
        "duration": 60.0,
        "totalFrames": 1440,
        "keyframeCount": K,
        "keyframeStride": STRIDE,
        "frames": sample_frames.tolist(),
        "trackStations": len(track_compact),
        "trackStride": 9,
        "hills": {
            "nx": len(hx),
            "ny": len(hy),
            "xMin": float(hx[0]),
            "xMax": float(hx[-1]),
            "yMin": float(hy[0]),
            "yMax": float(hy[-1]),
            "xs": [round(float(v), 2) for v in hx],
            "ys": [round(float(v), 2) for v in hy],
        },
        "corners": corners,
        "teams": teams,
        "shots": shots,
        "moments": moments,
    }
    meta_path = DATA_DIR / "race_meta.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    print(f"[DATA] telemetry.bin: {bin_path.stat().st_size/1024:.1f} KB ({n_cars}x{K}x{STRIDE})")
    print(f"[DATA] track.bin:     {track_path.stat().st_size/1024:.1f} KB ({len(track_compact)} stations)")
    print(f"[DATA] hills.bin:     {hills_path.stat().st_size/1024:.1f} KB ({len(hy)}x{len(hx)})")
    print(f"[DATA] race_meta.json:{meta_path.stat().st_size/1024:.1f} KB")


def export_textures():
    """Resize Poly Haven 2K textures to crisp web-friendly 1K JPGs."""
    mapping = [
        ("asphalt_track_diff_2k.jpg", "asphalt_diff.jpg", 1024, 86),
        ("asphalt_track_nor_gl_2k.jpg", "asphalt_nor.jpg", 1024, 88),
        ("asphalt_track_rough_2k.jpg", "asphalt_rough.jpg", 1024, 85),
        ("grass_ground_diff_2k.jpg", "grass_diff.jpg", 1024, 82),
    ]
    for src_name, dst_name, res, q in mapping:
        src = ROOT / "assets" / src_name
        if not src.exists():
            continue
        im = Image.open(src).convert("RGB").resize((res, res), Image.Resampling.LANCZOS)
        dst = TEX_DIR / dst_name
        im.save(dst, "JPEG", quality=q, optimize=True)
        print(f"[TEX] {dst_name}: {dst.stat().st_size/1024:.1f} KB")

    # Convert 4K HDR sky to lightweight 1024x512 Radiance .hdr via OpenCV if available, else ffmpeg
    hdr_src = ROOT / "assets" / "overcast_soil_puresky_4k.hdr"
    hdr_dst = TEX_DIR / "overcast_sky_1k.hdr"
    if hdr_src.exists():
        try:
            import cv2
            img = cv2.imread(str(hdr_src), cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR)
            if img is not None:
                small = cv2.resize(img, (1024, 512), interpolation=cv2.INTER_AREA)
                cv2.imwrite(str(hdr_dst), small)
                print(f"[HDR] overcast_sky_1k.hdr: {hdr_dst.stat().st_size/1024:.1f} KB")
        except Exception as e:
            print(f"[HDR] skipped cv2 HDR resize: {e}")


def export_audio():
    """Transcode cache/mix/ORNE.wav to compact 160kbps MP3 synced with 60s replay."""
    wav = ROOT / "cache" / "mix" / "ORNE.wav"
    mp3 = AUDIO_DIR / "orne_race_60s.mp3"
    if not wav.exists():
        print("[AUDIO] ORNE.wav not found, skipping.")
        return
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-c:a", "libmp3lame", "-b:a", "160k", str(mp3)],
            check=True,
        )
        print(f"[AUDIO] orne_race_60s.mp3: {mp3.stat().st_size/1024:.1f} KB")
    except Exception as e:
        print(f"[AUDIO] ffmpeg failed: {e}")


def export_carbon_textures():
    """Generate crisp seamless 2x2 twill carbon fiber albedo + normal PNGs."""
    size = 256
    tile = 16
    y, x = np.mgrid[0:size, 0:size]
    u = (x // (tile // 4)) % 4
    v = (y // (tile // 4)) % 4
    warp = ((u + v) % 4) < 2
    fx = (x % (tile // 4)) / (tile / 4)
    fy = (y % (tile // 4)) / (tile / 4)
    ridge_x = np.sin(fx * math.pi)
    ridge_y = np.sin(fy * math.pi)
    height = np.where(warp, 0.55 + 0.45 * ridge_x, 0.25 + 0.35 * ridge_y)
    lum = np.where(warp, 38 + 22 * ridge_x, 20 + 12 * ridge_y)
    alb = np.stack([lum * 0.96, lum * 0.99, lum * 1.06], axis=-1).clip(0, 255).astype(np.uint8)
    Image.fromarray(alb, "RGB").save(TEX_DIR / "carbon_diff.png")
    gx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    gy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    nx, ny, nz = -gx * 2.4, -gy * 2.4, np.ones_like(height)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz)
    nor = np.stack([(nx / nlen * 0.5 + 0.5) * 255, (ny / nlen * 0.5 + 0.5) * 255, (nz / nlen * 0.5 + 0.5) * 255], axis=-1).clip(0, 255).astype(np.uint8)
    Image.fromarray(nor, "RGB").save(TEX_DIR / "carbon_nor.png")
    print("[TEX] carbon_diff.png & carbon_nor.png generated")


if __name__ == "__main__":
    export_telemetry_and_circuit()
    export_textures()
    export_carbon_textures()
    export_audio()
    print("[DATA] All exports complete!")
