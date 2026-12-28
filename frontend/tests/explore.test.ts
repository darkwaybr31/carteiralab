import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_FILTERS, PRESETS, filtersToQuery } from '../src/utils/explore.ts';
import { formatCompact } from '../src/utils/format.ts';

const params = (filters: object) => Object.fromEntries(new URLSearchParams(filtersToQuery({ ...DEFAULT_FILTERS, ...filters })));

test('Only the filters in use are sent, and half-typed numbers are ignored', () => {
  assert.deepEqual(params({}), { market: 'b3', sort: 'liquidity', descending: 'true', page: '1' });
  const sent = params({ q: ' weg ', kind: 'acao', maxPe: '10', minDy: '-', minRoe: '', relation: 'outside', page: 3 });
  assert.equal(sent.q, 'weg');
  assert.equal(sent.max_pe, '10');
  assert.equal(sent.relation, 'outside');
  assert.equal(sent.page, '3');
  assert.ok(!('min_dividend_yield' in sent) && !('min_roe' in sent));
});

test('A preset starts from clean filters', () => {
  for (const preset of PRESETS) {
    const sent = params(preset.filters);
    assert.equal(sent.page, '1', preset.label);
    assert.equal(sent.q, undefined);
  }
});

test('Large amounts are short', () => {
  const plain = (v: number) => formatCompact(v).replace(/\s/g, ' ');
  assert.equal(plain(850_000), '850 mil');
  assert.equal(plain(12_340_000), '12,3 mi');
  assert.equal(plain(2_334_000_000), '2,3 bi');
});
