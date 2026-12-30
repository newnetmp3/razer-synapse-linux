'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ffi = require('../linux/shims/ffi');
const patches = require('../linux/patches');
const processes = require('../linux/processes');
const { install, isBlocked } = require('../linux/requests');
const { SimulatedMouse } = require('../linux/devices/simulated');
const { checksum } = require('../linux/devices/protocol');

function request(cls, cmd, size, args = []) {
  const r = Buffer.alloc(91);
  [r[2], r[6], r[7], r[8]] = [0x1f, size, cls, cmd];
  Buffer.from(args).copy(r, 9);
  r[89] = checksum(r.subarray(1));
  return r;
}

function ask(mouse, ...req) {
  assert.equal(mouse.sendFeatureReport(request(...req)), 91);
  const res = mouse.getFeatureReport(0, 91);
  assert.equal(res.length, 91);
  assert.equal(res[89], checksum(res.subarray(1)));
  return res.subarray(1);
}

test('the simulated mouse reports its firmware and keeps settings', () => {
  const m = new SimulatedMouse();
  const fw = ask(m, 0, 0x81, 2);
  assert.equal(fw[0], 2);
  assert.deepEqual([...fw.subarray(8, 10)], [2, 0]);
  ask(m, 4, 0x05, 7, [1, 0x03, 0x20, 0x03, 0x20, 0, 0]);
  assert.deepEqual([...ask(m, 4, 0x85, 7).subarray(8, 13)], [1, 0x03, 0x20, 0x03, 0x20]);
});

test('the simulated mouse refuses reports of the wrong size', () => {
  assert.equal(new SimulatedMouse().sendFeatureReport(Buffer.alloc(10)), -1);
});

test('patches take the Windows branches with Linux paths', () => {
  const src = 'x="win32"===process.platform?process.env.LOCALAPPDATA+"\\\\Razer\\\\RazerAppEngine\\\\User Data":0;y="rzAppEngine.ico"';
  assert.equal(patches.apply(src), 'x="win32"==="win32"?process.env.LOCALAPPDATA+"/Razer/RazerAppEngine/User Data":0;y="rzAppEngine.png"');
});

test('a click on the tray icon opens the app in use', () => {
  const out = patches.apply('hn=new t(Ao),hn.on("click",Jn),zn=1');
  const opens = (appLaunchedList) => {
    let click, args;
    const modules = { electron: { app: { emit: (_event, _e, argv) => (args = argv) } }, './lib/globalNodeVar': { appLaunchedList } };
    class t { on(_event, f) { click = f; } }
    new Function('t', 'Ao', 'require', `let hn,zn;${out}`)(t, 0, (name) => modules[name]);
    click();
    return args[1];
  };
  assert.equal(opens(['synapse']), '--url-params=apps=synapse');
  assert.equal(opens([]), '--url-params=apps=synapse');
  assert.equal(opens(['chroma-app']), '--url-params=apps=chroma-app');
  assert.equal(opens(['synapse', 'chroma-app']), '--url-params=apps=synapse');
});

test('only Sentry is blocked', () => {
  assert.ok(isBlocked('https://o72136.ingest.us.sentry.io/api/1/envelope/'));
  assert.ok(!isBlocked('https://apps.razer.com/?x=sentry.io'));
  assert.ok(!isBlocked('https://notsentry.io/'));
});

test('a listener the client sets does not lift the block', () => {
  let current;
  const ses = { webRequest: { onBeforeRequest: (f, l) => (current = { f, l }) } };
  install(ses);
  let asked = 0;
  ses.webRequest.onBeforeRequest({ urls: ['https://a/*'] }, (_d, done) => (asked++, done({})));
  const run = (url) => {
    let r;
    current.l({ url }, (x) => (r = x));
    return r;
  };
  assert.deepEqual(run('https://x.sentry.io/'), { cancel: true });
  assert.deepEqual(run('https://a/1'), {});
  assert.equal(asked, 1);
  assert.ok(current.f.urls.includes('*://*.sentry.io/*'));
});

test('unknown DLL functions answer that they failed', async () => {
  const lib = ffi.Library('Other.dll', { f: ['void', ['string', 'pointer']], n: ['int', []], p: ['pointer', []] });
  const got = await new Promise((r) => lib.f('x', ffi.Callback('void', ['bool', 'string', 'string'], (...a) => r(a))));
  assert.deepEqual(got, [false, 'not implemented on Linux', '']);
  assert.equal(lib.n(), 0);
  assert.equal(lib.p().readCString(), '');
  assert.equal(await new Promise((r) => lib.n.async((_e, v) => r(v))), 0);
});

test('the mapping engine reports an added device as ready', async () => {
  const lib = require('../linux/native/mapping');
  const event = await new Promise((r) => lib.addUsbDevice('{"productId":153,"containerId":"c"}', (...a) => r(a), () => {}));
  assert.equal(event[1], 5);
  assert.deepEqual(JSON.parse(event[2]), { type: 'info', info: 'driver ready' });
});

test('no program is ever started', async () => {
  const err = await new Promise((r) => processes.execFile('powershell.exe', ['x'], {}, r));
  assert.equal(err.code, 'ENOENT');
  assert.throws(() => processes.execSync('reg add'));
  assert.equal(processes.spawnSync('true').status, null);
});
