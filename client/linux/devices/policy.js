'use strict';

// Which of Synapse's commands may change the Basilisk V3. Reads always pass.
// Everything not listed is held back: it is logged and answered as done.
const { SIZE, checksum } = require('./protocol');
const buttons = require('./buttons');

const store = (a) => a[0] === 0 || a[0] === 1; // 0: until unplugged, 1: kept by the mouse
const dpi = (hi, lo) => {
  const v = (hi << 8) | lo;
  return v >= 100 && v <= 26000;
};
const LIGHTS = 11;
const POLLING = [1, 2, 8]; // 1000, 500 and 125 Hz

const ALLOWED = {
  // Device mode: back to normal only. In Synapse's software mode the mouse
  // leaves some buttons to a mapping engine, which does not exist here yet.
  '0:4': (a) => a[0] === 0 && a[1] === 0,
  '0:5': (a) => a.length === 1 && POLLING.includes(a[0]),
  '0:e': (a) => a.length === 2 && store(a) && POLLING.includes(a[1]),
  // Scroll wheel: mode, acceleration, Smart-Reel.
  '2:14': (a) => store(a) && a[1] <= 1,
  '2:16': (a) => store(a) && a[1] <= 1,
  '2:17': (a) => store(a) && a[1] <= 1,
  // What a button does. The mouse keeps it and works without Synapse.
  '2:c': buttons.valid,
  '4:5': (a) => a.length >= 5 && store(a) && dpi(a[1], a[2]) && dpi(a[3], a[4]),
  // DPI stages: store, active stage, count, then 7 bytes for each stage.
  '4:6': (a) => {
    const n = a[2];
    if (!store(a) || !(n >= 1 && n <= 5) || a.length < 3 + 7 * n) return false;
    for (let i = 0; i < n; i++) {
      const s = a.subarray(3 + 7 * i);
      if (!dpi(s[1], s[2]) || !dpi(s[3], s[4])) return false;
    }
    return true;
  },
  // Lighting: effect, streamed picture, brightness. Effect 8 shows the
  // pictures; without the computer it shows nothing, so it is never stored.
  'f:2': (a) => a.length >= 6 && store(a) && (a[2] !== 8 || a[0] === 0),
  // Store, region, row, first and last light, then r, g, b for each.
  'f:3': (a) => a[0] === 0 && a[1] === 0 && a[2] === 0 && a[3] <= a[4] && a[4] < LIGHTS && a.length === 5 + 3 * (a[4] - a[3] + 1),
  'f:4': (a) => a.length === 3 && store(a),
};

// "pass", "hold" or "invalid" for a 90-byte request.
function judge(report) {
  if (report.length !== SIZE || report[5] > 80 || report[88] !== checksum(report)) return 'invalid';
  const [size, cls, cmd] = [report[5], report[6], report[7]];
  if (cmd & 0x80) return 'pass';
  const allowed = ALLOWED[`${cls.toString(16)}:${cmd.toString(16)}`];
  return allowed && allowed(report.subarray(8, 8 + size)) ? 'pass' : 'hold';
}

module.exports = { judge };
