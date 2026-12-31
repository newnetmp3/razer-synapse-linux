'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The service keeps its files under the data directory, so point that at a
// temporary one before anything loads it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-linux-'));
process.env.XDG_DATA_HOME = tmp;
test.after(() => fs.rmSync(tmp, { recursive: true }));

const env = require('../linux/env');
const { Apps, resolve, isWindowsDriver, isSkipped } = require('../linux/apps');
const { apply } = require('../linux/patches');
const ffi = require('../linux/shims/ffi');

const lib = ffi.Library('simple_service.dll', {
  simpleGetVersionInfo: ['void', ['pointer']],
  simpleGetUserApps: ['void', ['string', 'pointer']],
  simpleAddUserAppFile: ['void', ['string', 'string', 'pointer', 'uint', 'pointer']],
  simpleRemoveUserAppFile: ['void', ['string', 'string', 'string', 'pointer']],
  simpleLaunchUserAppProcess: ['void', ['string', 'string', 'string', 'pointer']],
});
const call = (fn, types, ...args) => new Promise((r) => lib[fn](...args, ffi.Callback('void', ['bool', 'string', ...types], (...a) => r(a))));

test('files are saved, listed the Windows way, found and removed', async () => {
  const data = Buffer.from('abc');
  assert.deepEqual(await call('simpleAddUserAppFile', [], 'Synapse', '153/Drivers/a.exe', data, 3), [true, '']);
  const [ok, , json] = await call('simpleGetUserApps', ['string'], undefined);
  assert.ok(ok);
  assert.deepEqual(JSON.parse(json), [
    { Synapse: [{ name: '153\\Drivers\\a.exe', sha256: 'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD' }] },
  ]);
  const windows = `${env.appsDir}/synapse/153/Drivers/a.exe`.replace(/\//g, '\\\\');
  assert.equal(resolve(windows), path.join(env.appsDir, 'Synapse/153/Drivers/a.exe'));
  assert.deepEqual(await call('simpleRemoveUserAppFile', [], 'Synapse', '153\\Drivers\\a.exe', ''), [true, '']);
  assert.ok(!fs.existsSync(resolve(windows)));
});

test('an answer about one folder holds only that folder', async () => {
  for (const folder of ['ChromaApp', 'Common']) await call('simpleAddUserAppFile', [], folder, 'a.dll', Buffer.from(folder), 1);
  for (const [folder, names] of [['Common', ['a.dll']], ['ChromaApp', ['a.dll']], ['Missing', []]]) {
    const list = JSON.parse((await call('simpleGetUserApps', ['string'], folder))[2]);
    assert.deepEqual(list.map((e) => Object.keys(e)), [[folder]]);
    assert.deepEqual(list[0][folder].map((f) => f.name), names);
  }
  assert.equal((await call('simpleGetUserApps', ['string'], '..'))[0], false);
});

test('saved files cannot leave their folder', async () => {
  const apps = new Apps(path.join(tmp, 'apps'));
  for (const [folder, file] of [['..', 'x'], ['a', '../../x'], ['a', '..\\..\\x'], ['a/b', 'x'], ['a', ''], ['', 'x']]) {
    assert.throws(() => apps.path(folder, file), /invalid path/, `${folder} ${file}`);
  }
  assert.equal((await call('simpleAddUserAppFile', [], 'Synapse', '../../x', Buffer.alloc(1), 1))[0], false);
});

test('Windows drivers and helpers count as set up and nothing else runs', async () => {
  assert.ok(isWindowsDriver('PID0099Drv'));
  assert.ok(!isWindowsDriver('PID0099Drv_v1.exe.exe'));
  assert.deepEqual(await call('simpleLaunchUserAppProcess', ['int'], 'Synapse', '153/Drivers/PID0099Drv_v0.1.5.0.exe', '/S'), [true, '', 0]);
  assert.deepEqual(await call('simpleLaunchUserAppProcess', ['int'], 'Common', '/Drivers/RzComDriver_v23.0.6.0.exe', ''), [true, '', 0]);
  for (const file of [
    'Drivers/Razer_Chroma_SDK_Core_v4.1.0.10151444.exe', 'Drivers/Razer_Chroma_SDK_Devices_v4.1.0.10151513.exe',
    'Drivers/Razer_Chroma_Connect_SDK_Core_v4.0.1.exe', 'Drivers/Razer_Chroma_Stream_v1.3.3.exe',
    'Drivers/RazerAppEngine-InterHaptics-Setup-v1.2.2.0.exe', 'Drivers/RazerExperienceService-Setup-v1.0.8.09180913.exe',
    '/RGSUpdaterInstaller-1.2.0.9290716-win64.exe',
  ]) {
    assert.deepEqual(await call('simpleLaunchUserAppProcess', ['int'], 'ChromaApp', file, ''), [true, '', 0], file);
  }
  for (const file of ['other.exe', 'Razer_Chroma_SDK_Core_v4.1.0.exe.exe', 'Razer_Chroma_SDK_Core_.sh', 'xRazer_Chroma_Stream_v1.exe']) {
    assert.equal((await call('simpleLaunchUserAppProcess', ['int'], 'ChromaApp', file, ''))[0], false, file);
  }
});

test('the version answer has the field the installer reads', async () => {
  const [, , json] = await call('simpleGetVersionInfo', ['string']);
  assert.match(JSON.parse(json)['Simple Service Version'], /^\d+(\.\d+){3}$/);
});

test('file lookups go through the Windows path search', () => {
  const out = apply('case"fileExists":return m.existsSync(i?.payload?.actionArgs);');
  assert.match(out, /^case"fileExists":return m\.existsSync\(require\(".*apps\.js"\)\.resolve\(i\?\.payload\?\.actionArgs\)\);$/);
});

test('programs that the installation skips count as installed', () => {
  for (const name of ['PID0099Drv', 'RzComDriver', 'RazerGameManager', 'Razer Chroma SDK Core', 'Razer Chroma SDK Devices', 'Razer Chroma Broadcast SDK', 'Razer Chroma Stream']) assert.ok(isSkipped(name), name);
  assert.ok(!isSkipped('RGSUpdater'));
  assert.ok(!isSkipped('Something else'));
});
