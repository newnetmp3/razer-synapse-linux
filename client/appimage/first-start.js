'use strict';

// The AppImage's first start: runs synapse-setup and shows how far it is.
const { spawn } = require('child_process');
const { app, BrowserWindow } = require('electron');

const page = `<!doctype html><meta charset="utf-8"><title>Razer Synapse</title>
<style>body{margin:0;padding:28px;background:#15181c;color:#e8ecef;font:15px system-ui,sans-serif}
h1{font-size:18px;margin:0 0 6px}p{margin:0 0 16px;color:#aab2ba}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:13px ui-monospace,monospace}</style>
<h1>Getting Synapse from Razer</h1>
<p>Only the first start does this. Synapse opens when it is done.</p><pre></pre>`;

let code = 1; // closing the window early counts as not done
let child;
app.setName('Razer Synapse');
app.on('window-all-closed', () => {
  child?.kill();
  app.exit(code);
});

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 620, height: 380, autoHideMenuBar: true, webPreferences: { sandbox: true, partition: 'first-start' } });
  await win.loadURL(`data:text/html,${encodeURIComponent(page)}`);
  let text = '';
  const show = (more) => {
    process.stdout.write(more);
    // A line of progress takes the place of the one before it.
    text = (text + more).replace(/( +\d+ %\n)(?= +\d+ %\n)/g, '');
    if (!win.isDestroyed()) win.webContents.executeJavaScript(`document.querySelector('pre').textContent = ${JSON.stringify(text)}; scrollTo(0, 1e6)`).catch(() => {});
  };
  child = spawn(process.argv[2], [], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => show(String(d)));
  child.stderr.on('data', (d) => show(String(d)));
  child.on('error', (e) => show(`${e.message}\n`));
  child.on('close', (c) => {
    if (win.isDestroyed()) return;
    if (c === 0) {
      code = 0;
      win.close();
    } else show('\nThis did not work. Close this window and start Synapse again to retry.\n');
  });
});
