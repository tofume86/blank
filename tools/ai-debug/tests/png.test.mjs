import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePng, decodePng, comparePng } from '../png.mjs';

function makeRgba(width, height, fn) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const [r, g, b, a] = fn(x, y);
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
    }
  }
  return data;
}

test('encodePng/decodePng round-trip RGBA pixels', () => {
  const src = makeRgba(3, 2, (x, y) => [x * 40, y * 80, 100, 255]);
  const png = encodePng(3, 2, src);
  assert.equal(png[0], 0x89);
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
  const out = decodePng(png);
  assert.equal(out.width, 3);
  assert.equal(out.height, 2);
  assert.deepEqual(Array.from(out.data), Array.from(src));
});

test('comparePng reports identical images and pixel changes', () => {
  const base = encodePng(2, 2, makeRgba(2, 2, () => [10, 20, 30, 255]));
  const same = comparePng(base, base);
  assert.equal(same.sameSize, true);
  assert.equal(same.changedPixels, 0);
  assert.equal(same.ratio, 0);

  const other = encodePng(2, 2, makeRgba(2, 2, (x, y) => (x === 0 && y === 0 ? [255, 255, 255, 255] : [10, 20, 30, 255])));
  const diff = comparePng(other, base);
  assert.equal(diff.sameSize, true);
  assert.equal(diff.changedPixels, 1);
  assert.equal(diff.ratio, 0.25);
  assert.ok(diff.diffBuf && diff.diffBuf.length > 0);
});

test('comparePng detects size mismatch', () => {
  const a = encodePng(2, 2, makeRgba(2, 2, () => [0, 0, 0, 255]));
  const b = encodePng(1, 1, makeRgba(1, 1, () => [0, 0, 0, 255]));
  const res = comparePng(a, b);
  assert.equal(res.sameSize, false);
  assert.equal(res.ratio, 1);
  assert.equal(res.diffBuf, null);
});
