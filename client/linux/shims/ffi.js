'use strict';

// Stands in for ffi-napi-rz. Library() returns the Linux implementation of
// one of Razer's DLLs, chosen by its file name. Callback() keeps the
// JavaScript function and remembers its argument types.
const fs = require('fs');
const path = require('path');
const { resolve } = require('../apps');

const LIBRARIES = {
  'SysUtilsNative.dll': () => require('../native/sysutils'),
  'mapping_engine.dll': () => require('../native/mapping'),
  'simple_service.dll': () => require('../native/service'),
  'RzLightingEngineApi.dll': () => require('../native/lighting'),
  'RzChromaSDKProxy.dll': () => require('../native/chroma-proxy'),
  'chroma_native_sdk.dll': () => require('../native/chroma-sdk'),
  'audvisNative.dll': () => require('../native/visualizer'),
};

// Some names carry a version: RzLightingEngineApi_v4.0.55.0.dll.
const libraryName = (file) => path.win32.basename(String(file)).replace(/_v[\d.]+(?=\.dll$)/i, '');

// Whether Razer's file is installed and has a Linux implementation.
const available = (file) => Object.hasOwn(LIBRARIES, libraryName(file)) && fs.existsSync(resolve(file));

const DEFAULTS = { bool: false, string: '', pointer: null, void: undefined };

function Callback(_ret, args, ...rest) {
  const fn = rest.find((a) => typeof a === 'function');
  const cb = (...a) => fn(...a);
  cb.argTypes = args;
  return cb;
}

// Answers a DLL-style callback: (ok, reason, ...values). Values that are
// not given get the default of their type.
function answer(cb, ok, reason, ...values) {
  if (typeof cb !== 'function') return;
  const types = cb.argTypes || [];
  const args = [ok, reason, ...values].slice(0, Math.max(types.length, 0));
  for (let i = args.length; i < types.length; i++) args.push(types[i] in DEFAULTS ? DEFAULTS[types[i]] : 0);
  setImmediate(() => cb(...args));
}

const cString = (s) => ({ readCString: () => s });

function Library(file, api) {
  const name = libraryName(file);
  const impl = LIBRARIES[name] && LIBRARIES[name]();
  const seen = new Set();
  const lib = {};
  for (const [fn, [ret]] of Object.entries(api)) {
    lib[fn] = (...args) => {
      if (impl && Object.hasOwn(impl, fn)) {
        const r = impl[fn](...args);
        return ret === 'pointer' && typeof r === 'string' ? cString(r) : r;
      }
      if (!seen.has(fn)) {
        seen.add(fn);
        console.log(`[synapse-linux] ${name}: ${fn} has no Linux implementation yet`);
      }
      // Functions that report through a callback say plainly that they failed.
      const cb = args[args.length - 1];
      if (typeof cb === 'function') answer(cb, false, 'not implemented on Linux');
      return ret === 'pointer' ? cString('') : ret in DEFAULTS ? DEFAULTS[ret] : 0;
    };
    // ffi's asynchronous form: fn.async(...args, (error, result) => ...).
    // A function that would block says for how long in its "waits".
    lib[fn].async = (...args) => {
      const done = args.pop();
      const wait = (impl && impl[fn] && impl[fn].waits) || 0;
      setTimeout(() => {
        let result;
        try {
          result = lib[fn](...args);
        } catch (e) {
          return done(e);
        }
        done(null, result);
      }, wait);
    };
  }
  return lib;
}

module.exports = { Library, available, Callback, CanUseAnneCallback: () => true, answer, types: {} };
