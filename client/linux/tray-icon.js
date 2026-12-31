'use strict';

// The icon for the system tray. Electron reads .ico files on Windows only, and
// the .png that the client has instead is 16 pixels wide, which panels blow
// up. The .ico next to it holds the same icon drawn for many sizes.
const fs = require('fs');

const SIZE = 22; // what KDE and most other panels show

// The square 32 bit pictures in an .ico file as { size, pixels }, smallest
// first; pixels are blue, green, red, alpha from the top, times alpha.
function pictures(ico) {
  const found = [];
  if (ico.length < 6 || ico.readUInt32LE(0) !== 0x10000) return found;
  for (let i = 0; i < ico.readUInt16LE(4) && 22 + i * 16 <= ico.length; i++) {
    const at = ico.readUInt32LE(18 + i * 16);
    if (at + 40 > ico.length || ico.readUInt32LE(at) !== 40) continue; // the largest are PNGs
    const size = ico.readInt32LE(at + 4);
    const [bits, packed, start] = [ico.readUInt16LE(at + 14), ico.readUInt32LE(at + 16), at + 40];
    if (size < 1 || size > 256 || ico.readInt32LE(at + 8) !== size * 2 || bits !== 32 || packed || start + size * size * 4 > ico.length) continue;
    const pixels = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) ico.copy(pixels, y * size * 4, start + (size - 1 - y) * size * 4, start + (size - y) * size * 4);
    for (let p = 0; p < pixels.length; p += 4) for (let c = 0; c < 3; c++) pixels[p + c] = Math.round((pixels[p + c] * pixels[p + 3]) / 255);
    found.push({ size, pixels });
  }
  return found.sort((a, b) => a.size - b.size);
}

// The image to use in place of the file the client names. Small versions are
// drawn with bolder lines, so the nearest one that is large enough is taken.
function sharp(image, { nativeImage, screen }) {
  if (typeof image !== 'string' || !/rzAppEngine\.png$/.test(image)) return image;
  try {
    const wanted = Math.round(SIZE * Math.max(1, ...screen.getAllDisplays().map((d) => d.scaleFactor)));
    const all = pictures(fs.readFileSync(image.replace(/png$/, 'ico')));
    const best = all.find((p) => p.size >= wanted) || all.at(-1);
    if (!best) return image;
    const draw = (pixels, size) => nativeImage.createFromBitmap(pixels, { width: size, height: size });
    const icon = draw(best.pixels, best.size);
    if (best.size <= wanted) return icon;
    // Drawn anew, as Electron gives the tray a resized image at twice its size.
    return draw(icon.resize({ width: wanted, height: wanted, quality: 'best' }).toBitmap(), wanted);
  } catch (e) {
    console.log(`[synapse-linux] no sharp tray icon: ${e.message}`);
    return image;
  }
}

module.exports = { pictures, sharp };
