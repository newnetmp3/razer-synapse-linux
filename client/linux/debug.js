'use strict';

// With SYNAPSE_LINUX_DEBUG_DIR set, every page's console output goes to
// pages.log in that directory, and a picture and the text of each page are
// written there every five seconds.
const fs = require('fs');
const path = require('path');
const { app, webContents } = require('electron');

function install(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const log = fs.createWriteStream(path.join(dir, 'pages.log'));
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => log.write(`[${wc.id}] ${e.level} ${String(e.message).slice(0, 1500)}\n`));
    wc.on('did-navigate', (_ev, url) => log.write(`[${wc.id}] NAVIGATE ${url}\n`));
    wc.on('did-fail-load', (_ev, code, text, url) => log.write(`[${wc.id}] FAILED ${code} ${text} ${url}\n`));
    wc.on('render-process-gone', (_ev, d) => log.write(`[${wc.id}] GONE ${d.reason}\n`));
  });
  // A script saved as <page id>.run.js runs in that page, once.
  setInterval(async () => {
    for (const name of fs.readdirSync(dir)) {
      const m = /^(\d+)\.run\.js$/.exec(name);
      const wc = m && webContents.fromId(Number(m[1]));
      if (!wc) continue;
      const code = fs.readFileSync(path.join(dir, name), 'utf8');
      fs.rmSync(path.join(dir, name));
      const result = await wc.executeJavaScript(code, true).catch((e) => String(e));
      fs.writeFileSync(path.join(dir, `${m[1]}.result.json`), JSON.stringify(result) ?? 'null');
    }
  }, 300);

  setInterval(async () => {
    const pages = webContents.getAllWebContents().filter((wc) => !wc.isDestroyed() && !wc.isCrashed());
    const index = await Promise.all(
      pages.map(async (wc) => {
        const text = await within(wc.executeJavaScript('document.body ? document.body.innerText.slice(0, 3000) : ""'));
        const image = await within(wc.capturePage());
        if (image && !image.isEmpty()) fs.writeFileSync(path.join(dir, `page-${wc.id}.png`), image.toPNG());
        return wc.isDestroyed() ? null : { id: wc.id, url: wc.getURL(), title: wc.getTitle(), text };
      }),
    );
    fs.writeFileSync(path.join(dir, 'pages.json'), JSON.stringify(index.filter(Boolean), null, 1));
  }, 5000);
}

// Hidden pages may never answer.
function within(promise, ms = 1500) {
  return Promise.race([promise.catch(() => null), new Promise((r) => setTimeout(r, ms, null))]);
}

module.exports = { install };
