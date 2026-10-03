import { boardOnSnow, type RideAudioInput } from './rideAudioMix';

/** Optional material recordings/texture boundary. The shipped assets are authored procedural textures. */
export class MaterialAudio {
  private layers = new Map<string, { source: AudioBufferSourceNode; gain: GainNode }>();
  private landings: AudioBuffer[] = [];
  private disposed = false;
  private variant = 0;
  private activeHits = 0;
  private hits = new Set<AudioBufferSourceNode>();
  private lastHitAt = -1;
  private abort = new AbortController();
  constructor(
    private ctx: AudioContext,
    private ride: AudioNode,
    private fx: AudioNode,
  ) {
    void this.load();
  }
  private async load(): Promise<void> {
    const names = ['packed', 'powder', 'ice', 'landing-0', 'landing-1', 'landing-2'];
    await Promise.allSettled(
      names.map(async (name) => {
        const response = await fetch(`${import.meta.env.BASE_URL}assets/audio/${name}.wav`, {
          signal: this.abort.signal,
        });
        if (!response.ok) throw new Error('Material audio unavailable');
        const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
        if (this.disposed) return;
        if (name.startsWith('landing')) {
          this.landings.push(buffer);
          return;
        }
        const source = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        source.buffer = buffer;
        source.loop = true;
        gain.gain.value = 0;
        source.connect(gain).connect(this.ride);
        source.start(0, Math.random() * buffer.duration);
        this.layers.set(name, { source, gain });
      }),
    );
  }
  update(input: RideAudioInput, enabled: boolean): void {
    // Same gate as the mix's `board` layer (boardOnSnow): the recordings and
    // the procedural layers must agree on when the board speaks.
    const level = enabled && boardOnSnow(input) ? Math.min(1, input.speedMs / 18) : 0;
    for (const [name, layer] of this.layers) {
      const weight = input.surface[name as keyof typeof input.surface] ?? 0;
      layer.gain.gain.setTargetAtTime(
        weight *
          level *
          (0.03 + input.skidRatio * 0.06 + (Math.abs(input.edgeAngleDeg) / 45) * 0.025),
        this.ctx.currentTime,
        0.12,
      );
      layer.source.playbackRate.setTargetAtTime(
        0.72 + Math.min(30, input.speedMs) / 40,
        this.ctx.currentTime,
        0.18,
      );
    }
  }
  landing(strength: number): void {
    if (
      !this.landings.length ||
      this.activeHits >= 3 ||
      this.ctx.currentTime - this.lastHitAt < 0.08
    )
      return;
    this.lastHitAt = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = this.landings[this.variant++ % this.landings.length]!;
    source.playbackRate.value = 0.94 + Math.random() * 0.12;
    gain.gain.value = 0.12 + Math.max(0, Math.min(1, strength)) * 0.25;
    source.connect(gain).connect(this.fx);
    this.activeHits++;
    this.hits.add(source);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      this.activeHits--;
      this.hits.delete(source);
    };
    source.start();
  }
  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    for (const { source, gain } of this.layers.values()) {
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    for (const source of this.hits) source.stop();
    this.layers.clear();
    this.hits.clear();
  }
}
