import test from 'node:test';
import assert from 'node:assert/strict';

import { squarify } from '../src/utils/treemap.ts';

test('Tiles fill the box, in proportion to the values and without overlap', () => {
  const values = [600, 600, 400, 300, 200, 200, 100, 7];
  const tiles = squarify(values.map((value, id) => ({ id, value })), 600, 400);
  const total = values.reduce((a, b) => a + b, 0);
  assert.equal(tiles.length, values.length);
  for (const t of tiles) {
    assert.ok(Math.abs(t.w * t.h - (values[t.id] / total) * 240_000) < 0.01, `area of ${t.id}`);
    assert.ok(t.x >= -1e-6 && t.y >= -1e-6 && t.x + t.w <= 600.001 && t.y + t.h <= 400.001, `inside ${t.id}`);
  }
  for (const a of tiles)
    for (const b of tiles)
      if (a.id < b.id) {
        const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        assert.ok(w < 1e-6 || h < 1e-6, `${a.id} over ${b.id}`);
      }
  const big = tiles.filter((t) => values[t.id] >= 200);
  assert.ok(big.every((t) => Math.max(t.w / t.h, t.h / t.w) < 3), 'close to squares');
});

test('Nothing to draw', () => {
  assert.deepEqual(squarify([], 100, 100), []);
  assert.deepEqual(squarify([{ id: 1, value: 0 }], 100, 100), []);
  assert.deepEqual(squarify([{ id: 1, value: 5 }], 0, 0), []);
});
