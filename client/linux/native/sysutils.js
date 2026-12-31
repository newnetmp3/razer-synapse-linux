'use strict';

// Linux versions of the SysUtilsNative.dll functions the client needs to
// start. Functions missing here are logged once when called (shims/ffi.js).
const os = require('os');
const { app, net, screen, nativeTheme } = require('electron');
const launched = new Set();

const { isSkipped } = require('../apps');
const autostart = require('../autostart');

const rect = (r) => ({ left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height });
// The pages read a monitor's MonitorRect, WorkRect and isPrimaryMonitor.
const monitor = (d) => ({ MonitorRect: rect(d.bounds), WorkRect: rect(d.workArea), isPrimaryMonitor: d.id === screen.getPrimaryDisplay().id });

module.exports = {
  GetDLLVersion: () => 'linux',
  FreeMalloc() {},
  SetNodeFFIEvent: () => true,
  Initialize: () => true,
  Terminate() {},
  // Nothing that identifies this computer is handed to Razer's pages.
  computerName: () => 'Linux',
  systemSKU: () => '',
  systemFamily: () => '',
  GetSystemSerialNumber: () => '',
  GetMachineId: () => '',
  GetSystemLanguage: () => app.getLocale() || 'en-US',
  getNetworkStatus: () => net.isOnline(),
  IsScreenLocked: () => false,
  isDarkMode: () => nativeTheme.shouldUseDarkColors,
  isFullScreenMode: () => false,
  isWindowsDynamicLightingEnabled: () => false,
  isMediaFoundationInstalled: () => true,
  getASRockSystemEdition: () => -1,
  displayPowerState: () => 1,
  keyboardLayout: () => 0x0409,
  getWheelScrollLines: () => 3,
  GetWindowsUBRVersion: () => 0,
  getWindowsLogonTime: () => Math.floor(Date.now() / 1000 - os.uptime()),
  getVirtualScreenRect() {
    const b = screen.getAllDisplays().map((d) => d.bounds);
    const x = Math.min(...b.map((r) => r.x));
    const y = Math.min(...b.map((r) => r.y));
    return JSON.stringify(rect({ x, y, width: Math.max(...b.map((r) => r.x + r.width)) - x, height: Math.max(...b.map((r) => r.y + r.height)) - y }));
  },
  getMonitorInfo: () => JSON.stringify(screen.getAllDisplays().map(monitor)),
  getCurrentMonitor: () => JSON.stringify(monitor(screen.getPrimaryDisplay())),
  GetRazerMonitorList: () => '[]',
  getInstalledApplicationList: () => '[]',
  getApplicationAutoStartApps: () => '[]',
  // Windows drivers and helper programs. Linux needs none of them, so
  // those that the installation skips count as installed.
  GetDriverInfo: (name) => JSON.stringify({ name, isInstalled: isSkipped(name), version: '', uninstallPath: '', reason: '' }),
  GetModuleInfo: (name) => JSON.stringify({ name, isInstalled: isSkipped(name), version: '', reason: '' }),
  // Display names, separated by commas. The pages uninstall what is missing.
  GetInstalledRazerAppEngineProduct: () => 'Razer Synapse,Razer Chroma',
  RegisterAppLaunched: (name) => !!launched.add(name),
  UnRegisterAppLaunched: (name) => launched.delete(name),
  IsAppLaunched: (name) => launched.has(name),
  GetRegisteredApplaunchedList: () => JSON.stringify([...launched]),
  applicationAutoStart: () => (autostart.enabled() ? 1 : 0),
  setApplicationAutoStart: (on, params) => autostart.set(on, params),
  SetProcessAppId: () => true,
  SetWindowAppId: () => true,
  SetProcessPowerThrottling: () => true,
  TrimProcessWorkingSet: () => true,
  CreateExitEvent: () => true,
  SetExitEvent: () => true,
  StartMonitorForegroundWindow: () => true,
  StopMonitorForegroundWindow: () => true,
  StartMonitorKeyboardLayout() {},
  StopMonitorKeyboardLayout() {},
  // The named pipe for Razer's command line tool: open, but nobody connects.
  PipeStartAccepting: () => true,
  PipeAcceptNext: Object.assign(() => null, { waits: 1000 }),
  PipeStopAccepting() {},
};
