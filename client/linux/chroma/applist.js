'use strict';

// The local connection through which Synapse's pages see the programs that use
// Chroma and switch them on and off. Razer's SDK service listens on this port.
const http = require('http');
const path = require('path');
const env = require('../env');
const { VERSION } = require('./rest');
const { RESULT } = require('./service');

const PORT = 1337;
const APPS = '/razer/rzapichromasdk';
// Lights of other makers. None can be connected, so that list stays empty.
const DEVICES = '/razer/rzchromabroadcastmanager';
const ORIGIN = 'https://apps.razer.com';

// Answers one request; undefined for one that isn't known.
function answer(service, where, { func, param }) {
  const apps = where === APPS;
  const name = param && param.name;
  // The SDK's own file stands for the switch of the whole list.
  const all = typeof name === 'string' && /\.dll$/i.test(name);
  switch (func) {
    case 'Init':
    case 'UnInit':
      return RESULT.OK;
    case 'GetSDKVersion':
      return VERSION;
    case 'GetAllAppsInfo':
      return apps ? service.list() : [];
    case 'GetAppInfo':
      return (apps && service.list().find((a) => a.name === name)) || null;
    case 'IsEnabled':
      return all ? Number(apps ? service.enabled : service.devicesEnabled) : service.app(name)?.enable ? 1 : 0;
    case 'Enable':
      if (all) apps ? service.setEnabled(param.enable) : service.setDevicesEnabled(param.enable);
      else if (apps) return service.setAppEnabled(name, param.enable);
      return RESULT.OK;
    case 'SetAppList':
      if (apps && Array.isArray(param.appList)) service.setOrder(param.appList);
      return RESULT.OK;
    // About Razer's docks and mice in them, and other makers' devices.
    case 'SetSynapseStatus':
    case 'UpdateAppList':
    case 'SetDockPairedMouse':
    case 'SetAttribute':
    case 'SetSmartLighting':
    case 'SetBroadcastEffect':
    case 'SetBroadcastEffectOnApp':
      return RESULT.OK;
  }
  return undefined;
}

// The reply to a message, as the pages expect it.
function reply(service, where, data) {
  let m;
  try {
    m = JSON.parse(data);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const value = answer(service, where, { func: m.func, param: m.param || {} });
  const token = { id: m.token && m.token.id };
  return JSON.stringify(m.func === 'Init' ? { token, result: value } : { token, return: value === undefined ? RESULT.NOT_SUPPORTED : value });
}

function serve(service, { port = PORT, log = console.log } = {}) {
  // The client brings this library with it.
  const { WebSocketServer } = require(path.join(env.appDir, 'node_modules', 'ws'));
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  server.on('error', (e) => log(`[synapse-linux] Chroma: Synapse can't list programs, port ${port}: ${e.message}`));
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const where = String(req.url).split('?')[0];
    if (req.headers.origin !== ORIGIN || ![APPS, DEVICES].includes(where)) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const listener = (message) => ws.send(JSON.stringify(message));
      if (where === APPS) service.listeners.add(listener);
      ws.on('close', () => service.listeners.delete(listener));
      ws.on('error', () => {});
      ws.on('message', (data) => {
        const text = reply(service, where, data);
        if (text) ws.send(text);
      });
    });
  });
  server.listen(port, '127.0.0.1');
  return server;
}

module.exports = { serve, reply, APPS, DEVICES };
