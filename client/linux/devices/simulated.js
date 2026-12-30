'use strict';

// A simulated Basilisk V3 and Barracuda X Chroma. They answer Razer's
// protocol from memory, so the client can be worked on without sending
// anything to a real device.
const { EventEmitter } = require('events');
const { SIZE, STATUS, checksum } = require('./protocol');
const headset = require('./headset');

const VENDOR = 0x1532;
const PRODUCT = 0x0099;
const CONTAINER = '{00000000-0000-0000-0000-000000000099}';
const INSTANCE = 'simulated-0099';

const text = (s, n) => Buffer.concat([Buffer.from(s, 'ascii'), Buffer.alloc(n)]).subarray(0, n);

class SimulatedMouse {
  constructor() {
    // "class:command" of a read (command | 0x80) to its answer's arguments.
    this.state = new Map(
      Object.entries({
        '0:81': Buffer.from([2, 0]), // firmware 2.0
        '0:82': text('SIMULATED0099', 22), // serial number
        '0:84': Buffer.from([0, 0]), // device mode: normal
        '0:85': Buffer.from([1]), // polling: 1000 Hz
        '4:85': Buffer.from([1, 0x06, 0x40, 0x06, 0x40, 0, 0]), // 1600 DPI
      }),
    );
    this.reply = Buffer.alloc(SIZE);
    this.unknown = new Set();
    this.assigned = new Map();
  }

  sendFeatureReport(data) {
    const req = data.length === SIZE + 1 ? data.subarray(1) : data;
    if (req.length !== SIZE) return -1;
    const res = Buffer.from(req);
    const [size, cls, cmd] = [req[5], req[6], req[7]];
    const args = req.subarray(8, 8 + Math.min(size, 80));
    res[0] = STATUS.OK;
    if (cmd & 0x80) {
      const known = this.state.get(`${cls}:${cmd.toString(16)}`);
      if (known) {
        res.fill(0, 8, 88);
        known.copy(res, 8);
      } else {
        // Seen in the log so that it can be added; the arguments come back.
        const k = `${cls.toString(16)}:${cmd.toString(16)}`;
        if (!this.unknown.has(k)) {
          this.unknown.add(k);
          console.log(`[synapse-linux] simulated mouse: read ${k} size ${size} has no value`);
        }
      }
    } else {
      if (cls === 2 && cmd === 0x0c) this.assigned.set(`${args[1]}/${args[2]}`, Date.now());
      if (process.env.SYNAPSE_LINUX_DEBUG_DIR) console.log(`[synapse-linux] simulated mouse: set ${cls.toString(16)}:${cmd.toString(16)} ${args.toString('hex')}`);
      this.state.set(`${cls}:${(cmd | 0x80).toString(16)}`, Buffer.from(args));
    }
    res[88] = checksum(res);
    this.reply = res;
    return data.length;
  }

  getFeatureReport(id, length) {
    return Buffer.concat([Buffer.from([id]), this.reply, Buffer.alloc(length)]).subarray(0, length);
  }

  write(data) {
    return data.length;
  }
}

const mouse = new SimulatedMouse();

// What stands behind a simulated headset: the dongle's side of `io`.
class SimulatedDongle {
  constructor() {
    this.sent = [];
    this.waiting = [];
    this.state = new Map([
      [0, text('SIMULATED0574', 15)], // serial number
      [1, Buffer.from([0])],
      [2, Buffer.from([1, 0, 0, 0])], // firmware 1.0.0.0
      [3, Buffer.from([0x05, 0x74])],
      [4, Buffer.from([1])],
      [19, Buffer.from([7])], // game preset
      [21, Buffer.from([0xfc, 0xfd, 0xfe, 0xff, 0, 1, 2, 2, 2, 1])],
      [24, Buffer.from([0])],
      [25, Buffer.from([8])],
      [29, Buffer.from([1])],
      [30, Buffer.from([1])],
      [32, Buffer.from([1])], // connected
      [33, Buffer.from([72])], // battery, per cent
      [39, Buffer.from([0])],
      [42, Buffer.from([0])], // not charging
      [44, Buffer.from([15])],
      [64, Buffer.from([3])],
      [65, Buffer.from([128])],
      [85, Buffer.from([0])],
      [95, Buffer.from([0])],
    ]);
  }

  report(what, kind, data, head) {
    const r = Buffer.alloc(headset.SIZE);
    r.set(head || [2, 0, 0x60, 0, 0, 0, 0, 0, 0, 0x80]);
    [r[1], r[6], r[10], r[11], r[12]] = [2, data.length + 4, what, kind, data.length];
    r.set(data, 13);
    if (r[9] === 0x80) r[8] = 0x80; // as the real headset does
    r[62] = headset.checksum(r);
    this.waiting.push(r);
  }

