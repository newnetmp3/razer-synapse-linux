'use strict';

process.env.SYNAPSE_LINUX_DEVICES = 'simulated';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Headset, judge, checksum } = require('../linux/devices/headset');
const simulated = require('../linux/devices/simulated');
const { Callback } = require('../linux/shims/ffi');

// Builds a report the way Razer's page does.
function report(command, args = [], who = 0x80) {
  const r = Buffer.alloc(64);
  [r[0], r[2], r[6], r[9]] = [2, 0x60, command.length + args.length + 1, who];
  r.set([...command, ...args], 10);
  r[62] = checksum(r);
  return r;
}
const quiet = () => {};
function make(io) {
  const h = new Headset({ write: quiet, read: () => 0, ...io }, io.notice, io.log || quiet);
  h.stop();
  return h;
}

test('a battery question is the report Razer\'s page sends', () => {
  assert.equal(report([33, 0, 0]).toString('hex'), '02006000000004000080210000'.padEnd(124, '0') + 'c700');
});

test('only known questions pass', () => {
  for (const id of [0, 1, 2, 19, 21, 24, 25, 33, 42, 44, 64, 65]) assert.equal(judge(report([id, 0, 0])), 'pass', `${id}`);
  assert.equal(judge(report([32, 0, 0], [], 0)), 'pass'); // to the dongle
});

test('settings, unknown questions and disguised ones are held back', () => {
  for (const [command, args] of [
    [[147, 0, 1], [1]], // no such equalizer preset
    [[149, 0, 10], [7, 0, 0, 0, 0, 0, 0, 0, 0, 0]], // louder than Synapse allows
    [[149, 0, 10], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0x80]],
    [[149, 0, 9], [0, 0, 0, 0, 0, 0, 0, 0, 0]],
    [[152, 0, 1], [2]], // neither on nor off
    [[153, 0, 1], [16]], // sidetone volume
    [[153, 0, 2], [3, 1]],
    [[153, 1, 1], [3]],
    [[172, 0, 1], [1]], // turns itself off after a minute
    [[172, 0, 1], [255]],
    [[192, 0, 1], [9]], // an effect Synapse doesn't use here
    [[192, 0, 1], [1]], // static without its colour
    [[192, 0, 2], [8, 0]],
    [[192, 0, 3], [1, 2, 3]],
    [[193, 0, 2], [255, 0]], // brightness
    [[195, 0, 1], [0]], // lit by Windows
    [[239, 0, 1], [1]], // factory reset
    [[1, 194, 4], []], // the dongle's other command set
    [[50, 0, 0], []], // not known to be harmless
    [[33, 0, 1], [1]], // a question that carries data
    [[33, 2, 0], []],
    [[33, 0, 0], [1]], // data its length does not own up to
  ])
    assert.equal(judge(report(command, args)), 'hold', `${command} ${args}`);
});

test('Synapse may take over the lighting', () => {
  assert.equal(judge(report([195, 0, 1], [1])), 'pass');
});

test('settings pass and can be read back', () => {
  const dongle = new simulated.SimulatedDongle();
  const h = make({ write: (r) => dongle.write(r), read: (b) => dongle.read(b) });
  const movie = [5, 4, 3, 1, 0xfe, 1, 2, 3, 3, 2];
  for (const [id, args] of [[147, [9]], [147, [255]], [149, movie], [149, [6, 0xfa, 0, 0, 0, 0, 0, 0, 0, 0]], [152, [1]], [152, [0]], [153, [0]], [153, [15]], [172, [0]], [172, [60]], [192, [8]], [192, [12]], [192, [1, 9, 8, 7]], [192, [2, 9, 8, 7, 6, 5, 4]], [193, [0]], [193, [255]]]) {
    assert.equal(judge(report([id, 0, args.length], args)), 'pass', `${id} ${args}`);
    h.write(report([id, 0, args.length], args));
    assert.deepEqual([...h.readTimeout(0).subarray(10, 13)], [id, 1, 1]);
    h.write(report([id & 0x7f, 0, 0]));
    const res = h.readTimeout(0);
    assert.deepEqual([...res.subarray(13, 13 + res[12])], args);
  }
  assert.equal(dongle.sent.length, 32);
});

// Sent by Synapse's page for its Wheel effect.
const PICTURE = Buffer.from('020060000000180f0380000000000500fdff1858ff1958ffff17e3ff123dff230d'.padEnd(128, '0'), 'hex');

test('a picture reaches the headset as it is, and its answer is dropped', () => {
  const dongle = new simulated.SimulatedDongle();
  const h = make({ write: (r) => dongle.write(r), read: (b) => dongle.read(b) });
  assert.equal(h.write(PICTURE), 64);
  assert.deepEqual(dongle.picture, PICTURE.subarray(15, 33));
  assert.equal(h.readTimeout(0).length, 0);
  // Not even many of them stand in the way of another answer.
  h.write(report([33, 0, 0]));
  for (let i = 0; i < 40; i++) h.write(PICTURE);
  assert.deepEqual([...h.readTimeout(0).subarray(10, 14)], [33, 1, 1, 72]);
  assert.equal(h.readTimeout(0).length, 0);
});

