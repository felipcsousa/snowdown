import {
  rideAudioMix,
  type RideAudioInput,
  type RideAudioMix,
  type SurfaceMix,
} from './rideAudioMix';

/**
 * Procedural ride soundscape (WebAudio, no assets). One AudioContext, layered
 * buses, every continuous layer a noise/oscillator voice whose parameters ramp
 * toward `rideAudioMix` (the pure, unit-tested half) each frame:
 *
 *   board bus  — carve (panned to the loaded rail), ice ring, scrape+chatter,
 *                glide+rattle, powder;
 *   wind bus   — body rumble + helmet whistle (gust-modulated), jacket flutter;
 *   world bus  — mountain bed, crowd babble, lift cable hum;
 *   fx bus     — one-shots layered per event: landing (sub thump + surface
 *                crunch + board slap + binding rattle + cloth), fall, pop,
 *                edge change, skate push, footsteps, lift clatter, cheers.
 *
 * Board and wind sit behind a duck: a heavy landing briefly pulls them down
 * so the hit has room. Everything ends in a gentle compressor.
 */

interface Voice {
  gain: GainNode;
  filter: BiquadFilterNode;
}

/** Continuous-parameter smoothing (s): board reacts fast, wind breathes. */
const T_BOARD = 0.05;
const T_WIND = 0.18;
const T_WORLD = 0.6;

export class RideAudio {
  private ctx: AudioContext | null = null;
  private white: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  private master: GainNode | null = null;
  private duck: GainNode | null = null;
  private fx: GainNode | null = null;

  private carve: Voice | null = null;
  private iceRing: Voice | null = null;
  private edgePan: StereoPannerNode | null = null;
  private scrape: Voice | null = null;
  private scrapeAm: GainNode | null = null;
  private scrapeDepth: GainNode | null = null;
  private chatter: OscillatorNode | null = null;
  private glide: Voice | null = null;
  private glideAm: GainNode | null = null;
  private glideDepth: GainNode | null = null;
  private powder: Voice | null = null;
  private windLow: Voice | null = null;
  private windHigh: Voice | null = null;
  private gustAm: GainNode | null = null;
  private gustDepth: GainNode | null = null;
  private cloth: Voice | null = null;
  private flutter: OscillatorNode | null = null;
  private ambience: Voice | null = null;
  private crowd: Voice | null = null;
  private liftHum: GainNode | null = null;
  private grind: Voice | null = null;

  private surface: SurfaceMix = { powder: 0, packed: 1, ice: 0 };
  private stepPhase = 0;
  private towerNear = false;
  private creakIn = 4;
  private last: RideAudioMix | null = null;

