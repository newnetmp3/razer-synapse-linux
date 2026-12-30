'use strict';

// What each effect looks like. create(effect, params) returns an object with
//   color(cell, now, scene) -> [r, g, b, a], a in 0..1, or null for nothing
// and, where it needs them, press(now), idle(now) and needs ('buttons',
// 'sound' or 'screen'). Times are in ms since the effect started.
//
// The names and parameters are Synapse's. How Razer's own engine turns them
// into motion is not documented, so speeds and shapes here are our reading.

const ID = { RIPPLE: 1, WAVE: 2, REACTIVE: 3, SPECTRUM: 4, BREATHING: 5, STATIC: 6, STARLIGHT: 7, FIRE: 8, AMBIENT: 11, AUDIO: 12, WHEEL: 13, TIDAL: 19 };
const MODE = { RANDOM: 1, SPLIT: 2, CLOCKWISE: 1024, ANTICLOCKWISE: 2048, ON_PRESS: 4096 };

const mod = (a, n) => ((a % n) + n) % n;
const num = (v, d) => (Number.isFinite(v) ? v : d);
const positive = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);

// Colours are 0xTTBBGGRR; TT is transparency in percent.
const parse = (c) => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255, 1 - Math.min(100, (c >>> 24) & 255) / 100];

const mix = (a, b, f) => {
  const alpha = a[3] + (b[3] - a[3]) * f;
  // Weighted by alpha, so fading to "transparent" does not darken.
  return alpha === 0 ? [0, 0, 0, 0] : [0, 1, 2].map((i) => (a[i] * a[3] * (1 - f) + b[i] * b[3] * f) / alpha).concat(alpha);
};

function gradient(stops) {
  const s = (Array.isArray(stops) ? stops : []).map((x) => ({ at: num(x.Stop, 0), color: parse(num(x.Color, 0)) })).sort((a, b) => a.at - b.at);
  return (at) => {
    if (!s.length) return null;
    const next = s.findIndex((x) => x.at > at);
    if (next === 0) return s[0].color;
    if (next < 0) return s[s.length - 1].color;
    const [a, b] = [s[next - 1], s[next]];
    return mix(a.color, b.color, (at - a.at) / (b.at - a.at));
  };
}

function randomColor(random = Math.random) {
  const h = random() * 6;
  const f = (n) => Math.round(255 * Math.min(1, Math.max(0, Math.abs(mod(h + n, 6) - 3) - 1)));
  return [f(0), f(4), f(2), 1];
}

// The place in a repeating cycle, 0..1, or null in the pause between two
// cycles and after the last one.
function cycle(now, duration, pause, cycles) {
  const length = duration + Math.max(0, num(pause, 0));
  const n = Math.floor(now / length);
  if (cycles > 0 && n >= cycles) return null;
  const p = (now - n * length) / duration;
  return p < 1 ? { p, n } : null;
}

const fade = (color, a) => [color[0], color[1], color[2], color[3] * a];

// Position along a direction, 0..1 over the whole canvas.
function along(cell, scene, angle) {
  const r = (num(angle, 0) * Math.PI) / 180;
  const [x, y] = [cell.col - (scene.cols - 1) / 2, cell.row - (scene.rows - 1) / 2];
  const [cx, cy] = [Math.cos(r), Math.sin(r)];
  const half = (Math.abs(cx) * (scene.cols - 1) + Math.abs(cy) * (scene.rows - 1)) / 2 || 1;
  return (x * cx + y * cy) / half / 2 + 0.5;
}

// Position around a centre, 0..1 clockwise from the top.
const around = (cell, row, col) => mod(Math.atan2(cell.col - col, row - cell.row) / (2 * Math.PI), 1);

// For Ambient Awareness. How vivid a pixel is (0..1), and its hue in twelfths
// of the colour circle.
const vivid = (c) => (Math.max(...c) - Math.min(...c)) / 255;
function hueOf([r, g, b]) {
  const [max, d] = [Math.max(r, g, b), Math.max(r, g, b) - Math.min(r, g, b)];
  return mod(2 * (max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d), 12);
}
const apart = (a, b) => Math.min(mod(a - b, 12), mod(b - a, 12));

