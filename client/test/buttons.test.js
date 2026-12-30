'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BUTTONS, valid, command } = require('../linux/devices/buttons');
const { Shortcuts, SHORTCUTS } = require('../linux/native/shortcuts');
const { Mouse } = require('../linux/devices/real');

const hex = (s) => Buffer.from(s, 'hex');

test('assignments Synapse sends are accepted', () => {
  for (const a of ['0104000b010100000000', '0105000a0200e9000000', '016a0000000000000000', '01030001010100000000', '0103000e0309008e0000', '01030012010100000000', '01030006050503200320', '01030007010100000000', '0103010c010100000000', '01040002020106000000', '0104000d040004008e00', '0134000e036800140000'])
    assert.ok(valid(hex(a)), a);
});

test('the left button and unknown buttons, kinds and lengths are refused', () => {
  assert.ok(valid(hex('01010001010100000000')));
  for (const a of ['01010000000000000000', '01010001010200000000', '01010101010200000000', '01070001010100000000', '01040003010100000000', '01040002050106000000', '01040001010100000001', '02040001010100000000', '01040201010100000000', '010400010104'])
    assert.ok(!valid(hex(a)), a);
});

test('factory functions and shortcuts are valid commands', () => {
  for (const [n, fn] of Object.values(BUTTONS)) for (const layer of [0, 1]) assert.ok(valid(Buffer.from(command(n, layer, fn))));
  for (const [name, fn] of Object.entries(SHORTCUTS)) assert.ok(valid(Buffer.from(command(4, 0, fn))), name);
});

function setup() {
  const s = { t: 0, sent: [], refused: [], at: {} };
  s.shortcuts = new Shortcuts({ assign: (a) => s.sent.push(Buffer.from(a).toString('hex')), assignedAt: (n, l) => s.at[`${n}/${l}`] || 0 }, { now: () => s.t, unsupported: (m) => s.refused.push(m.inputID) });
  s.save = (...mappings) => {
    s.t += 1000;
    s.sent.length = 0;
    s.refused.length = 0;
    s.shortcuts.update({ activeProfile: 'a', profiles: [{ guid: 'b', mappings: [{ inputID: 'Button5' }] }, { guid: 'a', mappings }] });
  };
  return s;
}
const COPY = { inputID: 'Button4', isHyperShift: false, outputType: 'win8ShortcutsGroup', win8ShortcutsGroup: { windowsShortcutAssignment: 'Copy' } };
const TEXT = { inputID: 'Button4', isHyperShift: false, outputType: 'textBlockGroup' };
const CLICK = { inputID: 'Button4', isHyperShift: false, outputType: 'mouseGroup' };

test('a shortcut goes to the mouse once, and the button is reset afterwards', () => {
  const s = setup();
  s.save();
  s.save(COPY);
  assert.deepEqual(s.sent, ['01040002020106000000']);
  s.save(COPY);
  assert.deepEqual(s.sent, []);
  s.save();
  assert.deepEqual(s.sent, ['01040001010400000000']);
});

test('a shortcut is still undone after an assignment that did not work', () => {
  const s = setup();
  s.save(COPY);
  s.save(TEXT);
  assert.deepEqual([s.sent, s.refused], [[], ['Button4']]);
  s.save();
  assert.deepEqual(s.sent, ['01040001010400000000']);
});

test('what Synapse assigned itself is left alone', () => {
  const s = setup();
  s.save(COPY);
  s.at['4/0'] = s.t + 500;
  s.save(CLICK);
  assert.deepEqual([s.sent, s.refused], [[], []]);
});

test('an assignment nobody carried out is reported once, but not at the start', () => {
  const s = setup();
  s.save(TEXT);
  assert.deepEqual(s.refused, []);
  s.save({ ...TEXT, inputID: 'Button5' });
  assert.deepEqual(s.refused, ['Button5']);
  s.save({ ...TEXT, inputID: 'Button5' });
  assert.deepEqual(s.refused, []);
});

test('our own commands wait for an answer Synapse has yet to read', async () => {
  const log = [];
  const m = new Mouse((set) => (log.push(set ? 'send' : 'read'), 91), () => {});
  const { checksum } = require('../linux/devices/protocol');
  const req = Buffer.alloc(91);
  [req[2], req[6], req[8]] = [0x1f, 2, 0x81];
  req[89] = checksum(req.subarray(1));
  m.sendFeatureReport(req);
  m.between(() => log.push('ours'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(log, ['send']);
  m.getFeatureReport(0, 91);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(log, ['send', 'read', 'ours']);
  m.between(() => log.push('now'));
  assert.equal(log.at(-1), 'now');
});
