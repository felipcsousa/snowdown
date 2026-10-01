import { MaterialAudio } from './MaterialAudio';
import type { Preferences } from '../ui/preferences';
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
 *
 * The whole node graph is built at once (`buildGraph`) and held as ONE
 * nullable object — nullability is a single boundary, not two dozen fields.
 */

interface Voice {
  gain: GainNode;
  filter: BiquadFilterNode;
}

/** The complete WebAudio graph (built together, torn down together). */
interface AudioGraph {
  ctx: AudioContext;
  white: AudioBuffer;
  brown: AudioBuffer;
  master: GainNode;
  duck: GainNode;
  fx: GainNode;
  world: GainNode;
  ride: GainNode;
  ui: GainNode;
  carve: Voice;
  iceRing: Voice;
  edgePan: StereoPannerNode;
  scrape: Voice;
  scrapeAm: GainNode;
  scrapeDepth: GainNode;
  chatter: OscillatorNode;
  glide: Voice;
  glideAm: GainNode;
  glideDepth: GainNode;
  powder: Voice;
  grind: Voice;
  windLow: Voice;
  windHigh: Voice;
  gustAm: GainNode;
  gustDepth: GainNode;
  cloth: Voice;
  flutter: OscillatorNode;
  ambience: Voice;
  crowd: Voice;
  liftHum: GainNode;
}

/** Continuous-parameter smoothing (s): board reacts fast, wind breathes. */
const T_BOARD = 0.05;
const T_WIND = 0.18;
const T_WORLD = 0.6;

export class RideAudio {
  private graph: AudioGraph | null = null;
  private materials: MaterialAudio | null = null;
  private volumes = { master: 0.8, effects: 0.85, ambience: 0.65, ui: 0.55 };
  private paused = false;
  private lastCueAt = new Map<string, number>();
  private cueVoices = 0;

