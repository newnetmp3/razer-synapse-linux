'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-linux-'));
process.env.XDG_DATA_HOME = tmp;
test.after(() => fs.rmSync(tmp, { recursive: true }));

const { ChromaService, VISUALIZER } = require('../linux/chroma/service');
const { KINDS, kindOf, paint, picture } = require('../linux/chroma/grids');
const { serve, handler, allowed } = require('../linux/chroma/rest');
const { reply, APPS, DEVICES } = require('../linux/chroma/applist');
const { Spectrum, BARS, RATE } = require('../linux/lighting/spectrum');
const { layout } = require('../linux/lighting/engine');

const RED = 0x0000ff; // blue, green, red
const BLUE = 0xff0000;

// The Basilisk V3's lights: logo, wheel and the strip around it.
const MOUSE = {
  MatrixMaxRow: 7, MatrixMaxCol: 5, DeviceMaxRow: 1, DeviceMaxCol: 3,
  LedMatrix: [{ MatrixPos: [0, 2], DevicePos: [0, 1] }, { MatrixPos: [1, 0], DevicePos: [0, 0] }, { MatrixPos: [2, 4], DevicePos: [0, 2] }],
};

function setup(saved) {
  const s = { t: 0, sent: [], saved: null, told: [] };
  s.service = new ChromaService({ saved, save: (v) => (s.saved = structuredClone(v)), now: () => s.t, timers: false });
  s.service.emit = (e) => s.sent.push(...e);
  s.service.listeners.add((m) => s.told.push(m));
  s.device = s.service.addDevice({ ledConfig: MOUSE, category: 'mouse' });
  s.service.setDeviceState(1);
  s.look = () => {
    s.sent.length = 0;
    s.service.tick();
    return s.sent[0]?.frame;
  };
  return s;
}

test("a program's colours reach the lights, as red, green, blue", () => {
  const s = setup();
  const id = s.service.open({ title: 'Game' });
  assert.equal(s.service.show(id, 'mouse', 'CHROMA_STATIC', { color: RED }), 0);
  assert.deepEqual(s.look(), [255, 0, 0, 255, 0, 0, 255, 0, 0]);
  assert.deepEqual({ ...s.sent[0], frame: 0 }, { eventId: 2, payload: 1, device_handle: s.device, regionId: 0, numRow: 1, numCol: 3, frame: 0 });
  assert.equal(s.look(), undefined, 'the same picture is not sent twice');
  s.t = 1100;
  assert.ok(s.look(), 'until a second has passed');
});

test('each light of the mouse follows the nearest one on the grid', () => {
  const s = setup();
  const id = s.service.open({ title: 'Game' });
  const grid = Array.from({ length: 9 }, () => new Array(7).fill(0));
  grid[2][3] = RED; // wheel
  for (let r = 1; r < 8; r++) grid[r][6] = BLUE; // right side
  assert.equal(s.service.show(id, 'mouse', 'CHROMA_CUSTOM2', grid), 0);
  assert.deepEqual(s.look(), [0, 0, 0, 255, 0, 0, 0, 0, 255]);
});

test('a row of colours is stretched over the lights of a headset', () => {
  const six = { leds: [0, 1, 2, 3, 4, 5].map((index) => ({ row: 0, col: 0, index })), numRow: 1, numCol: 6, rows: 4, cols: 4 };
  const p = picture('headset', 'CHROMA_CUSTOM', [1, 2, 3, 4, 5]);
  assert.deepEqual(paint('headset', six, p).filter((_, i) => i % 3 === 0), [1, 1, 2, 3, 4, 5]);
});

test('keys stand where the program put them, also on the large grid', () => {
  const config = { MatrixMaxRow: 6, MatrixMaxCol: 22, DeviceMaxRow: 6, DeviceMaxCol: 22, LedMatrix: [{ MatrixPos: [2, 3], DevicePos: [2, 3] }] };
  const device = layout(config, 0);
  for (const [effect, rows, cols, r, c] of [['CHROMA_CUSTOM', 6, 22, 2, 3], ['CHROMA_CUSTOM2', 8, 24, 3, 4]]) {
    const grid = Array.from({ length: rows }, () => new Array(cols).fill(0));
    grid[r][c] = RED;
    assert.equal(paint('keyboard', device, picture('keyboard', effect, grid))[(2 * 22 + 3) * 3], 255);
  }
  const color = Array.from({ length: 6 }, () => new Array(22).fill(BLUE));
  const key = Array.from({ length: 6 }, () => new Array(22).fill(0));
  key[0][1] = 0x01000000 | RED;
  const p = picture('keyboard', 'CHROMA_CUSTOM_KEY', { color, key });
  assert.deepEqual(p.colors.slice(0, 2), [BLUE, RED]);
});

