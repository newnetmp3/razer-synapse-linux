'use strict';

// Source patches for the client's main process and preload, applied in
// memory. The client knows Windows and macOS only. Linux takes the Windows
// branches, and the native modules below them are replaced (see shims/).

const PATCHES = [
  { name: 'platform', find: /process\.platform/g, replace: '"win32"' },
  {
    name: 'user data directory',
    find: /"\\\\Razer\\\\RazerAppEngine\\\\User Data"/g,
    replace: '"/Razer/RazerAppEngine/User Data"',
  },
  // The pages ask about files by their Windows paths.
  {
    name: 'file lookup',
    find: /case"fileExists":return (\w+)\.existsSync\((\w+\?\.payload\?\.actionArgs)\)/g,
    replace: (_all, fs, name) => `case"fileExists":return ${fs}.existsSync(require(${JSON.stringify(require.resolve('./apps'))}).resolve(${name}))`,
  },
  // DLLs too. Only those with a Linux version count as present, so the pages
  // go without the others instead of getting empty answers.
  {
    name: 'library lookup',
    find: /(\w+)\.existsSync\((\w+\.payload\.dllPath)\)/g,
    replace: (_all, _fs, name) => `require(${JSON.stringify(require.resolve('./shims/ffi'))}).available(${name})`,
  },
  // Electron reads .ico files on Windows only; the client ships both.
  { name: 'application icon', find: /rzAppEngine\.ico/g, replace: 'rzAppEngine.png' },
  // A click on the tray icon does nothing on Windows, where the menu is used.
  // Here it opens Synapse, or the Chroma app if only that is in use, the same
  // way as starting it again.
  {
    name: 'tray click',
    find: /(=new \w+\(\w+\),\w+\.on\("click",)\w+\)/g,
    replace: '$1()=>require("electron").app.emit("second-instance",{},["","--url-params=apps="+(String(require("./lib/globalNodeVar").appLaunchedList)==="chroma-app"?"chroma-app":"synapse")],"",{}))',
  },
];

function apply(src) {
  for (const p of PATCHES) src = src.replace(p.find, p.replace);
  return src;
}

module.exports = { apply };
