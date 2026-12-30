'use strict';

// Stands in for node-rz-hid with the same interface.
const { EventEmitter } = require('events');
const backend = require('../devices');

// Lighting frames come packed in one buffer: a mark, then reports (240, the
// length in one byte; 242, the length in four) and pauses (241, ms).
const BATCH = Buffer.from([55, 19, 254, 202]);

function unpack(data) {
  const b = Buffer.from(data);
  if (!b.subarray(0, 4).equals(BATCH)) throw new Error('not a batch of reports');
  const steps = [];
  for (let i = 4; i < b.length; ) {
    const kind = b[i];
    const head = kind === 242 ? 5 : 2;
    if (![240, 241, 242].includes(kind) || i + head > b.length) throw new Error('damaged batch of reports');
    const value = kind === 242 ? b.readUInt32LE(i + 1) : b[i + 1];
    i += head;
    if (kind === 241) steps.push({ pause: value });
    else {
      if (i + value > b.length) throw new Error('damaged batch of reports');
      steps.push({ report: b.subarray(i, i + value) });
      i += value;
    }
  }
  return steps;
}

class HID extends EventEmitter {
  constructor(path) {
    super();
    this._dev = backend.open(path);
    this._closed = false;
    // The client detaches these from the object before calling them.
    for (const m of ['write', 'read', 'readTimeout', 'readTimeoutAsync', 'sendFeatureReport', 'getFeatureReport', 'sendFeatureReportInBatch', 'getInputReport', 'close']) {
      this[m] = this[m].bind(this);
    }
  }
  _check() {
    if (this._closed) throw new Error('HID device is closed');
  }
  sendFeatureReport(data) {
    this._check();
    return this._dev.sendFeatureReport(Buffer.from(data));
  }
  async sendFeatureReportInBatch(data) {
    let n = 0;
    for (const { report, pause } of unpack(data)) {
      this._check();
      if (report) n += this._dev.sendFeatureReport(report);
      else await new Promise((r) => setTimeout(r, pause));
    }
    return n;
  }
  getFeatureReport(id, length) {
    this._check();
    return [...this._dev.getFeatureReport(id, length)];
  }
  write(data) {
    this._check();
    return this._dev.write(Buffer.from(data));
  }
  // The client only waits for input reports with a time limit.
  read() {}
  readTimeout(ms) {
    this._check();
    return this._dev.readTimeout ? [...this._dev.readTimeout(ms)] : [];
  }
  async readTimeoutAsync(ms) {
    return this.readTimeout(ms);
  }
  getInputReport() {
    return [];
  }
  pause() {}
  resume() {}
  close() {
    this._closed = true;
    this.removeAllListeners();
  }
}

module.exports = {
  HID,
  unpack,
  devices: () => backend.hidInterfaces(),
  version: 'linux',
  setDriverType() {},
  setTimerResolution() {},
  clearTimerResolution() {},
  isBatchLightingSupported: () => true,
};
