'use strict';

// Razer's 90-byte report, as described by the OpenRazer project:
// status, transaction id, remaining packets (2), protocol type, data size,
// command class, command id, arguments (80), checksum, reserved.
const SIZE = 90;
const STATUS = { NEW: 0, BUSY: 1, OK: 2, FAILED: 3, TIMEOUT: 4, UNSUPPORTED: 5 };

function checksum(report) {
  let c = 0;
  for (let i = 2; i < 88; i++) c ^= report[i];
  return c;
}

module.exports = { SIZE, STATUS, checksum };
