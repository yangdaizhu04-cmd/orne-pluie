"""Export v6.0 film cameras (cameras.bin) and real 8-stem motorsport audio loops/one-shots for ORNE Web Studio."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal as sig
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[2]
WEB_PUBLIC = ROOT / "web-studio" / "public"
DATA_DIR = WEB_PUBLIC / "data"
SFX_DIR = WEB_PUBLIC / "audio" / "sfx"
TMP_DIR = ROOT / "web-studio" / "scripts" / "_tmp_sfx"

DATA_DIR.mkdir(parents=True, exist_ok=True)
SFX_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "production"))


def normalize_peak(x: np.ndarray, peak_target: float = 0.85) -> np.ndarray:
    peak = float(np.max(np.abs(x)))
    if peak < 1e-6:
        return x.astype(np.float32)
    return (x * (peak_target / peak)).astype(np.float32)


def export_cameras():
    cam_json = ROOT / "cache" / "cameras.json"
    records = json.loads(cam_json.read_text(encoding="utf-8"))
    n = len(records)
    out = np.zeros((n, 9), dtype=np.float32)

    # Basis transform Blender Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
    # CRITICAL: camera uses R_three = T @ R_blender (NO right multiply by T^T)
    T = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]], dtype=np.float64)

    for i, rec in enumerate(records):
        # [frame, shot_idx, kind, px, py, pz, qw, qx, qy, qz, lens_mm, focus_m, fstop]
        shot_idx = float(rec[1])
        pos_b = np.array(rec[3:6], dtype=np.float64)
        qw, qx, qy, qz = rec[6:10]
        lens_mm = float(rec[10])

        pos_t = T @ pos_b
        R_b = Rotation.from_quat([qx, qy, qz, qw]).as_matrix()
        R_t = T @ R_b
        q_t = Rotation.from_matrix(R_t).as_quat()  # [qx, qy, qz, qw]

        # Enforce consistent hemisphere with previous frame on same shot for smooth SLERP
        if i > 0 and shot_idx == out[i - 1, 8]:
            if np.dot(q_t, out[i - 1, 3:7]) < 0.0:
                q_t = -q_t

        # Blender sensor_width=36.0mm on 16:9 => sensor_height=20.25mm
        vfov_deg = 2.0 * np.degrees(np.arctan(20.25 / (2.0 * max(1.0, lens_mm))))

        out[i, 0:3] = pos_t.astype(np.float32)
        out[i, 3:7] = q_t.astype(np.float32)
        out[i, 7] = float(vfov_deg)
        out[i, 8] = shot_idx

    bin_path = DATA_DIR / "cameras.bin"
    out.tofile(bin_path)
    print(f"[CAM] cameras.bin: {n} frames -> {bin_path.stat().st_size / 1024:.1f} KB", flush=True)

    # Sanity check up_y > 0.85 for key frames
    for f in (1, 139, 326):
        row = out[f - 1]
        R = Rotation.from_quat(row[3:7]).as_matrix()
        up_y = float((R @ np.array([0.0, 1.0, 0.0]))[1])
        print(f"  check F{f:04d} shot={int(row[8]):02d} vfov={row[7]:.1f}deg up_y={up_y:.3f}", flush=True)
        if up_y <= 0.85:
            raise RuntimeError(f"Camera sanity check failed at frame {f}: up_y={up_y:.3f}")


def write_mp3(name: str, mono: np.ndarray, sr: int, bitrate: str = "112k"):
    tmp_wav = TMP_DIR / f"{name}.wav"
    dst_mp3 = SFX_DIR / f"{name}.mp3"
    sf.write(tmp_wav, mono.astype(np.float32), sr, subtype="PCM_16")
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(tmp_wav),
            "-ac",
            "1",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(dst_mp3),
        ],
        check=True,
    )
    print(f"[SFX] {dst_mp3.name}: {len(mono)/sr:.2f}s -> {dst_mp3.stat().st_size / 1024:.1f} KB", flush=True)


def write_loop_wav_24k(name: str, mono_48k: np.ndarray, sr_in: int = 48000, max_sec: float = 2.2):
    import mix

    x = mono_48k.astype(np.float32)
    max_len = int(max_sec * sr_in)
    if len(x) > max_len:
        x = mix.alignloop(x[:max_len], overlap=0.14, slack=0.10)
    # Downsample 48k -> 24k mono for compact gapless WAV loops
    x24 = sig.resample_poly(x, 1, 2).astype(np.float32)
    x24 = normalize_peak(x24, 0.82)
    dst = SFX_DIR / f"{name}.wav"
    sf.write(dst, x24, sr_in // 2, subtype="PCM_16")
    print(f"[SFX] {dst.name}: {len(x24)/(sr_in//2):.2f}s -> {dst.stat().st_size / 1024:.1f} KB", flush=True)


def export_audio_stems():
    import mix

    S = mix.S
    acc, drop, sustained, bark, click = mix.operators()

    # Gapless 24kHz mono 16-bit PCM WAV engine loops (zero MP3 encoder click!)
    write_loop_wav_24k("engine_acc", acc, S, max_sec=2.2)
    write_loop_wav_24k("engine_drop", drop, S, max_sec=2.2)
    write_loop_wav_24k("engine_sustained", sustained, S, max_sec=2.2)

    # Shift one-shots
    write_mp3("shift_bark", normalize_peak(bark, 0.85), S)
    write_mp3("shift_click", normalize_peak(click, 0.85), S)

    # Ambient rain loop
    weather = mix.read("weather").mean(axis=1)
    rain_seg = mix.filt(weather[int(2.0 * S) : int(min(len(weather), 6.5 * S))], 95, "high")
    rain_loop = normalize_peak(mix.alignloop(rain_seg), 0.72)
    write_mp3("rain_loop", rain_loop, S)

    # Wet contact tyre spray loop
    contact = mix.read("contact").mean(axis=1)
    spray_seg = mix.filt(contact[int(5.4 * S) : int(min(len(contact), 9.4 * S))], 180, "high")
    spray_loop = normalize_peak(mix.alignloop(spray_seg), 0.75)
    write_mp3("spray_loop", spray_loop, S)

    # Low-frequency kerb/rumble loop
    kerb_seg = mix.filt(contact[int(0.24 * S) : int(min(len(contact), 3.2 * S))], 410, "low")
    kerb_loop = normalize_peak(mix.alignloop(kerb_seg), 0.78)
    write_mp3("kerb_loop", kerb_loop, S)

    # Grandstand terrace crowd loop
    terrace = mix.read("terrace").mean(axis=1)
    t_end = min(len(terrace), int(5.5 * S))
    t_start = min(int(1.0 * S), max(0, t_end - int(2.5 * S)))
    crowd_loop = normalize_peak(mix.alignloop(mix.filt(terrace[t_start:t_end], 120, "high")), 0.75)
    write_mp3("crowd_loop", crowd_loop, S)

    # Doppler passby one-shot: pick highest-RMS 1.6s window centered on peak
    passing = mix.read("passing").mean(axis=1)
    win = int(1.6 * S)
    if len(passing) > win:
        sq = passing * passing
        energy = np.convolve(sq, np.ones(int(0.18 * S), dtype=np.float32), mode="same")
        peak_idx = int(np.argmax(energy))
        s0 = max(0, min(len(passing) - win, peak_idx - win // 2))
        pass_seg = passing[s0 : s0 + win]
    else:
        pass_seg = passing
    pass_seg = normalize_peak(mix.taper(pass_seg, 0.08, 0.25), 0.85)
    write_mp3("passby", pass_seg, S)


def main():
    try:
        export_cameras()
        export_audio_stems()
        total_kb = sum(p.stat().st_size for p in SFX_DIR.iterdir() if p.is_file()) / 1024
        print(f"[DONE] Total SFX size: {total_kb:.1f} KB", flush=True)
    finally:
        if TMP_DIR.exists():
            shutil.rmtree(TMP_DIR, ignore_errors=True)


if __name__ == "__main__":
    main()
