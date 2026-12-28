import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { NAV_AREAS, assetHref, itemOf, marketSymbol, matchScore, navItems, pageHref, parseHash, terminalHref } from '../src/utils/navigation.ts';

const PAGES = NAV_AREAS.flatMap((a) => a.pages);

test('Every page has its own address and comes back from it', () => {
  assert.equal(new Set(PAGES.map((p) => p.path)).size, PAGES.length);
  for (const page of PAGES) {
    const route = parseHash(pageHref(page.key));
    assert.ok(route?.kind === 'page' && route.page.key === page.key, page.key);
  }
});

test('Old addresses of the research area still open the right page', () => {
  for (const [old, key] of [
    ['#/pesquisa/screener', 'explore'],
    ['#/mercado/raio-x', 'explore'],
    ['#/mercado/valuation', 'explore'],
    ['#/pesquisa/teses', 'checklists'],
    ['#/pesquisa/comunicados/', 'announcements'],
  ]) {
    const route = parseHash(old);
    assert.ok(route?.kind === 'page' && route.page.key === key, old);
  }
  // The thesis of an asset is now on its page
  assert.deepEqual(parseHash('#/pesquisa/teses?ativo=wege3'), { kind: 'asset', ticker: 'WEGE3', tab: 'tese' });
});

test('The menu has one item for each subject, and no page is left out', () => {
  const areas = NAV_AREAS.filter((a) => a.key !== 'configuracoes');
  const items = areas.flatMap(navItems);
  assert.equal(items.length, 14);
  assert.equal(new Set(items.map((i) => i.label)).size, items.length);
  assert.deepEqual(items.flatMap((i) => i.pages), areas.flatMap((a) => a.pages));
  assert.deepEqual(itemOf('brokers').pages.map((p) => p.key), ['overview', 'fixed_income', 'brokers']);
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

test('Every asset has a page, whatever its name', () => {
  for (const ticker of ['WEGE3', 'CDB BANCO/X 110%', 'BTC']) {
    assert.deepEqual(parseHash(assetHref(ticker)), { kind: 'asset', ticker, tab: 'resumo' });
    assert.deepEqual(parseHash(assetHref(ticker, 'preco')), { kind: 'asset', ticker, tab: 'preco' });
  }
  assert.deepEqual(parseHash('#/ativo/wege3?aba=nada'), { kind: 'asset', ticker: 'WEGE3', tab: 'resumo' });
  assert.equal(parseHash('#/ativo/'), null);
});

test('The price symbol follows the market where the asset trades', () => {
  assert.equal(marketSymbol({ ticker: 'WEGE3', asset_class: 'acoes_br', currency: 'BRL' }), 'WEGE3.SA');
  assert.equal(marketSymbol({ ticker: 'AAPL34', asset_class: 'internacional', currency: 'BRL' }), 'AAPL34.SA');
  assert.equal(marketSymbol({ ticker: 'BRK.B', asset_class: 'internacional', currency: 'USD' }), 'BRK-B');
  assert.equal(marketSymbol({ ticker: 'VOO', asset_class: 'internacional', currency: 'USD' }), 'VOO');
  assert.equal(marketSymbol({ ticker: 'BTC', asset_class: 'cripto', currency: 'USD' }), 'BTC-USD');
});

test('Terminal addresses keep the whole analysis', () => {
  const plain = { period: null, compare: [], split: null };
  assert.equal(terminalHref(), '#/terminal');
  assert.equal(terminalHref(null, 'FA', { period: '5A' }), '#/terminal');
  assert.equal(terminalHref('WEGE3.SA', 'GP', plain), '#/terminal/WEGE3.SA/GP');
  assert.deepEqual(parseHash(terminalHref('^BVSP', 'GP')), { kind: 'terminal', symbol: '^BVSP', fn: 'GP', ...plain });
  assert.deepEqual(parseHash('#/terminal/wege3.sa'), { kind: 'terminal', symbol: 'WEGE3.SA', fn: null, ...plain });
  assert.deepEqual(parseHash('#/terminal/%E0%A4%A'), { kind: 'terminal', symbol: null, fn: null, ...plain });
  const view = { period: '5A', compare: ['^BVSP', 'USDBRL=X', 'BRK&B'], split: 'FA' };
  assert.deepEqual(parseHash(terminalHref('AAPL', 'GP', view)), { kind: 'terminal', symbol: 'AAPL', fn: 'GP', ...view });
});

test('Search ignores accents, needs every word and prefers the label', () => {
  assert.ok(matchScore('Notícias', 'noticias') > 0);
  assert.ok(matchScore('Impostos e IRPF', 'darf', ['darf imposto']) > 0);
  assert.equal(matchScore('Proventos', 'proventos darf'), 0);
  assert.ok(matchScore('Alertas', 'aler') > matchScore('Diário', 'aler', ['alertas']));
  assert.equal(matchScore('Risco', '  '), 1);
});
