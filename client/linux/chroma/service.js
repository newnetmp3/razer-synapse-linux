'use strict';

// What Razer's Chroma SDK does on Windows: programs open a session and say
// what the lights should show. The first program in the list that is allowed
// and running gets them. Its pictures go to Synapse, which sends them on to
// the devices.
const { KINDS, kindOf, paint, picture } = require('./grids');
const { layout } = require('../lighting/engine');

const RESULT = { OK: 0, NOT_SUPPORTED: 50, INVALID: 87, NOT_FOUND: 1168 };
const EVENT_RENDER_FRAME = 2;
const FPS = 30;
const RESEND = 1000; // ms after which an unchanged picture is sent again
const EXPIRES = 15000; // ms without a word from a program
const MAX = { sessions: 32, apps: 100, effects: 2048, text: 100 };

// Synapse's own Visualizer is a program like any other. Its page looks for it
// under this name before it has run for the first time.
const VISUALIZER = { name: 'RazerAppEngine.exe', title: 'Chroma Visualizer App', category: 1 };

const text = (v) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, MAX.text) : '');

class ChromaService {
  // saved = { enabled, devices, apps: [{ name, title, category, enable }] };
  // save(state) keeps it.
  constructor({ saved = {}, save = () => {}, now = () => performance.now(), timers = true } = {}) {
    Object.assign(this, { save, now, timers });
    this.enabled = saved.enabled !== false;
    this.devicesEnabled = saved.devices !== false;
    this.apps = (Array.isArray(saved.apps) ? saved.apps : [])
      .filter((a) => a && text(a.name))
      .slice(0, MAX.apps)
      .map((a) => ({ name: text(a.name), title: text(a.title) || text(a.name), category: a.category === 2 ? 2 : 1, enable: a.enable !== false }));
    if (!this.app(VISUALIZER.name)) this.apps.push({ ...VISUALIZER, enable: true });
    this.sessions = new Map();
    this.devices = new Map();
    this.last = 0;
    this.emit = null;
    this.listeners = new Set();
    this.timer = null;
  }

  app(name) {
    return this.apps.find((a) => a.name === name);
  }

  // Tells the listeners: { type: 1 } the list has changed, { type: 2, value }
  // Chroma was switched on or off.
  tell(message) {
    this.drive();
    for (const l of this.listeners) l(message);
  }

  keep() {
    this.save({ enabled: this.enabled, devices: this.devicesEnabled, apps: this.apps });
  }

  // --- programs

  open(info, { name, expires = true } = {}) {
    this.expire();
    const title = text(info && info.title);
    if (!title) return null;
    if (this.sessions.size >= MAX.sessions) return null;
    name = name || title;
    let app = this.app(name);
    if (!app) {
      // Makes room by forgetting the oldest one that isn't running.
      if (this.apps.length >= MAX.apps) {
        const i = this.apps.findIndex((a) => a.name !== VISUALIZER.name && !this.isRunning(a));
        this.apps.splice(i, 1);
      }
      app = { name, title, category: 1, enable: true };
      // A program that is new goes ahead of the Visualizer, which would
      // otherwise hide it for as long as it is on.
      const at = this.apps.findIndex((a) => a.name === VISUALIZER.name);
      this.apps.splice(at < 0 ? this.apps.length : at, 0, app);
    }
    Object.assign(app, { title, category: info.category === 'game' ? 2 : 1 });
    const id = ++this.last;
    this.sessions.set(id, { id, app: app.name, pictures: new Map(), effects: new Map(), seen: this.now(), expires });
    this.keep();
    this.tell({ type: 1 });
    return id;
  }

  close(id) {
    if (!this.sessions.delete(id)) return RESULT.NOT_FOUND;
    this.tell({ type: 1 });
    return RESULT.OK;
  }

  touch(id) {
    const s = this.sessions.get(id);
    if (s) s.seen = this.now();
    return !!s;
  }

  expire() {
    const old = [...this.sessions.values()].filter((s) => s.expires && this.now() - s.seen > EXPIRES);
    for (const s of old) this.close(s.id);
  }

  show(id, kind, effect, param) {
    const s = this.sessions.get(id);
    if (!s) return RESULT.NOT_FOUND;
    if (!Object.hasOwn(KINDS, kind)) return RESULT.NOT_SUPPORTED;
    const p = picture(kind, effect, param);
    if (p === undefined) return RESULT.INVALID;
    s.pictures.set(kind, p);
    return RESULT.OK;
  }

