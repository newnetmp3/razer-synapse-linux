'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { rules, reach } = require('../linux/servers');

const DNS = { a: ['1', '2', '3'], b: ['4', '5'], c: ['6', '7'], d: ['8'] };
const TIMES = { 1: null, 2: 90, 3: 20, 4: 10, 5: 30, 6: null, 7: null, 8: 5 };
const options = {
  lookup: async (host) => {
    if (!DNS[host]) throw new Error('ENOTFOUND');
    return DNS[host].map((address) => ({ address }));
  },
  reach: async (address) => TIMES[address],
};

test('only a host with silent servers gets a rule, for its fastest one', async () => {
  assert.equal(await rules(['a', 'b', 'c', 'd', 'unknown'], options), 'MAP a 3');
  assert.equal(await rules(['b'], options), '');
});

test('a server counts as there once it takes a connection', async (t) => {
  const server = net.createServer((s) => s.destroy()).listen(0, '127.0.0.1');
  await new Promise((r) => server.on('listening', r));
  const { port } = server.address();
  assert.ok((await reach('127.0.0.1', port)) >= 0);
  await new Promise((r) => server.close(r));
  assert.equal(await reach('127.0.0.1', port), null);
});
