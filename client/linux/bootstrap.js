// Linux entry point for Razer Synapse 4's client.
//
// synapse-setup unpacks the client from Razer's package. This file makes
// the environment it expects, swaps its Windows-only native modules for the
// ones in shims/, and then runs the client's own main script.
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { app, session, dialog } = require('electron');

const env = require('./env');
const patches = require('./patches');
const processes = require('./processes');
const requests = require('./requests');
const shims = require('./shims');

const clientDir = path.join(env.appDir, 'electron');
if (!fs.existsSync(path.join(clientDir, 'main.js'))) {
  console.error('Synapse is not imported yet. Run synapse-setup first.');
  app.exit(1);
  process.exit(1);
}

for (const d of [env.profileDir, env.programsDir, env.runDir]) fs.mkdirSync(d, { recursive: true });
process.env.LOCALAPPDATA = env.profileDir;
process.env.APPDATA = env.profileDir;
process.env.programFiles = env.programsDir;
process.env.ProgramW6432 = env.programsDir;
process.env.USERNAME ??= process.env.USER ?? '';

app.setName('Razer Synapse');
app.setAppPath(env.appDir);

const windowsOnly = require('./windows-only');
windowsOnly.install();

// Without a listener Electron shows a dialog for every uncaught error.
process.on('uncaughtException', (e) => console.error('[synapse-linux] uncaught:', e));

// The client hides its windows when it is asked to close, so a request to
// stop from the system gets a few seconds and is then carried out. Electron
// installs its own signal handlers when it starts, hence the wait.
app.whenReady().then(() => {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      setTimeout(() => app.exit(0), 2000);
      app.quit();
    });
  }
});

app.on('session-created', requests.install);

// At startup the client deletes saved files of products that have no folder in
// its installation.
for (const product of ['Common', 'Synapse', 'ChromaApp']) {
  fs.mkdirSync(path.join(env.programsDir, 'Razer', 'RazerAppEngine', 'Apps', product), { recursive: true });
}

if (require('./devices').blockedByOpenRazer) {
  const message = 'Synapse cannot use your mouse while OpenRazer is running.';
  const detail = 'Close Synapse, turn OpenRazer off with "systemctl --user mask --now openrazer-daemon", then start Synapse again.';
  console.warn(`[synapse-linux] ${message}`);
  app.whenReady().then(() => dialog.showMessageBox({ type: 'warning', title: 'Razer Synapse', message, detail }));
}

// Razer's installer page stops on anything but Windows and macOS. The rest of
// the client is told it runs on Windows, so the pages are too.
app.userAgentFallback = app.userAgentFallback.replace(/\(X11; [^)]*\)/, '(Windows NT 10.0; Win64; x64)');

// The client looks for its DLLs where Razer's installer puts them, and loads
// only those it finds. The files just have to exist; shims/ffi.js supplies
// what is in them.
const { ENGINE_VERSION } = require(path.join(clientDir, 'engineVersion.js'));
for (const dir of [path.join(env.programsDir, 'Razer', 'RazerAppEngine', `app-${ENGINE_VERSION}`, 'CommonDLL'), path.join(env.appDir, 'CommonDLL')]) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['SysUtilsNative.dll', 'mapping_engine.dll', 'simple_service.dll']) {
    fs.closeSync(fs.openSync(path.join(dir, f), 'a'));
  }
}

// The preload runs in the pages' processes, which load it by path.
const preload = path.join(env.runDir, 'preload.js');
fs.writeFileSync(preload, patches.apply(fs.readFileSync(path.join(clientDir, 'preload.js'), 'utf8')));

const inClient = (file) => !!file && file.startsWith(clientDir + path.sep);

const load = Module._load;
let electron;
Module._load = function (request, parent, isMain) {
  if (parent && inClient(parent.filename)) {
    if (Object.hasOwn(shims, request)) return shims[request]();
    if (request === 'electron') return (electron ||= windowsOnly.withSizedWindows(load.call(this, request, parent, isMain)));
    if (request === 'child_process' || request === 'node:child_process') return processes;
  }
  return load.call(this, request, parent, isMain);
};

const compileJs = Module._extensions['.js'];
Module._extensions['.js'] = function (module, filename) {
  if (!inClient(filename)) return compileJs(module, filename);
  let src = patches.apply(fs.readFileSync(filename, 'utf8'));
  src = src.replace(/\b\w+\.join\(__dirname,"(?:\.\.\/)*preload\.js"\)/g, JSON.stringify(preload));
  module._compile(src, filename);
};

app.whenReady().then(() => requests.install(session.defaultSession));

if (process.env.SYNAPSE_LINUX_DEBUG_DIR) require('./debug').install(process.env.SYNAPSE_LINUX_DEBUG_DIR);

// Open Synapse unless something else was asked for.
if (!process.argv.some((a) => a.startsWith('--url-params'))) process.argv.push('--url-params=apps=synapse');

require(path.join(clientDir, 'main.js'));

// After the client, which takes such rules off its command line so that nobody
// can redirect it from outside. These only choose between Razer's own servers.
require('./servers').install(app);