// The hue most of the vivid pixels are close to. The one shown before wins
// unless another is clearly ahead, so that the lights don't jump about.
function mainHue(part, before) {
  const amount = new Array(12).fill(0);
  for (const c of part) if (vivid(c) > 0.1) amount[Math.floor(hueOf(c))] += vivid(c);
  const near = (h) => amount[mod(h - 1, 12)] / 2 + amount[h] + amount[mod(h + 1, 12)] / 2;
  let best = before ?? null;
  for (let h = 0; h < 12; h++) if (amount[h] && (best === null || near(h) > near(best) * 1.3)) best = h;
  return best !== null && near(best) ? best : null;
}

// The average colour. Vivid pixels count up to 21 times as much as grey ones,
// or a white page would turn everything pale; with a hue, those of another hue
// don't count at all. Screens show a value of half as about a quarter of the
// light, lights as half, hence the squares.
function blend(part, hue = null) {
  const sum = [0, 0, 0];
  let total = 0;
  for (const c of part) {
    const v = vivid(c);
    if (hue !== null && v > 0.1 && apart(hueOf(c), hue + 0.5) > 1) continue;
    for (let i = 0; i < 3; i++) sum[i] += ((0.05 + v) * c[i] ** 2) / 255;
    total += 0.05 + v;
  }
  return sum.map((v) => (total ? v / total : 0));
}