test('nonsense is refused and dark is dark', () => {
  for (const bad of [undefined, [], 'x', [[]], new Array(5000).fill(0)]) assert.equal(picture('mouse', 'CHROMA_CUSTOM', bad), undefined);
  assert.equal(picture('mouse', 'CHROMA_WAVE', {}), undefined);
  assert.equal(picture('mouse', 'CHROMA_NONE'), null);
  const s = setup();
  const id = s.service.open({ title: 'Game' });
  assert.equal(s.service.show(id, 'constructor', 'CHROMA_NONE'), 50);
  assert.equal(s.service.show(99, 'mouse', 'CHROMA_NONE'), 1168);
  assert.deepEqual(s.look(), new Array(9).fill(0));
  assert.equal(s.service.open({}), null);
});

test('devices are told apart by the names Synapse gives them', () => {
  assert.deepEqual(['mouse', 'audio', 'mousemat', 'keyboard', 'keypad', 'accessory', undefined].map(kindOf), ['mouse', 'headset', 'mousepad', 'keyboard', 'keypad', 'chromalink', 'chromalink']);
  assert.ok(Object.hasOwn(KINDS, kindOf('constructor')));
});

test('the first allowed program in the list has the lights', () => {
  const s = setup();
  const visualizer = s.service.open({ title: VISUALIZER.title }, { name: VISUALIZER.name, expires: false });
  const game = s.service.open({ title: 'Game', category: 'game' });
  s.service.show(visualizer, 'mouse', 'CHROMA_STATIC', { color: BLUE });
  s.service.show(game, 'mouse', 'CHROMA_STATIC', { color: RED });
  assert.equal(s.look()[0], 255, 'a new program goes ahead of the Visualizer');
  s.service.setOrder([VISUALIZER.name, 'Game']);
  assert.equal(s.look()[2], 255);
  s.service.setAppEnabled(VISUALIZER.name, 0);
  assert.equal(s.look()[0], 255);
  s.service.setEnabled(0);
  assert.equal(s.look(), undefined);
  assert.deepEqual(s.told.at(-1), { type: 2, value: 0 });
  // What was chosen is still so the next time.
  const next = new ChromaService({ saved: s.saved, timers: false });
  assert.equal(next.enabled, false);
  assert.deepEqual(next.list().map((a) => [a.name, a.enable, a.running]), [[VISUALIZER.name, 0, 0], ['Game', 1, 0]]);
});

test('a program that falls silent loses the lights, the Visualizer does not', () => {
  const s = setup();
  s.service.open({ title: 'Game' });
  s.service.open({ title: VISUALIZER.title }, { name: VISUALIZER.name, expires: false });
  s.t = 16000;
  assert.deepEqual(s.service.list().map((a) => a.running), [0, 1]);
});

test('games use the web interface as on Windows', async (t) => {
  const s = setup();
  const server = serve(s.service, { port: 0, log() {} });
  t.after(() => server.close());
  await new Promise((r) => server.on('listening', r));
  const base = `http://localhost:${server.address().port}`;
  const ask = async (method, url, body, headers = {}) => {
    const r = await fetch(url, { method, body: body && JSON.stringify(body), headers });
    return [r.status, r.status === 204 ? null : await r.json(), r.headers];
  };
  assert.ok((await ask('GET', `${base}/razer/chromasdk`))[1].version);
  const [, { sessionid, uri }] = await ask('POST', `${base}/razer/chromasdk`, { title: 'Game', category: 'game', device_supported: ['mouse'] });
  assert.ok(sessionid && uri.startsWith(base));
  assert.deepEqual((await ask('PUT', `${uri}/mouse`, { effect: 'CHROMA_STATIC', param: { color: RED } }))[1], { result: 0 });
  assert.equal(s.look()[0], 255);
  const [, made] = await ask('POST', `${uri}/mouse`, { effect: 'CHROMA_STATIC', param: { color: BLUE } });
  assert.equal(made.result, 0);
  assert.equal(s.look(), undefined, 'a prepared effect is not shown yet');
  assert.deepEqual((await ask('PUT', `${uri}/effect`, { id: made.id }))[1], { result: 0 });
  assert.equal(s.look()[2], 255);
  assert.deepEqual((await ask('DELETE', `${uri}/effect`, { ids: [made.id, 'x'] }))[1], { results: [{ result: 0 }, { result: 1168 }] });
  assert.ok('tick' in (await ask('PUT', `${uri}/heartbeat`))[1]);
  // Websites can't get in, neither openly nor under another name.
  assert.equal((await ask('GET', `${base}/razer/chromasdk`, null, { Origin: 'https://example.com' }))[0], 403);
  assert.equal((await ask('OPTIONS', `${base}/razer/chromasdk`, null, { Origin: 'https://apps.razer.com' }))[2].get('access-control-allow-origin'), 'https://apps.razer.com');
  const status = await new Promise((r) => require('http').get({ port: server.address().port, host: '127.0.0.1', path: '/razer/chromasdk', headers: { Host: 'example.com' } }, (x) => r(x.resume().statusCode)));
  assert.equal(status, 403);
  assert.deepEqual((await ask('DELETE', uri))[1], { result: 0 });
  assert.equal((await ask('PUT', `${uri}/heartbeat`))[0], 404);
  assert.equal(s.look(), undefined);
});

