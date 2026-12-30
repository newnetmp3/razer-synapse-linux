'use strict';

// Razer's crash reports (Sentry) are about Razer's own builds. What happens
// in a client running on this project is not theirs to look into, so those
// requests are cancelled.
const BLOCKED = ['*://*.sentry.io/*'];
const isBlocked = (url) => {
  try {
    const host = new URL(url).hostname;
    return host === 'sentry.io' || host.endsWith('.sentry.io');
  } catch {
    return false;
  }
};

// Electron keeps one onBeforeRequest listener per session. The client sets
// its own at times, so its listener is wrapped instead of replacing ours.
function install(ses) {
  const original = ses.webRequest.onBeforeRequest.bind(ses.webRequest);
  ses.webRequest.onBeforeRequest = (filter, listener) => {
    if (typeof filter === 'function' || filter === null) [filter, listener] = [undefined, filter];
    if (!listener) return original({ urls: BLOCKED }, (_d, done) => done({ cancel: true }));
    const urls = filter && filter.urls ? [...filter.urls, ...BLOCKED] : ['<all_urls>'];
    original({ ...filter, urls }, (d, done) => (isBlocked(d.url) ? done({ cancel: true }) : listener(d, done)));
  };
  ses.webRequest.onBeforeRequest(null);
}

module.exports = { install, isBlocked };
