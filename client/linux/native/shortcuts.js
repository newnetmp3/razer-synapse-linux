'use strict';

// Synapse has the mouse carry out most button assignments by itself. The
// "Windows shortcuts" it leaves to its mapping engine; most of them are key
// combinations or media keys, which the mouse can send as well.
const { BUTTONS, command } = require('../devices/buttons');

const [CTRL, SHIFT, ALT, META] = [1, 2, 4, 8];
const key = (modifiers, code) => [2, 2, modifiers, code]; // USB key codes
const media = (usage) => [0x0a, 2, usage >> 8, usage & 255]; // USB consumer usages

const SHORTCUTS = {
  Calculator: media(0x192),
  File_Explorer: media(0x194),
  ThisPC: media(0x194),
  Mail: media(0x18a),
  DisplayBrightnessUp: media(0x6f),
  DisplayBrightnessDown: media(0x70),
  Snipping_Tool: key(0, 0x46), // Print Screen
  LaunchTaskManager: key(CTRL | SHIFT, 0x29), // Esc
  PowerUserMenu: key(META, 0x1b), // X
  ShowDesktop: key(META, 0x07), // D
  CycleApps: key(META, 0x2b), // Tab
  SwitchApps: key(ALT, 0x2b),
  CloseApp: key(ALT, 0x3d), // F4
  Cut: key(CTRL, 0x1b),
  Copy: key(CTRL, 0x06),
  Paste: key(CTRL, 0x19),
  Refresh: key(0, 0x3e), // F5
  LockComputer: key(META, 0x0f), // L
  WindowsZoomIn: key(META, 0x2e), // =
  WindowsZoomOut: key(META, 0x2d), // -
  OfficeZoomIn: key(CTRL, 0x2e),
  OfficeZoomOut: key(CTRL, 0x2d),
};

// Follows the settings Synapse stores and gives the mouse what Synapse did
// not. `mouse` = { assign(args), assignedAt(number, layer) }.
class Shortcuts {
  constructor(mouse, { now = Date.now, unsupported = () => {} } = {}) {
    Object.assign(this, { mouse, now, unsupported });
    this.known = null; // the entries seen last, by button and layer
    this.ours = new Map(); // what was assigned here
    this.since = 0;
  }

  // Settings of a product: { activeProfile, profiles: [{ guid, mappings }] }.
  update(settings) {
    const profile = (settings.profiles || []).find((p) => p.guid === settings.activeProfile);
    if (!profile) return;
    const entries = new Map();
    for (const m of profile.mappings || []) {
      const button = Object.hasOwn(BUTTONS, m.inputID) && BUTTONS[m.inputID];
      if (button) entries.set(`${button[0]}/${m.isHyperShift ? 1 : 0}`, m);
    }
    const [first, since] = [this.known === null, this.since];
    const before = this.known || new Map();
    this.known = new Map([...entries].map(([k, m]) => [k, JSON.stringify(m)]));
    this.since = this.now();

    for (const [at, m] of entries) {
      const [number, layer] = at.split('/').map(Number);
      const name = m.win8ShortcutsGroup?.windowsShortcutAssignment;
      const fn = Object.hasOwn(SHORTCUTS, name) ? SHORTCUTS[name] : null;
      if (fn) {
        const args = command(number, layer, fn);
        if (this.ours.get(at) !== args.join()) this.mouse.assign(args);
        this.ours.set(at, args.join());
      } else {
        const changed = before.get(at) !== this.known.get(at);
        // Without a new function the button still has ours, to be undone later.
        if (this.mouse.assignedAt(number, layer) > since) this.ours.delete(at);
        else if (!first && changed) this.unsupported(m);
      }
    }
    // Synapse does not undo what it does not know the mouse has.
    for (const [at] of [...this.ours].filter(([k]) => !entries.has(k))) {
      const [number, layer] = at.split('/').map(Number);
      this.ours.delete(at);
      if (this.mouse.assignedAt(number, layer) > since) continue;
      this.mouse.assign(command(number, layer, Object.values(BUTTONS).find(([n]) => n === number)[1]));
    }
  }
}

module.exports = { Shortcuts, SHORTCUTS };
