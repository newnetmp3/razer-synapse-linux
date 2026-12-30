'use strict';

// The real devices, through the kernel's hidraw: the Basilisk V3 and the
// Barracuda X Chroma's dongle.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { SIZE, STATUS, checksum } = require('./protocol');
const { judge } = require('./policy');
const headset = require('./headset');

const VENDOR = 0x1532;
const MOUSE = 0x0099;
const PRODUCTS = { [MOUSE]: 'Razer Basilisk V3', [headset.PRODUCT]: headset.NAME };
const LEDS = [1, 4, 10]; // wheel, logo, underglow
const SYSFS = '/sys/class/hidraw';

const addon = () => {
  const file = path.join(__dirname, '../../../target/release/libhidraw.so');
  const m = { exports: {} };
  process.dlopen(m, file);
  return m.exports;
};

const read = (...p) => {
  try {
    return fs.readFileSync(path.join(...p), 'utf8').trim();
  } catch {
    return '';
  }
};

// The [usage page, usage] of each top-level collection. Windows, and so
// Synapse, treats each as a device of its own.
function collections(desc) {
  const found = [];
  let [page, usage, depth] = [0, 0, 0];
  for (let i = 0; i < desc.length; ) {
    const head = desc[i];
    const n = [0, 1, 2, 4][head & 3];
    const value = n ? desc.readUIntLE(i + 1, Math.min(n, desc.length - i - 1)) : 0;
    const item = head & 0xfc;
    if (item === 0x04) page = value;
    else if (item === 0x08 && !usage) usage = value;
    else if (item === 0xa0) {
      if (depth++ === 0) found.push([page, usage]);
      usage = 0;
    } else if (item === 0xc0) depth--;
    else if ((head & 0x0c) === 0) usage = 0; // other main items end the usages
    i += 1 + n;
  }
  return found;
}

