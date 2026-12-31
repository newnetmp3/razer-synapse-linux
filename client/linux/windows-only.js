'use strict';

// Differences between Electron on Windows and here. Methods that exist on
// Windows only are called without checking, so they are added and do nothing.
const { app, BaseWindow, BrowserWindow, Tray } = require('electron');
const { sharp } = require('./tray-icon');

const WINDOW = ['setAppDetails', 'setThumbarButtons', 'setThumbnailClip', 'setThumbnailToolTip', 'setOverlayIcon', 'hookWindowMessage', 'unhookWindowMessage', 'unhookAllWindowMessages', 'setAccentColor'];
const APP = ['setAppUserModelId', 'setJumpList', 'setUserTasks'];
const TRAY = ['displayBalloon', 'removeBalloon', 'focus'];

function add(target, names) {
  for (const n of names) if (typeof target[n] !== 'function') target[n] = () => false;
}

// On Wayland Electron often ends with a crash when a window that was made
// without any size comes on the screen, or when a visible one loses its size.
// The client keeps such a window for its notifications, so none is ever
// smaller than a single pixel.
const pixel = (size) => {
  const out = { ...size };
  for (const k of ['width', 'height']) if (typeof out[k] === 'number') out[k] = Math.max(1, out[k]);
  return out;
};

function neverEmpty(proto) {
  const { setBounds, setSize } = proto;
  proto.setBounds = function (bounds, ...rest) {
    return setBounds.call(this, pixel(bounds), ...rest);
  };
  proto.setSize = function (width, height, ...rest) {
    return setSize.call(this, Math.max(1, width), Math.max(1, height), ...rest);
  };
}

// Electron as the client sees it: its windows are made with a size, and its
// tray icon is a sharp one.
function asClientSees(electron) {
  const sized = (Window) => new Proxy(Window, { construct: (target, [options, ...rest]) => new target(options && pixel(options), ...rest) });
  const own = {
    BrowserWindow: sized(electron.BrowserWindow),
    BaseWindow: sized(electron.BaseWindow),
    Tray: new Proxy(electron.Tray, { construct: (target, [image, ...rest]) => new target(sharp(image, electron), ...rest) }),
  };
  return new Proxy(electron, { get: (target, name) => (Object.hasOwn(own, name) ? own[name] : target[name]) });
}

function install() {
  neverEmpty(BaseWindow.prototype); // BrowserWindow takes these from it
  add(BaseWindow.prototype, WINDOW);
  add(BrowserWindow.prototype, WINDOW);
  add(Tray.prototype, TRAY);
  add(app, APP);
}

module.exports = { install, neverEmpty, asClientSees };
