import test from 'node:test';
import assert from 'node:assert/strict';

import { cascade, niceTicks, spread, yearsOf } from '../src/utils/returns.ts';
import { taxMonths } from '../src/utils/taxYear.ts';

const month = (m: string, r: number, cdi = 1) => ({ month: m, return_pct: r, cdi_pct: cdi, ibov_pct: 0 });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('Months go to their place in the year, and the year compounds them', () => {
  const years = yearsOf([month('2025-12', 10), month('2026-01', 10), month('2026-03', -10)]);
  assert.deepEqual(years.map((y) => y.year), [2026, 2025]);
  assert.equal(years[0].months.length, 12);
  assert.equal(years[0].months[1], null);
  assert.equal(years[0].months[2]?.return_pct, -10);
  near(years[0].total.return_pct, -1); // 1.1 x 0.9
  near(years[0].total.cdi_pct, 2.01);
  assert.deepEqual(yearsOf([]), []);
});

test('Each part of the result starts where the last one ended, and the total starts from zero', () => {
  const { steps, zero } = cascade([{ label: 'a', value: 60 }, { label: 'b', value: -80 }, { label: 'c', value: 40 }], 'soma');
  // from -20 to 60: 80 wide
  assert.deepEqual(steps.map((s) => [s.label, s.value, s.from, s.to]), [
    ['a', 60, 25, 100],
    ['b', -80, 0, 100],
    ['c', 40, 0, 50],
    ['soma', 20, 25, 50],
  ]);
  assert.equal(zero, 25);
  assert.ok(cascade([{ label: 'a', value: 0 }], 'soma').steps.every((s) => Number.isFinite(s.from) && Number.isFinite(s.to)));
});

test('Axis marks are round and cover every value', () => {
  assert.deepEqual(niceTicks(-13, 33), [-20, -10, 0, 10, 20, 30, 40]);
  assert.deepEqual(niceTicks(0, 0.8), [0, 0.2, 0.4, 0.6, 0.8]);
  for (const [lo, hi] of [[0, 0], [-0.3, 0], [4, 4.1], [-50, 900]]) {
    const ticks = niceTicks(lo, hi);
    assert.ok(ticks[0] <= lo && ticks[ticks.length - 1] >= hi && ticks.length >= 2 && ticks.length <= 8, `${lo} ${hi}: ${ticks}`);
  }
});

test('Labels at the end of the lines never cover one another', () => {
  assert.deepEqual(spread([10, 100], 16, 200), [10, 100]);
  const placed = spread([198, 100, 197, 199], 16, 200);
  const sorted = [...placed].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 16);
  assert.ok(sorted[sorted.length - 1] <= 200);
  assert.ok(placed[2] < placed[0] && placed[0] < placed[3], 'same order as the lines');
});

test('Each month of the tax year shows what asks for action first', () => {
  const darf = (m: string, status: string, payable_brl: number, tax_brl = payable_brl) => ({ month: m, status, payable_brl, tax_brl });
  const sale = (m: string, exempt: boolean, pnl: number) => ({ month: m, exempt, realized_pnl_brl: pnl, gross_sales_brl: 100 });
  const months = taxMonths({
    reference_year: 2026,
    current_month: '2026-10',
    darf_schedule: [darf('2026-03', 'pago', 50), darf('2026-03', 'vencido', 70), darf('2026-05', 'acumulado', 0, 6)],
    monthly_apurations: [sale('2026-03', false, 30), sale('2026-03', false, -10), sale('2026-04', true, 5), sale('2026-06', false, -8)],
  } as unknown as Parameters<typeof taxMonths>[0]);
  assert.equal(months.length, 12);
  assert.deepEqual(months.map((m) => m.state), [
    'sem_vendas', 'sem_vendas', 'vencido', 'isento', 'acumulado', 'sem_imposto', 'sem_vendas', 'sem_vendas', 'sem_vendas', 'sem_vendas', 'futuro', 'futuro',
  ]);
  assert.deepEqual([months[2].amount_brl, months[2].result_brl, months[2].sales_brl, months[4].amount_brl], [120, 20, 200, 6]);
});

test('A tiny loss is not written as minus zero', async () => {
  const { formatDecimal, formatPct } = await import('../src/utils/format.ts');
  assert.equal(formatDecimal(-0.001), '0,00');
  assert.equal(formatDecimal(-0.4, 0), '0');
  assert.equal(formatDecimal(-0.006), '-0,01');
  assert.equal(formatPct(0.001, true), '0,00%');
  assert.equal(formatPct(-0.001, true), '0,00%');
  assert.equal(formatPct(0.02, true), '+0,02%');
});

test('Money in and out goes to its month', async () => {
  const { lastMonths, monthName, netByMonth } = await import('../src/utils/months.ts');
  const months = lastMonths(new Date(2026, 1, 10), 4);
  assert.deepEqual(months, ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.equal(monthName('2025-12'), 'dez/25');
  const tx = (trade_date: string, tx_type: string, total_brl: number) => ({ trade_date, tx_type, total_brl });
  assert.deepEqual(netByMonth([tx('2025-12-31', 'buy', 100), tx('2025-12-01', 'sell', 30), tx('2026-02-01', 'dividend', 9), tx('2025-10-31', 'buy', 5), tx('2026-02-10', 'sell', 8)], months), [0, 70, 0, -8]);
});

test('Today is the day where the user is, and months are never skipped', async () => {
  const { localDay } = await import('../src/utils/day.ts');
  assert.equal(localDay(0, new Date(2026, 11, 28, 23, 30)), '2026-12-28');
  assert.equal(localDay(6, new Date(2026, 11, 31)), '2027-06-30');
  assert.equal(localDay(2, new Date(2026, 11, 31)), '2027-02-28');
});
