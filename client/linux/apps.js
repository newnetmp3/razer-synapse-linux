'use strict';

// The files Razer's installer page saves (its "Apps" folder), and the
// Windows-style paths the pages use for them.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Finds a path written the Windows way: either slash, any case. The part
// that does not exist yet is kept as it was given.
function resolve(name) {
  const parts = String(name).split(/[\\/]+/).filter(Boolean);
  let at = '/';
  for (const part of parts) {
    let next = path.join(at, part);
    if (!fs.existsSync(next)) {
      let entries = [];
      try {
        entries = fs.readdirSync(at);
      } catch {}
      const match = entries.find((e) => e.toLowerCase() === part.toLowerCase());
      if (match) next = path.join(at, match);
    }
    at = next;
  }
  return at;
}

class Apps {
  constructor(root) {
    this.root = root;
  }

  // The names come from a web page, so they must stay inside the folder.
  path(folder, file) {
    const parts = [folder, ...String(file).split(/[\\/]+/)].filter((p) => p !== '');
    if (parts.length < 2 || parts.some((p) => p === '.' || p === '..' || /[\\/\0]/.test(p))) throw new Error('invalid path');
    return resolve(path.join(this.root, ...parts));
  }

  add(folder, file, data) {
    const to = this.path(folder, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  }

  remove(folder, file) {
    fs.rmSync(this.path(folder, file), { force: true });
  }

  // [{ "Synapse": [{ "name": "153\\Drivers\\x.exe", "sha256": "…" }] }]
  // The pages take the first entry for the folder they named, so nothing else
  // may be in the answer then.
  list(folder) {
    const files = (dir, prefix) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return files(p, `${prefix}${e.name}\\`);
        if (!e.isFile()) return [];
        return { name: prefix + e.name, sha256: crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').toUpperCase() };
      });
    if (folder) {
      const dir = path.dirname(this.path(folder, 'x'));
      return [{ [folder]: fs.existsSync(dir) ? files(dir, '') : [] }];
    }
    if (!fs.existsSync(this.root)) return [];
    return fs
      .readdirSync(this.root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({ [e.name]: files(path.join(this.root, e.name), '') }));
  }
}

// Razer's Windows drivers, by the names its pages use: PID0099Drv, or a file
// like PID0099Drv_v0.1.5.0.exe. Linux needs none of them.
const isWindowsDriver = (name) => /(^|[\\/])PID[0-9A-F]{4}\w*Drv(_v[\d.]+\.exe)?$/i.test(String(name));

// The setup programs that the installation of Synapse or the Chroma app insists
// on. For Synapse: hardware information (CPU-Z), a serial port driver and the
// game manager service. For Chroma: the services through which Windows games,
// other makers' devices and streams reach it, haptics, and an updater.
const HELPERS = [
  'RazerAppEngine-cpuz-Setup-', 'RzComDriver_', 'RazerGameManager_',
  'Razer_Chroma_SDK_Core_', 'Razer_Chroma_SDK_Devices_', 'Razer_Chroma_Connect_SDK_Core_', 'Razer_Chroma_Stream_',
  'RazerAppEngine-InterHaptics-Setup-', 'RazerExperienceService-Setup-', 'RGSUpdaterInstaller-',
];
const HELPER = new RegExp(`(^|[\\\\/])(${HELPERS.join('|')})v?[\\d.]+(-win64)?\\.exe$`, 'i');
const isWindowsHelper = (name) => HELPER.test(String(name));

// The names under which the pages ask whether those are installed. After a
// "no", they install everything again each time the app opens.
const NAMES = ['RzComDriver', 'RazerGameManager', 'Razer Chroma SDK Core', 'Razer Chroma SDK Devices', 'Razer Chroma Broadcast SDK', 'Razer Chroma Stream'];
const isSkipped = (name) => isWindowsDriver(name) || NAMES.includes(String(name));

module.exports = { Apps, resolve, isWindowsDriver, isWindowsHelper, isSkipped };
