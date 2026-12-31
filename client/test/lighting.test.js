'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LightingEngine, ACTION: A } = require('../linux/lighting/engine');
const { loudness } = require('../linux/lighting/sound');
const { unpack } = require('../linux/shims/hid');
const ffi = require('../linux/shims/ffi');

// Two lights, one above the other, sent to the device in reverse.
const CONFIG = {
  MatrixMaxRow: 2, MatrixMaxCol: 1, DeviceMaxRow: 1, DeviceMaxCol: 2,
  LedMatrix: [{ MatrixPos: [0, 0], DevicePos: [0, 1] }, { MatrixPos: [1, 0], DevicePos: [0, 0] }],
};
const RED = 0x0000ff; // Synapse sends blue, green, red
const GREEN = 0x00ff00;
const CLEAR = 0x64000000;

function setup(config = CONFIG) {
  const s = { t: 0, frames: [], sound: 0, pixels: null, seeing: false, watching: false, press: null };
  s.engine = new LightingEngine((e) => s.frames.push(...e), {
    now: () => s.t,
    timers: false,
    log() {},
    sound: { watch: () => (s.watching = true), stop: () => (s.watching = false), level: () => s.sound },
    screen: { WIDTH: 4, HEIGHT: 4, watch: () => (s.seeing = true), stop: () => (s.seeing = false), pixels: () => s.pixels },
    onButton: (cb) => ((s.press = cb), () => (s.press = null)),
  });
  s.ask = (Action, more = {}) => s.engine.request({ Action, engine_handle: s.e, device_handle: s.d, ...more });
  s.d = s.ask(A.CREATE_DEVICE, { config }).device_handle;
  s.e = s.ask(A.CREATE_ENGINE, { fps: 25 }).engine_handle;
  assert.equal(s.ask(A.ADD_DEVICE).Status, 0);
  s.ask(A.ENABLE, { enable: 1, device_handle: 0 });
  s.add = (effect, EffectParam) => s.ask(A.ADD_EFFECT, { effect, EffectParam }).effect_handle;
  s.at = (t) => {
    s.t = t;
    s.frames.length = 0;
    s.engine.tick(s.engine.engines.get(s.e));
    return s.frames[0]?.frame;
  };
  return s;
}

test('a static colour goes out as red, green, blue, and again after a second', () => {
  const s = setup();
  s.add(6, { Color: RED });
  assert.deepEqual(s.at(40), [255, 0, 0, 255, 0, 0]);
  assert.equal(s.frames[0].eventId, 2);
  assert.equal(s.frames[0].numCol, 2);
  assert.equal(s.at(80), undefined);
  assert.deepEqual(s.at(1100), [255, 0, 0, 255, 0, 0]);
});

test("the preview in Chroma Studio gets one number per light, also pushed", () => {
  const s = setup();
  const effect_handle = s.add(6, { Color: 0x112233 });
  s.ask(35, { effect_handle, mask: [100, 0] }); // only the upper light
  assert.deepEqual(s.at(40), [0, 0, 0, 0x33, 0x22, 0x11]);
  assert.deepEqual(s.ask(A.FRAME).frame, [0x112233, 0], 'by place, not by the number of the light');
  const devices = [{ engine_handle: s.e, device_handle: s.d, region: 0, productId: 153 }, { engine_handle: 99, device_handle: s.d }];
  assert.deepEqual(s.ask(A.FRAMES, { devices }).devices, [{ ...devices[0], frame: [0x112233, 0] }]);

  const native = require('../linux/native/lighting');
  assert.ok(JSON.parse(native.GetFeatureSet()).includes('get_current_frame_via_push'));
  const got = [];
  native.SetNodeFFIEvent((json) => got.push(...JSON.parse(json)));
  const ask = (Action, more) => JSON.parse(native.RzLightingApi(JSON.stringify({ Action, ...more })));
  const { device_handle } = ask(A.CREATE_DEVICE, { config: CONFIG });
  const { engine_handle } = ask(A.CREATE_ENGINE, { fps: 25 });
  ask(A.ADD_DEVICE, { engine_handle, device_handle });
  native.RzLightingApiNoReturn(JSON.stringify({ Action: A.FRAMES, devices: [{ engine_handle, device_handle }] }));
  assert.deepEqual(got, [{ eventId: 256, devices: [{ engine_handle, device_handle, frame: [0, 0] }] }]);
  native.SetNodeFFIEvent(null);
});

