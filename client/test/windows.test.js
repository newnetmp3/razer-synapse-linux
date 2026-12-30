'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

class BaseWindow {
  constructor(options, more) {
    Object.assign(this, { options, more });
  }
  setBounds(b, animate) {
    this.bounds = [b, animate];
  }
  setSize(...size) {
    this.size = size;
  }
}
class BrowserWindow extends BaseWindow {
  static getAllWindows() {
    return ['all'];
  }
}
class Tray {}
const electron = { app: {}, BaseWindow, BrowserWindow, Tray, screen: 'screen' };

const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? electron : load(request, ...rest));
const windowsOnly = require('../linux/windows-only');
Module._load = load;

test('no window is ever without a size', () => {
  windowsOnly.install();
  const e = windowsOnly.withSizedWindows(electron);
  assert.equal(e.screen, 'screen');
  assert.deepEqual(e.BrowserWindow.getAllWindows(), ['all']);
  const w = new e.BrowserWindow({ width: 0, height: 0, frame: false });
  assert.ok(w instanceof e.BrowserWindow && w instanceof BrowserWindow);
  assert.deepEqual(w.options, { width: 1, height: 1, frame: false });
  w.setBounds({ x: 0, y: -5, width: 0, height: 80 }, true);
  assert.deepEqual(w.bounds, [{ x: 0, y: -5, width: 1, height: 80 }, true]);
  w.setBounds({ x: 3 });
  assert.deepEqual(w.bounds, [{ x: 3 }, undefined]);
  w.setSize(0, 20, false);
  assert.deepEqual(w.size, [1, 20, false]);
  assert.deepEqual(new e.BrowserWindow({ width: 300, height: 200 }).options, { width: 300, height: 200 });
  assert.equal(new e.BrowserWindow().options, undefined);
  assert.equal(w.setThumbarButtons(), false);
});
