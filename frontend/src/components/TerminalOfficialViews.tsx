import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api/client';
import type { Announcements, EarningsAnalysis } from '../types';
import { formatDateBR, formatDecimal, formatPct, safeExternalHref } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { CATEGORY_LABELS } from './AnnouncementsPage';

const theme = (dark: boolean) => ({
  panel: dark ? 'border-[#1a2335] bg-[#0b101b]' : 'border-slate-200 bg-white',
  subtle: dark ? 'bg-[#101726]' : 'bg-slate-50',
  border: dark ? 'border-[#1a2335]' : 'border-slate-200',
  link: 'inline-block rounded bg-amber-500 px-3 py-1.5 font-mono text-[11px] font-bold text-slate-950 hover:bg-amber-400',
});

const quarterName = (day: string) => `${Math.ceil(Number(day.slice(5, 7)) / 3)}T${day.slice(2, 4)}`;

const amount = (value: number | null) => (value == null ? '—' : formatDecimal(value, Math.abs(value) < 1 ? 3 : 2));

function Growth({ value }: { value: number | null }) {
  if (value == null) return <>—</>;
  return (
    <span className={`font-bold ${value >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
      {value >= 0 ? '▲' : '▼'} {formatPct(value, true)}
    </span>
  );
}

/** ERN of B3 companies: what each quarter brought, from the reports filed at CVM. */
export function TerminalOfficialResults({ data, dark }: { data: EarningsAnalysis; dark: boolean }) {
  const t = theme(dark);
  const rows = data.official_quarters;
  return (
    <div className={`rounded-xl border p-4 ${t.panel}`}>
      <div className={`mb-3 border-b pb-2 font-mono text-xs font-bold tracking-wider text-amber-500 ${t.border}`}>
        ERN // RESULTADOS TRIMESTRAIS (CVM) — {data.symbol}
      </div>
      {rows.length === 0 ? (
        <div className="py-8 text-center font-mono text-xs text-slate-400">
          <p>{data.note}</p>
          {data.needs_cvm_sync && (
            <>
              <p className="mt-1">Abra Explorar ativos e clique em “Atualizar balanços (CVM)”.</p>
              <a href={pageHref('explore')} className={`mt-3 ${t.link}`}>
                EXPLORAR ATIVOS
              </a>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mb-1 font-mono text-[11px] text-slate-400">Lucro líquido por trimestre, em R$ bilhões</div>
          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={dark ? '#141e30' : '#f1f5f9'} />
                <XAxis dataKey="reference_date" tickFormatter={quarterName} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <YAxis width={50} tickFormatter={(v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <ReferenceLine y={0} stroke={dark ? '#334155' : '#cbd5e1'} />
                <Tooltip
                  cursor={{ fill: dark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.05)' }}
                  labelFormatter={(day) => quarterName(String(day))}
                  formatter={(v) => [`${amount(Number(v))} bi`, 'Lucro líquido']}
                  contentStyle={{
                    backgroundColor: dark ? '#0b101b' : '#ffffff',
                    borderColor: dark ? '#1e293b' : '#e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: dark ? '#e2e8f0' : '#0f172a',
                  }}
                />
                <Bar dataKey="net_income" fill={dark ? '#38bdf8' : '#0284c7'} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs whitespace-nowrap tabular-nums">
              <thead>
                <tr className={`border-b text-[10px] text-slate-500 ${t.border}`}>
                  <th className="py-2 text-left">TRIMESTRE</th>
                  <th className="px-2 py-2 text-right">RECEITA (R$ BI)</th>
                  <th className="px-2 py-2 text-right">EM 1 ANO</th>
                  <th className="px-2 py-2 text-right">LUCRO (R$ BI)</th>
                  <th className="px-2 py-2 text-right">EM 1 ANO</th>
                  <th className="py-2 pl-2 text-right">MARGEM</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((q) => (
                  <tr key={q.reference_date} className={`border-b last:border-0 ${t.border}`}>
                    <td className="py-2 font-bold text-amber-500">{quarterName(q.reference_date)}</td>
                    <td className="px-2 py-2 text-right">{amount(q.revenue)}</td>
                    <td className="px-2 py-2 text-right"><Growth value={q.revenue_growth_pct} /></td>
                    <td className="px-2 py-2 text-right font-bold">{amount(q.net_income)}</td>
                    <td className="px-2 py-2 text-right"><Growth value={q.net_income_growth_pct} /></td>
                    <td className="py-2 pl-2 text-right">{q.net_margin_pct != null ? formatPct(q.net_margin_pct) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 font-mono text-[10px] text-slate-400">
            Fonte: balanços entregues à CVM. O 4º trimestre é o ano completo menos os nove primeiros meses. Estimativas de analistas não
            têm fonte gratuita para a B3.
          </p>
        </>
      )}
    </div>
  );
}

/** CN of B3 companies: the documents they filed at CVM. */
export function TerminalOfficialDocuments({ symbol, dark }: { symbol: string; dark: boolean }) {
  const t = theme(dark);
  const ticker = symbol.replace(/\.SA$/, '');
  const [answer, setAnswer] = useState<{ ticker: string; data: Announcements | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getAnnouncements({ ticker, limit: 8 }).then(
      (data) => !cancelled && setAnswer({ ticker, data }),
      () => !cancelled && setAnswer({ ticker, data: null })
    );
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  const current = answer?.ticker === ticker ? answer : null;
  const items = current?.data?.items ?? [];
  return (
    <section className="mb-4">
      <h3 className="mb-2 font-mono text-[11px] font-bold text-slate-400">COMUNICADOS OFICIAIS (CVM)</h3>
      {items.length > 0 ? (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.id} className={`rounded-lg px-3 py-2 text-xs ${t.subtle}`}>
              <span className="mr-2 font-mono text-[10px] text-slate-400">
                {formatDateBR(item.delivered_on)} · {CATEGORY_LABELS[item.category]}
              </span>
              <a
                href={safeExternalHref(item.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline-offset-2 hover:underline"
              >
                {item.subject}
                <ExternalLink className="ml-1 inline h-3 w-3 text-amber-500" aria-hidden="true" />
                <span className="sr-only"> (abre o documento na CVM)</span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className={`rounded-lg p-3 font-mono text-xs text-slate-400 ${t.subtle}`}>
          {!current && 'Carregando…'}
          {current && !current.data && 'Não foi possível ler os comunicados agora.'}
          {current?.data && current.data.latest_on !== null && `Nenhum comunicado de ${ticker} entre as empresas que o app acompanha na CVM.`}
          {current?.data && current.data.latest_on === null && (
            <>
              <p className="mb-2">Os comunicados ainda não foram baixados. Abra a tela Comunicados e clique em “Buscar novos”.</p>
              <a href={pageHref('announcements')} className={t.link}>
                ABRIR COMUNICADOS
              </a>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Says why a function has nothing to show for this asset. */
export function TerminalUnavailable({ fn, symbol, reason, dark }: { fn: string; symbol: string; reason: string; dark: boolean }) {
  return (
    <div className={`rounded-xl border p-8 text-center font-mono text-xs ${theme(dark).panel}`}>
      <div className="font-bold text-amber-500">
        {fn} NÃO SE APLICA A {symbol}
      </div>
      <p className="mx-auto mt-2 max-w-lg leading-relaxed text-slate-400">{reason}</p>
    </div>
  );
}
