'use strict';

// The client starts Windows programs (powershell, reg, tasklist, ...) to
// look things up. None exist here, and a name like "reg" must not run some
// unrelated Linux program, so nothing it asks for is started.
const { EventEmitter } = require('events');

function refused(command) {
  console.log('[synapse-linux] not started:', String(command).slice(0, 160));
  return Object.assign(new Error(`${command}: not available on Linux`), { code: 'ENOENT', stdout: '', stderr: '' });
}

function fakeChild(err) {
  const child = new EventEmitter();
  Object.assign(child, { pid: undefined, stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write() {}, end() {} }, kill() {}, unref() {}, ref() {} });
  process.nextTick(() => {
    if (child.listenerCount('error')) child.emit('error', err);
  });
  return child;
}

function start(command, ...rest) {
  const err = refused(command);
  const cb = rest.reverse().find((a) => typeof a === 'function');
  if (cb) process.nextTick(cb, err, '', '');
  return fakeChild(err);
}

module.exports = {
  exec: start,
  execFile: start,
  spawn: start,
  fork: start,
  execSync(command) {
    throw refused(command);
  },
  execFileSync(command) {
    throw refused(command);
  },
  spawnSync(command) {
    return { pid: 0, status: null, signal: null, stdout: '', stderr: '', output: [null, '', ''], error: refused(command) };
  },
};
