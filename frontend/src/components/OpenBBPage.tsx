import { useState } from 'react';
import { useOpenBB } from '../hooks/useOpenBB';
import type { OpenBBProvider } from '../types';
import { formatDecimal, formatNative, formatPct, safeExternalHref } from '../utils/format';
import { Sparkline } from './Sparkline';
import { Section } from './Ui';

const SAMPLES = ['ITUB4.SA', 'HGLG11.SA', 'AAPL', 'VOO', 'BTC-USD'];

/** Shows whether OpenBB answers, and what comes from it. */
export function OpenBBPage() {
  const [symbol, setSymbol] = useState('AAPL');
  const [provider, setProvider] = useState<OpenBBProvider>('nasdaq');
  const [days, setDays] = useState(90);
  const [url, setUrl] = useState('http://127.0.0.1:6900');
  const { status, quote, fundamentals, history, news, loading, error, lastLatencyMs, checkStatus, runFullScan } = useOpenBB({ defaultProvider: provider, apiUrl: url });
  const run = (code: string) => {
    setSymbol(code);
    void runFullScan(code, provider, days, url);
  };

  const currency = quote?.currency || 'BRL';
  const closes = history?.points.map((p) => p.close) ?? [];
  const facts = (
    [
      ['P/L', fundamentals?.pe_ratio, ''],
      ['P/VP', fundamentals?.pb_ratio, ''],
      ['EV/EBITDA', fundamentals?.ev_ebitda, ''],
      ['Dividend yield', fundamentals?.dividend_yield_pct, '%'],
      ['ROE', fundamentals?.roe_pct, '%'],
      ['ROIC', fundamentals?.roic_pct, '%'],
    ] as Array<[string, number | null | undefined, string]>
  ).filter((f) => f[1] != null);

  return (
    <>
      <section aria-label="Conexão" className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 rounded-block bg-hero p-5 lg:p-6">
        <div className="max-w-prose text-body text-ink">
          <p className={`text-lead font-semibold ${status?.connected ? 'text-gain' : 'text-ink'}`}>{!status ? 'Verificando...' : status.connected ? 'OpenBB conectado' : 'OpenBB não está rodando'}</p>
          <p className="mt-1">{status?.connected ? status.message : 'O app funciona sem ele. Com ele, o Terminal ganha dados ao vivo de empresas e da economia dos EUA.'}</p>
          {status && !status.connected && (
            <p className="mt-2">
              Para ligar, rode na pasta do projeto: <code className="rounded-box bg-ground px-1.5 py-0.5 text-note">.\.venv-openbb\Scripts\openbb-api.exe --port 6900</code>
            </p>
          )}
          {status?.connected && !!status.available_providers?.length && <p className="mt-2 text-note text-muted">Áreas disponíveis: {status.available_providers.join(', ')}.</p>}
        </div>
        <button type="button" onClick={() => void checkStatus(url)} className="btn">
          Verificar de novo
        </button>
      </section>

      <Section title="Testar um ativo">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(symbol);
          }}
          className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[1fr_1fr_1fr_1.5fr_auto]"
        >
          <label>
            <span className="field-label">Símbolo</span>
            <input type="text" required value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} className="field" />
          </label>
          <label>
            <span className="field-label">Fonte</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value as OpenBBProvider)} className="field">
              <option value="nasdaq">Nasdaq</option>
              <option value="cboe">Cboe</option>
              <option value="sec">SEC</option>
              <option value="tmx">TMX, Canadá</option>
            </select>
          </label>
          <label>
            <span className="field-label">Histórico</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="field">
              <option value={30}>30 dias</option>
              <option value={90}>90 dias</option>
              <option value={365}>1 ano</option>
            </select>
          </label>
          <label>
            <span className="field-label">Endereço do OpenBB</span>
            <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} className="field" />
          </label>
          <button type="submit" disabled={loading} className="btn btn-primary">
            {loading ? 'Testando...' : 'Testar'}
          </button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          {SAMPLES.map((s) => (
            <button key={s} type="button" onClick={() => run(s)} className="btn">
              {s}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-body text-loss">
            {error}
          </p>
        )}
      </Section>

      {(quote || fundamentals) && (
        <Section title={`Resposta para ${quote?.symbol ?? symbol}`} note={lastLatencyMs !== null ? `Quatro consultas em ${(lastLatencyMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s.` : undefined}>
          <ul className="text-body">
            <li className="flex flex-wrap items-baseline justify-between gap-3 border-t border-line py-2.5">
              <span className="text-ink">
                Preço <span className="text-note text-muted">{quote?.provider}</span>
              </span>
              <span className="text-lead font-semibold text-ink tabular-nums">
                {quote?.price != null ? formatNative(quote.price, currency) : 'não respondeu'}
                {quote?.change_pct != null && <span className="ml-2 text-body font-normal text-muted">{formatPct(quote.change_pct, true)}</span>}
              </span>
            </li>
            <li className="flex flex-wrap items-baseline justify-between gap-3 border-t border-line py-2.5">
              <span className="text-ink">
                Histórico <span className="text-note text-muted">{history?.provider}</span>
              </span>
              <span className="flex items-center gap-3 text-muted tabular-nums">
                {closes.length > 1 && <Sparkline values={closes} />}
                {closes.length} pregões
              </span>
            </li>
            <li className="flex flex-wrap items-baseline justify-between gap-3 border-t border-line py-2.5">
              <span className="text-ink">
                Indicadores <span className="text-note text-muted">{fundamentals?.provider}</span>
              </span>
              <span className="text-right text-ink tabular-nums">
                {facts.length === 0 ? <span className="text-muted">nenhum</span> : facts.map(([label, value, unit]) => `${label} ${formatDecimal(value as number)}${unit}`).join(' · ')}
              </span>
            </li>
            <li className="border-t border-line py-2.5">
              <p className="text-ink">Notícias</p>
              {!news?.items.length ? (
                <p className="text-muted">nenhuma</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {news.items.slice(0, 5).map((n) => (
                    <li key={`${n.title}-${n.url}`}>
                      <a href={safeExternalHref(n.url)} target="_blank" rel="noopener noreferrer" className="link">
                        {n.title}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          </ul>
          <details className="mt-3 text-body">
            <summary className="link cursor-pointer">Ver a resposta completa</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-box bg-panel p-4 text-note text-ink">{JSON.stringify({ status, quote, fundamentals, news }, null, 2)}</pre>
          </details>
        </Section>
      )}
    </>
  );
}
