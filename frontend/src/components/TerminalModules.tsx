import { useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Flame,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DataOrigin,
  EarningsAnalysis,
  FinancialStatements,
  MarketMovers,
  OptionsMonitor,
  OwnershipAnalysis,
  PeerComparison,
  PortfolioSummary,
  SecurityDescription,
  YieldCurveMacro,
} from '../types';
import { formatBRL, formatDateBR, formatNative, formatPct, formatQty } from '../utils/format';
import { TerminalOfficialResults } from './TerminalOfficialViews';
import type { TransactionPrefill } from './TransactionModal';

function themeTokens(dark: boolean) {
  return {
    panel: dark ? 'border-[#1a2335] bg-[#0b101b]' : 'border-slate-200 bg-white',
    subtle: dark ? 'bg-[#101726]' : 'bg-slate-50',
    grid: dark ? '#141e30' : '#f1f5f9',
    border: dark ? 'border-[#1a2335]' : 'border-slate-200',
    rowHover: dark ? 'hover:bg-[#131c2e]' : 'hover:bg-slate-50',
    bodyText: dark ? 'text-slate-300' : 'text-slate-700',
    tabIdle: dark
      ? 'bg-[#101726] text-slate-400 hover:text-white'
      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900',
    barTrack: dark ? 'bg-slate-800' : 'bg-slate-200',
  };
}

function formatBps(value: number | null): string {
  return value === null ? '—' : `${value >= 0 ? '+' : ''}${value} bps`;
}