test('damaged pictures and other reports are refused', () => {
  for (const [at, value] of [[6, 25], [9, 0], [10, 1], [12, 1], [13, 1], [14, 6], [33, 1], [62, 1], [63, 1]]) {
    const r = Buffer.from(PICTURE);
    r[at] = value;
    assert.equal(judge(r), 'invalid', `${at}`);
  }
  const other = report([33, 0, 0]);
  other[0] = 6; // the chip maker's own report
  assert.equal(judge(other), 'invalid');
  const damaged = report([33, 0, 0]);
  damaged[62] ^= 1;
  assert.equal(judge(damaged), 'invalid');
  assert.equal(judge(report([33, 0, 0]).subarray(1)), 'invalid');
  const class5 = report([33, 0, 0]);
  class5[7] = 5;
  class5[62] = checksum(class5);
  assert.equal(judge(class5), 'invalid');
});

test('what is held back never reaches the headset', () => {
  const sent = [];
  const h = make({ write: (r) => sent.push(r) });
  assert.equal(h.write(report([239, 0, 1], [1])), 64);
  const done = h.readTimeout(0);
  assert.deepEqual([...done.subarray(9, 13)], [0x80, 239, 1, 1]);
  assert.equal(done[1], 2);
  assert.equal(h.write(report([50, 0, 0])), 64);
  assert.equal(h.readTimeout(0)[1], 5); // not supported
  assert.equal(h.write(Buffer.alloc(64, 6)), -1);
  assert.equal(h.sendFeatureReport(Buffer.alloc(91)), -1);
  assert.equal(h.readTimeout(0).length, 0);
  assert.equal(sent.length, 0);
});

test('an answer comes back, a notice goes to its listener, buttons are ignored', () => {
  const dongle = new simulated.SimulatedDongle();
  const notices = [];
  const h = make({ write: (r) => dongle.write(r), read: (b) => dongle.read(b), notice: (r) => notices.push(r) });
  h.write(report([33, 0, 0]));
  dongle.drain();
  dongle.waiting.unshift(Buffer.from([5, 1]));
  const res = h.readTimeout(10);
  assert.deepEqual([res[1], res[2], res[10], res[11], res[12], res[13]], [2, 0x60, 33, 1, 1, 72]);
  assert.deepEqual([notices.length, notices[0][10], notices[0][11], notices[0][13]], [1, 33, 2, 71]);
  assert.equal(h.readTimeout(0).length, 0);
});

test('the serial number is replaced by a stand-in', () => {
  const dongle = new simulated.SimulatedDongle();
  const h = make({ write: (r) => dongle.write(r), read: (b) => dongle.read(b) });
  h.write(report([0, 0, 0]));
  const res = h.readTimeout(0);
  assert.match(res.subarray(13, 28).toString(), /^LX[0-9A-F]{13}$/);
  assert.ok(!res.includes('SIMULATED'));
  assert.equal(res[62], checksum(res));
});

test('the serial number is replaced whatever stands around it', () => {
  for (const [kind, seven, eight, who, length] of [[1, 0, 0x80, 0x80, 15], [1, 0, 0, 0, 15], [2, 0, 0x80, 0x80, 15], [0, 15, 3, 0x80, 0], [1, 0, 0x80, 0x80, 40], [9, 1, 1, 1, 255]]) {
    const r = Buffer.from([2, 2, 0x60, 0, 0, 0, 19, seven, eight, who, 0, kind, length, ...Buffer.from('REALSERIAL12345'), ...Buffer.alloc(36)]);
    assert.equal(r.length, 64);
    const waiting = [r];
    const got = [];
    const h = make({ read: (b) => (waiting.length ? waiting.shift().copy(b) : 0), notice: (n) => got.push(n) });
    const res = h.readTimeout(0);
    if (res.length) got.push(res);
    assert.equal(got.length, seven === 15 ? 0 : 1); // as an answer to a picture it is dropped
    for (const g of got) assert.ok(!g.includes('REAL') && !g.includes('12345'), `${kind} ${seven} ${eight}`);
  }
});

test('an unplugged headset is an error, not a crash', () => {
  const gone = () => { throw Object.assign(new Error('gone'), { code: 'ENODEV' }); };
  const h = make({ write: gone, read: gone });
  assert.equal(h.write(report([33, 0, 0])), -1);
  assert.throws(() => h.readTimeout(0));
});

test('the client reads the headset through the HID shim', async () => {
  const { HID, devices } = require('../linux/shims/hid');
  const mine = devices().filter((d) => d.productId === 0x0574);
  assert.ok(mine.some((d) => d.interface === 3 && d.usagePage === 0xff14));
  const { write, readTimeout, readTimeoutAsync } = new HID(mine[0].path);
  assert.equal(write([...report([42, 0, 0])]), 64);
  assert.equal(readTimeout(10)[10], 42);
  write([...report([32, 0, 0], [], 0)]);
  assert.equal((await readTimeoutAsync(10))[13], 1);
  assert.deepEqual(readTimeout(0), []);
});

test('notices reach the page as hardware events', async () => {
  const lib = require('../linux/native/mapping');
  assert.equal(await new Promise((r) => lib.addUsbDeviceWithoutFilterDriver('{"productId":1396,"containerId":"h"}', quiet, Callback('void', ['bool', 'string', 'string'], r))), true);
  const got = [];
  lib.setHardwareEventCallback('{"productId":1396,"containerId":"h"}', (...a) => got.push(a), quiet);
  lib.setHardwareEventCallback('{"productId":153,"containerId":"m"}', () => got.push('mouse'), quiet);
  require('../linux/devices').notices.emit('notice', 1396, Buffer.from([2, 0, 7]));
  assert.equal(got.length, 1);
  assert.deepEqual([got[0][1], got[0][2]], [0, '[2,0,7]']);
  lib.unregisterHardwareEvent('{"productId":1396,"containerId":"h"}', quiet);
  require('../linux/devices').notices.emit('notice', 1396, Buffer.from([2]));
  assert.equal(got.length, 1);
});
