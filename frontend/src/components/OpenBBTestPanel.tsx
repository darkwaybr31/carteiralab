import { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  FlaskConical,
  Play,
  Plug,
  RefreshCw,
  Terminal,
  WifiOff,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useOpenBB } from '../hooks/useOpenBB';
import type { OpenBBProvider } from '../types';
import {
  formatDateBR,
  formatDecimal,
  formatNative,
  formatPct,
  safeExternalHref,
} from '../utils/format';

const SAMPLE_SYMBOLS = ['ITUB4.SA', 'WEGE3.SA', 'PETR4.SA', 'HGLG11.SA', 'AAPL', 'VOO', 'BTC-USD'];

export function OpenBBTestPanel() {
  const [symbol, setSymbol] = useState('AAPL');
  const [provider, setProvider] = useState<OpenBBProvider>('nasdaq');
  const [days, setDays] = useState<number>(90);
  const [customApiUrl, setCustomApiUrl] = useState('http://127.0.0.1:6900');
  const [showRaw, setShowRaw] = useState(false);

  const {
    status,
    quote,
    fundamentals,
    history,
    news,
    loading,
    error,
    lastLatencyMs,
    checkStatus,
    runFullScan,
  } = useOpenBB({ defaultProvider: provider, apiUrl: customApiUrl });

  const handleRun = async (e?: React.FormEvent, overrideSym?: string) => {
    e?.preventDefault();
    const target = overrideSym ?? symbol;
    if (overrideSym) setSymbol(overrideSym);
    await runFullScan(target, provider, days, customApiUrl);
  };

  const currency = quote?.currency || 'BRL';

  return (
    <div className="space-y-5">
      {/* Status Banner */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  OpenBB v5 Lab — Teste do Hook <code className="text-xs font-bold text-blue-600">useOpenBB()</code>
                </h2>
                {status && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      status.connected
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {status.connected ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <WifiOff className="h-3 w-3" />
                    )}
                    {status.mode === 'sdk'
                      ? `OpenBB ${(status.api_version ?? 'v5').toUpperCase()} SDK (${status.sdk_version})`
                      : status.mode === 'rest_api'
                        ? `OpenBB Platform ${(status.api_version ?? 'v5').toUpperCase()} API`
                        : 'Modo Fallback (OpenBB v5 offline)'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {status?.message ?? 'Verificando conexão com o OpenBB...'}
              </p>
            </div>
          </div>

          <button
            onClick={() => checkStatus(customApiUrl)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reverificar Conexão
          </button>
        </div>

        {/* Active OpenBB v5 providers detected */}
        {status?.connected && status.available_providers && status.available_providers.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
            <span className="text-[11px] font-semibold text-slate-500">
              Namespaces v5 detectados ({status.available_providers.length}):
            </span>
            {status.available_providers.map((p) => (
              <span
                key={p}
                className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700"
              >
                obb.{p}
              </span>
            ))}
          </div>
        )}

        {/* Quick setup instructions when in fallback mode */}
        {status && !status.connected && (
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 text-xs text-blue-950">
            <div className="flex items-center gap-1.5 font-semibold text-blue-800">
              <Terminal className="h-3.5 w-3.5" />
              Como ativar o OpenBB Platform v5 real (Python 3.11.5+, sem chaves nos provedores padrão):
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-blue-200/70 bg-white p-2.5">
                <div className="text-[11px] font-bold text-slate-800">
                  Opção 1 — OpenBB v5 Platform REST API (.venv-openbb)
                </div>
                <code className="mt-1 block text-[11px] text-slate-600">
                  .\.venv-openbb\Scripts\openbb-api.exe --port 6900
                </code>
                <div className="mt-1 text-[10px] text-slate-500">
                  Novo ambiente: <code>pip install openbb ; openbb-build ; openbb-api --port 6900</code>
                </div>
              </div>
              <div className="rounded-lg border border-blue-200/70 bg-white p-2.5">
                <div className="text-[11px] font-bold text-slate-800">
                  Opção 2 — OpenBB v5 Modular SDK (openbb-core 2.x)
                </div>
                <code className="mt-1 block text-[11px] text-slate-600">
                  pip install openbb-core openbb-nasdaq openbb-cboe openbb-sec openbb-federal-reserve openbb-news
                </code>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Controls Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <form onSubmit={handleRun} className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-3">
            <label htmlFor="open-b-b-test-panel-1" className="block text-[11px] font-semibold text-slate-600">
              Ticker / Símbolo
            </label>
            <input id="open-b-b-test-panel-1"
              type="text"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="Ex: WEGE3.SA, AAPL, BTC-USD"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold uppercase focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="open-b-b-test-panel-2" className="block text-[11px] font-semibold text-slate-600">Provider OpenBB v5</label>
            <select id="open-b-b-test-panel-2"
              value={provider}
              onChange={(e) => setProvider(e.target.value as OpenBBProvider)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="nasdaq">nasdaq (Keyless v5)</option>
              <option value="cboe">cboe (Keyless v5)</option>
              <option value="sec">sec (SEC EDGAR v5)</option>
              <option value="tmx">tmx (TSX Canadá v5)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="open-b-b-test-panel-3" className="block text-[11px] font-semibold text-slate-600">Histórico</label>
            <select id="open-b-b-test-panel-3"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
            >
              <option value={30}>30 dias</option>
              <option value={90}>90 dias</option>
              <option value={180}>180 dias</option>
              <option value={365}>1 ano</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="open-b-b-test-panel-4" className="block text-[11px] font-semibold text-slate-600">
              URL OpenBB API (opcional)
            </label>
            <div className="relative mt-1">
              <Plug className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input id="open-b-b-test-panel-4"
                type="text"
                value={customApiUrl}
                onChange={(e) => setCustomApiUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-8 text-xs focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {loading ? 'Testando...' : 'Testar Hook'}
            </button>
          </div>
        </form>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500">Testes rápidos:</span>
            {SAMPLE_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => handleRun(undefined, sym)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                  symbol.toUpperCase() === sym
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
          {lastLatencyMs !== null && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              Latência total (4 endpoints): <strong>{lastLatencyMs} ms</strong>
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Results Area */}
      {(quote || fundamentals) && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Quote Card */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Cotação ({quote?.mode})
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {quote?.provider}
                </span>
              </div>
              <div className="mt-2 text-lg font-bold text-slate-900">{quote?.symbol}</div>
              <div className="text-xs text-slate-500">{quote?.name ?? '—'}</div>

              <div className="mt-4 flex items-baseline gap-2.5">
                <span className="text-3xl font-bold text-slate-900 tabular-nums">
                  {quote?.price != null ? formatNative(quote.price, currency) : '—'}
                </span>
                {quote?.change_pct != null && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${
                      quote.change_pct >= 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {formatPct(quote.change_pct, true)}
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-slate-500 tabular-nums">
                <div className="rounded-lg bg-slate-50 p-2">
                  <div>Máx. 52s</div>
                  <div className="font-bold text-slate-800">
                    {quote?.year_high != null ? formatNative(quote.year_high, currency) : '—'}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <div>Mín. 52s</div>
                  <div className="font-bold text-slate-800">
                    {quote?.year_low != null ? formatNative(quote.year_low, currency) : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Fundamentals Grid */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-8">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Fundamentos Retornados pelo OpenBB
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {fundamentals?.provider}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'P/L', val: fundamentals?.pe_ratio != null ? `${formatDecimal(fundamentals.pe_ratio, 2)}x` : '—' },
                  { label: 'P/VP', val: fundamentals?.pb_ratio != null ? `${formatDecimal(fundamentals.pb_ratio, 2)}x` : '—' },
                  { label: 'EV/EBITDA', val: fundamentals?.ev_ebitda != null ? `${formatDecimal(fundamentals.ev_ebitda, 2)}x` : '—' },
                  {
                    label: 'Dividend Yield',
                    val: fundamentals?.dividend_yield_pct != null ? formatPct(fundamentals.dividend_yield_pct) : '—',
                  },
                  { label: 'ROE', val: fundamentals?.roe_pct != null ? formatPct(fundamentals.roe_pct) : '—' },
                  { label: 'ROIC', val: fundamentals?.roic_pct != null ? formatPct(fundamentals.roic_pct) : '—' },
                  {
                    label: 'LPA (EPS)',
                    val: fundamentals?.eps != null ? formatNative(fundamentals.eps, currency) : '—',
                  },
                  {
                    label: 'VPA (Book/Sh)',
                    val:
                      fundamentals?.book_value_per_share != null
                        ? formatNative(fundamentals.book_value_per_share, currency)
                        : '—',
                  },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">{m.label}</div>
                    <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">{m.val}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Historical Chart + Company News */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7">
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Série Histórica ({history?.points.length ?? 0} pregões)
              </h3>
              {history && history.points.length > 1 ? (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={history.points} margin={{ top: 6, right: 12, left: -8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="obbHistGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(d) => formatDateBR(String(d)).slice(0, 5)}
                        minTickGap={24}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        labelFormatter={(l) => formatDateBR(String(l))}
                        formatter={(v) => formatNative(Number(v), currency)}
                        contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                      />
                      <Area
                        type="monotone"
                        dataKey="close"
                        name="Fechamento"
                        stroke="#2563eb"
                        strokeWidth={2}
                        fill="url(#obbHistGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="flex h-56 items-center justify-center text-xs text-slate-400">
                  Sem dados históricos retornados para este símbolo no modo atual.
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-5">
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Notícias do Ativo ({news?.items.length ?? 0})
              </h3>
              {news && news.items.length > 0 ? (
                <div className="space-y-2.5">
                  {news.items.map((item, idx) => (
                    <a
                      key={idx}
                      href={safeExternalHref(item.url) ?? '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-xl border border-slate-100 bg-slate-50/70 p-3 transition hover:border-slate-300"
                    >
                      <div className="flex items-start justify-between gap-2 text-xs font-semibold text-slate-900">
                        <span>{item.title}</span>
                        <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">{item.source}</div>
                    </a>
                  ))}
                </div>
              ) : (
                <div className="flex h-56 items-center justify-center text-xs text-slate-400">
                  Nenhuma notícia retornada para este símbolo no modo atual.
                </div>
              )}
            </div>
          </div>

          {/* Raw JSON Inspector */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <button
              type="button"
              onClick={() => setShowRaw((v) => !v)}
              className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              <Code2 className="h-4 w-4 text-blue-600" />
              {showRaw ? 'Ocultar JSON bruto do hook useOpenBB' : 'Inspecionar JSON bruto retornado pelo hook useOpenBB'}
            </button>
            {showRaw && (
              <pre className="mt-3 max-h-80 overflow-auto rounded-xl bg-slate-950 p-4 text-[11px] text-emerald-300">
                {JSON.stringify({ status, quote, fundamentals, history_points: history?.points.length ?? 0, news }, null, 2)}
              </pre>
            )}
          </div>
        </>
      )}
    </div>
  );
}
