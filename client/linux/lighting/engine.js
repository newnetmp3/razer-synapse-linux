'use strict';

// A lighting engine that understands the requests Synapse sends to Razer's
// RzLightingEngineApi.dll. An engine holds effects and devices, and for each
// device a picture is computed some 25 times a second. The page that asked
// for it sends the picture on to the device.
const effects = require('./effects');

const ACTION = {
  CREATE_DEVICE: 1, DESTROY_DEVICE: 2, CREATE_ENGINE: 3, DESTROY_ENGINE: 4,
  ADD_DEVICE: 17, REMOVE_DEVICE: 18, SET_POSITION: 19, NUM_ROWS: 20, NUM_COLS: 21,
  ADD_EFFECT: 33, REMOVE_EFFECT: 34, SET_MASK: 35, GET_MASK: 36,
  ENABLE: 49, PREVIEW: 50, SYNC: 51, FRAME: 52, FRAMES: 53, AI_COLOR: 57344,
  DEVICE_CONFIG: 61440, DEVICE_ROWS: 61441, DEVICE_COLS: 61442, INPUT: 61445,
  SET_BRIGHTNESS_STATE: 61447, GET_BRIGHTNESS_STATE: 61448, SET_BRIGHTNESS: 61449, GET_BRIGHTNESS: 61450, FLUSH: 61452,
  NUM_REGIONS: 61697, TERMINATE: 65520,
};
const EVENT_RENDER_FRAME = 2;
const RESEND = 1000; // ms after which an unchanged picture is sent again
const OK = { Status: 0 };
const FAILED = { Status: 1 };

// The part of the screen each light follows in Ambient Awareness, as left, top,
// right and bottom in 0..1, by product id. The Barracuda X Chroma's six lights
// form a ring, clockwise from the top right on the right ear cup, which
// Synapse's own picture of it doesn't show. The left cup shows the same six
// mirrored; Synapse has no colours of its own for it.
const RING = [
  [0.5, 0, 0.75, 0.5], [0.75, 0, 1, 1], [0.5, 0.5, 0.75, 1],
  [0.25, 0.5, 0.5, 1], [0, 0, 0.25, 1], [0.25, 0, 0.5, 0.5],
];
const AREAS = { 1395: RING, 1396: RING };

const size = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : 1);
const slot = (device, region) => `${device}/${region}`;

// The lights of a device, or of one region of it: where each sits in the
// picture's grid (row, col) and in the frame the device wants (index).
function layout(config, region) {
  const inside = (list, rows, cols) => list.filter((l) => l.row >= 0 && l.row < rows && l.col >= 0 && l.col < cols);
  if (region) {
    const r = (config.LedRegion || []).find((x) => x.RegionId === region);
    if (!r) return null;
    const [rows, cols] = [size(r.MaxRow, 256), size(r.MaxCol, 1024)];
    const leds = (r.RegionMatrix || []).map((_, i) => ({ row: Math.floor(i / cols), col: i % cols, index: i }));
    return { rows, cols, numRow: rows, numCol: cols, leds: inside(leds, rows, cols) };
  }
  const [rows, cols] = [size(config.MatrixMaxRow, 256), size(config.MatrixMaxCol, 1024)];
  const [numRow, numCol] = [size(config.DeviceMaxRow, 256), size(config.DeviceMaxCol, 1024)];
  const leds = (config.LedMatrix || [])
    .filter((l) => l.DevicePos[0] < numRow && l.DevicePos[1] < numCol)
    .map((l) => ({ row: l.MatrixPos[0], col: l.MatrixPos[1], index: l.DevicePos[0] * numCol + l.DevicePos[1] }));
  return { rows, cols, numRow, numCol, leds: inside(leds, rows, cols) };
}

class LightingEngine {
  // emit(events) gets the pictures; inputs = { sound, screen, onButton }.
  constructor(emit, { now = () => performance.now(), sound = null, screen = null, onButton = null, log = console.log, timers = true } = {}) {
    Object.assign(this, { emit, now, sound, screen, onButton, log, timers });
    this.last = 0;
    this.devices = new Map();
    this.engines = new Map();
    this.logged = new Set();
    this.offButton = null;
  }

