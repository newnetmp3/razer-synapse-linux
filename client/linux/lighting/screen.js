'use strict';

// The colours on the screen, for the Ambient Awareness effect. A hidden page
// of our own captures the screen and shrinks it to WIDTH x HEIGHT pixels.
// Nothing else is kept, and Razer's pages get only the lights' colours. On
// Wayland the desktop asks which screen to share.
const path = require('path');

const [WIDTH, HEIGHT] = [48, 27];
const EVERY = 66; // ms between two looks at the screen
const LINGER = 5000; // ms

let win = null;
let pixels = null;
let refused = false;
let ending = null;

function watch() {
  clearTimeout(ending);
  ending = null;
  if (!win && !refused) start();
}

// Synapse takes an effect away and adds it again whenever it changes. So that
// the desktop doesn't ask each time, the capture goes on for a moment, and a
// "no" holds until the effect has been left.
function stop() {
  if (!ending && (win || refused)) {
    ending = setTimeout(() => {
      ending = null;
      refused = false;
      close();
    }, LINGER);
    ending.unref?.();
  }
}

function close() {
  const old = win;
  win = pixels = null;
  if (old && !old.isDestroyed()) old.destroy();
}

async function start() {
  const { BaseWindow, BrowserWindow, desktopCapturer, session } = require('electron');
  const ses = session.fromPartition('synapse-linux-screen'); // kept in memory only
  ses.setPermissionRequestHandler((_wc, what, answer) => answer(what === 'media' || what === 'display-capture'));
  ses.setDisplayMediaRequestHandler(async (_request, answer) => {
    const [source] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
    try {
      answer(source ? { video: source } : null);
    } catch {
      // Electron throws when nothing is shared; the page is told as well.
    }
  });
  const mine = new BrowserWindow({ show: false, width: 200, height: 200, skipTaskbar: true, webPreferences: { session: ses, sandbox: true, backgroundThrottling: false } });
  win = mine;
  // The client ends when its last window closes, which must not be this one.
  const alone = setInterval(() => {
    if (win !== mine) clearInterval(alone);
    else if (BaseWindow.getAllWindows().every((w) => w === mine)) close();
  }, 500);
  try {
    await mine.loadFile(path.join(__dirname, 'screen.html'));
    await mine.webContents.executeJavaScript(`start(${WIDTH}, ${HEIGHT})`, true);
    while (win === mine) {
      const seen = await mine.webContents.executeJavaScript('sample()');
      if (win !== mine) return;
      if (!seen) throw new Error('sharing has ended');
      pixels = seen;
      await new Promise((r) => setTimeout(r, EVERY));
    }
  } catch (e) {
    if (win !== mine) return;
    console.log(`[synapse-linux] Ambient Awareness doesn't see the screen: ${(e && e.message) || 'nothing was shared'}`);
    refused = true;
    close();
  }
}

module.exports = { WIDTH, HEIGHT, watch, stop, pixels: () => pixels };
