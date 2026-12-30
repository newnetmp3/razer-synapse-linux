'use strict';

// The one Chroma service of this client. It starts when the Chroma app is
// installed.
const fs = require('fs');
const path = require('path');
const env = require('../env');
const { ChromaService } = require('./service');

const FILE = path.join(env.dataDir, 'chroma-apps.json');

function saved() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}

let last = '';
function save(state) {
  const json = JSON.stringify(state, null, 1);
  if (json === last) return;
  last = json;
  try {
    fs.writeFileSync(`${FILE}.new`, json);
    fs.renameSync(`${FILE}.new`, FILE);
  } catch (e) {
    console.log(`[synapse-linux] Chroma: the list of programs isn't kept: ${e.message}`);
  }
}

const service = new ChromaService({ saved: saved(), save });
let started = false;

function start() {
  if (started) return;
  started = true;
  for (const part of ['./rest', './applist']) {
    try {
      require(part).serve(service);
    } catch (e) {
      console.log(`[synapse-linux] Chroma: ${e.message}`);
    }
  }
}

module.exports = { service, start };
