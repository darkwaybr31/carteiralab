import { ArrowDownRight, ArrowUpRight, Coins, Globe, PiggyBank, Wallet } from 'lucide-react';
import type { PortfolioSummary } from '../types';
import { formatBRL, formatDecimal, formatPct } from '../utils/format';

interface KpiCardsProps {
  summary: PortfolioSummary;
}

export function KpiCards({ summary }: KpiCardsProps) {
  const isPositive = summary.total_pnl_brl >= 0;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {/* Patrimônio Total */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Patrimônio Total
          </span>
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Wallet className="h-4 w-4" />
          </div>
        </div>
        <div className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
          {formatBRL(summary.total_value_brl)}
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
          <span>Custo aplicado: {formatBRL(summary.total_cost_brl)}</span>
          <span className="font-medium text-slate-700">{summary.asset_count} ativos</span>
        </div>
      </div>

      {/* Resultado */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Resultado (Ganho de Capital)
          </span>
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
              isPositive ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
            }`}
          >
            {isPositive ? (
              <ArrowUpRight className="h-5 w-5" />
            ) : (
              <ArrowDownRight className="h-5 w-5" />
            )}
          </div>
        </div>
        <div
          className={`mt-3 text-2xl font-bold tracking-tight tabular-nums ${
            isPositive ? 'text-emerald-600' : 'text-rose-600'
          }`}
        >
          {isPositive ? '+' : ''}
          {formatBRL(summary.total_pnl_brl)}
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold tabular-nums ${
              isPositive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
            }`}
          >
            {formatPct(summary.total_pnl_pct, true)}
          </span>
          <span className="text-slate-500">sobre o custo médio</span>
        </div>
      </div>

      {/* Proventos */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Proventos Recebidos
          </span>
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Coins className="h-4 w-4" />
          </div>
        </div>
        <div className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
          {formatBRL(summary.total_dividends_brl)}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500">
          <PiggyBank className="h-3.5 w-3.5 text-slate-400" />
          <span>
            Retorno total c/ proventos:{' '}
            <strong className="text-slate-700 tabular-nums">
              {formatBRL(summary.total_pnl_brl + summary.total_dividends_brl)}
            </strong>
          </span>
        </div>
      </div>

      {/* Exposição Cambial */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Exposição Cambial
          </span>
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
            <Globe className="h-4 w-4" />
          </div>
        </div>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {formatPct(summary.usd_exposure_pct)}
          </span>
          <span className="text-xs font-medium text-slate-500">em USD</span>
        </div>
        <div className="mt-2.5">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="bg-emerald-500 transition-all"
              style={{ width: `${summary.brl_exposure_pct}%` }}
              title={`BRL: ${formatPct(summary.brl_exposure_pct)}`}
            />
            <div
              className="bg-violet-500 transition-all"
              style={{ width: `${summary.usd_exposure_pct}%` }}
              title={`USD: ${formatPct(summary.usd_exposure_pct)}`}
            />
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-slate-500 tabular-nums">
            <span>BRL {formatPct(summary.brl_exposure_pct)}</span>
            <span>Dólar: R$ {formatDecimal(summary.indicators.usd_brl, 2)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