// An id that stays the same for this model and says nothing about the unit.
function containerId(product) {
  const h = crypto.createHash('sha256').update(`razer-synapse-linux:${product}`).digest('hex');
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}}`;
}

function scan(sysfs = SYSFS) {
  const nodes = [];
  for (const name of fs.existsSync(sysfs) ? fs.readdirSync(sysfs) : []) {
    const dir = fs.realpathSync(path.join(sysfs, name, 'device'));
    const id = /^HID_ID=0003:0*([0-9A-F]{4}):0*([0-9A-F]{4})$/im.exec(read(dir, 'uevent'));
    if (!id || parseInt(id[1], 16) !== VENDOR || !PRODUCTS[parseInt(id[2], 16)]) continue;
    const usb = path.dirname(path.dirname(dir));
    nodes.push({
      product: parseInt(id[2], 16),
      node: path.join('/dev', name),
      usb,
      iface: parseInt(read(path.dirname(dir), 'bInterfaceNumber'), 16),
      desc: fs.readFileSync(path.join(dir, 'report_descriptor')),
      address: Number(read(usb, 'devnum')) || 1,
      bus: Number(read(usb, 'busnum')) || 1,
      release: parseInt(read(usb, 'bcdDevice'), 16) || 0,
    });
  }
  // One device of a model: with two alike, the first is used.
  const first = new Map();
  for (const n of nodes.sort((a, b) => a.usb.localeCompare(b.usb) || a.iface - b.iface)) if (!first.has(n.product)) first.set(n.product, n.usb);
  return nodes.filter((n) => first.get(n.product) === n.usb);
}

// One interface of the mouse. `io(set, buffer)` performs a feature report.
class Mouse {
  constructor(io, log = (line) => console.log(line)) {
    this.io = io;
    this.log = log;
    this.held = null;
    this.seen = new Set();
    this.streaming = false;
    this.assigned = new Map(); // when each button was last given a function
    this.asked = 0; // when a question whose answer is still to be read was sent
    this.queue = [];
  }

  // Runs a few commands of our own, but not between a question of Synapse's
  // and its answer.
  between(job) {
    this.queue.push(job);
    if (Date.now() - this.asked > 300) this.runQueue();
    else setTimeout(() => this.runQueue(), 320).unref();
  }

  runQueue() {
    const asked = this.asked;
    for (const job of this.queue.splice(0)) job();
    this.asked = asked;
  }

  sendFeatureReport(data) {
    // The first byte is the report id. Synapse may put the interface number
    // there; the mouse has no numbered reports, so it is always sent as 0.
    const req = data.subarray(1);
    const verdict = judge(req);
    const what = `${(req[6] ?? 0).toString(16)}:${(req[7] ?? 0).toString(16)} ${req.subarray(8, 8 + Math.min(req[5] ?? 0, 80)).toString('hex')}`;
    if (verdict === 'invalid') {
      this.log(`[synapse-linux] mouse: refused a malformed report of ${data.length} bytes`);
      return -1;
    }
    if (verdict === 'hold') {
      if (!this.seen.has(what)) this.log(`[synapse-linux] mouse: held back ${what}`);
      this.seen.add(what);
      this.held = Buffer.from(req);
      this.held[0] = STATUS.OK;
      return data.length;
    }
    this.held = null;
    if (req[6] === 0xf && req[7] === 2 && req[8] === 0) this.streaming = req[10] === 8;
    const frame = req[6] === 0xf && req[7] === 3; // 25 a second: only the first is logged
    if (!(req[7] & 0x80) && !(frame && this.seen.has('frame')) && process.env.SYNAPSE_LINUX_DEBUG_DIR) this.log(`[synapse-linux] mouse: set ${what}`);
    if (frame) this.seen.add('frame');
    if (req[6] === 2 && req[7] === 0x0c) this.assigned.set(`${req[9]}/${req[10]}`, Date.now());
    if (!frame) this.asked = Date.now();
    const wire = Buffer.from(data);
    wire[0] = 0;
    const n = this.io(true, wire);
    if (n < 0) this.log(`[synapse-linux] mouse: could not send ${what} (error ${-n})`);
    return n < 0 ? -1 : data.length;
  }

  getFeatureReport(_id, length) {
    const buf = Buffer.alloc(SIZE + 1);
    if (this.held) this.held.copy(buf, 1);
    else {
      const n = this.io(false, buf);
      if (n < 0) throw new Error(`could not read from the mouse (error ${-n})`);
      hideSerial(buf.subarray(1));
    }
    if (buf[1] !== STATUS.BUSY) this.asked = 0;
    if (this.queue.length) setImmediate(() => this.asked || this.runQueue());
    return buf.subarray(0, Math.min(length, buf.length));
  }

  // One command and its answer's arguments, or null. Blocks for a few ms.
  ask(cls, cmd, args, size = args.length) {
    const req = Buffer.alloc(SIZE + 1);
    [req[2], req[6], req[7], req[8]] = [0x1f, size, cls, cmd];
    req.set(args, 9);
    req[SIZE - 1] = checksum(req.subarray(1));
    if (this.sendFeatureReport(req) < 0) return null;
    for (let i = 0; i < 20; i++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      const res = this.getFeatureReport(0, SIZE + 1).subarray(1);
      if (res[6] === cls && res[7] === cmd && res[0] > STATUS.BUSY) return res[0] === STATUS.OK ? res.subarray(8, 8 + size) : null;
    }
    return null;
  }

  // Streamed pictures stop when the client does, and the mouse would keep
  // the last one. This has it show its own stored effect again.
  stopStreaming() {
    if (!this.streaming) return true;
    this.streaming = false;
    return LEDS.map((led) => {
      const stored = this.ask(0xf, 0x82, [1, led], 12);
      if (!stored || stored[2] === 8) return false;
      return !!this.ask(0xf, 2, [0, led, ...stored.subarray(2)]);
    }).every(Boolean);
  }

  // Output reports are not part of the protocol.
  write() {
    return -1;
  }
}

// Synapse keeps settings by serial number and may send it to Razer, so it
// gets a stand-in made from the real one.
function hideSerial(res) {
  if (res[0] !== STATUS.OK || res[6] !== 0 || res[7] !== 0x82) return;
  const real = res.subarray(8, 30);
  const alias = crypto.createHash('sha256').update('razer-synapse-linux:').update(real).digest('hex').slice(0, 13).toUpperCase();
  real.fill(0);
  real.write(`LX${alias}`, 'ascii');
  res[88] = checksum(res);
}

// Calls back each time a mouse button goes down. The first interface sends a
// report for every movement and click; its first byte holds the buttons.
function onButton(pressed) {
  const buf = Buffer.alloc(64);
  let fd = -1;
  let before = 0;
  let retry = 0;
  const close = () => {
    if (fd >= 0) fs.closeSync(fd);
    fd = -1;
  };
  const poll = () => {
    if (fd < 0) {
      if (Date.now() < retry) return;
      retry = Date.now() + 1000;
      const mouse = scan().find((n) => n.product === MOUSE && n.iface === 0);
      if (!mouse) return;
      try {
        fd = fs.openSync(mouse.node, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      } catch {
        return;
      }
      before = 0;
    }
    try {
      // The kernel keeps 64 reports, more than arrive between two polls.
      for (let i = 0; i < 64 && fs.readSync(fd, buf) > 0; i++) {
        const down = buf[0] & 0x1f;
        if (down & ~before) pressed();
        before = down;
      }
    } catch (e) {
      if (e.code !== 'EAGAIN') close(); // unplugged
    }
  };
  const timer = setInterval(poll, 15);
  timer.unref();
  return () => {
    clearInterval(timer);
    close();
  };
}

let feature;
const opened = new Map(); // by device node
const mice = () => [...opened.values()].filter((d) => d instanceof Mouse);
const notices = new EventEmitter(); // "notice": product, report

function openHeadset(fd) {
  const io = {
    write: (buf) => fs.writeSync(fd, buf),
    read(buf) {
      try {
        return fs.readSync(fd, buf);
      } catch (e) {
        if (e.code === 'EAGAIN') return 0;
        throw e;
      }
    },
  };
  return new headset.Headset(io, (report) => notices.emit('notice', headset.PRODUCT, report));
}

process.on('exit', () => {
  for (const m of mice()) {
    try {
      m.stopStreaming();
    } catch {} // unplugged
  }
});

// Closes interfaces whose device was unplugged. One that comes back gets
// new device nodes, possibly under the same names.
function forget(nodes) {
  for (const [node, d] of opened) {
    if (nodes.some((n) => n.node === node && n.address === d.address)) continue;
    if (d.stop) d.stop();
    fs.closeSync(d.fd);
    opened.delete(node);
  }
}

// The interface that takes commands.
function control() {
  const node = scan().find((n) => n.product === MOUSE && n.iface === 3);
  return node ? module.exports.open(node.node) : null;
}

module.exports = {
  collections,
  buttons: {
    assign(args) {
      const m = control();
      if (!m) return;
      m.between(() => {
        const done = m.ask(2, 0x0c, args);
        console.log(`[synapse-linux] mouse: button ${args[1]} ${done ? 'assigned' : 'could not be assigned'}`);
      });
    },
    assignedAt: (number, layer) => Math.max(0, ...mice().map((m) => m.assigned.get(`${number}/${layer}`) || 0)),
  },
  scan,
  Mouse,
  onButton,
  notices,
  usbDevices: () =>
    [...new Map(scan().map((n) => [n.product, n])).values()].map((n) => ({
      vendorId: VENDOR, productId: n.product, deviceName: PRODUCTS[n.product], productName: PRODUCTS[n.product], manufacturer: 'Razer', serialNumber: '',
      deviceAddress: n.address, locationId: n.bus, deviceContainerId: containerId(n.product), usbInstanceId: `linux-${n.product.toString(16)}`, devicePath: n.node,
    })),
  hidInterfaces: () =>
    scan().flatMap((n) =>
      collections(n.desc).map(([usagePage, usage], i) => ({
        vendorId: VENDOR, productId: n.product, path: `${n.node}#${i}`, serialNumber: '', manufacturer: 'Razer', product: PRODUCTS[n.product], release: n.release,
        interface: n.iface, usagePage, usage, deviceContainerId: containerId(n.product), usbInstanceId: `linux-${n.product.toString(16)}`,
      })),
    ),
  open(id) {
    const node = String(id).split('#')[0];
    const nodes = scan();
    const found = nodes.find((n) => n.node === node);
    if (!found) throw new Error(`cannot open ${id}`);
    forget(nodes);
    // All users of an interface share it, or one would read another's answer.
    if (!opened.has(node)) {
      let device;
      let fd;
      if (found.product === headset.PRODUCT) {
        fd = fs.openSync(node, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
        device = openHeadset(fd);
      } else {
        feature ??= addon().feature;
        fd = fs.openSync(node, 'r+');
        device = new Mouse((set, buf) => feature(fd, set, buf));
      }
      opened.set(node, Object.assign(device, { fd, address: found.address }));
    }
    return opened.get(node);
  },
};
