import { windGain } from '../cameras/cameraTuning';

/**
 * Procedural wind placeholder (WebAudio): looped white noise through a
 * lowpass whose gain and cutoff follow the speed curve. No assets — by
 * design (graybox). Created lazily inside a user gesture.
 */
export class WindAudio {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  /** Landing thump branch — parallel to the wind gain so thump ramps never
   *  cancel the wind's scheduled ramps (they used to fight every landing). */
  private thumpGain: GainNode | null = null;

  /** Must be called from a user-gesture path (mode selection). */
  ensureStarted(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext;
    if (!Ctor) return; // no WebAudio: stay silent, everything else keeps working
    try {
      this.ctx = new Ctor();
      const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 250;

      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;

      this.thumpGain = this.ctx.createGain();
      this.thumpGain.gain.value = 0;

      // wind branch:   filter → gain       → destination (speed ramp)
      // thump branch:  filter → thumpGain  → destination (impact envelope)
      this.filter.connect(this.gain).connect(this.ctx.destination);
      this.filter.connect(this.thumpGain).connect(this.ctx.destination);
      source.connect(this.filter);
      source.start();
    } catch {
      this.ctx = null; // audio unavailable: feature degrades to off
    }
  }

  /** Speed in km/h → gain/cutoff via the wind curve. */
  update(enabled: boolean, speedKmh: number): void {
    if (!this.ctx || !this.gain || !this.filter) return;
    const target = enabled ? windGain(speedKmh) : 0;
    const now = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(target, now, 0.15);
    this.filter.frequency.setTargetAtTime(250 + speedKmh * 8, now, 0.2);
  }

  /** Landing thump: short low-frequency bump on its own gain node, scaled by
   *  the impact. The wind gain's ramps are left untouched. */
  thump(enabled: boolean, impactSpeedMs: number): void {
    if (!enabled || !this.ctx || !this.thumpGain) return;
    const now = this.ctx.currentTime;
    const strength = Math.min(0.4, impactSpeedMs * 0.04);
    this.thumpGain.gain.cancelScheduledValues(now);
    this.thumpGain.gain.setValueAtTime(this.thumpGain.gain.value, now);
    this.thumpGain.gain.linearRampToValueAtTime(strength, now + 0.03);
    this.thumpGain.gain.setTargetAtTime(0, now + 0.05, 0.12);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
    this.gain = null;
    this.filter = null;
    this.thumpGain = null;
  }
}
