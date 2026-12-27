import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { NAV_AREAS, matchScore, pageHref, parseHash, terminalHref } from '../src/utils/navigation.ts';

const PAGES = NAV_AREAS.flatMap((a) => a.pages);

test('Every page has its own address and comes back from it', () => {
  assert.equal(new Set(PAGES.map((p) => p.path)).size, PAGES.length);
  for (const page of PAGES) {
    const route = parseHash(pageHref(page.key));
    assert.ok(route?.kind === 'page' && route.page.key === page.key, page.key);
  }
});

test('Every page is drawn by the app', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  for (const page of PAGES) assert.ok(app.includes(`activePage === '${page.key}'`), page.key);
});

test('Addresses accept an asset, and unknown ones are refused', () => {
  const route = parseHash(pageHref('overview', 'CDB & CIA 2029'));
  assert.ok(route?.kind === 'page' && route.ticker === 'CDB & CIA 2029');
  assert.ok(parseHash('#/impostos/')?.kind === 'page');
  for (const bad of ['', '#', '#/nada', '#/carteira/nada', '#/terminalx']) assert.equal(parseHash(bad), null, bad);
});

test('Terminal addresses keep the symbol and the function', () => {
  assert.equal(terminalHref(), '#/terminal');
  assert.equal(terminalHref(null, 'FA'), '#/terminal');
  assert.deepEqual(parseHash(terminalHref('^BVSP', 'GP')), { kind: 'terminal', symbol: '^BVSP', fn: 'GP' });
  assert.deepEqual(parseHash('#/terminal/wege3.sa'), { kind: 'terminal', symbol: 'WEGE3.SA', fn: null });
  assert.deepEqual(parseHash('#/terminal/%E0%A4%A'), { kind: 'terminal', symbol: null, fn: null });
});

test('Search ignores accents, needs every word and prefers the label', () => {
  assert.ok(matchScore('Notícias', 'noticias') > 0);
  assert.ok(matchScore('Impostos e IRPF', 'darf', ['darf imposto']) > 0);
  assert.equal(matchScore('Proventos', 'proventos darf'), 0);
  assert.ok(matchScore('Alertas', 'aler') > matchScore('Diário', 'aler', ['alertas']));
  assert.equal(matchScore('Risco', '  '), 1);
});
