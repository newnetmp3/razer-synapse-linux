'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pictures, sharp } = require('../linux/tray-icon');

// An .ico with a plain picture of each size; the top left pixel is half clear.
function ico(sizes) {
  const [heads, bodies] = [[], []];
  let at = 6 + sizes.length * 16;
  for (const size of sizes) {
    const body = Buffer.alloc(40 + size * size * 4, 255);
    body.fill(0, 0, 40);
    body.writeUInt32LE(40, 0);
    body.writeInt32LE(size, 4);
    body.writeInt32LE(size * 2, 8);
    body.writeUInt16LE(32, 14);
    body.set([10, 20, 200, 128], 40 + (size - 1) * size * 4); // rows go upwards
    const head = Buffer.alloc(16);
    head.writeUInt32LE(body.length, 8);
    head.writeUInt32LE(at, 12);
    at += body.length;
    heads.push(head);
    bodies.push(body);
  }
  return Buffer.concat([Buffer.from([0, 0, 1, 0, sizes.length, 0]), ...heads, ...bodies]);
}

test('the tray gets the drawing made for its size', (t) => {
  const all = pictures(ico([48, 16, 24]));
  assert.deepEqual(all.map((p) => p.size), [16, 24, 48]);
  assert.deepEqual([...all[0].pixels.subarray(0, 8)], [5, 10, 100, 128, 255, 255, 255, 255]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tray-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const png = path.join(dir, 'rzAppEngine.png');
  const electron = (...scales) => ({
    screen: { getAllDisplays: () => scales.map((scaleFactor) => ({ scaleFactor })) },
    nativeImage: { createFromBitmap: (p, { width }) => ({ from: p.from || width, size: width, resize: () => ({ toBitmap: () => ({ from: width }) }) }) },
  });
  assert.equal(sharp(png, electron(1)), png, 'the old one, if there is no .ico');
  fs.writeFileSync(path.join(dir, 'rzAppEngine.ico'), ico([16, 24, 48]));
  const sizes = (...scales) => (({ from, size }) => [from, size])(sharp(png, electron(...scales)));
  assert.deepEqual(sizes(0.85, 1), [24, 22]);
  assert.deepEqual(sizes(1, 2), [48, 44]);
  assert.deepEqual(sizes(3), [48, 48], 'the largest there is');
  assert.equal(sharp('other.png', electron(1)), 'other.png');
  fs.writeFileSync(path.join(dir, 'rzAppEngine.ico'), ico([24]).subarray(0, 90));
  assert.equal(sharp(png, electron(1)), png, 'the old one, if the .ico is damaged');
});