  /** Must be called from a user-gesture path (mode selection). */
  ensureStarted(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return; // no WebAudio: stay silent, everything else keeps working
    try {
      this.build(new Ctor());
    } catch {
      this.ctx = null; // audio unavailable: feature degrades to off
    }
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx;
    const len = ctx.sampleRate * 3;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.white.getChannelData(0);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * w[i]!) / 1.02;
      b[i] = last * 3.5;
    }

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);
    this.duck = ctx.createGain();
    this.duck.connect(this.master);
    this.fx = ctx.createGain();
    this.fx.connect(this.master);
    const world = ctx.createGain();
    world.connect(this.master);

    // --- board ------------------------------------------------------------
    this.edgePan = ctx.createStereoPanner();
    this.edgePan.connect(this.duck);
    this.carve = this.voice('white', 'bandpass', 1200, 1.1, this.edgePan);
    this.iceRing = this.voice('white', 'bandpass', 3000, 22, this.edgePan);

    this.chatter = ctx.createOscillator();
    this.chatter.type = 'triangle';
    this.chatter.frequency.value = 18;
    this.chatter.start();
    // scrape: noise → bandpass → AM (chatter) → gain → pan
    this.scrapeAm = ctx.createGain();
    this.scrapeDepth = ctx.createGain();
    this.chatter.connect(this.scrapeDepth).connect(this.scrapeAm.gain);
    this.scrape = this.voice('white', 'bandpass', 500, 0.7, this.edgePan, this.scrapeAm);
    // glide: brown-ish base run, rattled by the same chatter on rough snow
    this.glideAm = ctx.createGain();
    this.glideDepth = ctx.createGain();
    this.chatter.connect(this.glideDepth).connect(this.glideAm.gain);
    this.glide = this.voice('white', 'lowpass', 900, 0.5, this.duck, this.glideAm);
    this.powder = this.voice('brown', 'lowpass', 400, 0.7, this.duck);
    // grind: the base on the box's slick top — a resonant, chattering hiss
    const grindAm = ctx.createGain();
    grindAm.gain.value = 0.7;
    const grindDepth = ctx.createGain();
    grindDepth.gain.value = 0.3;
    this.chatter.connect(grindDepth).connect(grindAm.gain);
    this.grind = this.voice('white', 'bandpass', 1500, 4, this.duck, grindAm);

    // --- wind -------------------------------------------------------------
    // Gusts: two slow, detuned LFOs → irregular turbulence on both layers.
    this.gustAm = ctx.createGain();
    this.gustDepth = ctx.createGain();
    for (const hz of [0.23, 0.61]) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = hz;
      lfo.connect(this.gustDepth);
      lfo.start();
    }
    this.gustDepth.connect(this.gustAm.gain);
    this.gustAm.connect(this.duck);
    this.windLow = this.voice('brown', 'lowpass', 250, 0.6, this.gustAm);
    this.windHigh = this.voice('white', 'bandpass', 900, 1.6, this.gustAm);
    // jacket flutter: noise AM'd by a square wave at the flapping rate
    const flutterAm = ctx.createGain();
    flutterAm.gain.value = 0.5;
    const flutterDepth = ctx.createGain();
    flutterDepth.gain.value = 0.5;
    this.flutter = ctx.createOscillator();
    this.flutter.type = 'square';
    this.flutter.frequency.value = 8;
    this.flutter.connect(flutterDepth).connect(flutterAm.gain);
    this.flutter.start();
    this.cloth = this.voice('white', 'bandpass', 280, 1.3, this.duck, flutterAm);

    // --- world ------------------------------------------------------------
    this.ambience = this.voice('brown', 'lowpass', 320, 0.5, world);
    // crowd: babble = formant-filtered noise AM'd by a syllable-rate envelope
    const babble = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const env = babble.getChannelData(0);
    let target = 0.5;
    let value = 0.5;
    for (let i = 0; i < env.length; i++) {
      if (i % Math.floor(ctx.sampleRate / 7) === 0) target = 0.2 + Math.random() * 0.8;
      value += (target - value) * 0.0015;
      env[i] = value;
    }
    const babbleSrc = ctx.createBufferSource();
    babbleSrc.buffer = babble;
    babbleSrc.loop = true;
    babbleSrc.start();
    const crowdAm = ctx.createGain();
    crowdAm.gain.value = 0;
    babbleSrc.connect(crowdAm.gain);
    this.crowd = this.voice('white', 'bandpass', 650, 0.9, world, crowdAm);
    const formant2 = ctx.createBiquadFilter();
    formant2.type = 'peaking';
    formant2.frequency.value = 1500;
    formant2.Q.value = 2;
    formant2.gain.value = 8;
    this.crowd.filter.disconnect();
    this.crowd.filter.connect(formant2).connect(crowdAm);
    // lift: cable hum — two detuned low sines beating, plus an octave
    this.liftHum = ctx.createGain();
    this.liftHum.gain.value = 0;
    this.liftHum.connect(world);
    for (const [hz, g] of [
      [96, 0.5],
      [98.3, 0.5],
      [193, 0.18],
    ] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(this.liftHum);
      o.start();
    }
  }

  /** Looped noise → filter → [am] → gain → out. */
  private voice(
    kind: 'white' | 'brown',
    type: BiquadFilterType,
    hz: number,
    q: number,
    out: AudioNode,
    am?: GainNode,
  ): Voice {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = kind === 'white' ? this.white : this.brown;
    src.loop = true;
    src.start(0, Math.random() * 2.5); // decorrelate the loops
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter);
    if (am) filter.connect(am).connect(gain);
    else filter.connect(gain);
    gain.connect(out);
    return { gain, filter };
  }

  /**
   * Per frame: ramps every layer toward the mix and runs the rhythmic
   * one-shots (footsteps, chair creak, tower clatter).
   */
  update(enabled: boolean, input: RideAudioInput, dtSec: number, liftTowerDistM = Infinity): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.carve) return;
    const now = ctx.currentTime;
    this.master.gain.setTargetAtTime(enabled ? 0.9 : 0, now, 0.1);
    this.surface = input.surface;
    const m = rideAudioMix(input);
    this.last = m;
    const set = (p: AudioParam, v: number, t: number): void => {
      p.setTargetAtTime(v, now, t);
    };

    set(this.carve.gain.gain, m.carveGain, T_BOARD);
    set(this.carve.filter.frequency, m.carveHz, T_BOARD);
    set(this.carve.filter.Q, m.carveQ, 0.2);
    set(this.edgePan!.pan, m.edgePan, 0.08);
    set(this.iceRing!.gain.gain, m.iceRingGain, 0.08);
    set(this.iceRing!.filter.frequency, m.iceRingHz, 0.1);
    set(this.scrape!.gain.gain, m.scrapeGain, T_BOARD);
    set(this.scrape!.filter.frequency, m.scrapeHz, 0.1);
    set(this.scrape!.filter.Q, m.scrapeQ, 0.2);
    set(this.chatter!.frequency, m.chatterHz, 0.1);
    set(this.scrapeAm!.gain, 1 - m.chatterDepth * 0.5, 0.1);
    set(this.scrapeDepth!.gain, m.chatterDepth * 0.5, 0.1);
    set(this.glide!.gain.gain, m.glideGain, 0.08);
    set(this.glide!.filter.frequency, m.glideHz, 0.15);
    set(this.glideAm!.gain, 1 - m.glideRattle * 0.5, 0.1);
    set(this.glideDepth!.gain, m.glideRattle * 0.5, 0.1);
    set(this.powder!.gain.gain, m.powderGain, 0.12);
    set(this.grind!.gain.gain, m.grindGain, 0.03);
    set(this.grind!.filter.frequency, m.grindHz, 0.08);
    set(this.powder!.filter.frequency, m.powderHz, 0.15);

    set(this.windLow!.gain.gain, m.windLowGain, T_WIND);
    set(this.windLow!.filter.frequency, m.windLowHz, T_WIND);
    set(this.windHigh!.gain.gain, m.windHighGain, T_WIND);
    set(this.windHigh!.filter.frequency, m.windHighHz, T_WIND);
    set(this.windHigh!.filter.Q, m.windHighQ, 0.3);
    set(this.gustAm!.gain, 1 - m.gustDepth * 0.5, 0.3);
    set(this.gustDepth!.gain, m.gustDepth * 0.25, 0.3);
    set(this.cloth!.gain.gain, m.clothGain, T_WIND);
    set(this.flutter!.frequency, m.clothFlutterHz, T_WIND);

    set(this.ambience!.gain.gain, m.ambienceGain, T_WORLD);
    set(this.crowd!.gain.gain, m.crowdGain, T_WORLD);
    set(this.liftHum!.gain, m.liftHumGain, 0.8);

    if (!enabled) return;
    const dt = Math.min(0.1, Math.max(0, dtSec));
    // Footsteps at the walking cadence.
    if (m.stepRate > 0) {
      this.stepPhase += dt * m.stepRate;
      if (this.stepPhase >= 1) {
        this.stepPhase -= 1;
        this.footstep();
      }
    } else {
      this.stepPhase = 0.6;
    }
    // Chair: the odd creak of the chair swinging, and the clatter of the
    // sheave train as the chair rolls through a tower.
    if (input.onLift) {
      this.creakIn -= dt;
      if (this.creakIn <= 0) {
        this.creakIn = 3 + Math.random() * 5;
        this.creak(0.05);
      }
      const near = liftTowerDistM < 5;
      if (near && !this.towerNear) this.towerClatter();
      this.towerNear = near;
    } else {
      this.towerNear = false;
    }
  }

  /** Latest continuous mix (debug/telemetry). */
  get mix(): Readonly<RideAudioMix> | null {
    return this.last;
  }

  // --- one-shots ------------------------------------------------------------

  /**
   * Landing, layered and scaled by the impact (0..1): a sub thump through the
   * body, the snow compacting (soft whumpf in powder, hard slap on ice), the
   * board slapping flat, the bindings rattling, the jacket. Big ones duck the
   * continuous layers and add a low boom tail.
   */
  landing(enabled: boolean, strength01: number, sketchy = false): void {
    const ctx = this.ctx;
    if (!enabled || !ctx) return;
    const s = Math.min(1, Math.max(0, strength01));
    const now = ctx.currentTime;
    const { powder, ice } = this.surface;
    if (sketchy) {
      // Saving it: the edge chatters and scrapes before it bites again.
      this.noiseBurst(
        now + 0.03,
        0.2,
        520 * (1 - 0.3 * powder + 1.2 * ice),
        0.8,
        0.22,
        'bandpass',
        0.02,
      );
      for (let i = 0; i < 4; i++) {
        this.noiseBurst(now + 0.05 + i * 0.06, 0.07, 1600 + i * 180, 3, 0.02, 'bandpass');
      }
    }
    this.thump(now, 0.55 * s + 0.1, 110 - 30 * s, 40, 0.1 + 0.25 * s);
    if (s > 0.55) this.thump(now + 0.01, 0.35 * s, 55, 32, 0.45);
    // snow compaction: powder soft & low & long, ice bright & short
    const crunchHz = 900 * (1 - 0.55 * powder + 1.4 * ice);
    this.noiseBurst(
      now,
      (0.28 + 0.2 * s) * (1 - 0.3 * ice),
      crunchHz,
      0.9,
      0.06 + 0.12 * powder + 0.05 * s,
      'bandpass',
    );
    // board slap (little of it in powder), louder on ice
    this.noiseBurst(
      now + 0.004,
      (0.1 + 0.25 * s) * (1 - 0.8 * powder) * (1 + 0.6 * ice),
      3200,
      0.7,
      0.012,
      'highpass',
    );
    // binding rattle
    for (const [dtMs, g] of [
      [25, 1],
      [55, 0.6],
      [85, 0.35],
    ] as const) {
      this.noiseBurst(
        now + dtMs / 1000,
        0.06 * s * g,
        2800 + Math.random() * 900,
        6,
        0.008,
        'bandpass',
      );
    }
    // jacket whoosh
    this.noiseBurst(now + 0.02, 0.07 * s, 420, 1.1, 0.12, 'bandpass', 0.04);
    this.duckFor(now, 0.35 + 0.35 * s, 0.12 + 0.25 * s);
  }

  /** Crash: a tumble of body hits, then the rider sliding to a stop. */
  fall(enabled: boolean): void {
    const ctx = this.ctx;
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    const soft = this.surface.powder;
    for (const [dt, g, hz] of [
      [0, 0.75, 95],
      [0.16, 0.45, 80],
      [0.38, 0.3, 70],
    ] as const) {
      this.thump(now + dt, g, hz, 38, 0.14);
      this.noiseBurst(now + dt, 0.3 * g, 700 * (1 - 0.4 * soft), 0.8, 0.1 + 0.1 * soft, 'bandpass');
    }
    // slide out: a decaying scrape
    this.noiseBurst(now + 0.1, 0.22, 520 * (1 - 0.3 * soft), 0.7, 0.35, 'bandpass', 0.05);
    this.noiseBurst(now + 0.05, 0.1, 380, 1.2, 0.25, 'bandpass', 0.05);
    this.duckFor(now, 0.5, 0.5);
  }

  /** Pop: the tail snapping off the snow — a knock, a click, a puff. */
  pop(enabled: boolean): void {
    const ctx = this.ctx;
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    this.thump(now, 0.28, 190, 90, 0.035);
    this.noiseBurst(now, 0.12, 1900, 4, 0.012, 'bandpass');
    this.noiseBurst(
      now + 0.01,
      0.14,
      1200 * (1 - 0.5 * this.surface.powder),
      0.8,
      0.07,
      'bandpass',
    );
  }

  /** Edge-to-edge under load: bindings creak and the new edge bites. */
  edgeChange(enabled: boolean, intensity01: number): void {
    const ctx = this.ctx;
    if (!enabled || !ctx || intensity01 <= 0) return;
    const s = Math.min(1, intensity01);
    const now = ctx.currentTime;
    this.creak(0.035 * s, now);
    this.noiseBurst(
      now + 0.02,
      0.08 * s,
      2200 * (1 - 0.5 * this.surface.powder + 0.5 * this.surface.ice),
      1.2,
      0.05,
      'bandpass',
      0.015,
    );
  }

  /** Onto a jib box: the base smacks the plastic top. */
  jibOn(enabled: boolean): void {
    const ctx = this.ctx;
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    this.thump(now, 0.22, 170, 90, 0.04);
    this.noiseBurst(now, 0.14, 2400, 2.5, 0.025, 'bandpass');
  }

  /** Skate push: a short crunch. */
  crunch(enabled: boolean): void {
    if (!enabled || !this.ctx) return;
    this.noiseBurst(this.ctx.currentTime, 0.18, 1800, 0.8, 0.06, 'bandpass');
  }

  /** Chair clunk when the lift picks you up or lets you off. */
  liftClunk(enabled: boolean): void {
    const ctx = this.ctx;
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    this.thump(now, 0.3, 140, 70, 0.08);
    this.noiseBurst(now + 0.005, 0.12, 900, 3, 0.03, 'bandpass');
    this.noiseBurst(now + 0.09, 0.08, 1100, 3, 0.025, 'bandpass');
  }

  /**
   * Crowd reaction to a landed trick nearby: a swell of voices (and a
   * whistle for the big ones). `strength01` = trick size × proximity.
   */
  cheer(enabled: boolean, strength01: number): void {
    const ctx = this.ctx;
    if (!enabled || !ctx || strength01 < 0.05) return;
    const s = Math.min(1, strength01);
    const now = ctx.currentTime;
    for (const [hz, q] of [
      [700, 1.1],
      [1300, 1.8],
      [2400, 2.5],
    ] as const) {
      this.noiseBurst(now, 0.08 * s, hz, q, 0.6 + 0.6 * s, 'bandpass', 0.25);
    }
    if (s > 0.5) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(1900, now + 0.15);
      o.frequency.linearRampToValueAtTime(2600, now + 0.35);
      o.frequency.linearRampToValueAtTime(2200, now + 0.6);
      g.gain.setValueAtTime(0, now + 0.15);
      g.gain.linearRampToValueAtTime(0.025 * s, now + 0.2);
      g.gain.setTargetAtTime(0, now + 0.5, 0.06);
      o.connect(g).connect(this.fx!);
      o.start(now + 0.15);
      o.stop(now + 1);
    }
  }

  private footstep(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    this.noiseBurst(
      now,
      0.1 + Math.random() * 0.05,
      700 + Math.random() * 400,
      0.9,
      0.045,
      'bandpass',
      0.008,
    );
    this.noiseBurst(now + 0.03, 0.05, 2600, 1.5, 0.02, 'bandpass');
  }

  private towerClatter(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    // the chair grip rolling over the sheave train: a quick rhythmic run
    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.075 + Math.random() * 0.01;
      this.thump(t, 0.1, 160, 90, 0.03);
      this.noiseBurst(t, 0.05, 1400, 4, 0.015, 'bandpass');
    }
    this.creak(0.05, now + 0.5);
  }

  /** Metal/plastic creak: a narrow, gliding resonance on noise. */
  private creak(gain: number, at = this.ctx!.currentTime): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 14;
    f.frequency.setValueAtTime(700 + Math.random() * 300, at);
    f.frequency.linearRampToValueAtTime(1100 + Math.random() * 400, at + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain * 4, at + 0.05);
    g.gain.setTargetAtTime(0, at + 0.12, 0.05);
    src.connect(f).connect(g).connect(this.fx!);
    src.start(at, Math.random() * 2);
    src.stop(at + 0.5);
  }

  /** Sine with a pitch drop: the body of every impact. */
  private thump(at: number, gain: number, fromHz: number, toHz: number, decay: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(fromHz, at);
    osc.frequency.exponentialRampToValueAtTime(toHz, at + decay * 1.5 + 0.02);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.008);
    g.gain.setTargetAtTime(0, at + 0.02, decay);
    osc.connect(g).connect(this.fx!);
    osc.start(at);
    osc.stop(at + decay * 7 + 0.05);
  }

  private noiseBurst(
    at: number,
    gain: number,
    hz: number,
    q: number,
    decay: number,
    type: BiquadFilterType,
    attack = 0.003,
  ): void {
    if (gain <= 0.0005) return;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + attack);
    g.gain.setTargetAtTime(0, at + attack, decay);
    src.connect(f).connect(g).connect(this.fx!);
    src.start(at, Math.random() * 2);
    src.stop(at + attack + decay * 7 + 0.02);
  }

  /** Pulls the continuous buses down for a moment (the hit gets the room). */
  private duckFor(at: number, depth: number, sec: number): void {
    const p = this.duck!.gain;
    p.cancelScheduledValues(at);
    p.setValueAtTime(p.value, at);
    p.linearRampToValueAtTime(1 - Math.min(0.8, depth), at + 0.015);
    p.setTargetAtTime(1, at + 0.03, sec * 0.5);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
