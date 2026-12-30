'use strict';

// Stands in for rz-usb-detect.
const { EventEmitter } = require('events');
const backend = require('../devices');

// Compares the devices once a second while the client is watching.
let timer;
let known = new Map();
const key = (d) => `${d.productId}:${d.locationId}:${d.deviceAddress}`;

const detect = Object.assign(new EventEmitter(), {
  version: 'linux',
  startMonitoring() {
    if (timer) return;
    known = new Map(backend.usbDevices().map((d) => [key(d), d]));
    timer = setInterval(() => {
      const now = new Map(backend.usbDevices().map((d) => [key(d), d]));
      const before = known;
      known = now;
      for (const [k, d] of before) if (!now.has(k)) this.announce('remove', d);
      for (const [k, d] of now) if (!before.has(k)) this.announce('add', d);
    }, 1000);
    timer.unref();
  },
  announce(what, d) {
    this.emit(what, d);
    this.emit(`${what}:${d.vendorId}`, d);
    this.emit(`${what}:${d.vendorId}:${d.productId}`, d);
    this.emit('change', d);
  },
  stopMonitoring() {
    clearInterval(timer);
    timer = undefined;
  },
  async find() {
    return backend.usbDevices();
  },
});

module.exports = detect;
