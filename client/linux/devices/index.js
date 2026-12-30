'use strict';

// Where the client's devices come from: the real ones, unless
// SYNAPSE_LINUX_DEVICES says "simulated" or "none".
const fs = require('fs');
const { EventEmitter } = require('events');

const none = { usbDevices: () => [], hidInterfaces: () => [], onButton: () => () => {}, buttons: { assign() {}, assignedAt: () => 0 }, notices: new EventEmitter(), open: () => { throw new Error('no devices'); } };

// Both would read each other's answers from the mouse.
function openRazerRuns() {
  return fs.readdirSync('/proc').some((pid) => {
    try {
      return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/comm`, 'utf8').startsWith('openrazer-daemo');
    } catch {
      return false;
    }
  });
}

const wanted = process.env.SYNAPSE_LINUX_DEVICES || 'real';
const blocked = wanted === 'real' && openRazerRuns();

module.exports = wanted === 'simulated' ? require('./simulated') : wanted === 'real' && !blocked ? require('./real') : none;
module.exports.blockedByOpenRazer = blocked;
