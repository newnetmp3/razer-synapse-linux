'use strict';

// The Barracuda X Chroma, through its wireless dongle. Unlike the mouse it
// takes 64-byte output reports and answers with input reports:
//
//   0 report id (2)     6 bytes that follow byte 8
//   1 status            7 class, 8 command: 0 0, or 15 3 for a picture;
//                       the headset answers with 0 128, or 15 128
//   2 transaction id    9 who is asked: 0 dongle, 128 headset
//   10 what is asked    11 0 question, 1 answer, 2 notice   12 data length
//   13 data             62 checksum
//
// A setting's "set" is its "get" with the high bit on.
const crypto = require('crypto');

const PRODUCT = 0x0574;
const NAME = 'Razer Barracuda X Chroma';
const SIZE = 64;
const REPORT = 2;
const TRANSACTION = 0x60;
const STATUS = { OK: 2, UNSUPPORTED: 5 };
const KIND = { QUESTION: 0, ANSWER: 1, NOTICE: 2 };
const SERIAL = 0;

// The questions that may reach the headset, with the length of their data.
// Apart from SETTINGS everything else is held back, above all firmware updates.
const READS = new Map([
  [SERIAL, 0],
  [1, 0], // edition
  [2, 0], // firmware version
  [3, 0], // product
  [4, 0], // hardware id
  [19, 0], // equalizer preset
  [21, 0], // equalizer bands
  [24, 0], // sidetone on or off
  [25, 0], // sidetone volume
  [29, 0], // equalizer group
  [30, 0], // equalizer on or off
  [32, 0], // connected to the dongle
  [33, 0], // battery
  [39, 0], // do not disturb
  [42, 0], // charging
  [44, 0], // minutes until it turns itself off
  [64, 0], // lighting effect
  [65, 0], // brightness
  [85, 0], // microphone muted
  [95, 0], // HyperSpeed mode
]);

const PRESETS = [7, 8, 9, 255]; // game, music, movie, custom
const MINUTES = [0, 5, 15, 30, 45, 60]; // 0 is never
const COLOURED = [1, 2]; // static and breathing, with one or two colours
const PLAIN = [0, 3, 4, 8, 12]; // off, spectrum, wave, pictures, wheel
const within = (v, low, high) => v >= low && v <= high;

// The settings that may, with the lengths of their data and which values.
// The ranges are those of Synapse's own page.
const SETTINGS = new Map([
  [0x80 | 19, [[1], (d) => PRESETS.includes(d[0])]],
  [0x80 | 21, [[10], (d) => d.every((_, i) => within(d.readInt8(i), -6, 6))]], // equalizer, dB
  [0x80 | 24, [[1], (d) => d[0] <= 1]], // sidetone on or off
  [0x80 | 25, [[1], (d) => d[0] <= 15]], // sidetone volume
  [0x80 | 44, [[1], (d) => MINUTES.includes(d[0])]], // until it turns itself off
  [0x80 | 64, [[1, 4, 7], (d) => (COLOURED.includes(d[0]) ? d.length > 1 : PLAIN.includes(d[0]) && d.length === 1)]], // effect; the headset calls 8 "not supported" but shows the pictures
  [0x80 | 65, [[1], () => true]], // brightness
  [0x80 | 67, [[1], (d) => d[0] === 1]], // lit by Synapse rather than Windows
]);

// A picture: row 0, LEDs 0 to 5, and a colour for each. It has no checksum.
// Synapse draws all its effects this way and doesn't wait for an answer.
const PICTURE = Buffer.from([REPORT, 0, TRANSACTION, 0, 0, 0, 24, 15, 3, 0x80, 0, 0, 0, 0, 5]);

function checksum(r) {
  let c = 0;
  for (let i = 0; i < 62; i++) c ^= r[i];
  return c;
}

// "pass", "hold", "picture" (passes too) or "invalid".
function judge(r) {
  if (r.length !== SIZE || r[0] !== REPORT || r[1] || r[2] !== TRANSACTION || r[3] || r[4] || r[5]) return 'invalid';
  if (r[9] !== 0 && r[9] !== 0x80) return 'invalid';
  if (PICTURE.equals(r.subarray(0, 15)) && r.subarray(33).every((b) => b === 0)) return 'picture';
  if (r[7] || r[8] || r[62] !== checksum(r) || r[63]) return 'invalid';
  const [sizes, valid] = SETTINGS.get(r[10]) || [[READS.get(r[10])], () => true];
  const size = r[12];
  if (!sizes.includes(size) || r[11] !== KIND.QUESTION || r[6] !== 4 + size) return 'hold';
  return valid(r.subarray(13, 13 + size)) && r.subarray(13 + size, 62).every((b) => b === 0) ? 'pass' : 'hold';
}

