import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { createOR25Car, type OR25CarInstance } from "./carFactory";
import { buildCircuitWorld } from "./circuitWorld";
import { createPostFxPipeline } from "./postfx";
import {
  computeStandings,
  findActiveShot,
  sampleAllCars,
  sampleFilmCamera,
  type LoadedRaceData,
} from "../data/raceLoader";
import type { LiveryConfig, RaceCamMode, RaceHudSnapshot } from "../types";

export interface CircuitController {
  setPlaying: (playing: boolean) => void;
  setTime: (timeSec: number) => void;
  getTime: () => number;
  setPlaybackRate: (rate: number) => void;
  setFocusedCar: (carIndex: number) => void;
  setCameraMode: (mode: RaceCamMode) => void;
  updateHeroLivery: (cfg: LiveryConfig) => void;
  capturePng: () => string;
  dispose: () => void;
}

export async function mountCircuitScene(
  container: HTMLElement,
  data: LoadedRaceData,
  heroLivery: LiveryConfig,
  initialFocusCar: number,
  initialCamMode: RaceCamMode,
  onHudUpdate: (snap: RaceHudSnapshot) => void,
  getAudioTime?: () => number | null,
  onReady?: () => void
): Promise<CircuitController> {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: false,
  });
  const dpr = Math.min(window.devicePixelRatio, 1.5);
  renderer.setPixelRatio(dpr);
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = "viewport-canvas";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#495968");
  scene.fog = new THREE.FogExp2("#4a5a69", 0.00125);

  const camera = new THREE.PerspectiveCamera(48, container.clientWidth / container.clientHeight, 0.12, 1200);
  const postfx = createPostFxPipeline(renderer, scene, camera, container.clientWidth, container.clientHeight, {
    strength: 0.34,
    radius: 0.45,
    threshold: 0.96,
    enableGtao: true,
    gtaoScale: 0.5,
    msaaSamples: 2,
    bloomScale: 0.5,
    pixelRatio: dpr,
    gtaoRadius: 0.72,
    gtaoIntensity: 0.46,
  });

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 4;
  controls.maxDistance = 420;
  controls.enabled = false;

  // Real Poly Haven 2K Overcast European Storm Sky Dome + IBL Reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  let envRT: THREE.WebGLRenderTarget | null = null;
  new RGBELoader().load("/textures/overcast_sky_2k.hdr", (hdrTex) => {
    envRT = pmrem.fromEquirectangular(hdrTex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.15;
    scene.background = envRT.texture;
    scene.backgroundBlurriness = 0.03;
    scene.backgroundIntensity = 0.62;
    hdrTex.dispose();
  });

  scene.add(new THREE.HemisphereLight("#c2d3e2", "#1e2730", 0.88));
  const dir = new THREE.DirectionalLight("#e4eef7", 1.75);
  dir.position.set(160, 260, 120);
  dir.castShadow = true;
  dir.shadow.mapSize.set(1024, 1024);
  dir.shadow.camera.near = 20;
  dir.shadow.camera.far = 360;
  dir.shadow.camera.left = -28;
  dir.shadow.camera.right = 28;
  dir.shadow.camera.top = 28;
  dir.shadow.camera.bottom = -28;
  dir.shadow.bias = -0.0005;
  scene.add(dir);
  scene.add(dir.target);

  // Build upgraded shared Circuit d'Orne wet world (puddles, kerbs, brake boards, marshal lights, multi-tone pines!)
  const world = await buildCircuitWorld(data);
  world.updateAtmosphere("#4a5a69", 0.78);
  scene.add(world.group);

  const resolveHeroIndex = (cfg: LiveryConfig) => {
    if (cfg.presetId && cfg.presetId !== "custom") {
      const idx = data.meta.teams.findIndex((t) => t.no === cfg.presetId);
      if (idx >= 0) return idx;
    }
    return 0;
  };
  let heroIndex = resolveHeroIndex(heroLivery);
  const cars: OR25CarInstance[] = [];
  for (let i = 0; i < data.meta.teams.length; i++) {
    // Lead battle pair (#28 & #63) use full 0%-decimation Blender hero geometry!
    const inst = await createOR25Car("race", {
      highDetailMesh: i <= 1 || i === heroIndex,
      enableCustomDecals: true,
    });
    if (i === heroIndex) {
      inst.applyLivery(heroLivery);
    } else {
      inst.applyTeamPreset(data.meta.teams[i]);
    }
    scene.add(inst.root);
    cars.push(inst);
  }

  // Real-time particle spray wakes behind all 8 cars
  const PARTICLES_PER_CAR = 48;
  const totalParticles = cars.length * PARTICLES_PER_CAR;
  const pPos = new Float32Array(totalParticles * 3);
  const pVel = new Float32Array(totalParticles * 3);
  const pAge = new Float32Array(totalParticles);
  const pLife = new Float32Array(totalParticles);
  for (let i = 0; i < totalParticles; i++) {
    pAge[i] = Math.random();
    pLife[i] = 0.25 + Math.random() * 0.42;
    pPos[i * 3 + 1] = -9999;
  }
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const sprayMat = new THREE.PointsMaterial({
    map: world.sprayTex,
    size: 1.45,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    sizeAttenuation: true,
    color: new THREE.Color("#dbe7f2"),
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;
  scene.add(sprayPoints);
  world.registerReflectExcluded(sprayPoints);

  // Camera-following rain streaks
  const rainCount = 480;
  const rainOffsets = new Float32Array(rainCount * 3);
  const rainVerts = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    rainOffsets[i * 3] = (Math.random() - 0.5) * 32;
    rainOffsets[i * 3 + 1] = (Math.random() - 0.3) * 18;
    rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 32;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainVerts, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: "#d4e4f2",
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  scene.add(rainMesh);
  world.registerReflectExcluded(rainMesh);

  let playing = true;
  let currentTime = 0;
  let playbackRate = 1.0;
  let focusedCar = initialFocusCar;
  let camMode: RaceCamMode = initialCamMode;
  const wheelSpins = new Float32Array(cars.length);
  let lastHudEmit = 0;
  const prevFocusedPos = new THREE.Vector3();
  const lastActiveCamPos = new THREE.Vector3();
  let hasLastActiveCam = false;
  let heliInitialized = false;

  const _carPos = new THREE.Vector3();
  const _carQuat = new THREE.Quaternion();
  const _filmQuat = new THREE.Quaternion();
  const _fwd = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _desiredCam = new THREE.Vector3();
  const _desiredLook = new THREE.Vector3();
  const _rivalPos = new THREE.Vector3();
  const _midPos = new THREE.Vector3();

  const onResize = () => {
    if (!container.clientWidth || !container.clientHeight) return;
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
    postfx.resize(container.clientWidth, container.clientHeight);
  };
  window.addEventListener("resize", onResize);

  let rafId = 0;
  let lastTs = performance.now();
  let disposed = false;

  const tick = (now: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;

    if (playing) {
      const Ldur = data.meta.duration;
      currentTime += dt * playbackRate;
      if (currentTime > Ldur) {
        currentTime = currentTime % Ldur;
      }
      const audioT = getAudioTime?.();
      if (audioT !== null && audioT !== undefined && Number.isFinite(audioT)) {
        const wrappedAudio = ((audioT % Ldur) + Ldur) % Ldur;
        let drift = wrappedAudio - currentTime;
        if (drift > Ldur * 0.5) drift -= Ldur;
        if (drift < -Ldur * 0.5) drift += Ldur;
        if (Math.abs(drift) > 0.25) {
          currentTime = wrappedAudio;
        } else if (Math.abs(drift) > 0.03) {
          currentTime = ((currentTime + drift * Math.min(1, dt * 6)) % Ldur + Ldur) % Ldur;
        }
      }
    }

    const frame = Math.min(data.meta.totalFrames, Math.max(1, Math.round(1 + currentTime * data.meta.fps)));
    const liveCars = sampleAllCars(data, currentTime);
    const activeShot = findActiveShot(data.meta.shots, frame);

    const simDt = playing ? dt * playbackRate : dt * 0.25;
    for (let i = 0; i < cars.length; i++) {
      const tel = liveCars[i];
      const car = cars[i];
      car.root.position.set(tel.px, tel.py, tel.pz);
      car.root.quaternion.set(tel.qx, tel.qy, tel.qz, tel.qw);

      wheelSpins[i] += (tel.speedMs * simDt) / 0.358;
      car.setWheelMotion(wheelSpins[i], tel.steer, tel.speedMs);

      const pulse = 0.55 + 0.45 * Math.sin(now * 0.025 + i);
      const brakeBoost = tel.longG < -1.0 ? 2.4 : 1.0;
      car.setRainLightIntensity((4.2 + 3.0 * pulse) * brakeBoost);
      car.setBrakeHeat(tel.longG < -0.9 ? Math.min(1, (-tel.longG - 0.8) * 0.55) : 0);

      _carPos.set(tel.px, tel.py, tel.pz);
      car.setSprayDynamics(tel.speedMs, now * 0.001, 1.0, camera.position.distanceToSquared(_carPos));
      _carQuat.set(tel.qx, tel.qy, tel.qz, tel.qw);
      _fwd.set(1, 0, 0).applyQuaternion(_carQuat);
      _up.set(0, 1, 0).applyQuaternion(_carQuat);
      _right.set(0, 0, 1).applyQuaternion(_carQuat);

      for (let p = 0; p < PARTICLES_PER_CAR; p++) {
        const idx = i * PARTICLES_PER_CAR + p;
        pAge[idx] += dt * (playing ? playbackRate : 0.3);
        if (pAge[idx] >= pLife[idx]) {
          pAge[idx] = 0;
          pLife[idx] = 0.22 + Math.random() * 0.38;
          const emitter = p % 3;
          const latOff = emitter === 0 ? -0.78 : emitter === 1 ? 0.78 : (Math.random() - 0.5) * 0.65;
          const backOff = emitter === 2 ? -2.35 : -1.95;
          pPos[idx * 3 + 0] = _carPos.x + _fwd.x * backOff + _right.x * latOff + _up.x * 0.38;
          pPos[idx * 3 + 1] = _carPos.y + _fwd.y * backOff + _right.y * latOff + _up.y * 0.38;
          pPos[idx * 3 + 2] = _carPos.z + _fwd.z * backOff + _right.z * latOff + _up.z * 0.38;

          const wakeSpeed = tel.speedMs * (0.28 + Math.random() * 0.16);
          pVel[idx * 3 + 0] = _fwd.x * wakeSpeed + (Math.random() - 0.5) * 2.2;
          pVel[idx * 3 + 1] = 1.6 + Math.random() * 2.6;
          pVel[idx * 3 + 2] = _fwd.z * wakeSpeed + (Math.random() - 0.5) * 2.2;
        } else {
          pPos[idx * 3 + 0] += pVel[idx * 3 + 0] * dt;
          pPos[idx * 3 + 1] += pVel[idx * 3 + 1] * dt;
          pPos[idx * 3 + 2] += pVel[idx * 3 + 2] * dt;
          pVel[idx * 3 + 1] *= 0.96;
        }
      }
    }
    (sprayGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    let subjectIdx = focusedCar;
    if (camMode === "director" && activeShot) {
      const found = data.meta.teams.findIndex((t) => t.no === activeShot.carNo);
      if (found >= 0) subjectIdx = found;
    }

    const sub = liveCars[subjectIdx];
    _carPos.set(sub.px, sub.py, sub.pz);
    _carQuat.set(sub.qx, sub.qy, sub.qz, sub.qw);
    _fwd.set(1, 0, 0).applyQuaternion(_carQuat);
    _up.set(0, 1, 0).applyQuaternion(_carQuat);
    _right.set(0, 0, 1).applyQuaternion(_carQuat);

    if (camMode === "heli") {
      controls.enabled = true;
      if (!heliInitialized) {
        controls.target.copy(_carPos);
        const distFromLast = hasLastActiveCam ? lastActiveCamPos.distanceTo(_carPos) : -1;
        if (hasLastActiveCam && distFromLast >= 3 && distFromLast <= 160) {
          camera.position.copy(lastActiveCamPos);
        } else {
          camera.position.copy(_carPos).add(new THREE.Vector3(-24, 18, 26));
        }
        heliInitialized = true;
      } else {
        const delta = _carPos.clone().sub(prevFocusedPos);
        if (delta.length() < 60) {
          camera.position.add(delta);
          controls.target.add(delta);
        } else {
          controls.target.copy(_carPos);
          camera.position.copy(_carPos).add(new THREE.Vector3(-24, 18, 26));
        }
      }
      camera.fov = THREE.MathUtils.lerp(camera.fov, 46, 0.1);
      camera.updateProjectionMatrix();
      controls.update();
    } else {
      controls.enabled = false;
      heliInitialized = false;

      const filmSample =
        camMode === "director" && data.cameras
          ? sampleFilmCamera(data, currentTime, _desiredCam, _filmQuat)
          : null;

      if (filmSample) {
        camera.position.copy(_desiredCam);
        camera.quaternion.copy(_filmQuat);
        camera.fov = filmSample.fov;
        camera.updateProjectionMatrix();
      } else {
        let effectiveMode: "onboard" | "chase" | "battle" | "front_dolly" | "high_air" = "chase";
        if (camMode === "onboard") effectiveMode = "onboard";
        else if (camMode === "battle") effectiveMode = "battle";
        else if (camMode === "chase") effectiveMode = "chase";
        else if (camMode === "director" && activeShot) {
          const mod = activeShot.id % 5;
          if (activeShot.id === 3 || activeShot.id === 6 || activeShot.id === 15 || activeShot.id === 21) {
            effectiveMode = "onboard";
          } else if (activeShot.id === 1 || activeShot.id === 11 || activeShot.id === 16 || activeShot.id === 20) {
            effectiveMode = "high_air";
          } else if (activeShot.id === 5 || activeShot.id === 7 || activeShot.id === 19 || activeShot.id === 22) {
            effectiveMode = "battle";
          } else if (mod === 4 || activeShot.id === 17) {
            effectiveMode = "front_dolly";
          } else {
            effectiveMode = "chase";
          }
        }

        if (effectiveMode === "onboard") {
          _desiredCam
            .copy(_carPos)
            .addScaledVector(_fwd, -0.34)
            .addScaledVector(_up, 1.15)
            .addScaledVector(_right, 0.04);
          _desiredLook.copy(_carPos).addScaledVector(_fwd, 22).addScaledVector(_up, 0.45);
          camera.position.copy(_desiredCam);
          camera.up.copy(_up);
          camera.lookAt(_desiredLook);
          camera.fov = THREE.MathUtils.lerp(camera.fov, 64, 0.14);
          camera.updateProjectionMatrix();
        } else if (effectiveMode === "front_dolly") {
          _desiredCam
            .copy(_carPos)
            .addScaledVector(_fwd, 5.8)
            .addScaledVector(_right, 2.2)
            .addScaledVector(_up, 0.92);
          _desiredLook.copy(_carPos).addScaledVector(_up, 0.55);
          camera.up.set(0, 1, 0);
          camera.position.lerp(_desiredCam, Math.min(1, dt * 8 + 0.18));
          camera.lookAt(_desiredLook);
          camera.fov = THREE.MathUtils.lerp(camera.fov, 38, 0.12);
          camera.updateProjectionMatrix();
        } else if (effectiveMode === "battle") {
          const rivalIdx = subjectIdx === 0 ? 1 : subjectIdx === 1 ? 0 : Math.max(0, subjectIdx - 1);
          const rival = liveCars[rivalIdx];
          _rivalPos.set(rival.px, rival.py, rival.pz);
          _midPos.lerpVectors(_carPos, _rivalPos, 0.5);
          const sep = Math.min(28, _carPos.distanceTo(_rivalPos));
          _desiredCam
            .copy(_midPos)
            .addScaledVector(_fwd, 11.5 + sep * 0.28)
            .addScaledVector(_right, 4.2)
            .addScaledVector(_up, 3.8 + sep * 0.15);
          _desiredLook.copy(_midPos).addScaledVector(_up, 0.55);
          camera.up.set(0, 1, 0);
          camera.position.lerp(_desiredCam, Math.min(1, dt * 7 + 0.12));
          camera.lookAt(_desiredLook);
          camera.fov = THREE.MathUtils.lerp(camera.fov, 40, 0.12);
          camera.updateProjectionMatrix();
        } else if (effectiveMode === "high_air") {
          _desiredCam
            .copy(_carPos)
            .addScaledVector(_fwd, -16)
            .addScaledVector(_right, -18)
            .addScaledVector(_up, 19);
          _desiredLook.copy(_carPos).addScaledVector(_fwd, 6);
          camera.up.set(0, 1, 0);
          camera.position.lerp(_desiredCam, Math.min(1, dt * 5 + 0.08));
          camera.lookAt(_desiredLook);
          camera.fov = THREE.MathUtils.lerp(camera.fov, 42, 0.12);
          camera.updateProjectionMatrix();
        } else {
          _desiredCam
            .copy(_carPos)
            .addScaledVector(_fwd, -7.2)
            .addScaledVector(_right, 1.35)
            .addScaledVector(_up, 2.05);
          _desiredLook.copy(_carPos).addScaledVector(_fwd, 8.5).addScaledVector(_up, 0.65);
          camera.up.set(0, 1, 0);
          camera.position.lerp(_desiredCam, Math.min(1, dt * 9 + 0.14));
          camera.lookAt(_desiredLook);
          const targetFov = 48 + Math.max(0, (sub.speedKmh - 120) / 180) * 10;
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 0.1);
          camera.updateProjectionMatrix();
        }
      }
      lastActiveCamPos.copy(camera.position);
      hasLastActiveCam = true;
    }

    prevFocusedPos.copy(_carPos);

    const rArr = (rainGeo.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
    const fallSpeed = 24 * dt;
    for (let i = 0; i < rainCount; i++) {
      rainOffsets[i * 3 + 1] -= fallSpeed;
      if (rainOffsets[i * 3 + 1] < -6) rainOffsets[i * 3 + 1] += 18;
      const rx = camera.position.x + rainOffsets[i * 3];
      const ry = camera.position.y + rainOffsets[i * 3 + 1];
      const rz = camera.position.z + rainOffsets[i * 3 + 2];
      rArr[i * 6 + 0] = rx;
      rArr[i * 6 + 1] = ry;
      rArr[i * 6 + 2] = rz;
      rArr[i * 6 + 3] = rx - 0.06;
      rArr[i * 6 + 4] = ry - 0.55;
      rArr[i * 6 + 5] = rz + 0.04;
    }
    (rainGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

    // Keep tight 2048x2048 directional shadow frustum locked onto the active hero car!
    dir.position.set(_carPos.x + 48, _carPos.y + 82, _carPos.z + 36);
    dir.target.position.copy(_carPos);
    dir.target.updateMatrixWorld();

    world.updateTime(now * 0.001, 1.0, camera.position);
    postfx.setDynamics(now * 0.001, Math.max(0, (sub.speedKmh - 190) / 120), 0);
    postfx.render();

    if (now - lastHudEmit >= 50) {
      lastHudEmit = now;
      onHudUpdate({
        time: currentTime,
        frame,
        activeShot,
        focusedCar: liveCars[focusedCar],
        standings: computeStandings(liveCars, data.meta.length),
        allCars: liveCars,
      });
    }
  };

  // Pre-compile shaders (including rooster-tail & wet pit reflector) while loading veil is still shown
  if (cars[0]) {
    const startCars = sampleAllCars(data, 0);
    const s0 = startCars[0];
    cars[0].root.position.set(s0.px, s0.py, s0.pz);
    cars[0].root.quaternion.set(s0.qx, s0.qy, s0.qz, s0.qw);
    camera.position.set(s0.px - 10, s0.py + 3.2, s0.pz + 6);
    camera.lookAt(s0.px, s0.py + 0.6, s0.pz);
    camera.updateMatrixWorld();
    cars[0].prewarmVisuals(true);
    world.updateTime(0, 1.0, camera.position);
    renderer.compile(scene, camera);
    postfx.render();
    cars[0].prewarmVisuals(false);
  }

  onReady?.();
  rafId = requestAnimationFrame(tick);

  return {
    setPlaying: (p) => {
      playing = p;
    },
    setTime: (t) => {
      currentTime = Math.max(0, Math.min(data.meta.duration, t));
    },
    getTime: () => currentTime,
    setPlaybackRate: (r) => {
      playbackRate = r;
    },
    setFocusedCar: (idx) => {
      focusedCar = Math.max(0, Math.min(cars.length - 1, idx));
      heliInitialized = false;
    },
    setCameraMode: (m) => {
      camMode = m;
      heliInitialized = false;
    },
    updateHeroLivery: (cfg) => {
      const nextHero = resolveHeroIndex(cfg);
      if (nextHero !== heroIndex && cars[heroIndex]) {
        cars[heroIndex].applyTeamPreset(data.meta.teams[heroIndex]);
      }
      heroIndex = nextHero;
      if (cars[heroIndex]) cars[heroIndex].applyLivery(cfg);
    },
    capturePng: () => {
      postfx.render();
      return renderer.domElement.toDataURL("image/png");
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      for (const c of cars) c.dispose();
      world.dispose();
      postfx.dispose();
      envRT?.dispose();
      pmrem.dispose();
      sprayGeo.dispose();
      sprayMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
