'use strict';

// Listens to the computer's sound output for the Audio Meter effect and the
// Visualizer: to the output only, never to a microphone. Nothing is kept but
// the current level, and it runs only while something uses it.
const { execFileSync, spawn } = require('child_process');

const DEFAULT = '@DEFAULT_MONITOR@';

// 0..1 from quiet (-50 dB) to loud (-10 dB). These are averages, and even loud
// music stays about 10 dB below what its peaks reach.
function loudness(chunk) {
  const n = chunk.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += (chunk.readInt16LE(i * 2) / 32768) ** 2;
  const db = 10 * Math.log10(sum / n || 1e-10);
  return Math.min(1, Math.max(0, (db + 50) / 40));
}

const recording = new Set();

// Calls onData with 16 bit mono samples until the function it returns is
// called; onEnd when it stops by itself.
function record({ device = DEFAULT, rate, onData, onEnd = () => {} }) {
  const child = spawn('parec', [`--device=${device}`, '--format=s16le', `--rate=${rate}`, '--channels=1', '--latency-msec=30', '--raw'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const stop = () => {
    recording.delete(stop);
    child.kill();
  };
  const ended = (e) => {
    if (!recording.delete(stop)) return;
    if (e instanceof Error) console.log(`[synapse-linux] Effects that follow sound need "parec" (PulseAudio or PipeWire): ${e.message}`);
    onEnd();
  };
  recording.add(stop);
  child.on('error', ended);
  child.on('exit', ended);
  child.stdout.on('data', (d) => recording.has(stop) && onData(d));
  return stop;
}

// The outputs that can be listened to; the first is whichever is in use.
function outputs() {
  const list = [{ name: 'Default output', device: DEFAULT }];
  try {
    const sinks = JSON.parse(execFileSync('pactl', ['-f', 'json', 'list', 'sinks'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C.UTF-8' } }));
    for (const s of sinks) {
      const device = s.monitor_source || `${s.name}.monitor`;
      if (/^[\w.:@-]+$/.test(device)) list.push({ name: String(s.description || s.name), device });
    }
  } catch {
    // Without pactl there is just the default.
  }
  return list;
}

let level = 0;
let stopLevel = null;

function watch() {
  if (stopLevel) return;
  stopLevel = record({
    rate: 8000,
    onData: (d) => (level = loudness(d)),
    onEnd: () => (level = 0),
  });
}

function stop() {
  if (stopLevel) stopLevel();
  stopLevel = null;
  level = 0;
}

process.on('exit', () => [...recording].forEach((end) => end()));

module.exports = { watch, stop, level: () => level, loudness, record, outputs };
