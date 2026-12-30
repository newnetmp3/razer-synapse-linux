'use strict';

// How loud the computer's sound output is, for the Audio Meter effect. It
// listens to the output only, never to a microphone, keeps nothing but the
// current level, and runs only while watched.
const { spawn } = require('child_process');

const ARGS = ['--device=@DEFAULT_MONITOR@', '--format=s16le', '--rate=8000', '--channels=1', '--latency-msec=30', '--raw'];

// 0..1 from quiet (-50 dB) to full scale.
function loudness(chunk) {
  const n = chunk.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += (chunk.readInt16LE(i * 2) / 32768) ** 2;
  const db = 10 * Math.log10(sum / n || 1e-10);
  return Math.min(1, Math.max(0, 1 + db / 50));
}

let level = 0;
let child = null;

function watch() {
  if (child) return;
  child = spawn('parec', ARGS, { stdio: ['ignore', 'pipe', 'ignore'] });
  const mine = child;
  mine.on('error', (e) => {
    level = 0;
    console.log(`[synapse-linux] Audio Meter needs "parec" (PulseAudio or PipeWire): ${e.message}`);
  });
  mine.stdout.on('data', (d) => {
    if (child === mine) level = loudness(d);
  });
}

function stop() {
  if (child) child.kill();
  child = null;
  level = 0;
}

process.on('exit', stop);

module.exports = { watch, stop, level: () => level, loudness };
