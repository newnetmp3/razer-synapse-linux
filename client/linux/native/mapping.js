'use strict';

// Stands in for mapping_engine.dll (remapping, macros, Hypershift). The mouse
// carries out its button assignments by itself, so nothing is remapped here.
// What the mouse cannot do (macros, text, launching) does not work yet.
const { answer } = require('../shims/ffi');
const { buttons, notices } = require('../devices');
const { Shortcuts } = require('./shortcuts');

const devices = new Map();
const storage = new Map();
const key = (info) => `${info.productId}-${info.containerId}`;

const shortcuts = new Shortcuts(buttons, {
  unsupported(m) {
    console.log(`[synapse-linux] not supported yet: ${m.inputID} as ${m.outputType}`);
    const { Notification } = require('electron');
    if (Notification.isSupported()) new Notification({ title: 'Razer Synapse', body: 'This button assignment does not work on Linux yet. The button keeps what it did before.' }).show();
  },
});
let changed;

// Waits until Synapse has sent its own assignments to the mouse.
function settings(k, v) {
  if (!/^synapse_153_/.test(k)) return;
  clearTimeout(changed);
  changed = setTimeout(() => {
    try {
      shortcuts.update(JSON.parse(v));
    } catch (e) {
      console.log(`[synapse-linux] button settings: ${e.message}`);
    }
  }, 700);
}

const ok = (cb, ...values) => answer(cb, true, '', ...values);
// (deviceJson, callback) functions that only turn event delivery on or off.
const accept = (_device, cb) => ok(cb);
const acceptAll = (cb) => ok(cb);

// What a device reports by itself, such as a new battery level.
const listeners = new Map();
notices.on('notice', (product, report) => {
  for (const { info, json, onEvent } of listeners.values()) if (info.productId === product) onEvent(json, 0, JSON.stringify([...report]), Date.now());
});

const lib = {
  enableMapping: (cb) => ok(cb),
  disableMapping: (cb) => ok(cb),
  mappingEngineInitialize: (cb) => setImmediate(cb),
  mappingEngineShutdown: (cb) => setImmediate(cb),
  addUsbDevice(json, onEvent, cb) {
    const info = JSON.parse(json);
    devices.set(key(info), info);
    ok(cb, json);
    // The client waits for the driver to report the device as ready. Its
    // callback takes the device, event type 5 (device event), the event and
    // a time.
    setTimeout(() => onEvent(json, 5, JSON.stringify({ type: 'info', info: 'driver ready' }), Date.now()), 20);
  },
  // Headsets are added this way.
  addUsbDeviceWithoutFilterDriver(json, onEvent, cb) {
    lib.addUsbDevice(json, onEvent, cb);
  },
  removeUsbDevice(json, cb) {
    devices.delete(key(JSON.parse(json)));
    listeners.delete(key(JSON.parse(json)));
    ok(cb, json);
  },
  localStorageSetItem(k, v, cb) {
    storage.set(k, v);
    settings(k, v);
    ok(cb, k);
  },
  localStorageDeleteItem(k, cb) {
    storage.delete(k);
    ok(cb, k);
  },
  localStorageDeleteAllItems(cb) {
    storage.clear();
    ok(cb);
  },
};

for (const f of ['InputNotification', 'HardwareEvent', 'UnsupportedMapping']) {
  lib[`register${f}`] = accept;
  lib[`unregister${f}`] = accept;
}
for (const f of ['AudioServiceEvent', 'DeviceModeChangedEvent', 'GlobalShortcutEnableEvent', 'MacroRecorderEvent', 'BigDataEvent']) {
  lib[`register${f}`] = acceptAll;
  lib[`unregister${f}`] = acceptAll;
}
// set...Callback(callback, answer) or set...Callback(device, callback, answer).
for (const f of ['InputNotification', 'HardwareEvent', 'UnsupportedMapping', 'InputRedirect', 'MouseMoveRedirect', 'SpeakerVolumeChanged', 'MicrophoneVolumeChanged', 'DefaultMicrophoneDeviceChanged', 'DefaultSpeakerDeviceChanged', 'DeviceModeChangedEvent', 'GlobalShortcutEvent', 'GlobalShortcutEnableEvent', 'GlobalShortcutUnsupportedMapping', 'MacroRecorderEvent', 'BigDataEvent', 'InputMonitoring', 'KeepAlive']) {
  lib[`set${f}Callback`] = (...args) => ok(args[args.length - 1]);
}

lib.setHardwareEventCallback = (json, onEvent, cb) => {
  const info = JSON.parse(json);
  listeners.set(key(info), { info, json, onEvent });
  ok(cb, json);
};
lib.unregisterHardwareEvent = (json, cb) => {
  listeners.delete(key(JSON.parse(json)));
  ok(cb, json);
};

module.exports = lib;