// Our own answer to a question that was held back. Settings are "done";
// a question we don't know is "not supported" rather than made up.
function heldAnswer(req) {
  const res = Buffer.alloc(SIZE);
  req.copy(res, 0, 0, 11);
  res[1] = req[10] & 0x80 ? STATUS.OK : STATUS.UNSUPPORTED;
  res[6] = 5;
  res[11] = KIND.ANSWER;
  res[12] = 1;
  res[62] = checksum(res);
  return res;
}

// Synapse gets a stand-in for the serial number, as for the mouse. Only the
// setting's number is looked at: the bytes before it differ between a
// question and its answer (the headset puts 128 in byte 8).
function hideSerial(res) {
  if (res[10] !== SERIAL) return;
  const real = res.subarray(13, 62);
  if (real.every((b) => b === 0)) return;
  const alias = crypto.createHash('sha256').update('razer-synapse-linux:').update(real.subarray(0, res[12])).digest('hex').slice(0, 13).toUpperCase();
  real.fill(0);
  real.write(`LX${alias}`, 'ascii');
  res[12] = 15;
  res[62] = checksum(res);
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// `io.write(buffer)` sends a report. `io.read(buffer)` fetches one that has
// arrived and gives its length, or 0. Both throw once it is unplugged.
class Headset {
  constructor(io, notice = () => {}, log = (line) => console.log(line)) {
    this.io = io;
    this.notice = notice;
    this.log = log;
    this.answers = [];
    this.seen = new Set();
    // Notices, such as a new battery level, come without a question.
    this.timer = setInterval(() => {
      try {
        this.fetch();
      } catch {
        this.stop();
      }
    }, 100);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
  }

  once(line) {
    if (!this.seen.has(line)) this.log(`[synapse-linux] headset: ${line}`);
    this.seen.add(line);
  }

  fetch() {
    const buf = Buffer.alloc(SIZE);
    for (let i = 0; i < 64; i++) {
      const n = this.io.read(buf);
      if (!n) return;
      if (n !== SIZE || buf[0] !== REPORT) continue; // volume and call buttons
      const res = Buffer.from(buf);
      hideSerial(res);
      // The headset answers each picture. Kept, those answers would pile up
      // in front of the ones Synapse waits for.
      if (res[7] === 15) continue;
      if (res[11] === KIND.NOTICE) this.notice(res);
      else this.keep(res);
    }
  }

  // Answers nobody fetched, such as those after a time-out, are dropped.
  keep(res) {
    this.answers.push(res);
    if (this.answers.length > 16) this.answers.shift();
  }

  write(data) {
    const verdict = judge(data);
    const what = verdict === 'invalid' ? '' : `${data[10].toString(16)}:${data[11].toString(16)} ${data.subarray(13, Math.min(9 + data[6], 62)).toString('hex')}`;
    if (verdict === 'invalid') {
      this.once(`refused a malformed report of ${data.length} bytes`);
      return -1;
    }
    if (verdict === 'hold') {
      this.once(`held back ${what}`);
      this.keep(heldAnswer(data));
      return data.length;
    }
    if (verdict === 'picture') this.once('shows pictures');
    else if (data[10] & 0x80) this.once(`set ${what}`);
    try {
      this.io.write(data);
    } catch (e) {
      this.once(`could not send ${verdict === 'picture' ? 'pictures' : data[10].toString(16)} (${e.code || e.message})`);
      return -1;
    }
    return data.length;
  }

  // The next answer, or nothing if none arrives within `ms`.
  readTimeout(ms) {
    const until = Date.now() + ms;
    for (;;) {
      this.fetch();
      if (this.answers.length) return this.answers.shift();
      if (Date.now() >= until) return Buffer.alloc(0);
      sleep(2);
    }
  }

  // Not how this headset is spoken to.
  sendFeatureReport() {
    return -1;
  }

  getFeatureReport() {
    throw new Error('the headset has no feature reports for Synapse');
  }
}

module.exports = { PRODUCT, NAME, SIZE, STATUS, KIND, Headset, judge, checksum };
