'use strict';

// Checks that what the AppImage carries runs on this system. Changes nothing
// and does not contact Razer.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-self-test-'));
app.setPath('userData', profile);
const release = path.join(__dirname, '../../target/release');

const checks = {
  'device access library': () => {
    const m = { exports: {} };
    process.dlopen(m, path.join(release, 'libhidraw.so'));
    if (typeof m.exports.feature !== 'function') throw new Error('it lacks its function');
  },
  'importer': () => execFileSync(path.join(release, 'synapse-setup'), ['--help']),
  '7-Zip': () => execFileSync('7z', ['i']),
  'sandboxed page': async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await win.loadURL('data:text/html,<p>ok');
    if ((await win.webContents.executeJavaScript('document.body.textContent')) !== 'ok') throw new Error('it stayed empty');
    const status = fs.readFileSync(`/proc/${win.webContents.getOSProcessId()}/status`, 'utf8');
    if (!/^Seccomp:\s*2$/m.test(status)) throw new Error('it is not sandboxed');
  },
};

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  let failed = 0;
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check();
      console.log(`ok      ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED  ${name}: ${e.message}`);
    }
  }
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
});
