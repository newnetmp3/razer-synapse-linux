'use strict';

// Stands in for RzLightingEngineApi.dll. Requests and answers are JSON;
// pictures go to the page through the callback it set.
const { LightingEngine, ACTION } = require('../lighting/engine');
const sound = require('../lighting/sound');
const screen = require('../lighting/screen');
const devices = require('../devices');

const EVENT_PREVIEW_FRAME = 256;
const WRAPPED = 1 << 16; // the operating mode in which events carry a name
let callback = null;
let wrapped = false;

const emit = (events) => callback && callback(JSON.stringify(wrapped ? { event: 'onLightingCallback', payload: events } : events));
const engine = new LightingEngine(emit, { sound, screen, onButton: devices.onButton });

function request(json) {
  try {
    const answer = engine.request(JSON.parse(json));
    if (process.env.SYNAPSE_LINUX_DEBUG_DIR) console.log(`[synapse-linux] lighting: ${json.slice(0, 300)} -> ${JSON.stringify(answer).slice(0, 200)}`);
    return answer;
  } catch (e) {
    console.log(`[synapse-linux] lighting: ${e.stack}`);
    return { Status: 1 };
  }
}

module.exports = {
  GetDLLVersion: () => '4.0.55.0',
  FreeMalloc() {},
  // With these Chroma Studio keeps asking for its preview's pictures.
  GetFeatureSet: () => JSON.stringify(['get_current_frame_multiple_devices', 'get_current_frame_via_push']),
  SetOperatingMode(mode) {
    wrapped = !!(mode & WRAPPED);
  },
  SetNodeFFIEvent(cb) {
    callback = cb;
    return true;
  },
  // Pictures are pushed; there is never anything to poll for.
  PollEvents: () => '[]',
  UsePollingMode() {},
  RzLightingApi: (json) => JSON.stringify(request(json)),
  RzLightingApiNoReturn(json) {
    const { devices: shown } = request(json);
    if (shown && shown.length) emit([{ eventId: EVENT_PREVIEW_FRAME, devices: shown }]);
  },
};