  request(a) {
    const engine = this.engines.get(a.engine_handle);
    const device = this.devices.get(a.device_handle);
    const region = a.region || 0;
    switch (a.Action) {
      case ACTION.CREATE_DEVICE:
        if (!a.config) return FAILED;
        this.devices.set(++this.last, { config: a.config, brightness: 100, lit: true, regions: new Map() });
        return { ...OK, device_handle: this.last };
      case ACTION.DEVICE_CONFIG:
        if (!device || !a.config) return FAILED;
        device.config = a.config;
        for (const e of this.engines.values()) this.place(e);
        return OK;
      case ACTION.DESTROY_DEVICE:
        this.devices.delete(a.device_handle);
        for (const e of this.engines.values()) {
          for (const [k, m] of e.members) if (m.handle === a.device_handle) e.members.delete(k);
          this.place(e);
        }
        return OK;
      case ACTION.CREATE_ENGINE: {
        const fps = Math.min(60, Math.max(1, a.fps || 25));
        const e = { fps, enabled: false, preview: false, members: new Map(), layers: new Map(), start: this.now(), rows: 0, cols: 0, used: { rows: 0, cols: 0, top: 0, left: 0 }, timer: null };
        this.engines.set(++this.last, e);
        return { ...OK, engine_handle: this.last };
      }
      case ACTION.DESTROY_ENGINE:
        if (engine) this.run(engine, false);
        this.engines.delete(a.engine_handle);
        this.watchInputs();
        return OK;
      case ACTION.TERMINATE:
        this.close();
        return OK;
      case ACTION.DEVICE_ROWS:
      case ACTION.DEVICE_COLS: {
        const l = device && layout(device.config, region);
        return l ? { ...OK, numRows: l.rows, numCols: l.cols } : FAILED;
      }
      case ACTION.NUM_REGIONS:
        return device ? { ...OK, numRegions: (device.config.LedRegion || []).length } : FAILED;
      case ACTION.SET_BRIGHTNESS_STATE:
        if (!device) return FAILED;
        device.lit = !!a.state;
        return OK;
      case ACTION.GET_BRIGHTNESS_STATE:
        return device ? { ...OK, state: device.lit ? 1 : 0 } : FAILED;
      case ACTION.SET_BRIGHTNESS:
        if (!device || !Number.isFinite(a.level)) return FAILED;
        device.brightness = Math.min(100, Math.max(0, a.level));
        return OK;
      case ACTION.GET_BRIGHTNESS:
        return device ? { ...OK, level: device.brightness } : FAILED;
      case ACTION.FLUSH:
        for (const e of this.engines.values()) for (const m of e.members.values()) if (m.handle === a.device_handle) m.sentAt = -Infinity;
        return OK;
      case ACTION.INPUT: // clicks are read from the mouse itself
      case ACTION.AI_COLOR:
        return OK;
      case ACTION.FRAMES:
        return { ...OK, devices: (a.devices || []).map((d) => ({ ...d, frame: this.preview(this.engines.get(d.engine_handle), slot(d.device_handle, d.region || 0)) })).filter((d) => d.frame) };
    }
    return engine ? this.engineRequest(engine, a, slot(a.device_handle, region), region) : this.unknown(a);
  }