function OriginBadge({ origin, label }: { origin?: DataOrigin; label?: string }) {
  if (!origin) return null;
  const styles: Record<DataOrigin, { cls: string; text: string }> = {
    live: { cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30', text: label ?? 'DADO REAL' },
    cached: { cls: 'bg-sky-500/15 text-sky-500 border-sky-500/30', text: label ?? 'CACHE' },
    reference: { cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30', text: label ?? 'REFERÊNCIA' },
    synthetic: { cls: 'bg-violet-500/15 text-violet-400 border-violet-500/30', text: label ?? 'SIMULADO' },
    unavailable: { cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', text: label ?? 'INDISPONÍVEL' },
  };
  const meta = styles[origin];
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${meta.cls}`}>
      {meta.text}
    </span>
  );
}

// ============================================================
// F2: DES // Security Description + ANR Consensus + DVD History
// ============================================================
export function TerminalDesView({
  data,
  currentPrice,
  dark,
  error,
  onRetry,
}: {
  data: SecurityDescription | null;
  currentPrice: number | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className={`rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400`}>
        <div>ERR DES // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO DES // PERFIL, CONSENSO DE ANALISTAS E DIVIDENDOS...
      </div>
    );
  }

  const cur = data.currency || 'BRL';
  const c = data.consensus;
  const totalAnalysts = c ? c.buy_count + c.hold_count + c.sell_count : 0;
  const px = currentPrice ?? c?.target_mean ?? 0;

  // Position of current price along [target_low, target_high]
  const rangePct =
    c && c.target_high > c.target_low
      ? Math.max(0, Math.min(100, ((px - c.target_low) / (c.target_high - c.target_low)) * 100))
      : 50;

  return (
    <div className="space-y-3.5">
      {/* Corporate Profile */}
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              DES // SECURITY DESCRIPTION — {data.symbol}
            </span>
            <OriginBadge origin={data.data_origin} />
          </div>
          <span className="font-mono text-[10px] text-slate-500">
            {data.exchange} · {data.country} · {cur} · {data.provider}
          </span>
        </div>

        <p className={`text-xs leading-relaxed ${t.bodyText}`}>{data.description}</p>

        <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
          {[
            { label: 'SETOR', val: data.sector },
            { label: 'INDÚSTRIA', val: data.industry },
            { label: 'MARKET CAP', val: data.market_cap_label },
            { label: 'BETA', val: data.beta != null ? data.beta.toFixed(2) : '—' },
          ].map((k) => (
            <div key={k.label} className={`rounded-lg p-2.5 ${t.subtle}`}>
              <div className="text-[10px] text-slate-500">{k.label}</div>
              <div className="mt-0.5 font-bold">{k.val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Split: ANR (Analyst Consensus) & DVD (Dividend History) */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {c ? (
          <div className={`rounded-xl border p-4 ${t.panel}`}>
            <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
                  ANR // CONSENSO DE ANALISTAS ({totalAnalysts})
                </span>
                <OriginBadge origin={data.consensus_origin} />
              </div>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-500">
                {c.rating.toUpperCase()}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
              <div className={`rounded-lg p-2.5 ${t.subtle}`}>
                <div className="text-[10px] text-slate-500">ALVO MÍN. ({cur})</div>
                <div className="mt-0.5 font-bold text-rose-500">{formatNative(c.target_low, cur)}</div>
              </div>
              <div className={`rounded-lg p-2.5 ${t.subtle}`}>
                <div className="text-[10px] text-slate-500">ALVO MÉDIO ({cur})</div>
                <div className="mt-0.5 font-bold text-amber-500">{formatNative(c.target_mean, cur)}</div>
              </div>
              <div className={`rounded-lg p-2.5 ${t.subtle}`}>
                <div className="text-[10px] text-slate-500">ALVO MÁX. ({cur})</div>
                <div className="mt-0.5 font-bold text-emerald-500">{formatNative(c.target_high, cur)}</div>
              </div>
            </div>

            {/* Price position gauge */}
            <div className="mt-4">
              <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-400">
                <span>PREÇO ATUAL vs. FAIXA DE PREÇO-ALVO</span>
                {c.upside_pct !== null && (
                  <span className={c.upside_pct >= 0 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                    UPSIDE {formatPct(c.upside_pct, true)}
                  </span>
                )}
              </div>
              <div className={`relative h-2.5 w-full rounded-full ${t.barTrack}`}>
                <div className="h-full rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500 opacity-75" />
                <div
                  className="absolute top-1/2 h-4 w-1.5 -translate-y-1/2 rounded-full bg-amber-500 shadow ring-1 ring-white"
                  style={{ left: `calc(${rangePct}% - 3px)` }}
                  title={`Preço atual: ${formatNative(px, cur)}`}
                />
              </div>
            </div>

            {/* Buy / Hold / Sell Bar */}
            <div className="mt-4">
              <div className="mb-1 flex justify-between font-mono text-[10px]">
                <span className="text-emerald-500">COMPRA: {c.buy_count}</span>
                <span className="text-amber-500">MANTER: {c.hold_count}</span>
                <span className="text-rose-500">VENDA: {c.sell_count}</span>
              </div>
              <div className={`flex h-2 w-full overflow-hidden rounded-full ${t.barTrack}`}>
                <div className="bg-emerald-500" style={{ width: `${(c.buy_count / Math.max(1, totalAnalysts)) * 100}%` }} />
                <div className="bg-amber-400" style={{ width: `${(c.hold_count / Math.max(1, totalAnalysts)) * 100}%` }} />
                <div className="bg-rose-500" style={{ width: `${(c.sell_count / Math.max(1, totalAnalysts)) * 100}%` }} />
              </div>
            </div>
          </div>
        ) : (
          <div className={`rounded-xl border p-4 ${t.panel}`}>
            <div className={`mb-2 flex items-center justify-between border-b pb-2 ${t.border}`}>
              <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
                ANR // CONSENSO DE ANALISTAS
              </span>
              <OriginBadge origin={data.consensus_origin} />
            </div>
            <div className="py-8 text-center font-mono text-xs text-slate-500">
              Consenso de analistas indisponível para este ativo no modo atual.
            </div>
          </div>
        )}

        {/* DVD History */}
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-3 flex items-center justify-between border-b pb-2 ${t.border}`}>
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              DVD // HISTÓRICO DE PROVENTOS ({data.dividends.length})
            </span>
          </div>

          {data.dividends.length > 0 ? (
            <table className="w-full border-collapse font-mono text-xs tabular-nums">
              <thead>
                <tr className="text-[10px] text-slate-500">
                  <th className="pb-2 text-left">DATA-EX</th>
                  <th className="pb-2 text-left">TIPO</th>
                  <th className="pb-2 text-right">VALOR / COTA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {data.dividends.map((d, i) => (
                  <tr key={i} className={t.rowHover}>
                    <td className="py-2 text-slate-400">{formatDateBR(d.ex_date)}</td>
                    <td className="py-2">{d.label}</td>
                    <td className="py-2 text-right font-bold text-emerald-400">
                      {formatNative(d.amount, cur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="py-8 text-center font-mono text-xs text-slate-500">
              Sem histórico recente de proventos para este ativo.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// F3: FA // Financial Statements (DRE, Balanço, Fluxo de Caixa)
// ============================================================
export function TerminalFaView({
  data,
  dark,
  error,
  onRetry,
}: {
  data: FinancialStatements | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const [stmtTab, setStmtTab] = useState<'income' | 'balance' | 'cash'>('income');
  const t = themeTokens(dark);

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR FA // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }

  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO FA // DEMONSTRAÇÕES FINANCEIRAS (OPENBB v5)...
      </div>
    );
  }

  if (data.rows.length === 0) {
    return (
      <div className={`rounded-xl border p-6 font-mono text-xs ${t.panel}`}>
        <div className={`mb-3 flex items-center justify-between border-b pb-2 ${t.border}`}>
          <span className="font-bold tracking-wider text-amber-500">
            FA // ANÁLISE FINANCEIRA — {data.symbol}
          </span>
          <OriginBadge origin={data.data_origin ?? 'unavailable'} />
        </div>
        <p className={t.bodyText}>
          {data.note ?? 'Demonstrações financeiras indisponíveis para este ativo no modo atual.'}
        </p>
      </div>
    );
  }

  const chartSeriesByTab = {
    income: [
      { dataKey: 'revenue', name: 'Receita Líquida', fill: '#38bdf8' },
      { dataKey: 'ebitda', name: 'EBITDA', fill: '#f59e0b' },
      { dataKey: 'net_income', name: 'Lucro Líquido', fill: '#22c55e' },
    ],
    balance: [
      { dataKey: 'equity', name: 'Patrimônio Líquido', fill: '#22c55e' },
      { dataKey: 'total_debt', name: 'Dívida Total', fill: '#ef4444' },
      { dataKey: 'cash_and_equiv', name: 'Caixa', fill: '#38bdf8' },
    ],
    cash: [
      { dataKey: 'operating_cash_flow', name: 'FCO (Operacional)', fill: '#38bdf8' },
      { dataKey: 'free_cash_flow', name: 'FCF (Caixa Livre)', fill: '#22c55e' },
      { dataKey: 'dividends_paid', name: 'Dividendos Pagos', fill: '#f59e0b' },
    ],
  } as const;

  const activeSeries = chartSeriesByTab[stmtTab];
  const hasChartValues = data.rows.some((row) =>
    activeSeries.some((s) => {
      const val = row[s.dataKey];
      return typeof val === 'number' && Number.isFinite(val);
    })
  );

  return (
    <div className="space-y-3.5">
      {/* Chart: Revenue vs EBITDA vs Net Income / Balance / Cash Flow */}
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              FA // ANÁLISE FINANCEIRA — {data.symbol} ({data.unit_label})
            </span>
            <OriginBadge origin={data.data_origin} />
          </div>
          <div className="flex gap-1 font-mono text-[11px]">
            {(
              [
                { key: 'income', label: 'DRE (RESULTADOS)' },
                { key: 'balance', label: 'BALANÇO' },
                { key: 'cash', label: 'FLUXO DE CAIXA' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                onClick={() => setStmtTab(tab.key)}
                className={`rounded px-2.5 py-1 font-bold transition cursor-pointer ${
                  stmtTab === tab.key ? 'bg-amber-500 text-slate-950' : t.tabIdle
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        {data.note && (
          <div className={`mb-3 rounded-lg px-3 py-1.5 font-mono text-[10px] text-amber-500 ${t.subtle}`}>
            {data.note}
          </div>
        )}

        {hasChartValues ? (
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                key={stmtTab}
                data={data.rows}
                margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.grid} />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={52}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) =>
                    Number.isFinite(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : ''
                  }
                />
                <ReferenceLine y={0} stroke={dark ? '#334155' : '#cbd5e1'} />
                <Tooltip
                  cursor={{ fill: dark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.05)' }}
                  contentStyle={{
                    backgroundColor: dark ? '#0b101b' : '#ffffff',
                    borderColor: dark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: dark ? '#e2e8f0' : '#0f172a',
                  }}
                  labelStyle={{
                    color: dark ? '#f8fafc' : '#0f172a',
                    fontWeight: 700,
                    marginBottom: '4px',
                  }}
                  formatter={(value: number | string) => {
                    const num = typeof value === 'number' ? value : Number(value);
                    if (!Number.isFinite(num)) return ['—', ''];
                    return `${num.toLocaleString('pt-BR', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })} (${data.unit_label})`;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                {activeSeries.map((series) => (
                  <Bar
                    key={series.dataKey}
                    dataKey={series.dataKey}
                    name={series.name}
                    fill={series.fill}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="py-10 text-center font-mono text-xs text-slate-500">
            Dados numéricos indisponíveis para o gráfico desta demonstração ({stmtTab.toUpperCase()}).
          </div>
        )}
      </div>

      {/* Dense Bloomberg Statement Table */}
      <div className={`overflow-x-auto rounded-xl border p-4 ${t.panel}`}>
        <div className="mb-2 font-mono text-[11px] font-bold text-slate-400">
          VALORES EM {data.unit_label.toUpperCase()} · FONTE: {data.provider}
        </div>
        <table className="w-full border-collapse font-mono text-xs tabular-nums">
          <thead>
            <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
              <th className="py-2 text-left">ANO</th>
              {stmtTab === 'income' && (
                <>
                  <th className="py-2 text-right">RECEITA</th>
                  <th className="py-2 text-right">EBITDA</th>
                  <th className="py-2 text-right">MG. EBITDA</th>
                  <th className="py-2 text-right">LUCRO LÍQ.</th>
                  <th className="py-2 text-right">MG. LÍQ.</th>
                </>
              )}
              {stmtTab === 'balance' && (
                <>
                  <th className="py-2 text-right">ATIVO TOTAL</th>
                  <th className="py-2 text-right">CAIXA</th>
                  <th className="py-2 text-right">DÍVIDA TOTAL</th>
                  <th className="py-2 text-right">DÍVIDA LÍQ.</th>
                  <th className="py-2 text-right">PATRIMÔNIO LÍQ.</th>
                </>
              )}
              {stmtTab === 'cash' && (
                <>
                  <th className="py-2 text-right">FCO</th>
                  <th className="py-2 text-right">CAPEX</th>
                  <th className="py-2 text-right">CAIXA LIVRE (FCF)</th>
                  <th className="py-2 text-right">DIVIDENDOS PAGOS</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/40">
            {data.rows.map((r) => (
              <tr key={r.year} className={t.rowHover}>
                <td className="py-2.5 font-bold text-amber-500">{r.year}</td>
                {stmtTab === 'income' && (
                  <>
                    <td className="py-2.5 text-right">{r.revenue.toFixed(2)}</td>
                    <td className="py-2.5 text-right">{r.ebitda?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right text-amber-400">
                      {r.ebitda_margin_pct != null ? `${r.ebitda_margin_pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2.5 text-right font-bold text-emerald-400">
                      {r.net_income.toFixed(2)}
                    </td>
                    <td className="py-2.5 text-right">
                      {r.net_margin_pct != null ? `${r.net_margin_pct.toFixed(1)}%` : '—'}
                    </td>
                  </>
                )}
                {stmtTab === 'balance' && (
                  <>
                    <td className="py-2.5 text-right">{r.total_assets?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right text-sky-400">{r.cash_and_equiv?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right text-rose-400">{r.total_debt?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right">{r.net_debt?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right font-bold text-emerald-400">
                      {r.equity?.toFixed(2) ?? '—'}
                    </td>
                  </>
                )}
                {stmtTab === 'cash' && (
                  <>
                    <td className="py-2.5 text-right text-sky-400">{r.operating_cash_flow?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right text-rose-400">{r.capex?.toFixed(2) ?? '—'}</td>
                    <td className="py-2.5 text-right font-bold text-emerald-400">
                      {r.free_cash_flow?.toFixed(2) ?? '—'}
                    </td>
                    <td className="py-2.5 text-right text-amber-400">
                      {r.dividends_paid?.toFixed(2) ?? '—'}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Institutional Accounting Quality & Value Creation Scorecard (DuPont, WACC/EVA, Piotroski, Altman, Reverse DCF) */}
      {data.quality_diagnostics && (() => {
        const qd = data.quality_diagnostics;
        return (
          <div className={`rounded-xl border p-4 ${t.panel}`}>
            <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
              <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
                WACC &amp; QUALIDADE CONTÁBIL // DUPONT · ROIC−WACC (EVA) · PIOTROSKI · ALTMAN Z · REVERSE DCF
              </span>
              {qd.piotroski && (
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                    qd.piotroski.grade === 'forte'
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : qd.piotroski.grade === 'moderado'
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-rose-500/20 text-rose-400'
                  }`}
                >
                  PIOTROSKI ADAPTADO: {qd.piotroski.score}/{qd.piotroski.max_score} ({qd.piotroski.grade.toUpperCase()})
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4 font-mono text-xs tabular-nums">
              {qd.dupont && (
                <div className={`rounded-lg p-3 ${t.subtle}`}>
                  <div className="text-[10px] font-bold text-amber-500">DECOMPOSIÇÃO DUPONT (ROE)</div>
                  <div className="mt-1.5 text-lg font-bold text-emerald-400">
                    {qd.dupont.dupont_roe_pct != null ? formatPct(qd.dupont.dupont_roe_pct) : '—'}
                  </div>
                  <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-400">
                    <div className="flex justify-between">
                      <span>Margem Líq.:</span>
                      <strong className={t.bodyText}>{qd.dupont.net_margin_pct?.toFixed(1)}%</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Giro Ativo:</span>
                      <strong className={t.bodyText}>{qd.dupont.asset_turnover?.toFixed(2)}x</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Alavanc. (Ativo/PL):</span>
                      <strong className={t.bodyText}>{qd.dupont.equity_multiplier?.toFixed(2)}x</strong>
                    </div>
                  </div>
                  <div className="mt-2 text-[10px] text-sky-400">Motor: {qd.dupont.primary_driver}</div>
                </div>
              )}

              {qd.wacc_eva && (
                <div className={`rounded-lg p-3 ${t.subtle}`}>
                  <div className="text-[10px] font-bold text-amber-500">WACC vs. ROIC (SPREAD EVA)</div>
                  <div
                    className={`mt-1.5 text-lg font-bold ${
                      qd.wacc_eva.creates_value === true
                        ? 'text-emerald-400'
                        : qd.wacc_eva.creates_value === false
                          ? 'text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {qd.wacc_eva.eva_spread_pct != null
                      ? `${qd.wacc_eva.eva_spread_pct > 0 ? '+' : ''}${qd.wacc_eva.eva_spread_pct.toFixed(2)} p.p.`
                      : 'N/D'}
                  </div>
                  <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-400">
                    <div className="flex justify-between">
                      <span>ROIC:</span>
                      <strong className={t.bodyText}>
                        {qd.wacc_eva.roic_pct != null ? `${qd.wacc_eva.roic_pct.toFixed(1)}%` : '—'}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>WACC Estimado:</span>
                      <strong className={t.bodyText}>{qd.wacc_eva.wacc_pct.toFixed(1)}%</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Ke (CAPM) / Kd(1-T):</span>
                      <strong className={t.bodyText}>
                        {qd.wacc_eva.cost_of_equity_pct.toFixed(1)}% / {qd.wacc_eva.cost_of_debt_after_tax_pct.toFixed(1)}%
                      </strong>
                    </div>
                  </div>
                  <div className="mt-2 text-[10px] text-slate-400">
                    {qd.wacc_eva.creates_value === true
                      ? 'Cria valor econômico acima do custo de capital'
                      : qd.wacc_eva.creates_value === false
                        ? 'ROIC abaixo do custo de capital estimado'
                        : 'Custo de capital de referência'}
                  </div>
                </div>
              )}

              {qd.altman && (
                <div className={`rounded-lg p-3 ${t.subtle}`}>
                  <div className="text-[10px] font-bold text-amber-500">SOLVÊNCIA (ALTMAN Z-SCORE)</div>
                  <div
                    className={`mt-1.5 text-lg font-bold ${
                      qd.altman.zone === 'segura'
                        ? 'text-emerald-400'
                        : qd.altman.zone === 'cinza'
                          ? 'text-amber-400'
                          : qd.altman.zone === 'alerta'
                            ? 'text-rose-400'
                            : 'text-slate-400'
                    }`}
                  >
                    {qd.altman.z_score != null ? qd.altman.z_score.toFixed(2) : 'N/A'}
                  </div>
                  <div className="mt-1.5 font-sans text-[11px] leading-relaxed text-slate-400">
                    {qd.altman.note}
                  </div>
                </div>
              )}

              {qd.reverse_dcf && (
                <div className={`rounded-lg p-3 ${t.subtle}`}>
                  <div className="text-[10px] font-bold text-amber-500">DCF REVERSO (CRESC. IMPLÍCITO 5A)</div>
                  <div className="mt-1.5 text-lg font-bold text-sky-400">
                    {qd.reverse_dcf.implied_growth_5y_pct != null
                      ? `${qd.reverse_dcf.implied_growth_5y_pct.toFixed(1)}% a.a.`
                      : 'N/D'}
                  </div>
                  <div className="mt-1.5 font-sans text-[11px] leading-relaxed text-slate-400">
                    {qd.reverse_dcf.verdict}
                  </div>
                </div>
              )}
            </div>

            {qd.piotroski && qd.piotroski.criteria.length > 0 && (
              <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-3 font-mono text-[10px]">
                {qd.piotroski.criteria.map((c) => (
                  <div
                    key={c.code}
                    className={`flex items-center justify-between gap-2 rounded px-2.5 py-1.5 ${
                      c.passed === null
                        ? 'bg-slate-500/10 text-slate-400'
                        : c.passed
                        ? 'bg-emerald-500/10 text-emerald-400'
                        : 'bg-rose-500/10 text-rose-400'
                    }`}
                  >
                    <span className="truncate font-bold">
                      {c.passed === null ? '–' : c.passed ? '✓' : '✗'} {c.code} {c.label}
                    </span>
                    <span className="shrink-0 opacity-80">{c.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

// ============================================================
// F4: RV // Relative Valuation & Independent Sector Peers
// ============================================================
export function TerminalRvView({
  data,
  dark,
  error,
  onRetry,
  onSelectSymbol,
  onComparePeers,
}: {
  data: PeerComparison | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectSymbol: (sym: string) => void;
  onComparePeers: (symbols: string[]) => void;
}) {
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR RV // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO RV // VALUATION RELATIVO &amp; PARES DO SETOR...
      </div>
    );
  }

  const refPe = data.sector_median_pe ?? data.sector_avg_pe;
  const refRoe = data.sector_median_roe ?? data.sector_avg_roe;

  return (
    <div className={`rounded-xl border p-4 ${t.panel}`}>
      <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
        <div>
          <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
            RV // VALUATION RELATIVO — GRUPO: {data.sector.toUpperCase()}
          </span>
          <div className="mt-0.5 font-mono text-[10px] text-slate-500">
            Base independente de mercado (sem viés da carteira) · Fonte: {data.provider}
          </div>
        </div>
        {data.peers.length >= 2 && (
          <button
            onClick={() => onComparePeers(data.peers.slice(0, 4).map((p) => p.symbol))}
            className="rounded-lg bg-amber-500 px-3 py-1 font-mono text-[11px] font-bold text-slate-950 transition hover:bg-amber-400 cursor-pointer"
          >
            COMP PARES NO GRÁFICO
          </button>
        )}
      </div>

      {data.note && (
        <div className={`mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 font-mono text-[11px] text-amber-500`}>
          {data.note}
        </div>
      )}

      {data.peers.length === 0 ? (
        <div className="py-8 text-center font-mono text-xs text-slate-500">
          Nenhum par setorial mapeado para {data.symbol}.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs tabular-nums">
            <thead>
              <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                <th className="py-2 text-left">ATIVO</th>
                <th className="py-2 text-right">PREÇO (LOCAL)</th>
                <th className="py-2 text-right">P/L</th>
                <th className="py-2 text-right">P/VP</th>
                <th className="py-2 text-right">EV/EBITDA</th>
                <th className="py-2 text-right">DY</th>
                <th className="py-2 text-right">ROE</th>
                <th className="py-2 text-right">DÍV/EBITDA</th>
                <th className="py-2 text-right">SCORE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/40">
              {data.peers.map((p) => {
                const cur = p.currency || 'BRL';
                // Only highlight P/L as cheaper when strictly positive!
                const cheaperPe = p.pe_ratio != null && p.pe_ratio > 0 && refPe != null && refPe > 0 && p.pe_ratio <= refPe;
                const negativePe = p.pe_ratio != null && p.pe_ratio <= 0;
                const betterRoe = p.roe_pct != null && refRoe != null && p.roe_pct >= refRoe;
                return (
                  <tr
                    key={p.symbol}
                    tabIndex={0}
                    onClick={() => onSelectSymbol(p.symbol)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectSymbol(p.symbol);
                      }
                    }}
                    className={`transition cursor-pointer focus:outline-none focus:ring-1 focus:ring-amber-500 ${
                      p.is_target ? 'bg-amber-500/15' : t.rowHover
                    }`}
                  >
                    <td className="py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`font-bold ${p.is_target ? 'text-amber-500' : ''}`}>
                          {p.ticker}
                        </span>
                        <span className="rounded bg-slate-500/15 px-1 text-[9px] font-semibold text-slate-400">
                          {cur}
                        </span>
                        {p.is_target && (
                          <span className="rounded bg-amber-500/20 px-1 text-[9px] font-bold text-amber-500">
                            ALVO
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {p.name}
                        {p.fundamentals_source && ` · ${p.fundamentals_source}`}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      {formatNative(p.price, cur)}
                      {p.price_from_catalog && (
                        <div className="text-[10px] text-slate-500" title="Sem cotação atual: preço e indicadores de janeiro de 2025">
                          ref. jan/2025
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-2.5 text-right font-bold ${
                        negativePe ? 'text-rose-500' : cheaperPe ? 'text-emerald-500' : ''
                      }`}
                    >
                      {p.pe_ratio != null ? `${p.pe_ratio.toFixed(1)}x` : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {p.pb_ratio != null ? `${p.pb_ratio.toFixed(2)}x` : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {p.ev_ebitda != null ? `${p.ev_ebitda.toFixed(1)}x` : '—'}
                    </td>
                    <td className="py-2.5 text-right text-emerald-500">
                      {p.dividend_yield_pct != null ? formatPct(p.dividend_yield_pct) : '—'}
                    </td>
                    <td className={`py-2.5 text-right font-bold ${betterRoe ? 'text-emerald-500' : ''}`}>
                      {p.roe_pct != null ? formatPct(p.roe_pct) : '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {p.debt_ebitda != null ? `${p.debt_ebitda.toFixed(1)}x` : '—'}
                    </td>
                    <td className="py-2.5 text-right font-bold text-amber-500">{p.quality_score}</td>
                  </tr>
                );
              })}
              {/* Sector Median Row */}
              <tr className={`${t.subtle} font-bold`}>
                <td className="py-2 text-amber-500">MEDIANA DO SETOR</td>
                <td className="py-2 text-right">—</td>
                <td className="py-2 text-right">
                  {data.sector_median_pe != null ? `${data.sector_median_pe.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_median_pb != null ? `${data.sector_median_pb.toFixed(2)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_median_ev_ebitda != null ? `${data.sector_median_ev_ebitda.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_median_dy != null ? formatPct(data.sector_median_dy) : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_median_roe != null ? formatPct(data.sector_median_roe) : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_median_debt_ebitda != null ? `${data.sector_median_debt_ebitda.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">—</td>
              </tr>
              {/* Sector Average Row */}
              <tr className={`${t.subtle} text-slate-400`}>
                <td className="py-2">MÉDIA DO SETOR (POSITIVOS)</td>
                <td className="py-2 text-right">—</td>
                <td className="py-2 text-right">
                  {data.sector_avg_pe != null ? `${data.sector_avg_pe.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_avg_pb != null ? `${data.sector_avg_pb.toFixed(2)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_avg_ev_ebitda != null ? `${data.sector_avg_ev_ebitda.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_avg_dy != null ? formatPct(data.sector_avg_dy) : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_avg_roe != null ? formatPct(data.sector_avg_roe) : '—'}
                </td>
                <td className="py-2 text-right">
                  {data.sector_avg_debt_ebitda != null ? `${data.sector_avg_debt_ebitda.toFixed(1)}x` : '—'}
                </td>
                <td className="py-2 text-right">—</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================
// F5: YCRV / ECST // Sovereign Yield Curves + Macro + Calendar
// ============================================================
export function TerminalYcrvView({
  data,
  dark,
  error,
  onRetry,
}: {
  data: YieldCurveMacro | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const [curveMode, setCurveMode] = useState<'nominal' | 'real'>('nominal');
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR YCRV // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO YCRV // CURVAS DE JUROS SOBERANAS E PAINEL MACRO...
      </div>
    );
  }

  const reading = (source: string) => data.pending.includes(source);

  const nominalLines = [
    { dataKey: 'br_rate_pct', name: 'Brasil Prefixado / DI (% a.a.)', stroke: '#f59e0b' },
    { dataKey: 'us_rate_pct', name: 'US Treasury (% a.a.)', stroke: '#38bdf8' },
    { dataKey: 'eu_rate_pct', name: 'Zona do Euro AAA — ECB (% a.a.)', stroke: '#a855f7' },
  ];
  const realLines = [
    { dataKey: 'br_real_rate_pct', name: 'Brasil Juro Real IPCA+ (% a.a.)', stroke: '#22c55e' },
    { dataKey: 'br_breakeven_pct', name: 'Inflação Implícita / Breakeven (% a.a.)', stroke: '#f43f5e' },
  ];
  const activeLines = curveMode === 'nominal' ? nominalLines : realLines;

  return (
    <div className="space-y-3.5">
      {/* Yield Curve Chart */}
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              YCRV // CURVA DE JUROS SOBERANA — TESOURO DIRETO (BR) vs. US TREASURIES
            </span>
            <OriginBadge
              origin={data.br_curve_origin}
              label={
                data.br_curve_origin === 'live'
                  ? 'BR: TESOURO DIRETO'
                  : data.br_curve_origin === 'cached'
                    ? 'BR: ÚLTIMA LEITURA'
                    : reading('tesouro')
                      ? 'BR: LENDO...'
                      : 'BR: SEM FONTE'
              }
            />
            <OriginBadge
              origin={data.us_curve_origin}
              label={data.us_curve_origin === 'live' ? 'US: OPENBB v5 LIVE' : reading('us_curve') ? 'US: LENDO...' : 'US: SEM FONTE'}
            />
            <OriginBadge
              origin={data.eu_curve_origin}
              label={data.eu_curve_origin === 'live' ? 'EU: ECB LIVE' : reading('eu_curve') ? 'EU: LENDO...' : 'EU: SEM FONTE'}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <button
              onClick={() => setCurveMode('nominal')}
              className={`rounded px-2 py-0.5 font-bold cursor-pointer ${
                curveMode === 'nominal' ? 'bg-amber-500 text-slate-950' : t.tabIdle
              }`}
            >
              NOMINAL (BR × EUA × EU)
            </button>
            <button
              onClick={() => setCurveMode('real')}
              className={`rounded px-2 py-0.5 font-bold cursor-pointer ${
                curveMode === 'real' ? 'bg-emerald-500 text-slate-950' : t.tabIdle
              }`}
            >
              REAL BR (IPCA+ &amp; BREAKEVEN)
            </button>
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-400">
              BR 10A−2A: {formatBps(data.br_spread_10y_2y_bps)}
            </span>
            <span
              className={`rounded px-2 py-0.5 ${
                data.us_inverted
                  ? 'bg-rose-500/20 text-rose-400 font-bold'
                  : 'bg-sky-500/15 text-sky-400'
              }`}
            >
              US 10Y−2Y: {formatBps(data.us_spread_10y_2y_bps)} {data.us_inverted ? '(INVERTIDA)' : ''}
            </span>
          </div>
        </div>
        {data.pending.length > 0 && (
          <div role="status" className="mb-2 font-mono text-[10px] font-bold text-amber-400">
            ATUALIZANDO {data.pending.length === 1 ? '1 FONTE' : `${data.pending.length} FONTES`}. A TELA COMPLETA SOZINHA.
          </div>
        )}
        {data.br_curve_note && (
          <div className={`mb-2.5 rounded-lg px-3 py-1.5 font-mono text-[10px] text-slate-400 ${t.subtle}`}>
            {data.br_curve_note}
          </div>
        )}

        <div className="h-64 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart key={curveMode} data={data.curve} margin={{ top: 10, right: 16, left: -4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={t.grid} />
              <XAxis dataKey="maturity" tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <Tooltip
                formatter={(v) => `${Number(v).toFixed(2)}% a.a.`}
                contentStyle={{
                  backgroundColor: dark ? '#0b101b' : '#fff',
                  borderColor: dark ? '#1e293b' : '#e2e8f0',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: dark ? '#e2e8f0' : '#0f172a',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {activeLines.map((ln) => (
                <Line
                  key={ln.dataKey}
                  type="monotone"
                  dataKey={ln.dataKey}
                  name={ln.name}
                  stroke={ln.stroke}
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ECO // Global Macro Nowcast (Atlanta GDPNow, Cleveland Inflation, NY Fed SOFR/GSCPI/CMDI, OECD CLI) */}
      {data.nowcast_indicators && data.nowcast_indicators.length > 0 && (
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              ECO // MACRO NOWCAST GLOBAL (FED ATLANTA · CLEVELAND · NY FED · OECD)
            </span>
            <span className="font-mono text-[10px] text-slate-500">OpenBB v5 Institutional Feeds</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {data.nowcast_indicators.map((card) => (
              <div key={card.key} className={`rounded-lg p-3 ${t.subtle}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold text-slate-400">
                    {card.region} · {card.source}
                  </span>
                  <OriginBadge origin={card.origin} label={card.origin === 'live' ? 'LIVE' : reading(card.key) ? 'LENDO...' : 'SEM FONTE'} />
                </div>
                <div className="mt-1 font-mono text-xs font-semibold">{card.label}</div>
                <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
                  <span
                    className={`text-xl font-black ${
                      card.signal === 'positivo'
                        ? 'text-emerald-400'
                        : card.signal === 'alerta'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }`}
                  >
                    {card.value}
                  </span>
                  {card.unit && <span className="text-[10px] text-slate-500">{card.unit}</span>}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">{card.detail}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Boletim Focus (BCB Olinda) Consensus Expectations */}
      {data.focus_origin === 'unavailable' && (
        <div className={`rounded-xl border p-4 font-mono text-xs text-slate-500 ${t.panel}`}>
          FOCUS // O Banco Central não respondeu agora. Tente novamente em alguns minutos.
        </div>
      )}
      {data.focus_expectations && data.focus_expectations.length > 0 && (
        <div className={`overflow-x-auto rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              FOCUS // EXPECTATIVAS DE MERCADO — BANCO CENTRAL (OLINDA ODATA)
            </span>
            <OriginBadge
              origin={data.focus_origin}
              label="BCB FOCUS LIVE"
            />
          </div>
          <table className="w-full border-collapse font-mono text-xs tabular-nums">
            <thead>
              <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                <th className="py-2 text-left">ANO REF.</th>
                <th className="py-2 text-right">IPCA (% A.A.)</th>
                <th className="py-2 text-right">SELIC META (% A.A.)</th>
                <th className="py-2 text-right">PIB REAL (% A.A.)</th>
                <th className="py-2 text-right">CÂMBIO (R$ / US$)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/30">
              {data.focus_expectations.map((f) => (
                <tr key={f.year} className={t.rowHover}>
                  <td className="py-2 font-bold text-amber-400">{f.year}</td>
                  <td className="py-2 text-right">{f.ipca_pct != null ? `${f.ipca_pct.toFixed(2)}%` : '—'}</td>
                  <td className="py-2 text-right font-bold text-emerald-400">
                    {f.selic_pct != null ? `${f.selic_pct.toFixed(2)}%` : '—'}
                  </td>
                  <td className="py-2 text-right text-sky-400">
                    {f.pib_pct != null ? `${f.pib_pct.toFixed(2)}%` : '—'}
                  </td>
                  <td className="py-2 text-right">
                    {f.cambio_brl != null ? `R$ ${f.cambio_brl.toFixed(2)}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Macro Stats (ECST) & Economic Calendar (ECO) */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
        <div className={`rounded-xl border p-4 lg:col-span-7 ${t.panel}`}>
          <div className={`mb-3 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            ECST // PAINEL MACROECONÔMICO (BRASIL &amp; EUA)
          </div>
          <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
            {data.macro_stats.map((m) => (
              <div key={m.label} className={`rounded-lg p-2.5 ${t.subtle}`}>
                <div className="flex items-center justify-between text-[10px] text-slate-500">
                  <span>{m.country}</span>
                </div>
                <div className="mt-1 text-[10px] text-slate-400">{m.label}</div>
                <div className="mt-0.5 text-sm font-bold text-amber-400 tabular-nums">{m.value}</div>
                <div className="mt-0.5 text-[9px] text-slate-500">{m.detail}</div>
              </div>
            ))}
          </div>
        </div>

        <div className={`rounded-xl border p-4 lg:col-span-5 ${t.panel}`}>
          <div className={`mb-3 flex items-center justify-between gap-1.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              ECO // CALENDÁRIO ECONÔMICO
            </span>
            <OriginBadge origin={data.calendar_origin} />
          </div>
          <div className="space-y-2 font-mono text-[11px]">
            {data.calendar.length === 0 && (
              <div className="py-6 text-center text-slate-500">
                Agenda indisponível. Conecte o OpenBB v5 para ver os próximos eventos.
              </div>
            )}
            {data.calendar.map((ev, idx) => (
              <div key={idx} className={`flex items-start justify-between gap-2 rounded-lg p-2.5 ${t.subtle}`}>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-400">
                      {ev.country}
                    </span>
                    <span className="text-[10px] text-slate-400">{formatDateBR(ev.date)}</span>
                    {ev.impact === 'alto' && (
                      <span className="rounded bg-rose-500/20 px-1 text-[9px] font-bold text-rose-400">
                        ALTO IMPACTO
                      </span>
                    )}
                  </div>
                  <div className="mt-1 font-sans text-xs font-semibold">{ev.event}</div>
                  <div className="text-[10px] text-slate-500">Consenso: {ev.consensus}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// F6: MOST / HEAT // Market Movers & Sector Heatmap
// ============================================================
export function TerminalMostView({
  data,
  dark,
  error,
  onRetry,
  onSelectSymbol,
}: {
  data: MarketMovers | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectSymbol: (sym: string) => void;
}) {
  const [marketFilter, setMarketFilter] = useState<'ALL' | 'B3' | 'EUA' | 'GLOBAL' | 'CRIPTO'>('ALL');
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR MOST // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO MOST // MARKET MOVERS &amp; MAPA DE CALOR...
      </div>
    );
  }

  const heatFiltered = data.heatmap.filter((item) =>
    marketFilter === 'ALL' ? true : item.market === marketFilter
  );

  const heatTileColor = (chg: number) => {
    if (chg >= 2.0) return 'bg-emerald-700 text-white';
    if (chg > 0) return dark ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-500/40' : 'bg-emerald-100 text-emerald-900 border border-emerald-300';
    if (chg <= -2.0) return 'bg-rose-600 text-white';
    return dark ? 'bg-rose-500/30 text-rose-300 border border-rose-500/40' : 'bg-rose-100 text-rose-900 border border-rose-300';
  };

  return (
    <div className="space-y-3.5">
      {/* Sector Heatmap */}
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold tracking-wider text-amber-500">
              <Flame className="h-3.5 w-3.5" />
              HEAT // MAPA DE CALOR INDEPENDENTE ({heatFiltered.length} ATIVOS)
            </span>
            <OriginBadge
              origin={data.data_origin}
              label={
                data.data_origin !== 'live' ? 'SEM FONTE' : data.provider === 'yahoo' ? 'YAHOO' : 'OPENBB v5 LIVE'
              }
            />
          </div>
          <div className="flex gap-1 font-mono text-[10px]">
            {(['ALL', 'B3', 'EUA', 'GLOBAL', 'CRIPTO'] as const).map((mk) => (
              <button
                key={mk}
                onClick={() => setMarketFilter(mk)}
                className={`rounded px-2 py-0.5 font-bold cursor-pointer ${
                  marketFilter === mk ? 'bg-amber-500 text-slate-950' : t.tabIdle
                }`}
              >
                {mk === 'ALL' ? 'TODOS' : mk}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 font-mono sm:grid-cols-4 lg:grid-cols-6">
          {heatFiltered.length === 0 && (
            <div className="col-span-full py-8 text-center text-xs text-slate-500">
              {data.heatmap.length === 0
                ? 'Cotações indisponíveis. Verifique a conexão e tente novamente.'
                : 'Nenhum ativo deste mercado na lista atual.'}
            </div>
          )}
          {heatFiltered.map((item) => (
            <button
              key={item.symbol}
              onClick={() => onSelectSymbol(item.symbol)}
              className={`rounded-lg p-3 text-left transition hover:scale-[1.02] cursor-pointer ${heatTileColor(item.change_pct)}`}
            >
              <div className="flex items-center justify-between text-xs font-black">
                <span>{item.ticker}</span>
                <span className="text-[9px] opacity-80">{item.market}</span>
              </div>
              <div className="mt-1 text-base font-black tabular-nums">
                {item.change_pct >= 0 ? '+' : ''}
                {item.change_pct.toFixed(2)}%
              </div>
              <div className="mt-0.5 truncate text-[10px] opacity-80">{item.sector}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Gainers & Losers */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 flex items-center gap-1.5 border-b pb-2 font-mono text-xs font-bold text-emerald-400 ${t.border}`}>
            <TrendingUp className="h-3.5 w-3.5" />
            MOST // MAIORES ALTAS
          </div>
          <div className="space-y-1 font-mono text-xs tabular-nums">
            {data.gainers.map((g) => (
              <button
                key={g.symbol}
                onClick={() => onSelectSymbol(g.symbol)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 transition cursor-pointer ${t.rowHover}`}
              >
                <div className="text-left">
                  <span className="font-bold text-amber-400">{g.ticker}</span>{' '}
                  <span className="text-[10px] text-slate-500">{g.market} · {g.sector}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span>{formatNative(g.price, g.currency)}</span>
                  <span className="w-16 text-right font-bold text-emerald-400">
                    +{g.change_pct.toFixed(2)}%
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 flex items-center gap-1.5 border-b pb-2 font-mono text-xs font-bold text-rose-400 ${t.border}`}>
            <TrendingDown className="h-3.5 w-3.5" />
            MOST // MAIORES BAIXAS
          </div>
          <div className="space-y-1 font-mono text-xs tabular-nums">
            {data.losers.map((l) => (
              <button
                key={l.symbol}
                onClick={() => onSelectSymbol(l.symbol)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 transition cursor-pointer ${t.rowHover}`}
              >
                <div className="text-left">
                  <span className="font-bold text-amber-400">{l.ticker}</span>{' '}
                  <span className="text-[10px] text-slate-500">{l.market} · {l.sector}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span>{formatNative(l.price, l.currency)}</span>
                  <span className="w-16 text-right font-bold text-rose-400">
                    {l.change_pct.toFixed(2)}%
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// F7: PORT // Integrated Bloomberg Portfolio Monitor
// ============================================================
export function TerminalPortView({
  summary,
  dark,
  onOpenChart,
  onOpenTransaction,
}: {
  summary: PortfolioSummary;
  dark: boolean;
  onOpenChart: (yahooSym: string) => void;
  onOpenTransaction: (prefill: TransactionPrefill) => void;
}) {
  const t = themeTokens(dark);

  return (
    <div className="space-y-3.5">
      {/* Portfolio KPI Strip */}
      <div className="grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
        <div className={`rounded-xl border p-3.5 ${t.panel}`}>
          <div className="text-[10px] text-slate-500">PATRIMÔNIO TOTAL</div>
          <div className="mt-1 text-lg font-black text-amber-400 tabular-nums">
            {formatBRL(summary.total_value_brl)}
          </div>
        </div>
        <div className={`rounded-xl border p-3.5 ${t.panel}`}>
          <div className="text-[10px] text-slate-500">RESULTADO (COM VENDAS E PROVENTOS)</div>
          <div
            className={`mt-1 text-lg font-black tabular-nums ${
              summary.total_result_brl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary.total_result_brl >= 0 ? '+' : ''}
            {formatBRL(summary.total_result_brl)} ({formatPct(summary.total_result_pct, true)})
          </div>
        </div>
        <div className={`rounded-xl border p-3.5 ${t.panel}`}>
          <div className="text-[10px] text-slate-500">PROVENTOS</div>
          <div className="mt-1 text-lg font-black text-emerald-400 tabular-nums">
            {formatBRL(summary.total_dividends_brl)}
          </div>
        </div>
        <div className={`rounded-xl border p-3.5 ${t.panel}`}>
          <div className="text-[10px] text-slate-500">EXPOSIÇÃO USD / BRL</div>
          <div className="mt-1 text-lg font-black text-sky-400 tabular-nums">
            {formatPct(summary.usd_exposure_pct)} USD
          </div>
        </div>
      </div>

      {/* Dense Holdings Matrix */}
      <div className={`overflow-x-auto rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex items-center justify-between border-b pb-2 ${t.border}`}>
          <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
            PORT // MONITOR COMPLETO DA CARTEIRA ({summary.asset_count} ATIVOS)
          </span>
        </div>

        <table className="w-full border-collapse font-mono text-xs tabular-nums">
          <thead>
            <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
              <th className="py-2 text-left">TICKER</th>
              <th className="py-2 text-left">CLASSE</th>
              <th className="py-2 text-right">QTD</th>
              <th className="py-2 text-right">PM</th>
              <th className="py-2 text-right">ATUAL</th>
              <th className="py-2 text-right">VALOR (BRL)</th>
              <th className="py-2 text-right">RESULTADO</th>
              <th className="py-2 text-right">PESO / META</th>
              <th className="py-2 text-right">AÇÕES</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/40">
            {summary.holdings.map((h) => {
              const yahooSym =
                h.asset_class === 'acoes_br' || h.asset_class === 'fiis'
                  ? `${h.ticker}.SA`
                  : h.asset_class === 'cripto'
                    ? `${h.ticker}-USD`
                    : h.ticker;
              return (
                <tr key={h.asset_id} className={t.rowHover}>
                  <td className="py-2.5 font-bold text-amber-400">{h.ticker}</td>
                  <td className="py-2.5 text-[10px] text-slate-400">{h.asset_class_label}</td>
                  <td className="py-2.5 text-right">{formatQty(h.quantity, h.asset_class)}</td>
                  <td className="py-2.5 text-right text-slate-400">
                    {formatNative(h.avg_price_native, h.currency)}
                  </td>
                  <td className="py-2.5 text-right">
                    {formatNative(h.current_price_native, h.currency)}
                  </td>
                  <td className="py-2.5 text-right font-bold">{formatBRL(h.current_value_brl)}</td>
                  <td
                    className={`py-2.5 text-right font-bold ${
                      h.result_brl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPct(h.result_pct, true)}
                  </td>
                  <td className="py-2.5 text-right">
                    <span>{formatPct(h.current_weight_pct)}</span>
                    <span className="text-slate-500"> / {formatPct(h.target_weight_pct)}</span>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="inline-flex gap-1">
                      {h.asset_class !== 'renda_fixa' && (
                        <button
                          onClick={() => onOpenChart(yahooSym)}
                          className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400 hover:bg-amber-500 hover:text-slate-950 cursor-pointer"
                        >
                          GP
                        </button>
                      )}
                      <button
                        onClick={() =>
                          onOpenTransaction({
                            asset_id: h.asset_id,
                            tx_type: 'buy',
                            quantity: h.asset_class === 'renda_fixa' ? 1000 : 10,
                            unit_price: h.asset_class === 'renda_fixa' ? 1 : h.current_price_native,
                            notes: `Ordem via PORT (${h.ticker})`,
                          })
                        }
                        className="inline-flex items-center gap-0.5 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 hover:bg-emerald-500 hover:text-slate-950 cursor-pointer"
                      >
                        <ArrowUpRight className="h-3 w-3" />
                        ORD
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================
// F9: ERN // Earnings Surprises & Analyst Price Target Revisions
// ============================================================
export function TerminalErnView({
  data,
  dark,
  error,
  onRetry,
}: {
  data: EarningsAnalysis | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR ERN // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO ERN // RESULTADOS TRIMESTRAIS...
      </div>
    );
  }
  if (data.provider === 'cvm') return <TerminalOfficialResults data={data} dark={dark} />;

  return (
    <div className="space-y-3.5">
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              ERN // HISTÓRICO DE RESULTADOS (LPA ESTIMADO vs. REALIZADO) — {data.symbol}
            </span>
            <OriginBadge origin={data.data_origin} />
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
            {data.beat_rate_pct != null && (
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-400">
                BEAT RATE: {data.beat_rate_pct.toFixed(0)}%
              </span>
            )}
            {data.avg_surprise_pct != null && (
              <span
                className={`rounded px-2 py-0.5 font-bold ${
                  data.avg_surprise_pct >= 0
                    ? 'bg-sky-500/15 text-sky-400'
                    : 'bg-rose-500/15 text-rose-400'
                }`}
              >
                SURPRESA MÉDIA: {formatPct(data.avg_surprise_pct, true)}
              </span>
            )}
          </div>
        </div>

        {data.note && (
          <div className={`mb-3 rounded-lg px-3 py-1.5 font-mono text-[10px] text-amber-500 ${t.subtle}`}>
            {data.note}
          </div>
        )}

        {data.quarters.length > 0 ? (
          <div className="h-60 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.quarters} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.grid} />
                <XAxis
                  dataKey="period_ending"
                  tickFormatter={(d) => String(d).slice(0, 7)}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis width={50} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <ReferenceLine y={0} stroke={dark ? '#334155' : '#cbd5e1'} />
                <Tooltip
                  cursor={{ fill: dark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.05)' }}
                  contentStyle={{
                    backgroundColor: dark ? '#0b101b' : '#ffffff',
                    borderColor: dark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: dark ? '#e2e8f0' : '#0f172a',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="eps_estimated" name="LPA Estimado" fill="#64748b" radius={[4, 4, 0, 0]} maxBarSize={30} />
                <Bar dataKey="eps_actual" name="LPA Realizado" fill="#22c55e" radius={[4, 4, 0, 0]} maxBarSize={30} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="py-8 text-center font-mono text-xs text-slate-500">
            Sem trimestres de LPA disponíveis para {data.symbol}.
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
        <div className={`overflow-x-auto rounded-xl border p-4 lg:col-span-7 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            TRIMESTRES &amp; SURPRESAS DE LPA ({data.currency})
          </div>
          {data.quarters.length > 0 ? (
            <table className="w-full border-collapse font-mono text-xs tabular-nums">
              <thead>
                <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                  <th className="py-2 text-left">PERÍODO</th>
                  <th className="py-2 text-right">ESTIMADO</th>
                  <th className="py-2 text-right">REALIZADO</th>
                  <th className="py-2 text-right">SURPRESA</th>
                  <th className="py-2 text-center">STATUS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/30">
                {[...data.quarters].reverse().map((q, idx) => (
                  <tr key={idx} className={t.rowHover}>
                    <td className="py-2 font-bold text-amber-400">{q.period_ending}</td>
                    <td className="py-2 text-right text-slate-400">
                      {q.eps_estimated != null ? formatNative(q.eps_estimated, data.currency) : '—'}
                    </td>
                    <td className="py-2 text-right font-bold">
                      {q.eps_actual != null ? formatNative(q.eps_actual, data.currency) : '—'}
                    </td>
                    <td
                      className={`py-2 text-right font-bold ${
                        (q.surprise_pct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {q.surprise_pct != null ? formatPct(q.surprise_pct, true) : '—'}
                    </td>
                    <td className="py-2 text-center">
                      {q.beat != null ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            q.beat
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-rose-500/20 text-rose-400'
                          }`}
                        >
                          {q.beat ? 'BEAT' : 'MISS'}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="py-6 text-center font-mono text-xs text-slate-500">Sem histórico trimestral.</div>
          )}
        </div>

        <div className={`rounded-xl border p-4 lg:col-span-5 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            REVISÕES DE PREÇO-ALVO (CASAS / BANCOS)
          </div>
          {data.revisions.length > 0 ? (
            <div className="space-y-2 font-mono text-[11px] tabular-nums">
              {data.revisions.map((rev, idx) => (
                <div key={idx} className={`rounded-lg p-2.5 ${t.subtle}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-400">{rev.analyst_firm}</span>
                    <span className="text-[10px] text-slate-400">
                      {rev.published_date ? formatDateBR(rev.published_date) : ''}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">{rev.rating_current || rev.action || 'Revisão'}</span>
                    <span className="font-bold text-emerald-400">
                      {rev.price_target != null ? formatNative(rev.price_target, data.currency) : '—'}
                      {rev.price_target_previous != null && (
                        <span className="ml-1 text-[10px] font-normal text-slate-500">
                          (ant. {formatNative(rev.price_target_previous, data.currency)})
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center font-mono text-xs text-slate-500">
              Conecte o OpenBB v5 (Nasdaq) em tickers listados nos EUA (ex.: AAPL, MSFT, NVDA) para ver revisões ao vivo de casas de análise.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// F10: OWN // Institutional 13F, Insiders, Short Interest & Segments
// ============================================================
export function TerminalOwnView({
  data,
  dark,
  error,
  onRetry,
}: {
  data: OwnershipAnalysis | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR OWN // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO OWN // INSTITUCIONAIS (13F), INSIDERS, SHORT INTEREST &amp; SEGMENTOS (OPENBB v5)...
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              OWN // ESTRUTURA SOCIETÁRIA, INSIDERS &amp; SHORT INTEREST — {data.symbol}
            </span>
            <OriginBadge origin={data.data_origin} />
          </div>
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              data.insider_net_sentiment === 'comprador'
                ? 'bg-emerald-500/20 text-emerald-400'
                : data.insider_net_sentiment === 'vendedor'
                  ? 'bg-rose-500/20 text-rose-400'
                  : 'bg-slate-500/20 text-slate-400'
            }`}
          >
            INSIDERS: {data.insider_net_sentiment}
          </span>
        </div>
        {data.note && (
          <div className={`rounded-lg px-3 py-2 font-mono text-[11px] leading-relaxed text-amber-400 ${t.subtle}`}>
            {data.note}
          </div>
        )}
      </div>

      {(data.holders.length > 0 || data.insiders.length > 0) && (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          <div className={`overflow-x-auto rounded-xl border p-4 lg:col-span-6 ${t.panel}`}>
            <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
              MAIORES ACIONISTAS INSTITUCIONAIS (13F / NASDAQ)
            </div>
            {data.holders.length > 0 ? (
              <table className="w-full border-collapse font-mono text-xs tabular-nums">
                <thead>
                  <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                    <th className="py-1.5 text-left">INSTITUIÇÃO</th>
                    <th className="py-1.5 text-right">AÇÕES</th>
                    <th className="py-1.5 text-right">VAR.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/30">
                  {data.holders.map((h, idx) => (
                    <tr key={idx} className={t.rowHover}>
                      <td className="py-2 pr-2 font-sans text-xs font-semibold">{h.owner_name}</td>
                      <td className="py-2 text-right">
                        {h.shares_held != null ? `${(h.shares_held / 1e6).toFixed(2)}M` : '—'}
                      </td>
                      <td
                        className={`py-2 text-right font-bold ${
                          (h.shares_change_pct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {h.shares_change_pct != null ? formatPct(h.shares_change_pct, true) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-6 text-center font-mono text-xs text-slate-500">Sem registros institucionais.</div>
            )}
          </div>

          <div className={`overflow-x-auto rounded-xl border p-4 lg:col-span-6 ${t.panel}`}>
            <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
              TRANSAÇÕES DE INSIDERS (FORM 4 / SEC)
            </div>
            {data.insiders.length > 0 ? (
              <table className="w-full border-collapse font-mono text-xs tabular-nums">
                <thead>
                  <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                    <th className="py-1.5 text-left">DATA</th>
                    <th className="py-1.5 text-left">EXECUTIVO</th>
                    <th className="py-1.5 text-center">LADO</th>
                    <th className="py-1.5 text-right">VALOR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/30">
                  {data.insiders.map((ins, idx) => (
                    <tr key={idx} className={t.rowHover}>
                      <td className="py-2 text-slate-400">
                        {ins.transaction_date ? formatDateBR(ins.transaction_date) : '—'}
                      </td>
                      <td className="py-2 pr-2">
                        <div className="font-sans text-xs font-semibold">{ins.owner_name}</div>
                        {ins.owner_title && <div className="text-[10px] text-slate-500">{ins.owner_title}</div>}
                      </td>
                      <td className="py-2 text-center">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            ins.side === 'compra'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : ins.side === 'venda'
                                ? 'bg-rose-500/20 text-rose-400'
                                : 'bg-slate-500/20 text-slate-400'
                          }`}
                        >
                          {ins.side}
                        </span>
                      </td>
                      <td className="py-2 text-right font-bold">
                        {ins.value != null
                          ? formatNative(ins.value, data.currency)
                          : ins.shares != null
                            ? `${ins.shares.toLocaleString('pt-BR')} aç.`
                            : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-6 text-center font-mono text-xs text-slate-500">Sem transações recentes de insiders.</div>
            )}
          </div>
        </div>
      )}

      {data.short_interest.length > 0 && (
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            SHORT INTEREST &amp; DAYS TO COVER (NASDAQ / FINRA)
          </div>
          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.short_interest} margin={{ top: 8, right: 12, left: 6, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={t.grid} />
                <XAxis dataKey="settlement_date" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <YAxis
                  width={56}
                  tickFormatter={(v) => `${(Number(v) / 1e6).toFixed(1)}M`}
                  tick={{ fontSize: 10, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(v) => `${(Number(v) / 1e6).toFixed(2)}M ações`}
                  contentStyle={{
                    backgroundColor: dark ? '#0b101b' : '#ffffff',
                    borderColor: dark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: dark ? '#e2e8f0' : '#0f172a',
                  }}
                />
                <Bar dataKey="short_position" name="Posição Vendida (Short)" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {data.segments.length > 0 && (
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            SEG // RECEITA POR SEGMENTO (SEC 10-K / 10-Q)
          </div>
          <div className="space-y-2.5">
            {data.segments.map((seg, idx) => (
              <div key={idx} className={`rounded-lg p-3 ${t.subtle}`}>
                <div className="font-mono text-[11px] font-bold text-amber-400">{seg.name}</div>
                <p className={`mt-1 text-xs leading-relaxed whitespace-pre-line ${t.bodyText}`}>{seg.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// F11: OMON // Options Chain, IV30/HV30, Max Pain & Volatility Smile (Cboe v5)
// ============================================================
export function TerminalOmonView({
  data,
  dark,
  error,
  onRetry,
  onSelectExpiration,
}: {
  data: OptionsMonitor | null;
  dark: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectExpiration?: (exp: string) => void;
}) {
  const t = themeTokens(dark);
  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center font-mono text-xs text-rose-400">
        <div>ERR OMON // {error}</div>
        {onRetry && (
          <button onClick={onRetry} className="mt-3 rounded bg-rose-500 px-3 py-1 font-bold text-white cursor-pointer">
            TENTAR NOVAMENTE
          </button>
        )}
      </div>
    );
  }
  if (!data) {
    return (
      <div className={`rounded-xl border p-8 text-center font-mono text-xs text-slate-500 ${t.panel}`}>
        CARREGANDO OMON // CADEIA DE OPÇÕES, IV30/HV30 &amp; VOLATILITY SMILE (CBOE)...
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      <div className={`rounded-xl border p-4 ${t.panel}`}>
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${t.border}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-amber-500">
              OMON // MONITOR DE OPÇÕES &amp; VOLATILIDADE IMPLÍCITA — {data.symbol}
            </span>
            <OriginBadge
              origin={data.data_origin}
              label={data.data_origin === 'live' ? 'CBOE OPENBB v5 LIVE' : 'INDISPONÍVEL OFFLINE'}
            />
          </div>

          {data.available_expirations.length > 0 && onSelectExpiration && (
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-slate-500">VENCIMENTO:</span>
              <select
                value={data.selected_expiration ?? ''}
                onChange={(e) => onSelectExpiration(e.target.value)}
                className={`rounded border px-2 py-1 text-xs ${
                  dark ? 'border-[#253147] bg-[#06090f] text-amber-300' : 'border-slate-300 bg-white text-slate-800'
                }`}
              >
                {data.available_expirations.map((exp) => (
                  <option key={exp} value={exp}>
                    {exp}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-xs tabular-nums">
          <div className={`rounded-lg p-3 ${t.subtle}`}>
            <div className="text-[10px] text-slate-500">IV 30D (IMPLÍCITA)</div>
            <div className="mt-1 text-lg font-bold text-amber-400">
              {data.iv30_pct != null ? `${data.iv30_pct.toFixed(1)}%` : '—'}
            </div>
          </div>
          <div className={`rounded-lg p-3 ${t.subtle}`}>
            <div className="text-[10px] text-slate-500">HV 30D (REALIZADA)</div>
            <div className="mt-1 text-lg font-bold text-sky-400">
              {data.hv30_pct != null ? `${data.hv30_pct.toFixed(1)}%` : '—'}
            </div>
          </div>
          <div className={`rounded-lg p-3 ${t.subtle}`}>
            <div className="text-[10px] text-slate-500">SPREAD IV − HV</div>
            <div
              className={`mt-1 text-lg font-bold ${
                data.iv_hv_spread_pct == null
                  ? 'text-slate-400'
                  : data.iv_hv_spread_pct > 0
                    ? 'text-rose-400'
                    : 'text-emerald-400'
              }`}
            >
              {data.iv_hv_spread_pct != null ? `${data.iv_hv_spread_pct >= 0 ? '+' : ''}${data.iv_hv_spread_pct.toFixed(1)} pp` : '—'}
            </div>
          </div>
          <div className={`rounded-lg p-3 ${t.subtle}`}>
            <div className="text-[10px] text-slate-500">PUT / CALL (OI)</div>
            <div className="mt-1 text-lg font-bold">
              {data.put_call_oi_ratio != null ? data.put_call_oi_ratio.toFixed(2) : '—'}
            </div>
          </div>
          <div className={`rounded-lg p-3 ${t.subtle}`}>
            <div className="text-[10px] text-slate-500">MAX PAIN STRIKE</div>
            <div className="mt-1 text-lg font-bold text-emerald-400">
              {data.max_pain_strike != null ? formatNative(data.max_pain_strike, data.currency) : '—'}
            </div>
          </div>
        </div>

        {data.note && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 font-mono text-[11px] text-amber-400">
            {data.note}
          </div>
        )}
      </div>

      {data.smile_points.length > 1 && (
        <div className={`rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            SMILE // SORRISO DE VOLATILIDADE IMPLÍCITA (IV % POR STRIKE)
          </div>
          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.smile_points} margin={{ top: 8, right: 16, left: -4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={t.grid} />
                <XAxis dataKey="strike" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip
                  formatter={(v) => `${Number(v).toFixed(1)}%`}
                  contentStyle={{
                    backgroundColor: dark ? '#0b101b' : '#fff',
                    borderColor: dark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="call_iv_pct" name="Call IV (%)" stroke="#22c55e" strokeWidth={2} dot={{ r: 2 }} connectNulls />
                <Line type="monotone" dataKey="put_iv_pct" name="Put IV (%)" stroke="#f43f5e" strokeWidth={2} dot={{ r: 2 }} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {data.chain_rows.length > 0 && (
        <div className={`overflow-x-auto rounded-xl border p-4 ${t.panel}`}>
          <div className={`mb-2.5 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
            CADEIA CALLS × PUTS ({data.selected_expiration}) — SPOT:{' '}
            {data.underlying_price != null ? formatNative(data.underlying_price, data.currency) : '—'}
          </div>
          <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
            <thead>
              <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                <th className="py-1.5 text-right text-emerald-400">C-OI</th>
                <th className="py-1.5 text-right text-emerald-400">C-IV%</th>
                <th className="py-1.5 text-right text-emerald-400">C-BID/ASK</th>
                <th className="py-1.5 text-center text-amber-400">STRIKE</th>
                <th className="py-1.5 text-left text-rose-400">P-BID/ASK</th>
                <th className="py-1.5 text-left text-rose-400">P-IV%</th>
                <th className="py-1.5 text-left text-rose-400">P-OI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/30">
              {data.chain_rows.map((row) => {
                const isAtm =
                  data.underlying_price != null &&
                  Math.abs(row.strike - data.underlying_price) / Math.max(data.underlying_price, 1) < 0.015;
                return (
                  <tr
                    key={row.strike}
                    className={`${t.rowHover} ${isAtm ? 'bg-amber-500/10 font-bold' : ''}`}
                  >
                    <td className="py-1.5 pr-2 text-right text-slate-400">{row.call_oi ?? '—'}</td>
                    <td className="py-1.5 pr-2 text-right text-emerald-400">
                      {row.call_iv_pct != null ? `${row.call_iv_pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {row.call_bid != null && row.call_ask != null
                        ? `${row.call_bid.toFixed(2)} / ${row.call_ask.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="py-1.5 text-center font-bold text-amber-400">{row.strike.toFixed(2)}</td>
                    <td className="py-1.5 pl-3 text-left">
                      {row.put_bid != null && row.put_ask != null
                        ? `${row.put_bid.toFixed(2)} / ${row.put_ask.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="py-1.5 pl-2 text-left text-rose-400">
                      {row.put_iv_pct != null ? `${row.put_iv_pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-1.5 pl-2 text-left text-slate-400">{row.put_oi ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
