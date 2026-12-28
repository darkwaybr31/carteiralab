import test from 'node:test';
import assert from 'node:assert/strict';

import {
  inferClassFromSymbol,
  parseTerminalCommand,
  resolveTerminalSymbol,
} from '../src/utils/terminalCommands.ts';
import { formatDecimal, formatNative, safeExternalHref } from '../src/utils/format.ts';

test('Command Bar parses legacy B3 aliases and Bloomberg function commands', () => {
  assert.deepEqual(parseTerminalCommand('EMBR3 RV', 'GP'), {
    symbol: 'EMBJ3.SA',
    compareSymbols: [],
    fn: 'RV',
  });
  assert.deepEqual(parseTerminalCommand('TRPL4 FA', 'GP'), {
    symbol: 'ISAE4.SA',
    compareSymbols: [],
    fn: 'FA',
  });
  assert.deepEqual(parseTerminalCommand('ELET6 DES', 'GP'), {
    symbol: 'AXIA6.SA',
    compareSymbols: [],
    fn: 'DES',
  });
  assert.deepEqual(parseTerminalCommand('ERJ RV', 'GP'), {
    symbol: 'EMBJ',
    compareSymbols: [],
    fn: 'RV',
  });
  assert.deepEqual(parseTerminalCommand('WEGE3 COMP IBOV', 'GP'), {
    symbol: 'WEGE3.SA',
    compareSymbols: ['^BVSP'],
    fn: 'GP',
  });
  assert.deepEqual(parseTerminalCommand('WEGE3 COMP AAPL,BTC', 'GP'), {
    symbol: 'WEGE3.SA',
    compareSymbols: ['AAPL', 'BTC-USD'],
    fn: 'GP',
  });
  assert.deepEqual(parseTerminalCommand('YCRV', 'GP'), { fn: 'YCRV' });
  assert.deepEqual(parseTerminalCommand('MOST', 'GP'), { fn: 'MOST' });
  assert.deepEqual(parseTerminalCommand('PORT', 'GP'), { fn: 'PORT' });
});

test('inferClassFromSymbol classifies B3 stock Units/ETFs as acoes_br and FIIs as fiis', () => {
  assert.equal(inferClassFromSymbol('TAEE11.SA'), 'acoes_br');
  assert.equal(inferClassFromSymbol('BPAC11.SA'), 'acoes_br');
  assert.equal(inferClassFromSymbol('KLBN11.SA'), 'acoes_br');
  assert.equal(inferClassFromSymbol('BOVA11.SA'), 'acoes_br');
  assert.equal(inferClassFromSymbol('HGLG11.SA'), 'fiis');
  assert.equal(inferClassFromSymbol('XPLG11.SA'), 'fiis');
  assert.equal(inferClassFromSymbol('BTC-USD'), 'cripto');
  assert.equal(inferClassFromSymbol('AAPL'), 'internacional');
  assert.equal(resolveTerminalSymbol('RRRP3'), 'BRAV3.SA');
});

test('formatNative supports BRL, USD, EUR and CAD without coercing EUR to BRL', () => {
  assert.match(formatNative(52.4, 'BRL'), /R\$/);
  assert.match(formatNative(176.5, 'USD'), /\$/);
  assert.match(formatNative(158.2, 'EUR'), /€/);
  assert.match(formatNative(98.4, 'CAD'), /CA\$/);
});

test('safeExternalHref blocks javascript: and data: XSS URLs', () => {
  assert.equal(safeExternalHref('https://www.infomoney.com.br/mercados/'), 'https://www.infomoney.com.br/mercados/');
  assert.equal(safeExternalHref('http://example.com/path?a=1'), 'http://example.com/path?a=1');
  assert.equal(safeExternalHref('javascript:alert(1)'), undefined);
  assert.equal(safeExternalHref('data:text/html,<script>alert(1)</script>'), undefined);
  assert.equal(safeExternalHref(''), undefined);
  assert.equal(safeExternalHref(null), undefined);
});

test('Decimals follow the Brazilian format', () => {
  assert.equal(formatDecimal(1234.5), '1.234,50');
  assert.equal(formatDecimal(-0.256, 1), '-0,3');
  assert.equal(formatDecimal(17.5, 0), '18');
});

test('Every label of the app points to a control', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../src/components/', import.meta.url);
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    for (const [, id] of source.matchAll(/htmlFor="([^"]+)"/g)) {
      assert.ok(source.includes(`id="${id}"`), `${file}: label without control ${id}`);
    }
    const ids = [...source.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${file}: repeated id`);
  }
});

test('Privacy mode hides amounts and quantities, not market prices', async () => {
  const { setValuesHidden, maskText } = await import('../src/utils/privacy.ts');
  const { formatBRL, formatQty, formatPct, formatAxisBRL } = await import('../src/utils/format.ts');
  assert.match(formatBRL(1234.5), /1\.234,50/);
  assert.deepEqual([850, 12_500, -1_500_000].map(formatAxisBRL), ['R$ 850', 'R$ 12,5k', 'R$ -1,5M']);
  setValuesHidden(true);
  try {
    assert.equal(formatBRL(-1234.5), 'R$ ••••');
    assert.equal(formatQty(120, 'acoes_br'), '••••');
    assert.equal(formatAxisBRL(5000), '••••');
    assert.match(formatNative(47.09, 'BRL'), /47,09/);
    assert.equal(formatPct(1.5), '1,50%');
    assert.equal(maskText('Vendas somam R$ 18.500,00 (limite R$ 20.000,00).'), 'Vendas somam R$ •••• (limite R$ ••••).');
  } finally {
    setValuesHidden(false);
  }
  assert.equal(maskText('R$ 10,00'), 'R$ 10,00');
});

test('Amounts are always written by the formatters', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../src/components/', import.meta.url);
  for (const file of readdirSync(dir)) {
    // A bare "R$ ${value}" would show up in privacy mode. Exchange rates are public
    assert.doesNotMatch(readFileSync(new URL(file, dir), 'utf8'), /`[^`]*R\$ \$\{(?!.*(fx_rate|cambio))/, file);
  }
});

test('Amounts can be typed in the Brazilian or in the plain format', async () => {
  const { parseAmount } = await import('../src/utils/fixedIncome.ts');
  const cases: Array<[string, number]> = [['10.000', 10000], ['10.000,50', 10000.5], ['10000.50', 10000.5], ['R$ 1.234.567', 1234567], ['0,5', 0.5]];
  for (const [text, value] of cases) assert.equal(parseAmount(text), value, text);
  for (const bad of ['', 'abc', '1,2,3']) assert.ok(Number.isNaN(parseAmount(bad)), bad);
});

test('Localized text never feeds a number or an input', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../src/components/', import.meta.url);
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    // "1.234,50" is not a valid number: Number() gives NaN and <input type="number"> shows nothing
    assert.doesNotMatch(source, /(Number|parseFloat|String|useState[^(]*)\(\s*format(Decimal|BRL|Pct)\(/, file);
    assert.doesNotMatch(source, /value=\{\s*format(Decimal|BRL|Pct)\(/, file);
    assert.doesNotMatch(source, /const \w*(Value|Price|Qty|Amount) = [^;]*formatDecimal\(/, file);
  }
});
