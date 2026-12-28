import type { DarfStatus, TaxReportResponse } from '../types';

export type MonthState = DarfStatus | 'futuro' | 'sem_vendas' | 'isento' | 'sem_imposto';

export interface TaxMonth {
  /** 2026-09 */
  month: string;
  state: MonthState;
  /** Of the DARFs of the month; zero when there is none. */
  amount_brl: number;
  sales_brl: number;
  result_brl: number;
}

/** What to show when a month has more than one DARF: the one that asks for action. */
const FIRST: DarfStatus[] = ['vencido', 'a_pagar', 'em_apuracao', 'pago_a_maior', 'acumulado', 'compensado', 'pago'];

/** The twelve months of the year of the report. */
export function taxMonths(data: Pick<TaxReportResponse, 'reference_year' | 'current_month' | 'darf_schedule' | 'monthly_apurations'>): TaxMonth[] {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${data.reference_year}-${String(i + 1).padStart(2, '0')}`;
    const darfs = data.darf_schedule.filter((d) => d.month === month);
    const sales = data.monthly_apurations.filter((a) => a.month === month);
    let state: MonthState = month > data.current_month ? 'futuro' : 'sem_vendas';
    if (darfs.length > 0) state = FIRST.find((s) => darfs.some((d) => d.status === s)) ?? darfs[0].status;
    else if (sales.some((a) => a.exempt)) state = 'isento';
    else if (sales.length > 0) state = 'sem_imposto';
    return {
      month,
      state,
      amount_brl: darfs.reduce((sum, d) => sum + (d.payable_brl || d.tax_brl), 0),
      sales_brl: sales.reduce((sum, a) => sum + a.gross_sales_brl, 0),
      result_brl: sales.reduce((sum, a) => sum + a.realized_pnl_brl, 0),
    };
  });
}
