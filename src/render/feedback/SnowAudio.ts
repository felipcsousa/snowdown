/**
 * Procedural board sounds (WebAudio, no assets — same approach as WindAudio):
 *   carve  — edge hiss: band-passed noise whose pitch climbs with edge angle
 *            and speed, loudest on a clean, loaded edge;
 *   scrape — skid/brake rasp: low band-passed noise chopped by a chatter LFO
 *            whose rate rises with speed;
 *   hits   — landing/fall thump (pitch-dropping sine + noise burst) and a
 *            short crunch on each skate push.
 * `snowAudioTargets` is the pure state → mix mapping (unit-tested); the class
 * only schedules smooth ramps toward it.
 */

export interface SnowAudioInput {
  grounded: boolean;
  /** Board sounds are muted while seated on a lift. */
  riding: boolean;
  speedMs: number;
  /** Signed edge angle (deg). */
  edgeAngleDeg: number;
  edgePressure: number;
  /** 0 = carve, 1 = full sideslip. */
  skidRatio: number;
  brake: number;
}

export interface SnowAudioTargets {
  carveGain: number;
  carveHz: number;
  scrapeGain: number;
  scrapeHz: number;
  chatterHz: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (v: number, a: number, b: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function snowAudioTargets(s: Readonly<SnowAudioInput>): SnowAudioTargets {
  const on = s.grounded && s.riding ? 1 : 0;
  const edge = clamp01(Math.abs(s.edgeAngleDeg) / 45);
  const slide = clamp01(Math.max(s.skidRatio, s.brake * 0.9));
  const carveGain =
    on *
    ramp(s.speedMs, 2, 16) *
    (0.18 + 0.82 * edge) *
    (0.6 + 0.4 * clamp01(s.edgePressure)) *
    (1 - slide) *
    0.32;
  const scrapeGain = on * ramp(s.speedMs, 0.8, 9) * slide * 0.42;
  return {
    carveGain,
    carveHz: 900 + 1900 * edge + 40 * Math.min(s.speedMs, 30),
    scrapeGain,
    scrapeHz: 380 + 22 * Math.min(s.speedMs, 25),
    chatterHz: 12 + 1.1 * Math.min(s.speedMs, 25),
  };
}

export class SnowAudio {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private carveGain: GainNode | null = null;
  private carveFilter: BiquadFilterNode | null = null;
  private scrapeGain: GainNode | null = null;
  private scrapeFilter: BiquadFilterNode | null = null;
  private chatter: OscillatorNode | null = null;
  private master: GainNode | null = null;

  /** Must be called from a user-gesture path (mode selection). */
  ensureStarted(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buffer;
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(ctx.destination);

      // carve: noise → bandpass → gain
      const carveSrc = this.loopNoise();
      this.carveFilter = ctx.createBiquadFilter();
      this.carveFilter.type = 'bandpass';
      this.carveFilter.Q.value = 1.1;
      this.carveFilter.frequency.value = 1200;
      this.carveGain = ctx.createGain();
      this.carveGain.gain.value = 0;
      carveSrc.connect(this.carveFilter).connect(this.carveGain).connect(this.master);

      // scrape: noise → lowish bandpass → chatter (AM) → gain
      const scrapeSrc = this.loopNoise();
      this.scrapeFilter = ctx.createBiquadFilter();
      this.scrapeFilter.type = 'bandpass';
      this.scrapeFilter.Q.value = 0.7;
      this.scrapeFilter.frequency.value = 500;
      const am = ctx.createGain();
      am.gain.value = 0.65;
      this.chatter = ctx.createOscillator();
      this.chatter.type = 'triangle';
      this.chatter.frequency.value = 18;
      const depth = ctx.createGain();
      depth.gain.value = 0.35;
      this.chatter.connect(depth).connect(am.gain);
      this.chatter.start();
      this.scrapeGain = ctx.createGain();
      this.scrapeGain.gain.value = 0;
      scrapeSrc
        .connect(this.scrapeFilter)
        .connect(am)
        .connect(this.scrapeGain)
        .connect(this.master);
    } catch {
      this.ctx = null;
    }
  }

  private loopNoise(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    // decorrelate the two loops
    src.start(0, Math.random() * 1.5);
    return src;
  }

  update(enabled: boolean, input: SnowAudioInput): void {
    const ctx = this.ctx;
    if (
      !ctx ||
      !this.carveGain ||
      !this.carveFilter ||
      !this.scrapeGain ||
      !this.scrapeFilter ||
      !this.chatter
    ) {
      return;
    }
    const t = snowAudioTargets(input);
    const now = ctx.currentTime;
    this.carveGain.gain.setTargetAtTime(enabled ? t.carveGain : 0, now, 0.06);
    this.carveFilter.frequency.setTargetAtTime(t.carveHz, now, 0.08);
    this.scrapeGain.gain.setTargetAtTime(enabled ? t.scrapeGain : 0, now, 0.05);
    this.scrapeFilter.frequency.setTargetAtTime(t.scrapeHz, now, 0.1);
    this.chatter.frequency.setTargetAtTime(t.chatterHz, now, 0.1);
  }

  /** Landing / crash: low thump (sine with a pitch drop) + a snow puff. */
  impact(enabled: boolean, strength01: number, crash = false): void {
    const ctx = this.ctx;
    if (!enabled || !ctx || !this.master || !this.noise) return;
    const now = ctx.currentTime;
    const s = Math.min(1, Math.max(0, strength01));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(crash ? 110 : 140, now);
    osc.frequency.exponentialRampToValueAtTime(crash ? 42 : 55, now + 0.18);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, now);
    og.gain.linearRampToValueAtTime(0.5 * s, now + 0.01);
    og.gain.setTargetAtTime(0, now + 0.03, crash ? 0.12 : 0.07);
    osc.connect(og).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.6);
    this.burst(now, crash ? 0.5 * s : 0.3 * s, crash ? 700 : 1100, crash ? 0.35 : 0.12);
  }

  /** Skate push: a short crunch. */
  crunch(enabled: boolean): void {
    if (!enabled || !this.ctx) return;
    this.burst(this.ctx.currentTime, 0.18, 1800, 0.06);
  }

  private burst(at: number, gain: number, hz: number, decay: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = hz;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.setTargetAtTime(0, at + 0.01, decay);
    src.connect(f).connect(g).connect(this.master!);
    src.start(at, Math.random());
    src.stop(at + decay * 6);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