test('who may use the web interface', () => {
  assert.deepEqual([undefined, 'file://', 'null', 'http://localhost:8080', 'https://apps.razer.com', 'https://apps.razer.com.example.com', 'http://localhost.example.com', 'https://razer.com'].map(allowed), [true, true, true, true, true, false, false, false]);
  const h = handler(setup().service);
  assert.equal(h({ method: 'PUT', path: '/sid=1/chromasdk/../../x', body: {} })[0], 404);
  assert.equal(h({ method: 'GET', path: '/', body: {} })[0], 404);
});

test('Synapse lists the programs and switches them', () => {
  const s = setup();
  s.service.open({ title: 'Game', category: 'game' });
  const ask = (func, param, where = APPS) => JSON.parse(reply(s.service, where, JSON.stringify({ func, param, token: { id: 7, param } })));
  assert.deepEqual(ask('Init', { appid: 'x' }), { token: { id: 7 }, result: 0 });
  assert.deepEqual(ask('GetAllAppsInfo').return[0], { name: 'Game', title: 'Game', category: 2, enable: 1, running: 1, icon: 'null' });
  assert.deepEqual(ask('GetAllAppsInfo', {}, DEVICES).return, []);
  assert.equal(ask('IsEnabled', { name: 'RzChromaSDK.dll' }).return, 1);
  ask('Enable', { name: 'RzChromaSDK.dll', enable: 0 });
  assert.equal(ask('IsEnabled', { name: 'RzChromaSDK.dll' }).return, 0);
  assert.equal(ask('IsEnabled', { name: 'RzChromaBroadcastManager.dll' }, DEVICES).return, 1);
  ask('Enable', { name: 'Game', enable: false });
  assert.equal(ask('GetAppInfo', { name: 'Game' }).return.enable, 0);
  ask('SetAppList', { numApp: 1, appList: [VISUALIZER.name] });
  assert.deepEqual(ask('GetAllAppsInfo').return.map((a) => a.name), [VISUALIZER.name, 'Game']);
  assert.equal(ask('Something').return, 50);
  assert.equal(reply(s.service, APPS, 'x'), null);
  assert.equal(reply(s.service, APPS, 'null'), null);
});

test('the Visualizer shows low notes on the left and falls back in silence', () => {
  const tone = (hz) => {
    const b = Buffer.alloc(9600 * 2);
    for (let i = 0; i < 9600; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / RATE)), i * 2);
    return b;
  };
  const loudest = (hz) => {
    const s = new Spectrum();
    s.add(tone(hz));
    const bars = s.look(40);
    assert.equal(bars.length, BARS);
    assert.ok(bars.every((v) => v >= 0 && v <= 1));
    return bars.indexOf(Math.max(...bars));
  };
  assert.ok(loudest(60) < 30 && loudest(1000) > 120 && loudest(1000) < 150 && loudest(10000) > 215);
  const s = new Spectrum();
  s.add(tone(440).subarray(0, 9601)); // half a sample waits for the rest
  s.add(tone(440).subarray(9601));
  const before = Math.max(...s.look(40));
  const after = Math.max(...s.look(40));
  assert.ok(after < before && after > 0);
  for (let i = 0; i < 100; i++) s.look(40);
  assert.equal(Math.max(...s.look(40)), 0);
});
