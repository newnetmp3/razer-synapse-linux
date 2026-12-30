'use strict';

// Stands in for audvisNative.dll: what the Visualizer hears, and whether the
// programs it is limited to are running.
const fs = require('fs');
const sound = require('../lighting/sound');
const { Spectrum, RATE } = require('../lighting/spectrum');

const spectrum = new Spectrum();
let callback = null;
let outputs = [];
let index = 0;
let stop = null;
let timer = null;
let every = 0;
let before = 0;
let silent = false;

const emit = (event, more) => callback && callback(JSON.stringify({ event, ...more }));

// The bars go out every so often, except that silence is told only once.
function push() {
  const now = performance.now();
  const bars = spectrum.look(Math.min(1000, now - before));
  before = now;
  const quiet = bars.every((v) => v === 0);
  if (!quiet || !silent) emit('onAudioData', { payload: bars });
  silent = quiet;
}

function drive() {
  clearInterval(timer);
  timer = null;
  if (stop && every > 0) {
    before = performance.now();
    silent = false;
    timer = setInterval(push, every);
    timer.unref?.();
  }
}

function start() {
  if (stop) return true;
  const mine = sound.record({
    device: (outputs[index] || {}).device,
    rate: RATE,
    onData: (d) => spectrum.add(d),
    // The output went away. The page starts again by itself.
    onEnd: () => {
      if (stop !== mine) return;
      halt();
      setTimeout(() => emit('defaultDeviceChange'), 2000).unref?.();
    },
  });
  stop = mine;
  drive();
  return true;
}

function halt() {
  if (stop) stop();
  stop = null;
  drive();
  return true;
}

const base = (name) => String(name).trim().split(/[\\/]/).pop().toLowerCase();

// The programs that run now, by file name; those in Wine by their .exe.
function running() {
  const names = new Set();
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      for (const arg of fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').slice(0, 3)) if (arg && !arg.startsWith('-')) names.add(base(arg));
    } catch {
      // It has just ended.
    }
  }
  return names;
}

module.exports = {
  GetDLLVersion: () => '1.0.23.0',
  FreeMalloc() {},
  SetNodeFFIEvent(cb) {
    callback = cb;
    return true;
  },
  Initialize: () => true,
  Terminate: halt,
  StartCapture: start,
  StopCapture: halt,
  GetAudioDeviceList() {
    outputs = sound.outputs();
    return JSON.stringify({ Devices: outputs.map((o, i) => ({ name: o.name, id: String(i) })) });
  },
  GetAudioData: () => spectrum.look(every || 40).join(','),
  SetVisualizerProperties(decay, scale) {
    const within = (v) => Math.min(10, Math.max(1, Number(v) || 5));
    Object.assign(spectrum, { decay: within(decay), scale: within(scale) });
    return true;
  },
  SetAudioDeviceIndex(i) {
    if (i === index) return true;
    index = i;
    if (stop) {
      halt();
      start();
    }
    return true;
  },
  IsAppRunning(names) {
    const wanted = String(names).split(',').map(base).filter(Boolean);
    const now = wanted.length ? running() : new Set();
    return wanted.some((n) => now.has(n));
  },
  UseAudioDataPushTimer(ms) {
    every = Math.max(20, Number(ms) || 40);
    drive();
  },
  // Wayland lets no program read the colour under the pointer.
  ShowColorPicker: () => false,
  CloseColorPicker: () => false,
};
