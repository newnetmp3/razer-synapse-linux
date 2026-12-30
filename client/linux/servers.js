'use strict';

// Razer's hosts have several servers each. When one of them doesn't answer,
// Chromium waits for it for minutes and Synapse stays at "Starting". So each
// server is tried before the start, and those that are silent are passed over.
const { execFileSync } = require('child_process');
const dns = require('dns');
const net = require('net');

const HOSTS = ['apps.razer.com', 'app-assets.razer.com', 'manifest.razerapi.com'];
const PATIENCE = 1000; // ms for a server to answer
const LIMIT = 4000; // ms for the whole check

// ms until the server took the connection, or null
function reach(address, port = 443, patience = PATIENCE) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = net.connect({ host: address, port });
    const end = (value) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(end, patience, null);
    socket.on('connect', () => end(performance.now() - start));
    socket.on('error', () => end(null));
  });
}

// The address to use for a host, if some of its servers are silent and others
// are not. With all or none of them there, Chromium can choose by itself.
async function choose(host, { lookup = dns.promises.lookup, reach: test = reach } = {}) {
  const found = await lookup(host, { all: true, family: 4 }).catch(() => []);
  const times = await Promise.all(found.map(({ address }) => test(address)));
  const alive = found.map(({ address }, i) => ({ address, ms: times[i] })).filter((s) => s.ms !== null);
  if (!alive.length || alive.length === found.length) return null;
  return alive.reduce((a, b) => (b.ms < a.ms ? b : a)).address;
}

// Rules for Chromium's --host-resolver-rules. Certificates are checked against
// the host's name as always.
async function rules(hosts = HOSTS, options) {
  const chosen = await Promise.all(hosts.map((h) => choose(h, options)));
  return hosts.flatMap((h, i) => (chosen[i] ? [`MAP ${h} ${chosen[i]}`] : [])).join(', ');
}

// Chromium takes the rules only before it has started, which leaves no time to
// wait for an answer here. A process of its own does the waiting.
function install(app) {
  try {
    const found = execFileSync(process.execPath, [__filename], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: LIMIT, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!found) return;
    app.commandLine.appendSwitch('host-resolver-rules', found);
    console.log(`[synapse-linux] some of Razer's servers don't answer; using ${found}`);
  } catch (e) {
    console.log(`[synapse-linux] Razer's servers were not checked: ${e.message}`);
  }
}

module.exports = { install, rules, reach };

if (require.main === module) {
  rules().then((r) => {
    console.log(r);
    process.exit(0);
  });
}
