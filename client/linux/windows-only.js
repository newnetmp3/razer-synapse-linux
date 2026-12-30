'use strict';

// Electron methods that exist on Windows only. The client calls them
// without checking, so they are added here and do nothing.
const { app, BaseWindow, BrowserWindow, Tray } = require('electron');

const WINDOW = ['setAppDetails', 'setThumbarButtons', 'setThumbnailClip', 'setThumbnailToolTip', 'setOverlayIcon', 'hookWindowMessage', 'unhookWindowMessage', 'unhookAllWindowMessages', 'setAccentColor'];
const APP = ['setAppUserModelId', 'setJumpList', 'setUserTasks'];
const TRAY = ['displayBalloon', 'removeBalloon', 'focus'];

function add(target, names) {
  for (const n of names) if (typeof target[n] !== 'function') target[n] = () => false;
}

function install() {
  add(BaseWindow.prototype, WINDOW);
  add(BrowserWindow.prototype, WINDOW);
  add(Tray.prototype, TRAY);
  add(app, APP);
}

module.exports = { install };
