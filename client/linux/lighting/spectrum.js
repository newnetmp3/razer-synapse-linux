'use strict';

// Turns sound into the 256 bars of the Visualizer: from low notes on the left
// to high ones on the right, each 0..1. How Razer's library divides and scales
// them is not documented; this is our reading.
const BARS = 256;
const SIZE = 4096;
const RATE = 48000;
const [LOW, HIGH] = [40, 16000]; // Hz
const [QUIET, LOUD] = [-65, -15]; // dB
const TILT = 3; // dB per octave; music has less energy the higher it gets

// In-place FFT of a real signal whose length is a power of two.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const [c, s] = [Math.cos(step * k), Math.sin(step * k)];
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const [x, y] = [re[j] * c - im[j] * s, re[j] * s + im[j] * c];
        [re[j], im[j]] = [re[i] - x, im[i] - y];
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

const WINDOW = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
const EDGES = Array.from({ length: BARS + 1 }, (_, i) => (LOW * (HIGH / LOW) ** (i / BARS) * SIZE) / RATE);

class Spectrum {
  constructor() {
    this.samples = new Float64Array(SIZE);
    this.bars = new Float64Array(BARS);
    this.decay = this.scale = 5; // both 1..10, as in Synapse
    this.fresh = 0; // samples since the last look
    this.odd = null;
  }

  add(chunk) {
    if (this.odd) chunk = Buffer.concat([this.odd, chunk]);
    this.odd = chunk.length % 2 ? chunk.subarray(-1) : null;
    const n = Math.min(chunk.length >> 1, SIZE);
    const from = ((chunk.length >> 1) - n) * 2;
    this.samples.copyWithin(0, n);
    for (let i = 0; i < n; i++) this.samples[SIZE - n + i] = chunk.readInt16LE(from + i * 2) / 32768;
    this.fresh += n;
  }

  // The bars now, ms after the last look. They rise at once and fall slowly.
  look(ms) {
    let level = null;
    if (this.fresh) {
      const re = this.samples.map((v, i) => v * WINDOW[i]);
      const im = new Float64Array(SIZE);
      fft(re, im);
      const at = (i) => (Math.hypot(re[i], im[i]) * 4) / SIZE; // a full-scale tone gives 1
      const between = (x) => at(Math.floor(x)) * (1 - (x % 1)) + at(Math.floor(x) + 1) * (x % 1);
      level = (b) => {
        const [from, to] = [EDGES[b], EDGES[b + 1]];
        let peak = Math.max(between(from), between((from + to) / 2));
        for (let i = Math.ceil(from); i < to; i++) peak = Math.max(peak, at(i));
        const db = 20 * Math.log10(peak || 1e-9) + TILT * Math.log2((from * RATE) / SIZE / 1000);
        return (Math.min(1.5, Math.max(0, (db - QUIET) / (LOUD - QUIET))) * this.scale) / 5;
      };
    }
    this.fresh = 0;
    const fall = (ms / 1000) * (0.3 + this.decay * 0.35);
    for (let b = 0; b < BARS; b++) this.bars[b] = Math.min(1, Math.max(level ? level(b) : 0, this.bars[b] - fall, 0));
    return Array.from(this.bars, (v) => Math.round(v * 1000) / 1000);
  }
}

module.exports = { Spectrum, BARS, RATE };
