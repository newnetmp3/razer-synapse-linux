'use strict';

// Stands in for chroma_native_sdk.dll, through which Synapse's Visualizer uses
// Chroma like any other program.
const { service } = require('../chroma');
const { RESULT, VISUALIZER } = require('../chroma/service');
const { VERSION } = require('../chroma/rest');

let session = null;

function close() {
  if (session) service.close(session);
  session = null;
}

function request(json) {
  const { action, payload } = JSON.parse(json);
  if (action === 'init') {
    close();
    session = service.open({ ...payload, title: VISUALIZER.title }, { name: VISUALIZER.name, expires: false });
    return { result: session ? RESULT.OK : RESULT.INVALID };
  }
  if (action === 'create_effect') {
    if (!session) return { result: RESULT.NOT_FOUND };
    // It draws for models without a stand-in too; those are left out.
    const results = [].concat(payload).map((e) => service.show(session, e.device_type, e.effect, e.param));
    return { result: results.find((r) => r !== RESULT.OK && r !== RESULT.NOT_SUPPORTED) || RESULT.OK };
  }
  return { result: RESULT.NOT_SUPPORTED };
}

function api(json) {
  try {
    return JSON.stringify(request(json));
  } catch (e) {
    console.log(`[synapse-linux] Chroma: ${e.message}`);
    return JSON.stringify({ result: RESULT.INVALID });
  }
}

module.exports = {
  GetDLLVersion: () => '1.6.0.0',
  GetChromaSDKVersion: () => VERSION,
  Init() {},
  Terminate: close,
  FreeMalloc() {},
  JsonApi: api,
  JsonApiNoReturn(json) {
    api(json);
  },
};