  // Effects can be prepared, and shown later by their id.
  prepare(id, kind, effect, param) {
    const s = this.sessions.get(id);
    if (!s) return { result: RESULT.NOT_FOUND };
    if (!Object.hasOwn(KINDS, kind)) return { result: RESULT.NOT_SUPPORTED };
    const p = picture(kind, effect, param);
    if (p === undefined) return { result: RESULT.INVALID };
    if (s.effects.size >= MAX.effects) s.effects.delete(s.effects.keys().next().value);
    const key = require('crypto').randomUUID();
    s.effects.set(key, { kind, picture: p });
    return { result: RESULT.OK, id: key };
  }

  showPrepared(id, key) {
    const e = this.sessions.get(id)?.effects.get(key);
    if (!e) return RESULT.NOT_FOUND;
    this.sessions.get(id).pictures.set(e.kind, e.picture);
    return RESULT.OK;
  }

  forget(id, key) {
    return this.sessions.get(id)?.effects.delete(key) ? RESULT.OK : RESULT.NOT_FOUND;
  }

  // --- the list of programs in Synapse

  isRunning(app) {
    return [...this.sessions.values()].some((s) => s.app === app.name);
  }

  // An icon called 'null' is how the page is told to show its default one.
  list() {
    this.expire();
    return this.apps.map((a) => ({ ...a, enable: a.enable ? 1 : 0, running: this.isRunning(a) ? 1 : 0, icon: 'null' }));
  }

  // The newest session of the program whose turn it is.
  active() {
    if (!this.enabled) return null;
    const app = this.apps.find((a) => a.enable && this.isRunning(a));
    return app ? [...this.sessions.values()].filter((s) => s.app === app.name).pop() : null;
  }

  setEnabled(on) {
    this.enabled = !!on;
    this.keep();
    this.tell({ type: 2, value: this.enabled ? 1 : 0 });
  }

  setDevicesEnabled(on) {
    this.devicesEnabled = !!on;
    this.keep();
  }

  setAppEnabled(name, on) {
    const a = this.app(name);
    if (!a) return RESULT.NOT_FOUND;
    a.enable = !!on;
    this.keep();
    this.tell({ type: 1 });
    return RESULT.OK;
  }

  // Programs that aren't named have been removed in Synapse.
  setOrder(names) {
    const wanted = names.map((n) => this.app(n)).filter(Boolean);
    this.apps = [...new Set([...wanted, ...this.apps.filter((a) => a.name === VISUALIZER.name || this.isRunning(a))])];
    this.keep();
    this.tell({ type: 1 });
  }

  // --- devices

  addDevice({ ledConfig, category }) {
    const device = ledConfig && layout(ledConfig, 0);
    if (!device) return null;
    const handle = ++this.last;
    this.devices.set(handle, { kind: kindOf(category), layout: device, on: false, sent: null, sentAt: -Infinity });
    return handle;
  }

  removeDevice(handle) {
    this.devices.delete(handle);
    this.drive();
  }

  // Synapse switches the devices on when a program takes over the lights.
  setDeviceState(on, handle) {
    for (const [h, d] of this.devices) if (!handle || h === handle) Object.assign(d, { on: !!on, sent: null, sentAt: -Infinity });
    this.drive();
  }

  tick() {
    this.expire();
    const s = this.active();
    if (!s) return;
    const [now, events] = [this.now(), []];
    for (const [handle, d] of this.devices) {
      if (!d.on) continue;
      const frame = paint(d.kind, d.layout, s.pictures.get(d.kind) || null);
      if (now - d.sentAt < RESEND && d.sent && frame.every((v, i) => v === d.sent[i])) continue;
      Object.assign(d, { sent: frame, sentAt: now });
      events.push({ eventId: EVENT_RENDER_FRAME, payload: 1, device_handle: handle, regionId: 0, numRow: d.layout.numRow, numCol: d.layout.numCol, frame });
    }
    if (events.length && this.emit) this.emit(events);
  }

  // Runs only while a program is there.
  drive() {
    const on = this.timers && this.sessions.size > 0;
    if (on && !this.timer) {
      this.timer = setInterval(() => this.tick(), 1000 / FPS);
      this.timer.unref?.();
    } else if (!on && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop() {
    this.sessions.clear();
    this.devices.clear();
    this.drive();
  }
}

module.exports = { ChromaService, RESULT, VISUALIZER };
