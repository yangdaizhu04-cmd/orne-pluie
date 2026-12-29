import React, { useEffect, useRef } from "react";

interface LensRainCanvasProps {
  active: boolean;
  paused: boolean;
  intensity: number; // 0 = dry/off, 0.45 = drizzle, 1.0 = storm
  speedKmh: number;
  blindSpray?: number; // 0..1 dirty-air blinding spray when closely trailing a rival in the rain
}

interface Drop {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  alpha: number;
  life: number;
  maxLife: number;
}

/**
 * Lightweight 2D Canvas screen-space lens raindrops (inspired by ORNE_1047/1312 & Driveclub).
 * Droplets bead around outer screen margins (keeping center sightline crystal clear) and slide
 * faster with airflow when car speed rises above 180 km/h.
 */
export const LensRainCanvas: React.FC<LensRainCanvasProps> = ({
  active,
  paused,
  intensity,
  speedKmh,
  blindSpray = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ active, paused, intensity, speedKmh, blindSpray });
  stateRef.current = { active, paused, intensity, speedKmh, blindSpray };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const SCALE = 0.5;
    let w = (canvas.width = Math.max(1, Math.round(window.innerWidth * SCALE)));
    let h = (canvas.height = Math.max(1, Math.round(window.innerHeight * SCALE)));

    const onResize = () => {
      w = canvas.width = Math.max(1, Math.round(window.innerWidth * SCALE));
      h = canvas.height = Math.max(1, Math.round(window.innerHeight * SCALE));
    };
    window.addEventListener("resize", onResize);

    const drops: Drop[] = [];
    const spawnDrop = (): Drop => {
      // Favor outer 70% perimeter so center road sightline stays razor sharp
      let x = Math.random() * w;
      let y = Math.random() * h;
      const dx = (x - w * 0.5) / (w * 0.5);
      const dy = (y - h * 0.5) / (h * 0.5);
      if (dx * dx + dy * dy < 0.22 && Math.random() < 0.72) {
        x = Math.random() < 0.5 ? Math.random() * w * 0.28 : w * (0.72 + Math.random() * 0.28);
      }
      const r = (2.2 + Math.random() * 5.2) * SCALE;
      return {
        x,
        y,
        r,
        vy: 3 + r * 3.8 + Math.random() * 7,
        vx: (x < w * 0.5 ? -1 : 1) * (2 + Math.random() * 5),
        alpha: 0.24 + Math.random() * 0.34,
        life: 0,
        maxLife: 1.6 + Math.random() * 2.8,
      };
    };

    let rafId = 0;
    let lastTs = performance.now();
    let lastDraw = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastDraw < 32) return;
      lastDraw = now;
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;

      const { active: isOn, paused: isPaused, intensity: rainInt, speedKmh: kmh, blindSpray: blind } = stateRef.current;
      const effRain = Math.min(1.4, rainInt + blind * 0.65);
      if (!isOn || effRain <= 0.02) {
        if (drops.length > 0) {
          ctx.clearRect(0, 0, w, h);
          drops.length = 0;
        }
        return;
      }

      const targetCount = Math.round(34 * rainInt + 32 * blind);
      if (!isPaused) {
        while (drops.length < targetCount && Math.random() < (0.55 + blind * 0.4)) {
          const nd = spawnDrop();
          if (blind > 0.25 && Math.random() < blind * 0.75) {
            nd.x = w * (0.2 + Math.random() * 0.6);
            nd.y = h * (0.18 + Math.random() * 0.64);
            nd.r *= 1.15;
          }
          drops.push(nd);
        }
      }

      ctx.clearRect(0, 0, w, h);

      // Blinding dirty-air rooster-tail mist wash when tucked directly behind a rival!
      if (blind > 0.04) {
        const cx = w * 0.5;
        const cy = h * 0.46;
        const rad = Math.max(w, h) * 0.68;
        const mistGrad = ctx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
        mistGrad.addColorStop(0, `rgba(186, 202, 218, ${(blind * 0.34).toFixed(3)})`);
        mistGrad.addColorStop(0.55, `rgba(164, 184, 204, ${(blind * 0.46).toFixed(3)})`);
        mistGrad.addColorStop(1, `rgba(128, 148, 168, ${(blind * 0.54).toFixed(3)})`);
        ctx.fillStyle = mistGrad;
        ctx.fillRect(0, 0, w, h);
      }

      const windPush = 1 + Math.max(0, (kmh - 80) / 140) * 2.6 + blind * 1.4;

      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        if (!isPaused) {
          d.life += dt;
          d.y += d.vy * dt * (0.7 + 0.5 * windPush);
          d.x += d.vx * dt * windPush;
        }
        if (d.life > d.maxLife || d.y > h + 20 || d.x < -20 || d.x > w + 20) {
          drops.splice(i, 1);
          continue;
        }
        const fade = Math.min(1, d.life * 4) * Math.min(1, (d.maxLife - d.life) * 2.2);
        const a = d.alpha * fade * rainInt;

        // Subtle dark refractive rim
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, d.r * 0.86, d.r * (1.08 + windPush * 0.08), 0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(14, 22, 32, ${(a * 0.34).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(210, 232, 248, ${(a * 0.42).toFixed(3)})`;
        ctx.lineWidth = 0.85;
        ctx.stroke();

        // Crisp top-left overcast sky specular glint inside droplet
        ctx.beginPath();
        ctx.arc(d.x - d.r * 0.28, d.y - d.r * 0.28, Math.max(0.9, d.r * 0.28), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(238, 246, 255, ${(a * 0.92).toFixed(3)})`;
        ctx.fill();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return <canvas ref={canvasRef} className="lens-rain-canvas" />;
};
