'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-autostart-'));
test.after(() => fs.rmSync(process.env.XDG_CONFIG_HOME, { recursive: true }));
const autostart = require('../linux/autostart');

test('starting at login can be turned on and off', () => {
  assert.ok(autostart.file.startsWith(process.env.XDG_CONFIG_HOME));
  assert.equal(autostart.enabled(), false);
  autostart.set(true);
  assert.equal(autostart.enabled(), true);
  const exec = /^Exec="(.*?)" (.*)$/m.exec(fs.readFileSync(autostart.file, 'utf8'));
  assert.ok(fs.existsSync(exec[1]));
  assert.equal(exec[2], '--url-params=apps=synapse --launch-force-hidden=synapse');
  autostart.set(false);
  assert.equal(autostart.enabled(), false);
  autostart.set(false);
});

test('from an AppImage, the entry starts the AppImage', () => {
  const script = "const a = require('./linux/autostart'); a.set(true); process.stdout.write(require('fs').readFileSync(a.file, 'utf8')); a.set(false);";
  const env = { ...process.env, SYNAPSE_LINUX_APPIMAGE: '/home/me/My Apps/Razer.AppImage' };
  const out = require('node:child_process').execFileSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  assert.match(out, /^Exec="\/home\/me\/My Apps\/Razer\.AppImage" --url-params=apps=synapse /m);
});

test('an entry the desktop turned off stays off', () => {
  autostart.set(true);
  fs.appendFileSync(autostart.file, 'Hidden=true\n');
  autostart.set(true);
  assert.equal(autostart.enabled(), false);
});

test('the entry starts the apps the page names, and only known ones', () => {
  fs.rmSync(autostart.file, { force: true });
  const args = (params) => {
    autostart.set(true, params);
    return /^Exec=".*?" (.*)$/m.exec(fs.readFileSync(autostart.file, 'utf8'))[1];
  };
  assert.equal(args('apps=chroma-app --launch-force-hidden=chroma-app'), '--url-params=apps=chroma-app --launch-force-hidden=chroma-app');
  assert.equal(args('apps=chroma-app,synapse&autoStart=1 --launch-force-hidden=synapse'), '--url-params=apps=synapse,chroma-app --launch-force-hidden=synapse,chroma-app');
  assert.equal(args('apps=synapse,x;reboot --no-sandbox'), '--url-params=apps=synapse --launch-force-hidden=synapse');
  assert.equal(args('apps=other'), '--url-params=apps=synapse --launch-force-hidden=synapse');
});
