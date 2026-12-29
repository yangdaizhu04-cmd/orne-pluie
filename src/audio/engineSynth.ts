/**
 * Real 8-stem sampled motorsport audio engine (ported from production/mix.py operators):
 * - Instant oscillator fallback while real seamless WAV/MP3 loops decode asynchronously
 * - Smooth crossfade into gapless 24kHz WAV engine layers (acc / drop / sustained)
 * - Real rain, wet tyre spray, kerb rumble, grandstand crowd ambience
 * - One-shot paddle-shift click, downshift exhaust bark, Doppler rival passby, impact thud & FIA start beeps
 */
export class EngineAudioSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  // Fallback oscillator engine (plays immediately before sample pack finishes decoding)
  private oscMasterGain: GainNode | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscHarm: OscillatorNode | null = null;
  private oscTurbo: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private turboGain: GainNode | null = null;
  private sprayGain: GainNode | null = null;
  private sprayFilter: BiquadFilterNode | null = null;
  private rumbleOsc: OscillatorNode | null = null;
  private rumbleGain: GainNode | null = null;
  private scrapeFilter: BiquadFilterNode | null = null;
  private scrapeGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  // Sampled motorsport audio pack
  private samplesLoading = false;
  private samplesReady = false;
  private sampleEngineMasterGain: GainNode | null = null;
  private sampleEngineFilter: BiquadFilterNode | null = null;
  private accSrc: AudioBufferSourceNode | null = null;
  private dropSrc: AudioBufferSourceNode | null = null;
  private susSrc: AudioBufferSourceNode | null = null;
  private accGain: GainNode | null = null;
  private dropGain: GainNode | null = null;
  private susGain: GainNode | null = null;
  private rainLoopGain: GainNode | null = null;
  private sprayLoopGain: GainNode | null = null;
  private kerbLoopGain: GainNode | null = null;
  private crowdLoopGain: GainNode | null = null;
  private bufBark: AudioBuffer | null = null;
  private bufClick: AudioBuffer | null = null;
  private bufPassby: AudioBuffer | null = null;

  private enabled = false;
  private mutedByPause = false;
  private disposed = false;
  private lastGear = 1;
  private lastPassbyMs = 0;
  private lastRadioMs = 0;

  private ensureInit() {
    if (this.ctx || this.disposed) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    // Fallback oscillator bus
    const oscMasterGain = ctx.createGain();
    oscMasterGain.gain.value = 1.0;
    oscMasterGain.connect(master);
    this.oscMasterGain = oscMasterGain;

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 3.4;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.22;
    engineFilter.connect(engineGain);
    engineGain.connect(oscMasterGain);

    const oscMain = ctx.createOscillator();
    oscMain.type = "sawtooth";
    oscMain.frequency.value = 95;
    oscMain.connect(engineFilter);

    const oscSub = ctx.createOscillator();
    oscSub.type = "triangle";
    oscSub.frequency.value = 47.5;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;
    oscSub.connect(subGain);
    subGain.connect(engineFilter);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = "sawtooth";
    oscHarm.frequency.value = 190;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.30;
    oscHarm.connect(harmGain);
    harmGain.connect(engineFilter);

    // Hybrid ERS / Turbo whine (kept active even after samples load!)
    const oscTurbo = ctx.createOscillator();
    oscTurbo.type = "sine";
    oscTurbo.frequency.value = 1200;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0.0;
    oscTurbo.connect(turboGain);
    turboGain.connect(master);

    // Kerb fallback low-frequency rumble voice
    const rumbleOsc = ctx.createOscillator();
    rumbleOsc.type = "triangle";
    rumbleOsc.frequency.value = 34;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0;
    rumbleOsc.connect(rumbleGain);
    rumbleGain.connect(oscMasterGain);

    // Fallback noise buffer for rain spray + downshift pops
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.18) * 0.5;
    }
    this.noiseBuf = noiseBuf;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    const sprayFilter = ctx.createBiquadFilter();
    sprayFilter.type = "bandpass";
    sprayFilter.frequency.value = 1100;
    sprayFilter.Q.value = 0.7;

    const sprayGain = ctx.createGain();
    sprayGain.gain.value = 0.07;
    noiseSrc.connect(sprayFilter);
    sprayFilter.connect(sprayGain);
    sprayGain.connect(oscMasterGain);

    // Continuous metallic / carbon-fiber barrier scrape channel (always routed to master)
    const scrapeSrc = ctx.createBufferSource();
    scrapeSrc.buffer = noiseBuf;
    scrapeSrc.loop = true;
    const scrapeFilter = ctx.createBiquadFilter();
    scrapeFilter.type = "bandpass";
    scrapeFilter.frequency.value = 1450;
    scrapeFilter.Q.value = 2.6;
    const scrapeGain = ctx.createGain();
    scrapeGain.gain.value = 0.0;
    scrapeSrc.connect(scrapeFilter);
    scrapeFilter.connect(scrapeGain);
    scrapeGain.connect(master);

    oscMain.start();
    oscSub.start();
    oscHarm.start();
    oscTurbo.start();
    rumbleOsc.start();
    noiseSrc.start();
    scrapeSrc.start();

    this.oscMain = oscMain;
    this.oscSub = oscSub;
    this.oscHarm = oscHarm;
    this.oscTurbo = oscTurbo;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;
    this.turboGain = turboGain;
    this.sprayFilter = sprayFilter;
    this.sprayGain = sprayGain;
    this.rumbleOsc = rumbleOsc;
    this.rumbleGain = rumbleGain;
    this.scrapeFilter = scrapeFilter;
    this.scrapeGain = scrapeGain;

    this.loadSamplePack();
  }

  private async fetchBuffer(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx || this.disposed) return null;
    try {
      const res = await fetch(url);
      if (!res.ok || this.disposed || !this.ctx) return null;
      const arr = await res.arrayBuffer();
      if (this.disposed || !this.ctx) return null;
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private async loadSamplePack() {
    if (this.samplesLoading || this.samplesReady || !this.ctx || !this.master || this.disposed) return;
    this.samplesLoading = true;

    const [acc, drop, sus, rain, spray, kerb, crowd, bark, click, passby] = await Promise.all([
      this.fetchBuffer("/audio/sfx/engine_acc.wav"),
      this.fetchBuffer("/audio/sfx/engine_drop.wav"),
      this.fetchBuffer("/audio/sfx/engine_sustained.wav"),
      this.fetchBuffer("/audio/sfx/rain_loop.mp3"),
      this.fetchBuffer("/audio/sfx/spray_loop.mp3"),
      this.fetchBuffer("/audio/sfx/kerb_loop.mp3"),
      this.fetchBuffer("/audio/sfx/crowd_loop.mp3"),
      this.fetchBuffer("/audio/sfx/shift_bark.mp3"),
      this.fetchBuffer("/audio/sfx/shift_click.mp3"),
      this.fetchBuffer("/audio/sfx/passby.mp3"),
    ]);

    if (this.disposed || !this.ctx || !this.master || this.ctx.state === "closed") return;
    if (!acc || !drop || !sus) {
      this.samplesLoading = false;
      return;
    }

    const ctx = this.ctx;
    const master = this.master;

    const sampleEngineMasterGain = ctx.createGain();
    sampleEngineMasterGain.gain.value = 0.0;
    const sampleEngineFilter = ctx.createBiquadFilter();
    sampleEngineFilter.type = "lowpass";
    sampleEngineFilter.frequency.value = 2600;
    sampleEngineFilter.Q.value = 0.9;
    sampleEngineFilter.connect(sampleEngineMasterGain);
    sampleEngineMasterGain.connect(master);

    const startLoop = (buf: AudioBuffer, target: AudioNode, initGain: number, skipMp3Padding: boolean) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      if (skipMp3Padding && buf.duration > 0.35) {
        src.loopStart = 0.06;
        src.loopEnd = Math.max(0.2, buf.duration - 0.08);
      }
      const g = ctx.createGain();
      g.gain.value = initGain;
      src.connect(g);
      g.connect(target);
      src.start();
      return { src, gain: g };
    };

    const accLoop = startLoop(acc, sampleEngineFilter, 0.35, false);
    const dropLoop = startLoop(drop, sampleEngineFilter, 0.35, false);
    const susLoop = startLoop(sus, sampleEngineFilter, 0.25, false);

    this.sampleEngineMasterGain = sampleEngineMasterGain;
    this.sampleEngineFilter = sampleEngineFilter;
    this.accSrc = accLoop.src;
    this.dropSrc = dropLoop.src;
    this.susSrc = susLoop.src;
    this.accGain = accLoop.gain;
    this.dropGain = dropLoop.gain;
    this.susGain = susLoop.gain;

    if (rain) this.rainLoopGain = startLoop(rain, master, 0.06, true).gain;
    if (spray) this.sprayLoopGain = startLoop(spray, master, 0.0, true).gain;
    if (kerb) this.kerbLoopGain = startLoop(kerb, master, 0.0, true).gain;
    if (crowd) this.crowdLoopGain = startLoop(crowd, master, 0.0, true).gain;

    this.bufBark = bark;
    this.bufClick = click;
    this.bufPassby = passby;
    this.samplesReady = true;

    // Smooth crossfade from oscillator synth to authentic motorsport sample pack
    const t = ctx.currentTime;
    this.oscMasterGain?.gain.setTargetAtTime(0.0, t, 0.09);
    sampleEngineMasterGain.gain.setTargetAtTime(0.68, t, 0.09);
  }

  private playOneShot(buf: AudioBuffer | null, gainVal: number, rate = 1.0) {
    if (!buf || !this.ctx || !this.master || this.disposed || this.ctx.state === "closed") return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainVal, t);
    src.connect(g);
    g.connect(this.master);
    src.start(t);
  }

  private refreshMasterGain() {
    if (!this.master || !this.ctx || this.disposed) return;
    const active = this.enabled && !this.mutedByPause;
    this.master.gain.setTargetAtTime(active ? 0.38 : 0, this.ctx.currentTime, 0.06);
  }

  public setEnabled(on: boolean) {
    this.enabled = on;
    if (on) {
      this.ensureInit();
      if (this.ctx?.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }
    this.refreshMasterGain();
  }

  public setPaused(paused: boolean) {
    this.mutedByPause = paused;
    this.refreshMasterGain();
  }

  /** Play authentic F1 starting light beep (low tone for 1..5 red lights, high sharp tone for GO). */
  public playStartBeep(isGo: boolean) {
    if (!this.enabled || this.mutedByPause) return;
    this.ensureInit();
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isGo ? 1046 : 523, t);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(isGo ? 0.42 : 0.28, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + (isGo ? 0.45 : 0.16));
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + (isGo ? 0.48 : 0.18));
  }

  /** Crisp downshift exhaust crackle / real bark sample. */
  public playExhaustPop() {
    if (!this.enabled || this.mutedByPause || !this.ctx || !this.master) return;
    if (this.bufBark) {
      this.playOneShot(this.bufBark, 0.42, 0.94 + Math.random() * 0.16);
      return;
    }
    if (!this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(320 + Math.random() * 220, t);
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(t, Math.random() * 1.2, 0.1);
  }

  /** Doppler passby whoosh when an AI rival sweeps past (rate-limited >= 1.4s). */
  public playPassby(intensity = 0.75) {
    if (!this.enabled || this.mutedByPause || !this.bufPassby) return;
    const now = performance.now();
    if (now - this.lastPassbyMs < 1400) return;
    this.lastPassbyMs = now;
    const clamped = Math.max(0.2, Math.min(1.0, intensity));
    const rate = 0.92 + Math.random() * 0.2;
    this.playOneShot(this.bufPassby, 0.34 * clamped, rate);
  }

  /** Multi-layer procedural F1 crash / barrier impact synth (sub-bass thump + carbon crunch + surface resonance). */
  public playImpactThud(
    intensity = 0.7,
    surface: "car" | "armco" | "techpro" | "concrete" = "car"
  ) {
    if (!this.enabled || this.mutedByPause || !this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const pwr = Math.max(0.15, Math.min(1.0, intensity));

    // Layer 1: Heavy chassis sub-bass weight thump
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = surface === "techpro" ? "sine" : "triangle";
    const startHz = surface === "techpro" ? 96 : surface === "concrete" ? 142 : 124;
    const endHz = surface === "techpro" ? 26 : 30;
    const dur = surface === "techpro" ? 0.24 : 0.19;
    subOsc.frequency.setValueAtTime(startHz + pwr * 28, t);
    subOsc.frequency.exponentialRampToValueAtTime(endHz, t + dur);
    subGain.gain.setValueAtTime(0.001, t);
    subGain.gain.linearRampToValueAtTime(Math.min(0.82, 0.56 * pwr + 0.14), t + 0.007);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.03);
    subOsc.connect(subGain);
    subGain.connect(this.master);
    subOsc.start(t);
    subOsc.stop(t + dur + 0.05);

    // Layer 2: Carbon-fiber bodywork crunch & debris crackle burst
    if (this.noiseBuf) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = surface === "techpro" ? "lowpass" : "bandpass";
      bp.frequency.setValueAtTime(
        surface === "techpro" ? 540 + pwr * 380 : surface === "concrete" ? 1650 + pwr * 600 : 1250 + pwr * 850,
        t
      );
      bp.Q.value = surface === "techpro" ? 0.9 : 1.35;
      const ng = this.ctx.createGain();
      const crunchPeak = (surface === "techpro" ? 0.34 : 0.52) * pwr;
      const crunchDur = 0.11 + pwr * 0.14;
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(crunchPeak, t + 0.006);
      ng.gain.exponentialRampToValueAtTime(0.001, t + crunchDur);
      nSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      nSrc.start(t, Math.random() * 1.1, crunchDur + 0.02);
    }

    // Layer 3: Surface signature (Armco steel clang / car carbon monocoque snap / concrete slap)
    if (surface === "armco" || surface === "car") {
      const ringA = this.ctx.createOscillator();
      const ringB = this.ctx.createOscillator();
      const rg = this.ctx.createGain();
      ringA.type = "triangle";
      ringB.type = "sine";
      const fA = surface === "armco" ? 315 + Math.random() * 35 : 410 + Math.random() * 45;
      const fB = surface === "armco" ? 590 + Math.random() * 55 : 960 + Math.random() * 80;
      ringA.frequency.setValueAtTime(fA, t);
      ringA.frequency.exponentialRampToValueAtTime(fA * 0.72, t + 0.16);
      ringB.frequency.setValueAtTime(fB, t);
      ringB.frequency.exponentialRampToValueAtTime(fB * 0.78, t + 0.13);
      rg.gain.setValueAtTime(0.001, t);
      rg.gain.linearRampToValueAtTime((surface === "armco" ? 0.22 : 0.15) * pwr, t + 0.005);
      rg.gain.exponentialRampToValueAtTime(0.001, t + (surface === "armco" ? 0.21 : 0.12));
      ringA.connect(rg);
      ringB.connect(rg);
      rg.connect(this.master);
      ringA.start(t);
      ringB.start(t);
      ringA.stop(t + 0.23);
      ringB.stop(t + 0.16);
    }
  }

  /** Continuous smooth barrier / wheel-rub grinding audio (zero discrete clicks). */
  public updateScrape(intensity01: number, speedKmh: number, isMetallic = true) {
    if (!this.enabled || this.mutedByPause || !this.ctx || !this.scrapeGain || !this.scrapeFilter || this.disposed) {
      return;
    }
    const t = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, intensity01));
    const speedFrac = Math.max(0, Math.min(1, speedKmh / 240));
    const targetFreq = (isMetallic ? 1350 : 780) + speedFrac * (isMetallic ? 1450 : 700);
    this.scrapeFilter.frequency.setTargetAtTime(targetFreq, t, 0.035);
    this.scrapeFilter.Q.setTargetAtTime(isMetallic ? 2.8 : 1.4, t, 0.05);
    this.scrapeGain.gain.setTargetAtTime(clamped * (0.14 + 0.24 * speedFrac), t, 0.03);
  }

  /** Authentic FIA motorsport VHF pit-wall radio squelch + dual-tone chime (rate-limited). */
  public playRadioSquelch(urgent = false) {
    if (!this.enabled || this.mutedByPause || !this.ctx || !this.master) return;
    const now = performance.now();
    if (now - this.lastRadioMs < 1100) return;
    this.lastRadioMs = now;
    const t = this.ctx.currentTime;

    // Crisp VHF static burst
    if (this.noiseBuf) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(urgent ? 2400 : 1850, t);
      bp.Q.value = 3.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.16, t + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      nSrc.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      nSrc.start(t, Math.random() * 0.8, 0.08);
    }

    // FIA dual-tone pit radio beep
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(urgent ? 1680 : 1380, t + 0.015);
    osc.frequency.setValueAtTime(urgent ? 2120 : 1760, t + 0.065);
    g.gain.setValueAtTime(0.001, t + 0.015);
    g.gain.linearRampToValueAtTime(0.18, t + 0.024);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t + 0.015);
    osc.stop(t + 0.14);
  }

  public update(
    rpm: number,
    throttle: number,
    speedKmh: number,
    gear: number,
    ersActive: boolean,
    surface: "asphalt" | "kerb" | "offtrack",
    rainFactor = 1.0,
    crowdProximity = 0
  ) {
    if (!this.enabled || this.mutedByPause || !this.ctx || this.disposed) return;
    const t = this.ctx.currentTime;
    const speedNorm = Math.min(1, speedKmh / 290);

    // Hybrid ERS / Turbo whine
    if (this.oscTurbo && this.turboGain) {
      const turboFreq = 900 + (rpm / 12500) * 2300 + (ersActive ? 680 : 0);
      this.oscTurbo.frequency.setTargetAtTime(turboFreq, t, 0.045);
      this.turboGain.gain.setTargetAtTime(ersActive ? 0.075 : 0.008 + 0.018 * throttle, t, 0.05);
    }

    if (this.samplesReady && this.accSrc && this.dropSrc && this.susSrc) {
      // Ported directly from production/mix.py variable-rate partial mix!
      const rate = Math.max(0.32, Math.min(1.65, rpm / 10000));
      this.accSrc.playbackRate.setTargetAtTime(rate, t, 0.025);
      this.dropSrc.playbackRate.setTargetAtTime(rate, t, 0.025);
      this.susSrc.playbackRate.setTargetAtTime(rate * 1.004, t, 0.025);

      const load = 0.56 + 0.44 * throttle + (ersActive ? 0.16 : 0);
      this.accGain?.gain.setTargetAtTime((0.24 + 0.62 * throttle) * load, t, 0.035);
      this.dropGain?.gain.setTargetAtTime((0.76 - 0.56 * throttle) * load, t, 0.035);
      this.susGain?.gain.setTargetAtTime((0.24 + 0.16 * throttle) * load, t, 0.035);

      const cutoff = 900 + Math.min(1, rpm / 12200) * 5800 + throttle * 4200 + (ersActive ? 1400 : 0);
      this.sampleEngineFilter?.frequency.setTargetAtTime(cutoff, t, 0.04);

      this.rainLoopGain?.gain.setTargetAtTime(0.05 + 0.16 * rainFactor, t, 0.08);
      this.sprayLoopGain?.gain.setTargetAtTime(speedNorm * speedNorm * 0.34 * Math.max(0.15, rainFactor), t, 0.06);
      const kerbLevel =
        surface === "kerb"
          ? 0.24 + speedNorm * 0.20
          : surface === "offtrack"
            ? 0.18 + speedNorm * 0.18
            : 0.0;
      this.kerbLoopGain?.gain.setTargetAtTime(kerbLevel, t, 0.04);
      this.crowdLoopGain?.gain.setTargetAtTime(Math.max(0, Math.min(1, crowdProximity)) * 0.22, t, 0.12);
    } else if (this.oscMain && this.oscSub && this.oscHarm) {
      // Fallback procedural synth while real samples decode
      const baseFreq = Math.max(48, (rpm / 60) * 2.68);
      this.oscMain.frequency.setTargetAtTime(baseFreq, t, 0.025);
      this.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.025);
      this.oscHarm.frequency.setTargetAtTime(baseFreq * 1.98, t, 0.025);

      const load = 0.35 + 0.65 * throttle + (ersActive ? 0.25 : 0);
      this.engineFilter?.frequency.setTargetAtTime(280 + baseFreq * 2.9 * load, t, 0.035);
      this.engineGain?.gain.setTargetAtTime(0.14 + 0.14 * load, t, 0.035);

      this.sprayFilter?.frequency.setTargetAtTime(600 + speedNorm * 1650, t, 0.05);
      this.sprayGain?.gain.setTargetAtTime((0.035 + speedNorm * speedNorm * 0.24) * rainFactor, t, 0.05);

      const rumbleLevel =
        surface === "kerb"
          ? Math.min(0.28, 0.12 + speedNorm * 0.16)
          : surface === "offtrack"
            ? Math.min(0.22, 0.08 + speedNorm * 0.14)
            : 0;
      this.rumbleOsc?.frequency.setTargetAtTime(surface === "kerb" ? 36 + speedNorm * 28 : 24, t, 0.03);
      this.rumbleGain?.gain.setTargetAtTime(rumbleLevel, t, 0.04);
    }

    // Gearshift transients: real paddle click + torque cut on upshift, exhaust bark on downshift
    if (gear !== this.lastGear) {
      const isDownshift = gear < this.lastGear;
      this.lastGear = gear;
      if (this.samplesReady && this.sampleEngineMasterGain) {
        if (isDownshift) {
          if (speedKmh > 60) {
            this.playOneShot(this.bufBark, 0.44, 0.96 + (rpm / 12000) * 0.16);
          }
        } else {
          this.playOneShot(this.bufClick, 0.34, 0.98 + Math.random() * 0.06);
          this.sampleEngineMasterGain.gain.setValueAtTime(0.26, t);
          this.sampleEngineMasterGain.gain.setTargetAtTime(0.68, t + 0.038, 0.035);
        }
      } else {
        if (this.engineGain) {
          const load = 0.35 + 0.65 * throttle;
          this.engineGain.gain.setValueAtTime(0.06, t);
          this.engineGain.gain.setTargetAtTime(0.18 + 0.1 * load, t + 0.035, 0.04);
        }
        if (isDownshift && speedKmh > 65) {
          this.playExhaustPop();
        }
      }
    }
  }

  public dispose() {
    this.disposed = true;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
