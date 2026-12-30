'use strict';

// Programs that use Chroma draw on a grid per kind of device, the same for
// every model. This turns such a picture into one for a real device.

const KINDS = {
  keyboard: { rows: 6, cols: 22 },
  mouse: { rows: 9, cols: 7 },
  mousepad: { rows: 1, cols: 15 },
  headset: { rows: 1, cols: 5 },
  keypad: { rows: 4, cols: 5 },
  chromalink: { rows: 1, cols: 5 },
};

// The places on the mouse's grid that stand for a light: a strip on either
// side, the bottom edge, and the wheel, backlight and logo in the middle.
const MOUSE = [[2, 3], [4, 3], [7, 3], ...[1, 2, 3, 4, 5, 6, 7].flatMap((r) => [[r, 0], [r, 6]]), ...[1, 2, 3, 4, 5].map((c) => [8, c])];

function kindOf(category) {
  const c = String(category || '').toLowerCase();
  if (/key ?pad/.test(c)) return 'keypad';
  if (/mouse ?(pad|mat)/.test(c)) return 'mousepad';
  if (/mouse/.test(c)) return 'mouse';
  if (/keyboard|laptop|system/.test(c)) return 'keyboard';
  if (/audio|headset/.test(c)) return 'headset';
  return 'chromalink';
}

const scale = (v, from, to) => (from > 1 ? (v * (to - 1)) / (from - 1) : (to - 1) / 2);

// For each light of a device (from layout() in lighting/engine.js), its place
// in a picture of rows x cols.
function places(kind, device, rows, cols) {
  if (rows === 1) {
    // A row of lights: in order, stretched over as many as there are.
    const order = [...device.leds].sort((a, b) => a.index - b.index);
    return order.map((l, i) => ({ index: l.index, at: Math.floor((i * cols) / order.length) }));
  }
  return device.leds.map((l) => {
    let [r, c] = [l.row, l.col];
    if (kind === 'mouse' && rows === KINDS.mouse.rows && cols === KINDS.mouse.cols) {
      if (device.rows !== rows || device.cols !== cols) {
        const [y, x] = [scale(r, device.rows, rows), scale(c, device.cols, cols)];
        const far = ([a, b]) => (a - y) ** 2 + (b - x) ** 2;
        [r, c] = MOUSE.reduce((best, p) => (far(p) < far(best) ? p : best));
      }
    } else if (kind !== 'keyboard' || device.rows > rows || device.cols > cols) {
      [r, c] = [Math.round(scale(r, device.rows, rows)), Math.round(scale(c, device.cols, cols))];
    } else if (rows === 8 && cols === 24 && device.rows <= 6 && device.cols <= 22) {
      [r, c] = [r + 1, c + 1]; // the large grid has a border around the keys
    }
    return { index: l.index, at: r * cols + c };
  });
}

// The device's picture: r, g, b for each of its places. picture = { rows,
// cols, colors } with colours 0xBBGGRR, or null for dark.
function paint(kind, device, picture) {
  const frame = new Array(device.numRow * device.numCol * 3).fill(0);
  if (!picture) return frame;
  for (const { index, at } of places(kind, device, picture.rows, picture.cols)) {
    const c = picture.colors[at] || 0;
    frame[index * 3] = c & 255;
    frame[index * 3 + 1] = (c >>> 8) & 255;
    frame[index * 3 + 2] = (c >>> 16) & 255;
  }
  return frame;
}

const color = (v) => (Number.isFinite(Number(v)) ? Number(v) & 0xffffff : 0);
const KEY = 0x01000000; // marks the keys that are set in CHROMA_CUSTOM_KEY

function table(param) {
  if (!Array.isArray(param) || !param.length || param.length > 1024) return null;
  const rows = Array.isArray(param[0]) ? param : [param];
  const cols = Math.max(...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
  if (rows.length > 32 || cols < 1 || cols > 1024) return null;
  return { rows: rows.length, cols, colors: rows.flatMap((r) => Array.from({ length: cols }, (_, i) => (Array.isArray(r) ? r[i] : 0))) };
}

// What a program asks for as a picture; undefined if it can't be understood.
function picture(kind, effect, param) {
  switch (effect) {
    case 'CHROMA_NONE':
      return null;
    case 'CHROMA_STATIC': {
      const { rows, cols } = KINDS[kind];
      return { rows, cols, colors: new Array(rows * cols).fill(color(param && param.color)) };
    }
    case 'CHROMA_CUSTOM_KEY': {
      const [base, keys] = [table(param && param.color), table(param && param.key)];
      if (!base) return undefined;
      const over = (c, i) => (keys && keys.cols === base.cols && Number(keys.colors[i]) & KEY ? keys.colors[i] : c);
      return { ...base, colors: base.colors.map(over).map(color) };
    }
    case 'CHROMA_CUSTOM':
    case 'CHROMA_CUSTOM2':
    case 'CHROMA_VISUALIZER': {
      const t = table(Array.isArray(param) ? param : param && param.color);
      return t ? { ...t, colors: t.colors.map(color) } : undefined;
    }
  }
  return undefined;
}

module.exports = { KINDS, kindOf, paint, picture };
