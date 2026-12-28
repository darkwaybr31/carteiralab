import test from 'node:test';
import assert from 'node:assert/strict';

import { cacheKey, keepUnchanged, readCache, writeCache } from '../src/utils/terminalCache.ts';
import { parseTerminalCommand, resolveTerminalSymbol, terminalSuggestions, typedAsset, unavailableReason } from '../src/utils/terminalCommands.ts';

const ASSETS = [
  { symbol: 'WEGE3.SA', label: 'WEGE3', desc: 'WEG Elétricos' },
  { symbol: '^BVSP', label: 'IBOV', desc: 'Ibovespa Brasil' },
  { symbol: 'AAPL', label: 'AAPL', desc: 'Apple Inc.' },
];
const commands = (input: string, active = 'ITUB4.SA') => terminalSuggestions(input, active, ASSETS).map((s) => s.command);

test('Suggestions follow what is typed', () => {
  assert.ok(commands('').includes('ITUB4 FA') && commands('').includes('YCRV'));
  assert.deepEqual(commands('weg'), ['WEGE3']);
  assert.deepEqual(commands('apple'), ['AAPL']);
  assert.deepEqual(commands('yc'), ['YCRV']);
  assert.deepEqual(commands('wege3 f'), ['WEGE3 FA']);
  assert.deepEqual(commands('wege3 comp aapl,ib'), ['WEGE3 COMP AAPL,^BVSP']);
  assert.deepEqual(commands('zzzz'), []);
});

test('Every suggestion is a command the Terminal understands, and has something to show', () => {
  for (const input of ['', 'W', 'O', 'wege3 ', 'aapl ', 'aapl comp ', 'btc ']) {
    for (const command of commands(input)) {
      const parsed = parseTerminalCommand(command, 'GP');
      assert.ok(parsed, command);
      assert.equal(unavailableReason(parsed.fn ?? 'GP', parsed.symbol ?? 'ITUB4.SA'), null, command);
    }
  }
});

test('Papers found by the server are suggested, even when only the name matches', () => {
  const found = { symbol: 'BBAS3.SA', label: 'BBAS3', desc: 'BCO BRASIL S.A.', found: true };
  assert.deepEqual(terminalSuggestions('banco br', 'ITUB4.SA', []).length, 0);
  assert.deepEqual(terminalSuggestions('banco', 'ITUB4.SA', [found]).map((s) => s.command), ['BBAS3']);
  assert.equal(typedAsset('bbas'), 'BBAS');
  assert.equal(typedAsset('wege3 comp aapl,mic'), 'MIC');
  assert.equal(typedAsset('wege3 fa'), '');
});

test('Codes with a digit among the letters, and US share classes, reach the right symbol', () => {
  assert.equal(resolveTerminalSymbol('B3SA3'), 'B3SA3.SA');
  assert.equal(resolveTerminalSymbol('Q1UA34'), 'Q1UA34.SA');
  assert.equal(resolveTerminalSymbol('BRK.B'), 'BRK-B');
  assert.equal(resolveTerminalSymbol('VOD.L'), 'VOD.L');
});

test('Functions without a source for the asset say why', () => {
  assert.match(unavailableReason('OWN', 'WEGE3.SA') ?? '', /CN/);
  assert.match(unavailableReason('OMON', 'HGLG11.SA') ?? '', /Cboe/);
  assert.match(unavailableReason('FA', '^BVSP') ?? '', /Índices/);
  for (const fn of ['OWN', 'OMON', 'ERN', 'FA'] as const) assert.equal(unavailableReason(fn, 'AAPL'), null);
  assert.equal(unavailableReason('ERN', 'WEGE3.SA'), null);
  for (const fn of ['GP', 'RV'] as const) assert.equal(unavailableReason(fn, 'BTC-USD'), null);
});

test('An equal answer keeps what is on screen, and a new one changes only its fields', () => {
  const first = { history: [1, 2], quote: { price: 1 } };
  assert.equal(keepUnchanged(first, { history: [1, 2], quote: { price: 1 } }), first);
  const next = keepUnchanged(first, { history: [1, 2], quote: { price: 2 } });
  assert.equal(next.history, first.history);
  assert.equal(next.quote.price, 2);
});

test('Each asset has its own memory, which does not grow forever', () => {
  assert.notEqual(cacheKey('chart', 'AAPL', 365), cacheKey('chart', 'MSFT', 365));
  writeCache('first', { a: 1 });
  assert.deepEqual(readCache('first'), { a: 1 });
  assert.equal(readCache('other'), null);
  for (let i = 0; i < 80; i++) writeCache(`k${i}`, { i });
  assert.equal(readCache('first'), null);
  assert.deepEqual(readCache('k79'), { i: 79 });
});
