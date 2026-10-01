"""Build original, deterministic granular snowboard textures (no recordings).
Run: python3 scripts/audio/build_materials.py. Mono PCM16, 24 kHz.
"""
import math
import random
import struct
import wave
from pathlib import Path

RATE = 24000
OUT = Path(__file__).resolve().parents[2] / 'public/assets/audio'
OUT.mkdir(parents=True, exist_ok=True)

def write(name, samples):
    peak = max(abs(v) for v in samples) or 1
    with wave.open(str(OUT / (name + '.wav')), 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(RATE)
        audio.writeframes(b''.join(struct.pack('<h', int(v / peak * 26000)) for v in samples))

for material, cutoff, grain_rate, brightness in [('packed', .3, 95, .35), ('powder', .055, 45, .08), ('ice', .6, 160, .7)]:
    rng = random.Random(material)
    count = RATE * 3
    samples = [0.] * count
    low = 0.
    for i in range(count):
        noise = rng.uniform(-1, 1)
        low += cutoff * (noise - low)
        samples[i] = .12 * low
    for _ in range(grain_rate * 3):
        start = rng.randrange(count)
        duration = rng.randrange(100, 900)
        frequency = rng.uniform(150, 3300) * (brightness + .3)
        amplitude = rng.uniform(.03, .2)
        for j in range(duration):
            envelope = math.sin(math.pi * j / duration) ** 2 * math.exp(-4 * j / duration)
            tone = math.sin(2 * math.pi * frequency * j / RATE)
            samples[(start + j) % count] += envelope * amplitude * (rng.uniform(-1, 1) + brightness * tone)
    # Short equal-power seam, repeated waveform endpoints do not click.
    seam = 240
    for i in range(seam):
        t = i / seam
        blend = samples[count - seam + i] * (1 - t) + samples[i] * t
        samples[i] = blend
    samples = samples[:-seam]
    write(material, samples)

for variant in range(3):
    rng = random.Random(900 + variant)
    duration = .42 + variant * .035
    samples = []
    low = 0.
    for i in range(int(RATE * duration)):
        t = i / RATE
        noise = rng.uniform(-1, 1)
        low += .22 * (noise - low)
        slap = noise * math.exp(-t * 65) * .15
        snow = low * math.exp(-t * 14) * .6
        board = sum(math.sin(2 * math.pi * hz * t) * math.exp(-t * decay) * gain for hz, decay, gain in [(147 + variant * 11, 19, .22), (380 + variant * 19, 28, .08), (930, 55, .025)])
        samples.append((slap + snow + board) * min(1, t * 2000))
    write('landing-' + str(variant), samples)
