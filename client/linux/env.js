'use strict';

const os = require('os');
const path = require('path');

function xdg(name, fallback) {
  const v = process.env[name];
  return v && path.isAbsolute(v) ? v : path.join(os.homedir(), fallback);
}

const dataDir = path.join(xdg('XDG_DATA_HOME', '.local/share'), 'razer-synapse-linux');

const profileDir = path.join(dataDir, 'profile');

module.exports = {
  configDir: xdg('XDG_CONFIG_HOME', '.config'),
  dataDir,
  appDir: path.join(dataDir, 'app'),
  // Stands in for %LOCALAPPDATA%: the client keeps its profile and logs here.
  profileDir,
  // Files Razer's installer page saves.
  appsDir: path.join(profileDir, 'Razer', 'RazerAppEngine', 'User Data', 'Apps'),
  // Stands in for "C:\Program Files".
  programsDir: path.join(dataDir, 'programs'),
  runDir: path.join(dataDir, 'run'),
};