  engineRequest(engine, a, key, region) {
    const member = engine.members.get(key);
    const layer = engine.layers.get(a.effect_handle);
    switch (a.Action) {
      case ACTION.ADD_DEVICE:
        if (!this.devices.has(a.device_handle) || !layout(this.devices.get(a.device_handle).config, region)) return FAILED;
        engine.members.set(key, { handle: a.device_handle, region, row: 0, col: 0, enabled: true, sent: null, sentAt: -Infinity });
        this.place(engine);
        return OK;
      case ACTION.REMOVE_DEVICE:
        engine.members.delete(key);
        this.place(engine);
        return OK;
      case ACTION.SET_POSITION:
        if (!member) return FAILED;
        Object.assign(member, { row: a.row || 0, col: a.col || 0 });
        this.place(engine);
        return OK;
      case ACTION.NUM_ROWS:
      case ACTION.NUM_COLS:
        if (a.device_handle && !member) return FAILED;
        return { ...OK, numRows: (member && member.layout.rows) || engine.rows, numCols: (member && member.layout.cols) || engine.cols };
      case ACTION.ADD_EFFECT:
        if (!effects.known(a.effect)) {
          this.unknown(a);
          return FAILED;
        }
        engine.layers.set(++this.last, { effect: effects.create(a.effect, a.EffectParam), start: this.now(), masks: new Map() });
        this.watchInputs();
        return { ...OK, effect_handle: this.last };
      case ACTION.REMOVE_EFFECT:
        if (a.effect_handle) engine.layers.delete(a.effect_handle);
        else engine.layers.clear();
        this.watchInputs();
        return OK;
      case ACTION.SET_MASK:
        if (!layer || !Array.isArray(a.mask)) return FAILED;
        layer.masks.set(key, a.mask);
        return OK;
      case ACTION.GET_MASK:
        return layer && layer.masks.has(key) ? { ...OK, mask: layer.masks.get(key) } : FAILED;
      case ACTION.ENABLE:
        if (a.device_handle) {
          if (!member) return FAILED;
          member.enabled = !!a.enable;
          member.sentAt = -Infinity;
        } else this.run(engine, !!a.enable);
        return OK;
      case ACTION.PREVIEW:
        engine.preview = !!a.enable;
        return OK;
      case ACTION.SYNC: {
        const start = this.now();
        for (const l of engine.layers.values()) l.start = start;
        return OK;
      }
      case ACTION.FRAME: {
        const frame = this.preview(engine, key);
        return frame ? { ...OK, frame } : FAILED;
      }
    }
    return this.unknown(a);
  }

  unknown(a) {
    const what = `${a.Action}${a.effect ? ` effect ${a.effect}` : ''}`;
    if (!this.logged.has(what)) this.log(`[synapse-linux] lighting: request ${what} is not supported`);
    this.logged.add(what);
    return FAILED;
  }

  // The canvas of an engine covers all of its devices. Chroma Studio puts them
  // somewhere on a large one, so effects see only the part that has devices.
  place(engine) {
    const cells = [];
    [engine.rows, engine.cols] = [0, 0];
    for (const [key, m] of engine.members) {
      m.layout = layout(this.devices.get(m.handle).config, m.region) || { rows: 0, cols: 0, numRow: 0, numCol: 0, leds: [] };
      m.sentAt = -Infinity;
      engine.rows = Math.max(engine.rows, Math.ceil(m.row + m.layout.rows));
      engine.cols = Math.max(engine.cols, Math.ceil(m.col + m.layout.cols));
      const { rows, cols, leds } = m.layout;
      const areas = AREAS[this.devices.get(m.handle).config.PID];
      const [high, low] = [Math.min(...leds.map((l) => l.row)), Math.max(...leds.map((l) => l.row))];
      m.cells = leds.map((l) => ({
        row: m.row + l.row,
        col: m.col + l.col,
        index: l.index,
        at: l.row * cols + l.col,
        key: `${key}/${l.index}`,
        // On its own device: 0 for the lowest light to 1 for the highest, null
        // if all are level; and the part of the screen it stands for, which is
        // wide where it was chosen by hand.
        height: low > high ? (low - l.row) / (low - high) : null,
        above: (low - l.row) / (low - high + 1), // the share of a meter below it
        area: areas?.[l.index] || [l.col / cols, l.row / rows, (l.col + 1) / cols, (l.row + 1) / rows],
        wide: !!areas?.[l.index],
      }));
      cells.push(...m.cells);
    }
    const members = [...engine.members.values()];
    const [top, left] = [Math.min(...members.map((m) => m.row)), Math.min(...members.map((m) => m.col))];
    for (const c of cells) [c.row, c.col] = [c.row - top, c.col - left];
    engine.used = members.length ? { rows: engine.rows - top, cols: engine.cols - left, top, left } : { rows: 0, cols: 0, top: 0, left: 0 };
    engine.cells = cells;
  }

