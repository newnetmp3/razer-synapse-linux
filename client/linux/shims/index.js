'use strict';

const { EventEmitter } = require('events');

// Any property is a function that does nothing.
const inert = (extra = {}) => new Proxy(extra, { get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : () => undefined) });

function unavailable(what) {
  return () => {
    throw new Error(`${what} is not available on Linux yet`);
  };
}

// Native modules the client loads, and what it gets here instead.
module.exports = {
  'ffi-napi-rz': () => require('./ffi'),
  'node-rz-hid': () => require('./hid'),
  'rz-usb-detect': () => require('./usb-detect'),
  '@sentry/electron/main': () => inert(),
  '@sentry/node': () => inert(),
  'mjpeg-hotpatch': () => ({ forceMjpegPriority() {} }),
  // The client handles this error itself and turns Bluetooth off.
  'node-ble-rz': unavailable('Bluetooth'),
  'node-rz-ble-endpoint-detection': () => Object.assign(new EventEmitter(), { startMonitoring() {}, stopMonitoring() {}, find: async () => [] }),
  'serialport-rz': () => ({ SerialPort: class extends EventEmitter { static list = async () => []; } }),
  'node-rz-wifi': () => ({ init() {}, scan: async () => [], getCurrentConnections: async () => [], connect: async () => unavailable('Wi-Fi setup')() }),
  'node-rz-notification': () => inert({ getNotificationSetting: () => ({}) }),
};