  write(r) {
    if (r[7] === 15) {
      this.picture = Buffer.from(r.subarray(15, 33));
      if (process.env.SYNAPSE_LINUX_DEBUG_DIR) console.log(`[synapse-linux] simulated headset: ${this.picture.toString('hex')}`);
      const res = Buffer.alloc(headset.SIZE); // as the real headset does
      res.set([2, 5, 0x60, 0, 0, 0, 5, 15, 0x80, 0x80, 0, 1, 1, 1]);
      res[62] = headset.checksum(res);
      this.waiting.push(res);
      return;
    }
    this.sent.push(Buffer.from(r));
    if (r[10] & 0x80) this.state.set(r[10] & 0x7f, Buffer.from(r.subarray(13, 13 + r[12])));
    this.report(r[10], headset.KIND.ANSWER, this.state.get(r[10]) || Buffer.from([0]), r.subarray(0, 10));
  }

  read(buf) {
    const r = this.waiting.shift();
    return r ? r.copy(buf) : 0;
  }

  drain() {
    const left = Buffer.from([Math.max(1, this.state.get(33)[0] - 1)]);
    this.state.set(33, left);
    this.report(33, headset.KIND.NOTICE, left);
  }
}

const HEADSET_CONTAINER = '{00000000-0000-0000-0000-000000000574}';
const HEADSET_INSTANCE = 'simulated-0574';
const notices = new EventEmitter();
let phones;

// Opened on first use. Its battery loses one per cent every half minute.
function openHeadset() {
  if (!phones) {
    const dongle = new SimulatedDongle();
    phones = new headset.Headset(dongle, (report) => notices.emit('notice', headset.PRODUCT, report));
    setInterval(() => dongle.drain(), 30000).unref();
  }
  return phones;
}

// The real mouse's interfaces: mouse, keyboard and controls, keyboard, and
// the vendor interface that carries the feature reports.
const INTERFACES = [
  [0, 0x01, 0x02],
  [1, 0x01, 0x06],
  [1, 0x0c, 0x01],
  [2, 0x01, 0x06],
  [3, 0x0c, 0x01],
];

// The dongle's one interface; the fourth collection carries the commands.
const HEADSET_COLLECTIONS = [
  [0xff13, 0x01],
  [0x0c, 0x01],
  [0x0b, 0x05],
  [0xff14, 0x01],
  [0x59, 0x01],
];

module.exports = {
  SimulatedMouse,
  SimulatedDongle,
  notices,
  buttons: {
    assign: (args) => console.log(`[synapse-linux] simulated mouse: assign ${Buffer.from(args).toString('hex')}`),
    assignedAt: (number, layer) => mouse.assigned.get(`${number}/${layer}`) || 0,
  },
  // It is clicked every three seconds.
  onButton(pressed) {
    const timer = setInterval(pressed, 3000);
    timer.unref();
    return () => clearInterval(timer);
  },
  usbDevices: () => [
    { vendorId: VENDOR, productId: PRODUCT, deviceName: 'Razer Basilisk V3', productName: 'Razer Basilisk V3', manufacturer: 'Razer', serialNumber: '', deviceAddress: 1, locationId: 1, deviceContainerId: CONTAINER, usbInstanceId: INSTANCE, devicePath: 'simulated:usb' },
    { vendorId: VENDOR, productId: headset.PRODUCT, deviceName: headset.NAME, productName: headset.NAME, manufacturer: 'Razer', serialNumber: '', deviceAddress: 2, locationId: 1, deviceContainerId: HEADSET_CONTAINER, usbInstanceId: HEADSET_INSTANCE, devicePath: 'simulated:headset' },
  ],
  hidInterfaces: () => [
    ...INTERFACES.map(([n, usagePage, usage], i) => ({ vendorId: VENDOR, productId: PRODUCT, path: `simulated:${i}`, serialNumber: '', manufacturer: 'Razer', product: 'Razer Basilisk V3', release: 0x0200, interface: n, usagePage, usage, deviceContainerId: CONTAINER, usbInstanceId: INSTANCE })),
    ...HEADSET_COLLECTIONS.map(([usagePage, usage], i) => ({ vendorId: VENDOR, productId: headset.PRODUCT, path: `simulated:headset${i}`, serialNumber: '', manufacturer: 'Razer', product: headset.NAME, release: 0x0100, interface: 3, usagePage, usage, deviceContainerId: HEADSET_CONTAINER, usbInstanceId: HEADSET_INSTANCE })),
  ],
  open(path) {
    if (!String(path).startsWith('simulated:')) throw new Error(`cannot open ${path}`);
    return String(path).startsWith('simulated:headset') ? openHeadset() : mouse;
  },
};
