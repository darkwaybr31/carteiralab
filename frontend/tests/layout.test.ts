import test from 'node:test';
import assert from 'node:assert/strict';

import { HOME_LAYOUT, POSITIONS_LAYOUT, applyPreset, bandsOf, defaultLayout, mergeLayout, moveBlock } from '../src/utils/layout.ts';

const shown = (layout: ReturnType<typeof defaultLayout>) => layout.filter((b) => b.on).map((b) => b.id);

test('The charts start hidden and come back with a preset', () => {
  assert.deepEqual(shown(defaultLayout(POSITIONS_LAYOUT)), ['resumo', 'mapa', 'tabela']);
  const withCharts = applyPreset(POSITIONS_LAYOUT, POSITIONS_LAYOUT.presets[2]);
  assert.deepEqual(shown(withCharts), ['resumo', 'mapa', 'rosca', 'barras', 'tabela']);
  assert.deepEqual(bandsOf(withCharts), [
    { kind: 'inteira', ids: ['resumo'] },
    { kind: 'inteira', ids: ['mapa'] },
    { kind: 'colunas', left: ['rosca'], right: ['barras'] },
    { kind: 'inteira', ids: ['tabela'] },
  ]);
});

test('Presets only use blocks of their page, and none disappears from the editor', () => {
  for (const page of [HOME_LAYOUT, POSITIONS_LAYOUT]) {
    const ids = page.blocks.map((b) => b.id).sort();
    for (const preset of page.presets) assert.deepEqual(applyPreset(page, preset).map((b) => b.id).sort(), ids, preset.label);
    assert.deepEqual(shown(applyPreset(page, page.presets[0])), shown(defaultLayout(page)));
  }
});

test('Each column is stacked on its own, and a lonely one takes the whole width', () => {
  const layout = defaultLayout(HOME_LAYOUT);
  assert.deepEqual(bandsOf(layout)[1], { kind: 'colunas', left: ['mapa', 'pendencias'], right: ['agenda', 'metas'] });
  const alone = layout.map((b) => (b.place === 'esquerda' ? { ...b, on: false } : b));
  assert.deepEqual(bandsOf(alone)[1], { kind: 'inteira', ids: ['agenda', 'metas'] });
});

test('Blocks move one step at a time, and stop at the ends', () => {
  const layout = defaultLayout(POSITIONS_LAYOUT);
  assert.deepEqual(moveBlock(layout, 'tabela', -1).map((b) => b.id), ['resumo', 'mapa', 'rosca', 'tabela', 'barras']);
  assert.equal(moveBlock(layout, 'resumo', -1), layout);
  assert.equal(moveBlock(layout, 'tabela', 1), layout);
});

test('A saved layout survives new versions and damaged content', () => {
  const merged = mergeLayout(POSITIONS_LAYOUT, [
    { id: 'tabela', place: 'inteira', on: true },
    { id: 'gone', place: 'inteira', on: true },
    { id: 'rosca', place: 'somewhere', on: 'yes' },
    { id: 'tabela', place: 'direita', on: false },
    null,
  ]);
  // A block that did not exist yet enters after its neighbour, and not at the end
  assert.deepEqual(merged.map((b) => b.id), ['resumo', 'mapa', 'tabela', 'rosca', 'barras']);
  assert.deepEqual(merged[3], { id: 'rosca', place: 'esquerda', on: false });
  assert.deepEqual(mergeLayout(POSITIONS_LAYOUT, 'x'), defaultLayout(POSITIONS_LAYOUT));
});