  setPreferences(p: Preferences): void {
    this.volumes = p;
    this.applyVolumes();
  }
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.applyVolumes();
  }
  private applyVolumes(): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.master.gain.setTargetAtTime(this.volumes.master, now, 0.04);
    g.fx.gain.setTargetAtTime(this.paused ? 0 : this.volumes.effects, now, 0.05);
    g.ride.gain.setTargetAtTime(this.paused ? 0 : this.volumes.effects, now, 0.08);
    g.world.gain.setTargetAtTime(this.volumes.ambience * (this.paused ? 0.2 : 1), now, 0.1);
    g.ui.gain.setTargetAtTime(this.volumes.ui, now, 0.03);
  }
  suspend(): void {
    if (this.graph) void this.graph.ctx.suspend().catch(() => {});
  }
  cue(
    name: 'focus' | 'confirm' | 'back' | 'pickup' | 'trick' | 'medal' | 'record' | 'start' | 'fail',
  ): void {
    const g = this.graph;
    if (!g || g.ctx.state !== 'running' || this.cueVoices > 12) return;
    const now = g.ctx.currentTime;
    const cooldown = name === 'focus' ? 0.07 : name === 'pickup' ? 0.12 : 0.3;
    if (now - (this.lastCueAt.get(name) ?? -10) < cooldown) return;
    this.lastCueAt.set(name, now);
    const notes: Record<typeof name, number[]> = {
      focus: [520],
      confirm: [440, 660],
      back: [440, 330],
      pickup: [880, 1175],
      trick: [587, 880],
      medal: [440, 554, 660, 880],
      record: [523, 659, 784, 1046],
      start: [330, 440, 660],
      fail: [180, 140],
    };
    const celebratory = name === 'medal' || name === 'record';
    if (celebratory) this.duckFor(g, now, 0.55, 0.4);
    notes[name].forEach((hz, i) => {
      const oscillator = g.ctx.createOscillator();
      const envelope = g.ctx.createGain();
      const at = now + i * (celebratory ? 0.1 : 0.045);
      const duration = name === 'focus' ? 0.055 : celebratory ? 0.45 : 0.16;
      oscillator.type = name === 'fail' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(hz, at);
      oscillator.frequency.exponentialRampToValueAtTime(hz * 0.99, at + duration);
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(name === 'focus' ? 0.035 : 0.12, at + 0.006);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(envelope).connect(g.ui);
      this.cueVoices++;
      oscillator.onended = () => {
        oscillator.disconnect();
        envelope.disconnect();
        this.cueVoices--;
      };
      oscillator.start(at);
      oscillator.stop(at + duration + 0.02);
    });
  }

  private surface: SurfaceMix = { powder: 0, packed: 1, ice: 0 };
  private stepPhase = 0;
  private towerNear = false;
  private creakIn = 4;
  private last: RideAudioMix | null = null;

  /** Must be called from a user-gesture path (mode selection). */
  ensureStarted(): void {
    if (this.graph) {
      if (this.graph.ctx.state !== 'running') void this.graph.ctx.resume().catch(() => {});
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return; // no WebAudio: stay silent, everything else keeps working
    try {
      this.graph = buildGraph(new Ctor());
      this.materials = new MaterialAudio(this.graph.ctx, this.graph.ride, this.graph.fx);
      this.applyVolumes();
      void this.graph.ctx.resume().catch(() => {});
    } catch {
      this.graph = null; // audio unavailable: feature degrades to off
    }
  }

  /**
   * Per frame: ramps every layer toward the mix and runs the rhythmic
   * one-shots (footsteps, chair creak, tower clatter).
   */
  update(enabled: boolean, input: RideAudioInput, dtSec: number, liftTowerDistM = Infinity): void {
    const g = this.graph;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.ride.gain.setTargetAtTime(enabled && !this.paused ? this.volumes.effects : 0, now, 0.1);
    this.materials?.update(input, enabled && !this.paused);
    this.surface = input.surface;
    const m = rideAudioMix(input);
    this.last = m;
    const set = (p: AudioParam, v: number, t: number): void => {
      p.setTargetAtTime(v, now, t);
    };

    set(g.carve.gain.gain, m.carveGain, T_BOARD);
    set(g.carve.filter.frequency, m.carveHz, T_BOARD);
    set(g.carve.filter.Q, m.carveQ, 0.2);
    set(g.edgePan.pan, m.edgePan, 0.08);
    set(g.iceRing.gain.gain, m.iceRingGain, 0.08);
    set(g.iceRing.filter.frequency, m.iceRingHz, 0.1);
    set(g.scrape.gain.gain, m.scrapeGain, T_BOARD);
    set(g.scrape.filter.frequency, m.scrapeHz, 0.1);
    set(g.scrape.filter.Q, m.scrapeQ, 0.2);
    set(g.chatter.frequency, m.chatterHz, 0.1);
    set(g.scrapeAm.gain, 1 - m.chatterDepth * 0.5, 0.1);
    set(g.scrapeDepth.gain, m.chatterDepth * 0.5, 0.1);
    set(g.glide.gain.gain, m.glideGain, 0.08);
    set(g.glide.filter.frequency, m.glideHz, 0.15);
    set(g.glideAm.gain, 1 - m.glideRattle * 0.5, 0.1);
    set(g.glideDepth.gain, m.glideRattle * 0.5, 0.1);
    set(g.powder.gain.gain, m.powderGain, 0.12);
    set(g.grind.gain.gain, m.grindGain, 0.03);
    set(g.grind.filter.frequency, m.grindHz, 0.08);
    set(g.powder.filter.frequency, m.powderHz, 0.15);

    set(g.windLow.gain.gain, m.windLowGain, T_WIND);
    set(g.windLow.filter.frequency, m.windLowHz, T_WIND);
    set(g.windHigh.gain.gain, m.windHighGain, T_WIND);
    set(g.windHigh.filter.frequency, m.windHighHz, T_WIND);
    set(g.windHigh.filter.Q, m.windHighQ, 0.3);
    set(g.gustAm.gain, 1 - m.gustDepth * 0.5, 0.3);
    set(g.gustDepth.gain, m.gustDepth * 0.25, 0.3);
    set(g.cloth.gain.gain, m.clothGain, T_WIND);
    set(g.flutter.frequency, m.clothFlutterHz, T_WIND);

    set(g.ambience.gain.gain, m.ambienceGain, T_WORLD);
    set(g.crowd.gain.gain, m.crowdGain, T_WORLD);
    set(g.liftHum.gain, m.liftHumGain, 0.8);

    if (!enabled) return;
    const dt = Math.min(0.1, Math.max(0, dtSec));
    // Footsteps at the walking cadence.
    if (m.stepRate > 0) {
      this.stepPhase += dt * m.stepRate;
      if (this.stepPhase >= 1) {
        this.stepPhase -= 1;
        this.footstep(g);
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
      if (near && !this.towerNear) this.towerClatter(g);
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
    const g = this.graph;
    if (!enabled || !g) return;
    const s = Math.min(1, Math.max(0, strength01));
    this.materials?.landing(s);
    const now = g.ctx.currentTime;
    const { powder, ice } = this.surface;
    if (sketchy) {
      // Saving it: the edge chatters and scrapes before it bites again.
      this.noiseBurst(
        g,
        now + 0.03,
        0.2,
        520 * (1 - 0.3 * powder + 1.2 * ice),
        0.8,
        0.22,
        'bandpass',
        0.02,
      );
      for (let i = 0; i < 4; i++) {
        this.noiseBurst(g, now + 0.05 + i * 0.06, 0.07, 1600 + i * 180, 3, 0.02, 'bandpass');
      }
    }
    this.thump(g, now, 0.55 * s + 0.1, 110 - 30 * s, 40, 0.1 + 0.25 * s);
    if (s > 0.55) this.thump(g, now + 0.01, 0.35 * s, 55, 32, 0.45);
    // snow compaction: powder soft & low & long, ice bright & short
    const crunchHz = 900 * (1 - 0.55 * powder + 1.4 * ice);
    this.noiseBurst(
      g,
      now,
      (0.28 + 0.2 * s) * (1 - 0.3 * ice),
      crunchHz,
      0.9,
      0.06 + 0.12 * powder + 0.05 * s,
      'bandpass',
    );
    // board slap (little of it in powder), louder on ice
    this.noiseBurst(
      g,
      now + 0.004,
      (0.1 + 0.25 * s) * (1 - 0.8 * powder) * (1 + 0.6 * ice),
      3200,
      0.7,
      0.012,
      'highpass',
    );
    // binding rattle
    for (const [dtMs, gv] of [
      [25, 1],
      [55, 0.6],
      [85, 0.35],
    ] as const) {
      this.noiseBurst(
        g,
        now + dtMs / 1000,
        0.06 * s * gv,
        2800 + Math.random() * 900,
        6,
        0.008,
        'bandpass',
      );
    }
    // jacket whoosh
    this.noiseBurst(g, now + 0.02, 0.07 * s, 420, 1.1, 0.12, 'bandpass', 0.04);
    this.duckFor(g, now, 0.35 + 0.35 * s, 0.12 + 0.25 * s);
  }

  /** Crash: a tumble of body hits, then the rider sliding to a stop. */
  fall(enabled: boolean): void {
    const g = this.graph;
    if (!enabled || !g) return;
    const now = g.ctx.currentTime;
    const soft = this.surface.powder;
    for (const [dt, gv, hz] of [
      [0, 0.75, 95],
      [0.16, 0.45, 80],
      [0.38, 0.3, 70],
    ] as const) {
      this.thump(g, now + dt, gv, hz, 38, 0.14);
      this.noiseBurst(
        g,
        now + dt,
        0.3 * gv,
        700 * (1 - 0.4 * soft),
        0.8,
        0.1 + 0.1 * soft,
        'bandpass',
      );
    }
    // slide out: a decaying scrape
    this.noiseBurst(g, now + 0.1, 0.22, 520 * (1 - 0.3 * soft), 0.7, 0.35, 'bandpass', 0.05);
    this.noiseBurst(g, now + 0.05, 0.1, 380, 1.2, 0.25, 'bandpass', 0.05);
    this.duckFor(g, now, 0.5, 0.5);
  }

  /** Pop: the tail snapping off the snow — a knock, a click, a puff. */
  pop(enabled: boolean): void {
    const g = this.graph;
    if (!enabled || !g) return;
    const now = g.ctx.currentTime;
    this.thump(g, now, 0.28, 190, 90, 0.035);
    this.noiseBurst(g, now, 0.12, 1900, 4, 0.012, 'bandpass');
    this.noiseBurst(
      g,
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
    const g = this.graph;
    if (!enabled || !g || intensity01 <= 0) return;
    const s = Math.min(1, intensity01);
    const now = g.ctx.currentTime;
    this.creak(0.035 * s, now);
    this.noiseBurst(
      g,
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
    const g = this.graph;
    if (!enabled || !g) return;
    const now = g.ctx.currentTime;
    this.thump(g, now, 0.22, 170, 90, 0.04);
    this.noiseBurst(g, now, 0.14, 2400, 2.5, 0.025, 'bandpass');
  }

  /** Needles brushing clothing, followed by a softer branch settling. */
  foliage(enabled: boolean, strength: number): void {
    const g = this.graph;
    if (!enabled || !g) return;
    const now = g.ctx.currentTime;
    const s = Math.max(0, Math.min(1, strength));
    this.noiseBurst(g, now, 0.12 * s, 3400, 0.65, 0.075, 'bandpass', 0.018);
    this.noiseBurst(g, now + 0.055, 0.065 * s, 1600, 0.8, 0.13, 'bandpass', 0.025);
  }

  /** Skate push: a short crunch. */
  crunch(enabled: boolean): void {
    const g = this.graph;
    if (!enabled || !g) return;
    this.noiseBurst(g, g.ctx.currentTime, 0.18, 1800, 0.8, 0.06, 'bandpass');
  }

  /** Chair clunk when the lift picks you up or lets you off. */
  liftClunk(enabled: boolean): void {
    const g = this.graph;
    if (!enabled || !g) return;
    const now = g.ctx.currentTime;
    this.thump(g, now, 0.3, 140, 70, 0.08);
    this.noiseBurst(g, now + 0.005, 0.12, 900, 3, 0.03, 'bandpass');
    this.noiseBurst(g, now + 0.09, 0.08, 1100, 3, 0.025, 'bandpass');
  }

  /**
   * Crowd reaction to a landed trick nearby: a swell of voices (and a
   * whistle for the big ones). `strength01` = trick size × proximity.
   */
  cheer(enabled: boolean, strength01: number): void {
    const g = this.graph;
    if (!enabled || !g || strength01 < 0.05) return;
    const s = Math.min(1, strength01);
    const now = g.ctx.currentTime;
    for (const [hz, q] of [
      [700, 1.1],
      [1300, 1.8],
      [2400, 2.5],
    ] as const) {
      this.noiseBurst(g, now, 0.08 * s, hz, q, 0.6 + 0.6 * s, 'bandpass', 0.25);
    }
    if (s > 0.5) {
      const o = g.ctx.createOscillator();
      const gv = g.ctx.createGain();
      o.frequency.setValueAtTime(1900, now + 0.15);
      o.frequency.linearRampToValueAtTime(2600, now + 0.35);
      o.frequency.linearRampToValueAtTime(2200, now + 0.6);
      gv.gain.setValueAtTime(0, now + 0.15);
      gv.gain.linearRampToValueAtTime(0.025 * s, now + 0.2);
      gv.gain.setTargetAtTime(0, now + 0.5, 0.06);
      o.connect(gv).connect(g.fx);
      o.start(now + 0.15);
      o.stop(now + 1);
    }
  }

  private footstep(g: AudioGraph): void {
    const now = g.ctx.currentTime;
    this.noiseBurst(
      g,
      now,
      0.1 + Math.random() * 0.05,
      700 + Math.random() * 400,
      0.9,
      0.045,
      'bandpass',
      0.008,
    );
    this.noiseBurst(g, now + 0.03, 0.05, 2600, 1.5, 0.02, 'bandpass');
  }

  private towerClatter(g: AudioGraph): void {
    const now = g.ctx.currentTime;
    // the chair grip rolling over the sheave train: a quick rhythmic run
    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.075 + Math.random() * 0.01;
      this.thump(g, t, 0.1, 160, 90, 0.03);
      this.noiseBurst(g, t, 0.05, 1400, 4, 0.015, 'bandpass');
    }
    this.creak(0.05, now + 0.5);
  }

  /** Metal/plastic creak: a narrow, gliding resonance on noise. */
  private creak(gain: number, at = this.graph?.ctx.currentTime ?? 0): void {
    const g = this.graph;
    if (!g) return;
    const src = g.ctx.createBufferSource();
    src.buffer = g.white;
    const f = g.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 14;
    f.frequency.setValueAtTime(700 + Math.random() * 300, at);
    f.frequency.linearRampToValueAtTime(1100 + Math.random() * 400, at + 0.18);
    const gv = g.ctx.createGain();
    gv.gain.setValueAtTime(0, at);
    gv.gain.linearRampToValueAtTime(gain * 4, at + 0.05);
    gv.gain.setTargetAtTime(0, at + 0.12, 0.05);
    src.connect(f).connect(gv).connect(g.fx);
    src.start(at, Math.random() * 2);
    src.stop(at + 0.5);
  }

  /** Sine with a pitch drop: the body of every impact. */
  private thump(
    g: AudioGraph,
    at: number,
    gain: number,
    fromHz: number,
    toHz: number,
    decay: number,
  ): void {
    const osc = g.ctx.createOscillator();
    osc.frequency.setValueAtTime(fromHz, at);
    osc.frequency.exponentialRampToValueAtTime(toHz, at + decay * 1.5 + 0.02);
    const gv = g.ctx.createGain();
    gv.gain.setValueAtTime(0, at);
    gv.gain.linearRampToValueAtTime(gain, at + 0.008);
    gv.gain.setTargetAtTime(0, at + 0.02, decay);
    osc.connect(gv).connect(g.fx);
    osc.start(at);
    osc.stop(at + decay * 7 + 0.05);
  }

  private noiseBurst(
    g: AudioGraph,
    at: number,
    gain: number,
    hz: number,
    q: number,
    decay: number,
    type: BiquadFilterType,
    attack = 0.003,
  ): void {
    if (gain <= 0.0005) return;
    const src = g.ctx.createBufferSource();
    src.buffer = g.white;
    const f = g.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    const gv = g.ctx.createGain();
    gv.gain.setValueAtTime(0, at);
    gv.gain.linearRampToValueAtTime(gain, at + attack);
    gv.gain.setTargetAtTime(0, at + attack, decay);
    src.connect(f).connect(gv).connect(g.fx);
    src.start(at, Math.random() * 2);
    src.stop(at + attack + decay * 7 + 0.02);
  }

  /** Pulls the continuous buses down for a moment (the hit gets the room). */
  private duckFor(g: AudioGraph, at: number, depth: number, sec: number): void {
    const p = g.duck.gain;
    p.cancelScheduledValues(at);
    p.setValueAtTime(p.value, at);
    p.linearRampToValueAtTime(1 - Math.min(0.8, depth), at + 0.015);
    p.setTargetAtTime(1, at + 0.03, sec * 0.5);
  }

  dispose(): void {
    this.materials?.dispose();
    this.materials = null;
    void this.graph?.ctx.close().catch(() => {});
    this.graph = null;
  }
}

/** Looped noise → filter → [am] → gain → out. */
function voice(
  ctx: AudioContext,
  buffer: AudioBuffer,
  type: BiquadFilterType,
  hz: number,
  q: number,
  out: AudioNode,
  am?: GainNode,
): Voice {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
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

/** Builds the whole graph: buffers, buses, every continuous voice. */
function buildGraph(ctx: AudioContext): AudioGraph {
  const len = ctx.sampleRate * 3;
  const white = ctx.createBuffer(1, len, ctx.sampleRate);
  const brown = ctx.createBuffer(1, len, ctx.sampleRate);
  const w = white.getChannelData(0);
  const b = brown.getChannelData(0);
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
  const master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(comp);
  const duck = ctx.createGain();
  const ride = ctx.createGain();
  ride.connect(master);
  const ui = ctx.createGain();
  ui.connect(master);
  duck.connect(ride);
  const fx = ctx.createGain();
  fx.connect(master);
  const world = ctx.createGain();
  world.connect(master);

  // --- board ------------------------------------------------------------
  const edgePan = ctx.createStereoPanner();
  edgePan.connect(duck);
  const carve = voice(ctx, white, 'bandpass', 1200, 1.1, edgePan);
  const iceRing = voice(ctx, white, 'bandpass', 3000, 22, edgePan);

  const chatter = ctx.createOscillator();
  chatter.type = 'triangle';
  chatter.frequency.value = 18;
  chatter.start();
  // scrape: noise → bandpass → AM (chatter) → gain → pan
  const scrapeAm = ctx.createGain();
  const scrapeDepth = ctx.createGain();
  chatter.connect(scrapeDepth).connect(scrapeAm.gain);
  const scrape = voice(ctx, white, 'bandpass', 500, 0.7, edgePan, scrapeAm);
  // glide: brown-ish base run, rattled by the same chatter on rough snow
  const glideAm = ctx.createGain();
  const glideDepth = ctx.createGain();
  chatter.connect(glideDepth).connect(glideAm.gain);
  const glide = voice(ctx, white, 'lowpass', 900, 0.5, duck, glideAm);
  const powder = voice(ctx, brown, 'lowpass', 400, 0.7, duck);
  // grind: the base on the box's slick top — a resonant, chattering hiss
  const grindAm = ctx.createGain();
  grindAm.gain.value = 0.7;
  const grindDepth = ctx.createGain();
  grindDepth.gain.value = 0.3;
  chatter.connect(grindDepth).connect(grindAm.gain);
  const grind = voice(ctx, white, 'bandpass', 1500, 4, duck, grindAm);

  // --- wind -------------------------------------------------------------
  // Gusts: two slow, detuned LFOs → irregular turbulence on both layers.
  const gustAm = ctx.createGain();
  const gustDepth = ctx.createGain();
  for (const hz of [0.23, 0.61]) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = hz;
    lfo.connect(gustDepth);
    lfo.start();
  }
  gustDepth.connect(gustAm.gain);
  gustAm.connect(duck);
  const windLow = voice(ctx, brown, 'lowpass', 250, 0.6, gustAm);
  const windHigh = voice(ctx, white, 'bandpass', 900, 1.6, gustAm);
  // jacket flutter: noise AM'd by a square wave at the flapping rate
  const flutterAm = ctx.createGain();
  flutterAm.gain.value = 0.5;
  const flutterDepth = ctx.createGain();
  flutterDepth.gain.value = 0.5;
  const flutter = ctx.createOscillator();
  flutter.type = 'square';
  flutter.frequency.value = 8;
  flutter.connect(flutterDepth).connect(flutterAm.gain);
  flutter.start();
  const cloth = voice(ctx, white, 'bandpass', 280, 1.3, duck, flutterAm);

  // --- world ------------------------------------------------------------
  const ambience = voice(ctx, brown, 'lowpass', 320, 0.5, world);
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
  const crowd = voice(ctx, white, 'bandpass', 650, 0.9, world, crowdAm);
  const formant2 = ctx.createBiquadFilter();
  formant2.type = 'peaking';
  formant2.frequency.value = 1500;
  formant2.Q.value = 2;
  formant2.gain.value = 8;
  crowd.filter.disconnect();
  crowd.filter.connect(formant2).connect(crowdAm);
  // lift: cable hum — two detuned low sines beating, plus an octave
  const liftHum = ctx.createGain();
  liftHum.gain.value = 0;
  liftHum.connect(world);
  for (const [hz, gv] of [
    [96, 0.5],
    [98.3, 0.5],
    [193, 0.18],
  ] as const) {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    const og = ctx.createGain();
    og.gain.value = gv;
    o.connect(og).connect(liftHum);
    o.start();
  }

  return {
    ctx,
    white,
    brown,
    master,
    duck,
    fx,
    world,
    ride,
    ui,
    carve,
    iceRing,
    edgePan,
    scrape,
    scrapeAm,
    scrapeDepth,
    chatter,
    glide,
    glideAm,
    glideDepth,
    powder,
    grind,
    windLow,
    windHigh,
    gustAm,
    gustDepth,
    cloth,
    flutter,
    ambience,
    crowd,
    liftHum,
  };
}