  scene(engine) {
    return { ...engine.used, cells: engine.cells || [], frameTime: 1000 / engine.fps, sound: this.sound ? this.sound.level() : 0, screen: this.screen };
  }

  // The picture for Synapse's preview: one number, 0xBBGGRR, for each place of
  // the grid on which the device is drawn.
  preview(engine, key) {
    const frame = this.picture(engine, key);
    if (!frame) return null;
    const { rows, cols, leds } = engine.members.get(key).layout;
    const grid = new Array(rows * cols).fill(0);
    for (const { row, col, index } of leds) grid[row * cols + col] = frame[index * 3] | (frame[index * 3 + 1] << 8) | (frame[index * 3 + 2] << 16);
    return grid;
  }

  // The device's picture: r, g, b for each of its places, row by row.
  picture(engine, key) {
    const m = engine && engine.members.get(key);
    if (!m) return null;
    const { lit, brightness } = this.devices.get(m.handle);
    const frame = new Array(m.layout.numRow * m.layout.numCol * 3).fill(0);
    if (!lit) return frame;
    const [scene, now] = [this.scene(engine), this.now()];
    for (const cell of m.cells) {
      let out = [0, 0, 0];
      for (const l of engine.layers.values()) {
        const mask = l.masks.size ? num(l.masks.get(key)?.[cell.at]) / 100 : 1;
        const c = mask > 0 ? l.effect.color(cell, now - l.start, scene) : null;
        if (c) out = out.map((v, i) => v + (c[i] - v) * c[3] * mask);
      }
      for (let i = 0; i < 3; i++) frame[cell.index * 3 + i] = Math.round((out[i] * brightness) / 100);
    }
    return frame;
  }

  tick(engine) {
    if (!engine.layers.size) return;
    const [now, scene, events] = [this.now(), this.scene(engine), []];
    for (const l of engine.layers.values()) if (l.effect.idle) l.effect.idle(now - l.start, scene);
    for (const [key, m] of engine.members) {
      if (!m.enabled) continue;
      const frame = this.picture(engine, key);
      if (now - m.sentAt < RESEND && m.sent && frame.every((v, i) => v === m.sent[i])) continue;
      Object.assign(m, { sent: frame, sentAt: now });
      events.push({ eventId: EVENT_RENDER_FRAME, device_handle: m.handle, regionId: m.region, numRow: m.layout.numRow, numCol: m.layout.numCol, frame });
    }
    if (events.length && !engine.preview) this.emit(events);
  }

  run(engine, on) {
    engine.enabled = on;
    clearInterval(engine.timer);
    engine.timer = null;
    for (const m of engine.members.values()) m.sentAt = -Infinity;
    if (on && this.timers) {
      engine.timer = setInterval(() => this.tick(engine), 1000 / engine.fps);
      engine.timer.unref?.();
    }
    this.watchInputs();
  }

  // Follows clicks, sound and the screen only while an effect that is running uses them.
  watchInputs() {
    const layers = [...this.engines.values()].filter((e) => e.enabled).flatMap((e) => [...e.layers.values()]);
    const needs = (what) => layers.some((l) => l.effect.needs === what);
    if (this.sound) needs('sound') ? this.sound.watch() : this.sound.stop();
    if (this.screen) needs('screen') ? this.screen.watch() : this.screen.stop();
    if (needs('buttons') && !this.offButton && this.onButton) this.offButton = this.onButton(() => this.press());
    else if (!needs('buttons') && this.offButton) {
      this.offButton();
      this.offButton = null;
    }
  }

  press() {
    const now = this.now();
    for (const e of this.engines.values()) if (e.enabled) for (const l of e.layers.values()) if (l.effect.press) l.effect.press(now - l.start);
  }

  close() {
    for (const e of this.engines.values()) this.run(e, false);
    this.engines.clear();
    this.devices.clear();
    this.watchInputs();
  }
}

const num = (v) => (Number.isFinite(v) ? v : 0);

module.exports = { LightingEngine, ACTION, layout };
