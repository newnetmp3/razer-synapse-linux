'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { judge } = require('../linux/devices/policy');
const { Mouse, collections } = require('../linux/devices/real');
const { checksum } = require('../linux/devices/protocol');

function report(cls, cmd, hex) {
  const args = Buffer.from(hex, 'hex');
  const r = Buffer.alloc(90);
  [r[1], r[5], r[6], r[7]] = [0x1f, args.length, cls, cmd];
  args.copy(r, 8);
  r[88] = checksum(r);
  return r;
}
const verdict = (...a) => judge(report(...a));
const STAGES = '010305000190019000000103200320000002064006400000030c800c80000004190019000000';

test('what Synapse sends for ordinary settings passes', () => {
  for (const [c, m, a] of [[2, 0xc, '01040002020106000000'], [0, 0xe, '0102'], [0, 5, '01'], [2, 0x14, '0100'], [2, 0x16, '0101'], [2, 0x17, '01'.padEnd(160, '0')], [4, 6, STAGES], [0xf, 2, '010101000001ff0000'], [0xf, 2, '000008000000'], [0xf, 3, '000000000a' + '80'.repeat(33)], [0xf, 4, '0100b2'], [0, 4, '0000']])
    assert.equal(verdict(c, m, a), 'pass', `${c}:${m} ${a}`);
});

test('reads pass', () => assert.equal(verdict(0, 0x82, '00'.repeat(22)), 'pass'));

test('everything else is held back', () => {
  for (const [c, m, a] of [
    [0, 4, '0300'], // software mode
    [0, 4, '0100'], // bootloader
    [0xf, 2, '010008000000'], // streamed lighting, stored
    [0xf, 3, '000000000b' + '00'.repeat(36)], // a picture with a light too many
    [0xf, 3, '000000000a' + '00'.repeat(30)], // a picture cut short
    [0xb, 3, '000400'], // calibration
    [2, 0xc, '01010000000000000000'], // no left button
    [5, 2, '01'], // profiles
    [6, 3, '00'], // macro storage
    [0, 0xe, '0103'], // no such polling rate
    [4, 5, '01000a000a0000'], // 10 DPI
    [4, 6, STAGES.replace('19001900', 'ffffffff')],
    [4, 6, '0103'],
  ])
    assert.equal(verdict(c, m, a), 'hold', `${c}:${m} ${a}`);
});

test('damaged reports are refused', () => {
  const r = report(0, 0xe, '0102');
  r[88] ^= 1;
  assert.equal(judge(r), 'invalid');
  assert.equal(judge(r.subarray(1)), 'invalid');
});

test('held commands never reach the mouse and are answered as done', () => {
  const calls = [];
  const m = new Mouse((set, buf) => (calls.push([set, buf]), buf.length), () => {});
  const wire = (r) => Buffer.concat([Buffer.alloc(1), r]);
  assert.equal(m.sendFeatureReport(wire(report(0, 4, '0300'))), 91);
  assert.equal(m.getFeatureReport(0, 91)[1], 2);
  assert.equal(m.write(Buffer.alloc(91)), -1);
  assert.equal(calls.length, 0);
  assert.equal(m.sendFeatureReport(wire(report(0, 0xe, '0102'))), 91);
  m.getFeatureReport(0, 91);
  assert.deepEqual(calls.map((c) => c[0]), [true, false]);
});

test('the serial number is replaced, always by the same one', () => {
  const answer = report(0, 0x82, Buffer.from('PM2201H00000001'.padEnd(22, '\0')).toString('hex'));
  answer[0] = 2;
  const m = new Mouse((set, buf) => (set || answer.copy(buf, 1), 91), () => {});
  const get = () => m.getFeatureReport(0, 91).subarray(1);
  const text = get().subarray(8, 30).toString().replace(/\0+$/, '');
  assert.match(text, /^LX[0-9A-F]{13}$/);
  assert.deepEqual(get(), get());
  assert.equal(get()[88], checksum(get()));
});

test('top-level collections are read from a report descriptor', () => {
  const vendor = Buffer.from('050c0901a1010600ff0902150025017508955ab101c0', 'hex');
  assert.deepEqual(collections(vendor), [[0x0c, 1]]);
  const mouse = Buffer.from('05010902a1010901a100050919012905150025017501950581027501950b8103c0c0', 'hex');
  assert.deepEqual(collections(mouse), [[1, 2]]);
  const two = Buffer.from('05010906a10185010507c0050c0901a1018502c0', 'hex');
  assert.deepEqual(collections(two), [[1, 6], [0x0c, 1]]);
});

test('the report id on the wire is always 0', () => {
  const ids = [];
  const m = new Mouse((_set, buf) => (ids.push(buf[0]), buf.length), () => {});
  m.sendFeatureReport(Buffer.concat([Buffer.from([3]), report(0, 0x81, '0000')]));
  m.getFeatureReport(3, 91);
  assert.deepEqual(ids, [0, 0]);
});

test('a failed command is reported and logged', () => {
  const lines = [];
  const m = new Mouse(() => -32, (l) => lines.push(l));
  assert.equal(m.sendFeatureReport(Buffer.concat([Buffer.alloc(1), report(0, 0x81, '0000')])), -1);
  assert.match(lines[0], /could not send 0:81 0000 \(error 32\)/);
  assert.throws(() => m.getFeatureReport(0, 91), /error 32/);
});

test('lights go back to the stored effect when streaming ends', () => {
  const sent = [];
  let last;
  const m = new Mouse((set, buf) => {
    if (set) sent.push((last = Buffer.from(buf.subarray(1))).subarray(8, 8 + last[5]).toString('hex'));
    else {
      last.copy(buf, 1);
      buf[1] = 2;
      if (last[7] === 0x82) Buffer.from([0, last[9], 1, 0, 0, 1, 255, 0, 0, 0, 0, 0]).copy(buf, 9);
    }
    return 91;
  }, () => {});
  assert.equal(m.stopStreaming(), true);
  assert.equal(sent.length, 0);
  m.sendFeatureReport(Buffer.concat([Buffer.alloc(1), report(0xf, 2, '000008000000')]));
  assert.equal(m.stopStreaming(), true);
  assert.deepEqual(sent.filter((s) => s.startsWith('00')).slice(1), ['000101000001ff0000000000', '000401000001ff0000000000', '000a01000001ff0000000000']);
  assert.equal(m.streaming, false);
});
