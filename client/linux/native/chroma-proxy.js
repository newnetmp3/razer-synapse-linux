'use strict';

// Stands in for RzChromaSDKProxy.dll, which brings the pictures of programs
// that use Chroma to Synapse. Requests and answers are JSON.
const chroma = require('../chroma');

const ACTION = { INIT: 1, UNINIT: 2, REMOVE_DEVICE: 4, INVOKE: 5 };
const { service } = chroma;

function invoke({ func, param = {} }) {
  switch (func) {
    case 'AddDevice': {
      const handle = service.addDevice(param);
      return handle ? { Status: 0, result: 0, return: { device_handle: handle } } : { Status: 0, result: 1, return: {} };
    }
    case 'SetDeviceState':
      service.setDeviceState(param.enable, param.device_handle);
      return { Status: 0, result: 0, return: {} };
    case 'MoveDevices': // every kind of device has a picture of its own here
      return { Status: 0, result: 0, return: {} };
  }
  return { Status: 1, result: 50, return: {} };
}

function request(json) {
  try {
    const a = JSON.parse(json);
    switch (a.Action) {
      // The page adds its devices anew each time it has loaded.
      case ACTION.INIT:
      case ACTION.UNINIT:
        service.devices.clear();
        return { Status: 0, numDevice: 0 };
      case ACTION.REMOVE_DEVICE:
        service.removeDevice(a.device_handle);
        return { Status: 0 };
      case ACTION.INVOKE:
        return invoke(JSON.parse(a.message));
    }
  } catch (e) {
    console.log(`[synapse-linux] Chroma: ${e.stack}`);
  }
  return { Status: 1 };
}

module.exports = {
  FreeMalloc() {},
  SetNodeFFIEvent(cb) {
    service.emit = cb && ((events) => cb(JSON.stringify({ event: 'onChromaSdkLightingCallback', payload: events })));
    if (cb) chroma.start();
    return true;
  },
  RzChromaSDKProxy: (json) => JSON.stringify(request(json)),
  // Pictures are pushed; there is never anything to poll for.
  PollEvents: () => '[]',
  UsePollingMode() {},
  SetOperatingMode() {},
};
