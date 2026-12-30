'use strict';

// Stands in for simple_service.dll (audio devices, launching programs).
const { answer } = require('../shims/ffi');

const env = require('../env');
const { Apps, isWindowsDriver, isWindowsHelper } = require('../apps');

const apps = new Apps(env.appsDir);
let registered = false;

// Does something with the saved files and answers whether it worked.
function attempt(done, work) {
  try {
    ok(done, work());
  } catch (e) {
    answer(done, false, e.message);
  }
}

// Nothing is ever run. The setup programs of Windows drivers and helpers count
// as done, or Synapse's installation fails; any other program is refused.
function launch(_folder, file, _params, done) {
  const skip = isWindowsDriver(file) || isWindowsHelper(file);
  console.log(`[synapse-linux] ${skip ? 'not needed on Linux' : 'refused to run'}: ${file}`);
  if (skip) ok(done, 0);
  else answer(done, false, 'Windows programs are not run on Linux');
}

const ok = (cb, ...values) => answer(cb, true, '', ...values);

module.exports = {
  simpleServiceInitialize: (cb) => setImmediate(cb),
  simpleServiceShutdown: (cb) => setImmediate(cb),
  setAppsServiceEventCallback: (_cb, done) => ok(done),
  setAudioServiceEventCallback: (_cb, done) => ok(done),
  // The installer page asks for up to five seconds whether this has worked.
  registerAppsServiceEvent(done) {
    registered = true;
    ok(done);
  },
  unregisterAppsServiceEvent(done) {
    registered = false;
    ok(done);
  },
  isAppsServiceEventRegistered: () => registered,
  simpleGetVersionInfo: (done) => ok(done, JSON.stringify({ 'Simple Service Version': '1.2.2.3' })),
  simpleGetUserApps: (name, done) => attempt(done, () => JSON.stringify(apps.list(name))),
  simpleAddUserAppFile: (folder, file, data, _size, done) => attempt(done, () => apps.add(folder, file, data)),
  simpleRemoveUserAppFile: (folder, file, _hash, done) => attempt(done, () => apps.remove(folder, file)),
  simpleLaunchUserAppProcess: launch,
  simpleLaunchUserAppElevated: launch,
  simpleEnumerateAudioDevices: (done) => ok(done, '[]'),
  simpleRegisterAudioDeviceStateChangedEvent: (done) => ok(done),
  simpleUnregisterAudioDeviceStateChangedEvent: (done) => ok(done),
};
