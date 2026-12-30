'use strict';

// Starting at login, through an entry in the desktop's autostart folder.
const fs = require('fs');
const path = require('path');
const { configDir } = require('./env');

const file = path.join(configDir, 'autostart', 'razer-synapse.desktop');
// An AppImage's own files are gone once it closes, so the entry names the AppImage.
const program = process.env.SYNAPSE_LINUX_APPIMAGE || path.resolve(__dirname, '../../bin/razer-synapse');

// Quotes a word for an Exec line, which is unescaped twice.
const quote = (s) => `"${s.replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;

// Synapse and the Chroma app share the entry: the page names those to start,
// as in "apps=synapse,chroma-app --launch-force-hidden=synapse".
const APPS = ['synapse', 'chroma-app'];
function appsIn(params) {
  const named = (/^apps=([^& ]*)/.exec(String(params ?? '')) ?? ['', ''])[1].split(',');
  const known = APPS.filter((a) => named.includes(a));
  return (known.length ? known : ['synapse']).join(',');
}

// The arguments are Razer's own for a start without a window. Only known app
// names are taken from the page, so it cannot put anything else in the entry.
const entry = (apps) => `[Desktop Entry]
Type=Application
Name=Razer Synapse
Exec=${quote(program)} --url-params=apps=${apps} --launch-force-hidden=${apps}
Terminal=false
`;

function read() {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

module.exports = {
  file,
  // An entry the user turned off in the desktop's settings stays off.
  enabled: () => /^Exec=/m.test(read() ?? '') && !/^Hidden=true$/m.test(read()),
  set(on, params) {
    const now = read();
    const wanted = entry(appsIn(params));
    if (!on) return fs.rmSync(file, { force: true });
    if (now === wanted || /^Hidden=true$/m.test(now ?? '')) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, wanted);
  },
};
