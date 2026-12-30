'use strict';

// The web interface of the Chroma SDK, through which programs ask for lights:
// http://localhost:54235/razer/chromasdk. Only this computer can reach it.
// It does nothing but set colours.
const http = require('http');
const { RESULT } = require('./service');

const PORT = 54235;
const VERSION = '3.39.0'; // of the interface these answers follow
const MAX_BODY = 256 * 1024;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// A web page must not be able to play with the lights, except Synapse's own
// and those served from this computer. Programs either name no origin or one
// that is not a website.
function allowed(origin) {
  if (!origin || !/^https?:/i.test(origin)) return true;
  try {
    const u = new URL(origin);
    return LOCAL.test(u.host) || u.origin === 'https://apps.razer.com';
  } catch {
    return false;
  }
}

// request({ method, path, body }) -> [status, answer]
function handler(service, port = PORT) {
  return ({ method, path, body }) => {
    const parts = path.split('?')[0].split('/').filter(Boolean);
    if (parts[0] === 'razer' && parts[1] === 'chromasdk' && parts.length === 2) {
      if (method === 'GET') return [200, { core: VERSION, device: VERSION, version: VERSION }];
      if (method !== 'POST') return [405, { result: RESULT.NOT_SUPPORTED }];
      const id = service.open(body);
      return id ? [200, { sessionid: id, uri: `http://localhost:${port}/sid=${id}/chromasdk` }] : [200, { result: RESULT.INVALID }];
    }
    const id = Number(/^sid=(\d+)$/.exec(parts[0])?.[1]);
    if (parts[1] !== 'chromasdk' || parts.length > 3 || !service.touch(id)) return [404, { result: RESULT.NOT_FOUND }];
    const what = parts[2];
    if (!what) return method === 'DELETE' ? [200, { result: service.close(id) }] : [405, { result: RESULT.NOT_SUPPORTED }];
    if (what === 'heartbeat') return [200, { tick: Math.floor(service.now()) }];
    if (what === 'effect') {
      const act = method === 'DELETE' ? (k) => service.forget(id, k) : method === 'PUT' ? (k) => service.showPrepared(id, k) : null;
      if (!act) return [405, { result: RESULT.NOT_SUPPORTED }];
      if (Array.isArray(body.ids)) return [200, { results: body.ids.map((k) => ({ result: act(k) })) }];
      return [200, { result: act(body.id) }];
    }
    if (method === 'PUT') return [200, { result: service.show(id, what, body.effect, body.param) }];
    if (method === 'POST') return [200, service.prepare(id, what, body.effect, body.param)];
    return [405, { result: RESULT.NOT_SUPPORTED }];
  };
}

function serve(service, { port = PORT, log = console.log } = {}) {
  let handle;
  const listener = (req, res) => {
    const { origin, host } = req.headers;
    const send = (status, answer) => {
      const cors = origin && allowed(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'content-type', Vary: 'Origin' } : {};
      res.writeHead(status, { 'Content-Type': 'application/json', ...cors });
      res.end(answer === undefined ? undefined : JSON.stringify(answer));
    };
    // The host is checked so that no website can pass itself off as local.
    if (!LOCAL.test(host || '') || !allowed(origin)) return send(403, { result: 5 });
    if (req.method === 'OPTIONS') return send(204);
    const chunks = [];
    let size = 0;
    req.on('error', () => {});
    req.on('data', (d) => {
      size += d.length;
      if (size <= MAX_BODY) chunks.push(d);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return send(413, { result: RESULT.INVALID });
      let body = {};
      try {
        if (size) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(400, { result: RESULT.INVALID });
      }
      try {
        send(...handle({ method: req.method, path: req.url, body: body && typeof body === 'object' ? body : {} }));
      } catch (e) {
        log(`[synapse-linux] Chroma: ${e.stack}`);
        send(500, { result: RESULT.INVALID });
      }
    });
  };
  const server = http.createServer(listener);
  server.on('error', (e) => log(`[synapse-linux] Chroma: games can't reach port ${port}: ${e.message}`));
  server.listen(port, '127.0.0.1', () => {
    handle = handler(service, server.address().port);
    // Some programs try IPv6 first when they look up "localhost".
    if (!port) return;
    const six = http.createServer(listener).on('error', () => {});
    six.listen(port, '::1');
    server.on('close', () => six.close());
  });
  return server;
}

module.exports = { serve, handler, allowed, VERSION, PORT };