test('brightness, lights off and disabling are respected', () => {
  const s = setup();
  s.add(6, { Color: RED });
  s.ask(A.SET_BRIGHTNESS, { level: 50 });
  assert.equal(s.at(40)[0], 128);
  s.ask(A.SET_BRIGHTNESS_STATE, { state: 0 });
  assert.equal(s.at(80)[0], 0);
  s.ask(A.ENABLE, { enable: 0 });
  assert.equal(s.at(2000), undefined);
});

test('layers cover each other where their mask says so', () => {
  const s = setup();
  s.add(6, { Color: RED });
  const top = s.add(6, { Color: GREEN });
  assert.equal(s.ask(A.SET_MASK, { effect_handle: top, mask: [100, 0] }).Status, 0);
  assert.deepEqual(s.at(40), [255, 0, 0, 0, 255, 0]); // the upper light is the second
});

test('spectrum cycling repeats', () => {
  const s = setup();
  s.add(4, { ColorStops: [{ Stop: 0, Color: RED }, { Stop: 50, Color: GREEN }, { Stop: 100, Color: RED }], Duration: 1000, Cycles: -1 });
  assert.deepEqual(s.at(250).slice(0, 3), [128, 128, 0]);
  assert.deepEqual(s.at(5500).slice(0, 3), [0, 255, 0]);
});

test('reactive answers clicks, and clicks are read only while it runs', () => {
  const s = setup();
  assert.equal(s.press, null);
  const h = s.add(3, { Mode: 0, ColorStops: [{ Stop: 0, Color: GREEN }, { Stop: 100, Color: CLEAR }], Duration: 1000 });
  assert.equal(s.at(40)[1], 0);
  s.press();
  assert.equal(s.at(80)[1], 245);
  assert.equal(s.at(1200)[1], 0);
  s.ask(A.REMOVE_EFFECT, { effect_handle: h });
  assert.equal(s.press, null);
});

// 4 x 4 pixels: the top half red, the bottom half blue, the right column green.
const SCREEN = Array.from({ length: 16 }, (_, i) => (i % 4 === 3 ? [0, 255, 0, 255] : i < 8 ? [255, 0, 0, 255] : [0, 0, 255, 255])).flat();

test('ambient awareness shows the screen, which is read only while it runs', () => {
  const s = setup();
  const whole = { ScreenRect: { Left: 0, Top: 0, Right: 65535, Bottom: 65535 }, Blur: 1 };
  const effect = s.add(11, whole);
  assert.equal(s.seeing, true);
  assert.deepEqual(s.at(40), [0, 0, 0, 0, 0, 0]); // nothing shared yet
  s.pixels = SCREEN;
  assert.deepEqual(s.at(80), [0, 64, 191, 191, 64, 0]); // the lower light comes first
  s.pixels = SCREEN.map((_, i) => (i % 4 === 3 ? 255 : 0));
  const [, , blue] = s.at(120);
  assert.ok(blue > 0 && blue < 191); // it glides
  assert.deepEqual(s.at(5000), [0, 0, 0, 0, 0, 0]);
  s.ask(A.REMOVE_EFFECT, { effect_handle: effect });
  assert.equal(s.seeing, false);
});

test('a colour on a white or dark page is not washed out', () => {
  for (const page of [255, 30]) {
    const s = setup();
    // A quarter of the screen is blue.
    s.pixels = Array.from({ length: 16 }, (_, i) => (i % 4 === 1 ? [0, 0, 255, 255] : [page, page, page, 255])).flat();
    s.add(11, {});
    const [red, green, blue] = s.at(40);
    assert.ok(blue > 200 && red < 50 && green < 50, `${page}: ${red} ${green} ${blue}`);
  }
  const s = setup();
  s.pixels = Array(64).fill(255);
  s.add(11, {});
  assert.deepEqual(s.at(40), Array(6).fill(255)); // white stays white
});

// The Barracuda X Chroma: a ring, clockwise from the top right.
const HEADSET = {
  PID: 1396, MatrixMaxRow: 4, MatrixMaxCol: 4, DeviceMaxRow: 1, DeviceMaxCol: 6,
  LedMatrix: [[0, 2], [1, 3], [2, 3], [3, 2], [3, 1], [3, 0]].map((MatrixPos, i) => ({ MatrixPos, DevicePos: [0, i] })),
};
const hue = (h) => [5, 3, 1].map((n) => Math.round(255 * (1 - Math.max(0, Math.min((n + h * 6) % 6, 4 - ((n + h * 6) % 6), 1)))));
const picture = (f) => Array.from({ length: 48 * 27 }, (_, i) => [...f(i % 48, Math.floor(i / 48)), 255]).flat();
function headset() {
  const s = setup(HEADSET);
  Object.assign(s.engine.screen, { WIDTH: 48, HEIGHT: 27 });
  s.add(11, {});
  return s;
}

