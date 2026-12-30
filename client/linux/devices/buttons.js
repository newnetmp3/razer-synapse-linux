'use strict';

// The Basilisk V3's buttons, and how the mouse stores what they do:
// store, button, layer (1 = Hypershift), kind, length, up to 5 bytes.
const LEFT = 1;

// Synapse's name for each button, its number, and its factory function.
const BUTTONS = {
  LeftClick: [LEFT, [1, 1, 1]],
  RightClick: [2, [1, 1, 2]],
  ScrollButton: [3, [1, 1, 3]],
  Button4: [4, [1, 1, 4]],
  Button5: [5, [1, 1, 5]],
  ScrollUp: [9, [1, 1, 9]],
  ScrollDown: [10, [1, 1, 10]],
  DKM_SB_01: [0x0e, [7, 1, 4]], // next profile
  DKM_SB_02: [0x0f, [6, 5, 5, 1, 0x90, 1, 0x90]], // sensitivity clutch
  RepeatScrollLeft: [0x34, [0x0e, 3, 0x68, 0, 0x14]],
  RepeatScrollRight: [0x35, [0x0e, 3, 0x69, 0, 0x14]],
  DKM_M_01: [0x60, [6, 1, 6]], // next sensitivity stage
  DKM_M_106: [0x6a, [0x12, 1, 1]], // scroll mode
};
const NUMBERS = new Set(Object.values(BUTTONS).map(([n]) => n));

// Kinds of function the mouse carries out by itself, and their lengths.
const KINDS = {
  0x00: [0], // disabled
  0x01: [1], // mouse button
  0x02: [2], // modifiers, key
  0x06: [1, 5], // sensitivity
  0x07: [1, 2], // profile
  0x0a: [2], // media key
  0x0b: [1], // double click
  0x0c: [1], // Hypershift
  0x0d: [4], // key, repeated
  0x0e: [1, 3], // mouse button, repeated
  0x12: [1], // scroll mode
};

// Whether the arguments of a "set button" command are sound. The left button
// stays the left button, or the mouse could become unusable.
function valid(a) {
  if (a.length !== 10 || a[0] > 1 || !NUMBERS.has(a[1]) || a[2] > 1) return false;
  const [kind, length] = [a[3], a[4]];
  if (!Object.hasOwn(KINDS, kind) || !KINDS[kind].includes(length)) return false;
  if (a.subarray(5 + length).some((b) => b !== 0)) return false;
  return a[1] !== LEFT || (kind === 1 && a[5] === 1);
}

const command = (number, layer, fn) => [1, number, layer, ...fn, 0, 0, 0, 0, 0, 0, 0].slice(0, 10);

module.exports = { BUTTONS, valid, command };