const EFFECTS = {
  [ID.STATIC]: (p) => {
    const c = parse(num(p.Color, 0));
    return { color: () => c };
  },

  [ID.SPECTRUM]: (p) => {
    const g = gradient(p.ColorStops);
    return {
      color(_cell, now) {
        const c = cycle(now, positive(p.Duration, 10000), p.Pause, p.Cycles);
        return c && g(c.p * 100);
      },
    };
  },

  [ID.BREATHING]: (p) => {
    const g = gradient(p.ColorStops);
    let last = -1;
    let color;
    return {
      color(_cell, now) {
        const c = cycle(now, positive(p.Duration, 5000), p.Pause, p.Cycles);
        if (!c) return null;
        if (!(p.Mode & MODE.RANDOM)) return g(c.p * 100);
        if (c.n !== last) [last, color] = [c.n, randomColor()];
        return fade(color, Math.sin(c.p * Math.PI) ** 2);
      },
    };
  },

  // A pattern that moves across the canvas, or, with a direction of rotation,
  // around it. Speed is the share of the pattern that passes in a second.
  [ID.WAVE]: (p) => {
    const g = gradient(p.ColorStops);
    const width = positive(p.Width, 100) / 100;
    const turns = p.Mode & (MODE.CLOCKWISE | MODE.ANTICLOCKWISE);
    const back = p.Mode & MODE.ANTICLOCKWISE ? -1 : 1;
    return {
      color(cell, now, scene) {
        const c = cycle(now, 100000 / positive(p.Speed, 25), p.Pause, p.Cycles);
        if (!c) return null;
        let at = turns ? around(cell, (scene.rows - 1) / 2, (scene.cols - 1) / 2) : along(cell, scene, p.Angle);
        if (p.Mode & MODE.SPLIT) at = Math.abs(at - 0.5) * 2;
        // Around a circle the pattern has to meet its own beginning.
        const repeats = turns ? Math.max(1, Math.round(1 / width)) : 1 / width;
        return g(mod(at * repeats - back * c.p, 1) * 100);
      },
    };
  },

  [ID.WHEEL]: (p) => {
    const g = gradient(p.ColorStops);
    const back = p.Mode & MODE.ANTICLOCKWISE ? -1 : 1;
    return {
      color(cell, now) {
        const c = cycle(now, 100000 / positive(p.Speed, 25), 0, p.Cycles);
        return c && g(mod(around(cell, num(p.CenterRow, 0), num(p.CenterCol, 0)) - back * c.p, 1) * 100);
      },
    };
  },

  // Two bands of colour that roll across and return.
  [ID.TIDAL]: (p) => {
    const random = p.Mode & MODE.RANDOM;
    const width = positive(p.Width, 100) / 100;
    const back = p.Direction === 0 ? -1 : 1;
    let last = -1;
    let g = gradient(p.ColorStops);
    return {
      color(cell, now, scene) {
        const c = cycle(now, 100000 / positive(p.Speed, 25), p.Pause, p.Cycles);
        if (!c) return null;
        if (random && c.n !== last) {
          last = c.n;
          const made = { 1: randomColor(), 2: randomColor() };
          const pack = (x) => made[x][0] | (made[x][1] << 8) | (made[x][2] << 16);
          g = gradient(p.ColorStops.map((s) => (mark(s.Color) ? { ...s, Color: pack(mark(s.Color)) } : s)));
        }
        let at = along(cell, scene, p.Angle);
        if (p.Mode & MODE.SPLIT) at = Math.abs(at - 0.5) * 2;
        return g(mod(at / width - back * c.p, 1) * 100);
      },
    };
  },

  [ID.REACTIVE]: (p) => {
    const g = gradient(p.ColorStops);
    const duration = positive(p.Duration, 1000);
    let at = -Infinity;
    let color;
    return {
      needs: 'buttons',
      press(now) {
        at = now;
        color = randomColor();
      },
      color(_cell, now) {
        const age = (now - at) / duration;
        if (age >= 1) return null;
        return p.Mode & MODE.RANDOM ? fade(color, 1 - age) : g(age * 100);
      },
    };
  },

  // A ring that spreads from the middle, on a click or by itself.
  [ID.RIPPLE]: (p) => {
    const g = gradient(p.ColorStops);
    const width = positive(p.Width, 30) / 10;
    const speed = positive(p.Speed, 25) / 2; // cells in a second
    let at = p.Mode & MODE.ON_PRESS ? -Infinity : 0;
    return {
      needs: p.Mode & MODE.ON_PRESS ? 'buttons' : undefined,
      press(now) {
        at = now;
      },
      color(cell, now, scene) {
        const far = Math.hypot(scene.rows, scene.cols) / 2 + width;
        let age = ((now - at) / 1000) * speed;
        if (!(p.Mode & MODE.ON_PRESS)) age = mod(age, far);
        const behind = age - Math.hypot(cell.row - (scene.rows - 1) / 2, cell.col - (scene.cols - 1) / 2);
        return behind >= 0 && behind < width ? g((behind / width) * 100) : null;
      },
    };
  },

  // MaxStar is how many of the lights may twinkle at once, in percent.
  [ID.STARLIGHT]: (p) => {
    const g = gradient(p.ColorStops);
    const duration = positive(p.Duration, 1500);
    const stars = new Map();
    return {
      idle(now, scene) {
        for (const [key, s] of stars) if (now - s.from >= duration) stars.delete(key);
        const most = Math.max(1, Math.round((scene.cells.length * positive(p.MaxStar, 20)) / 100));
        const free = scene.cells.filter((c) => !stars.has(c.key));
        // Spread out, so that they do not all light up together.
        if (free.length && stars.size < most && Math.random() < (most * scene.frameTime) / duration + 0.02) {
          stars.set(free[Math.floor(Math.random() * free.length)].key, { from: now, color: randomColor() });
        }
      },
      color(cell, now) {
        const s = stars.get(cell.key);
        if (!s) return null;
        const age = (now - s.from) / duration;
        return p.Mode & MODE.RANDOM ? fade(s.color, Math.sin(age * Math.PI)) : g(age * 100);
      },
    };
  },

  // Each light flickers by itself; the first colour is the hottest.
  [ID.FIRE]: (p) => {
    const g = gradient(p.ColorStops);
    const step = positive(p.Rate, 160);
    const heat = new Map();
    return {
      color(cell, now, scene) {
        const n = Math.floor(now / step);
        let h = heat.get(cell.key);
        if (!h) heat.set(cell.key, (h = { n, from: Math.random(), to: Math.random() }));
        if (h.n !== n) Object.assign(h, { n, from: h.to, to: Math.random() });
        const now01 = h.from + (h.to - h.from) * (now / step - n);
        const height = scene.rows > 1 ? 1 - cell.row / (scene.rows - 1) : 0;
        return g(Math.min(90, now01 * (45 + 45 * height)));
      },
    };
  },

  // Each light takes the colour of its share of the screen, or of the part of
  // the screen that was chosen (0..65535 in each direction).
  [ID.AMBIENT]: (p) => {
    const r = p.ScreenRect || {};
    const edge = (v, d) => Math.min(1, Math.max(0, num(v, d) / 65535));
    const [left, top, right, bottom] = [edge(r.Left, 0), edge(r.Top, 0), edge(r.Right, 65535), edge(r.Bottom, 65535)];
    const share = (from, to, start, end, size) => {
      const first = Math.min(size - 1, Math.floor((from + (to - from) * start) * size));
      return [first, Math.max(first + 1, Math.min(size, Math.round((from + (to - from) * end) * size)))];
    };
    const shown = new Map();
    const parts = new Map(); // what each part of the screen came to, once per look at it
    return {
      needs: 'screen',
      color(cell, now, scene) {
        const pixels = scene.screen && scene.screen.pixels();
        if (!pixels) return null;
        const { WIDTH, HEIGHT } = scene.screen;
        const { row, col } = cell;
        const [l, t, r, b] = cell.area || [col / scene.cols, row / scene.rows, (col + 1) / scene.cols, (row + 1) / scene.rows];
        const [x0, x1] = share(left, right, l, r, WIDTH);
        const [y0, y1] = share(top, bottom, t, b, HEIGHT);
        const where = `${x0} ${x1} ${y0} ${y1}`;
        let known = parts.get(where);
        if (!known || known.pixels !== pixels) {
          const part = [];
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) part.push(pixels.slice((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3));
          // Large areas hold many colours, whose average would be pale.
          const hue = cell.area ? mainHue(part, known && known.hue) : null;
          known = { pixels, hue, target: blend(part, hue) };
          parts.set(where, known);
        }
        const { target } = known;
        const before = shown.get(cell.key) || { at: now };
        // Glides to a new colour in a fraction of a second.
        const f = before.color ? 1 - Math.exp(-(now - before.at) / 100) : 1;
        const color = target.map((v, i) => (before.color ? before.color[i] + (v - before.color[i]) * f : v));
        shown.set(cell.key, { at: now, color });
        return [...color, 1];
      },
    };
  },

  // A level meter from the bottom up. scene.sound is 0..1.
  [ID.AUDIO]: (p) => {
    const g = gradient(p.ColorStops);
    let level = 0;
    let before = 0;
    return {
      needs: 'sound',
      idle(now, scene) {
        const fallen = level - (now - before) / positive(p.Decay, 1000);
        before = now;
        level = Math.max(Math.min(1, scene.sound * positive(p.BoostLevel, 1)), fallen, 0);
      },
      color(cell, _now, scene) {
        const height = scene.rows > 1 ? 1 - cell.row / (scene.rows - 1) : 0;
        return level > 0.01 && height <= level ? g(height * 100) : null;
      },
    };
  },
};

// 1 or 2 where a made-up colour goes: Synapse's 1 and 2 with red and blue
// swapped, as in every colour it sends.
const mark = (color) => (color === 1 << 16 || color === 2 << 16 ? color >> 16 : 0);

const known = (effect) => Object.hasOwn(EFFECTS, effect);
const create = (effect, params) => EFFECTS[effect](params || {});

module.exports = { ID, MODE, create, known, gradient, parse, randomColor };