test('on the headset, a rainbow goes from one side of the ring to the other', () => {
  const s = headset();
  s.pixels = picture((x) => hue((x / 48) * 0.7)); // red to blue
  const frame = s.at(40);
  const light = (i) => frame.slice(i * 3, i * 3 + 3);
  for (let i = 0; i < 6; i++) assert.ok(Math.min(...light(i)) < 0.1 * Math.max(...light(i)) && Math.max(...light(i)) > 200, `${light(i)}`);
  assert.deepEqual(light(0), light(2)); // top and bottom of a side
  assert.deepEqual(light(3), light(5));
  const strongest = (i) => light(i).indexOf(Math.max(...light(i)));
  assert.equal(strongest(4), 0); // far left: red
  assert.equal(strongest(0), 1); // right of the middle: green
  assert.equal(strongest(1), 2); // far right: blue
  assert.equal(new Set([0, 1, 3, 4].map((i) => light(i).join())).size, 4);
});

test('on the headset, corners are told apart and plain pictures stay as they are', () => {
  const s = headset();
  // Red above blue: the lights at the top are 5 and 0, at the bottom 2 and 3.
  s.pixels = picture((_x, y) => (y < 13 ? [255, 0, 0] : [0, 0, 255]));
  const frame = s.at(40);
  for (const i of [0, 5]) assert.equal(frame[i * 3], 255, `${i}`);
  for (const i of [2, 3]) assert.ok(frame[i * 3 + 2] > 250, `${i}`);
  s.pixels = picture(() => [255, 255, 255]);
  assert.deepEqual(s.at(5000), Array(18).fill(255));
  s.pixels = picture(() => [0, 0, 0]);
  assert.deepEqual(s.at(10000), Array(18).fill(0));
});

test('on the headset, two colours of about the same size do not make it flicker', () => {
  const s = headset();
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const edge = 13 + (i % 2); // now red, now green has a little more
    s.pixels = picture((_x, y) => (y < edge ? [255, 0, 0] : [0, 255, 0]));
    s.at(40 * (i + 1));
    const c = s.engine.picture(s.engine.engines.get(s.e), [...s.engine.engines.get(s.e).members.keys()][0]);
    seen.add(c.slice(3, 6).join()); // the light that sees the whole height
  }
  assert.equal(seen.size, 1);
});

test('ambient awareness can follow one edge of the screen', () => {
  const s = setup();
  s.pixels = SCREEN;
  s.add(11, { ScreenRect: { Left: 58982, Top: 0, Right: 65535, Bottom: 65535 } });
  assert.deepEqual(s.at(40), [0, 255, 0, 0, 255, 0]);
});

test('the audio meter follows the sound, which is watched only while it runs', () => {
  const s = setup();
  const h = s.add(12, { ColorStops: [{ Stop: 0, Color: GREEN }, { Stop: 100, Color: RED }], BoostLevel: 1, Decay: 1000 });
  assert.ok(s.watching);
  s.sound = 1;
  assert.deepEqual(s.at(40), [0, 255, 0, 255, 0, 0]);
  s.sound = 0;
  assert.deepEqual(s.at(540), [0, 255, 0, 0, 0, 0]);
  s.ask(A.REMOVE_EFFECT, { effect_handle: h });
  assert.ok(!s.watching);
});

test('effects span the devices, wherever Chroma Studio puts them on its canvas', () => {
  const stops = [{ Stop: 0, Color: GREEN }, { Stop: 100, Color: RED }];
  const both = (effect, param, t, prepare = () => {}) =>
    [[0, 0], [121, 123]].map(([row, col]) => {
      const s = setup();
      s.ask(A.SET_POSITION, { row, col });
      s.add(effect, param(row, col));
      s.sound = 1;
      prepare(s);
      return s.at(t);
    });
  const cases = [
    both(12, () => ({ ColorStops: stops, BoostLevel: 1, Decay: 1000 }), 40), // audio meter
    both(2, () => ({ ColorStops: stops, Speed: 25, Width: 100, Angle: 0 }), 700), // wave
    both(1, () => ({ Mode: 4096, ColorStops: stops, Width: 30, Speed: 25 }), 150, (s) => s.press()), // ripple
    both(13, (row, col) => ({ Mode: 1024, ColorStops: stops, Speed: 25, CenterRow: row + 0.5, CenterCol: col }), 700), // wheel
  ];
  for (const [near, far] of cases) assert.deepEqual(far, near);
  assert.deepEqual(cases[0][1], [0, 255, 0, 255, 0, 0], 'the first colour below, the last above');
  assert.ok(cases[2][1].some((v) => v), 'a ripple is there soon after the click');
});

test('the audio meter uses its whole gradient on each device, by colour where all lights are level', () => {
  const s = setup();
  const flat = { MatrixMaxRow: 1, MatrixMaxCol: 2, DeviceMaxRow: 1, DeviceMaxCol: 2, LedMatrix: [0, 1].map((i) => ({ MatrixPos: [0, i], DevicePos: [0, i] })) };
  const other = s.ask(A.CREATE_DEVICE, { config: flat }).device_handle;
  s.ask(A.ADD_DEVICE, { device_handle: other });
  s.ask(A.SET_POSITION, { device_handle: other, row: 8, col: 0 });
  s.add(12, { ColorStops: [{ Stop: 0, Color: GREEN }, { Stop: 100, Color: RED }], BoostLevel: 1, Decay: 100 });
  s.sound = 1;
  s.at(40);
  assert.deepEqual(s.frames.map((f) => f.frame), [[0, 255, 0, 255, 0, 0], [255, 0, 0, 255, 0, 0]]);
  s.sound = 0.2;
  s.at(1000);
  assert.deepEqual(s.frames.map((f) => f.frame.map(Math.round)), [[0, 255, 0, 0, 0, 0], [51, 204, 0, 51, 204, 0]]);
});

test('the last colour of the audio meter shows with loud music, not only at full scale', () => {
  const s = setup(HEADSET);
  s.add(12, { ColorStops: [{ Stop: 0, Color: GREEN }, { Stop: 100, Color: RED }], BoostLevel: 1, Decay: 100 });
  s.sound = 0.8;
  assert.deepEqual(s.at(40).slice(0, 3), [255, 0, 0]);
  s.sound = 0.3;
  assert.deepEqual(s.at(1000).slice(0, 3), [0, 0, 0]);
});

test('every effect survives missing settings', () => {
  for (const effect of [1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 19]) {
    const s = setup();
    assert.ok(s.add(effect, {}), `effect ${effect}`);
    for (let t = 40; t < 4000; t += 440) assert.ok((s.at(t) || []).every((v) => Number.isInteger(v) && v >= 0 && v <= 255), `effect ${effect}`);
  }
});

test('unknown requests and handles fail without throwing', () => {
  const s = setup();
  assert.equal(s.ask(12345).Status, 1);
  assert.equal(s.add(99, {}), undefined);
  assert.equal(s.engine.request({ Action: A.ADD_EFFECT, engine_handle: 999, effect: 6 }).Status, 1);
});

test('loudness goes from silence to full scale', () => {
  assert.equal(loudness(Buffer.alloc(64)), 0);
  const loud = Buffer.alloc(64);
  for (let i = 0; i < 64; i += 2) loud.writeInt16LE(i % 4 ? 32767 : -32768, i);
  assert.ok(loudness(loud) > 0.99);
  const music = Buffer.alloc(64); // -20 dB on average
  for (let i = 0; i < 64; i += 2) music.writeInt16LE(i % 4 ? 3277 : -3277, i);
  assert.ok(Math.abs(loudness(music) - 0.75) < 0.01);
});

test('batches of reports are unpacked, damaged ones refused', () => {
  const mark = [55, 19, 254, 202];
  assert.deepEqual(unpack([...mark, 240, 2, 7, 8, 241, 1, 242, 1, 0, 0, 0, 9]), [{ report: Buffer.from([7, 8]) }, { pause: 1 }, { report: Buffer.from([9]) }]);
  for (const bad of [[1, 2, 3], [...mark, 240, 9, 1], [...mark, 7, 1], [...mark, 242, 1]]) assert.throws(() => unpack(bad));
});

test('only installed libraries with a Linux version count as present', () => {
  assert.equal(ffi.available('/nowhere/RzLightingEngineApi_v4.0.55.0.dll'), false);
  assert.equal(ffi.available(__filename), false);
});
