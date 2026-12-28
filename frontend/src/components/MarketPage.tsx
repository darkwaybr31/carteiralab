import { useCallback, useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '../api/client';
import { useUsQuotes } from '../hooks/useUsQuotes';
import type { MarketOverview, MarketRow } from '../types';
import { formatCompact, formatDateBR, formatPct } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { Change, FollowButton, priceText } from './MarketBits';
import { TickerLink } from './TickerLink';

interface MarketPageProps {
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {note && <p className="mt-0.5 text-[11px] text-slate-500">{note}</p>}
      <div className="mt-3 text-xs">{children}</div>
    </section>
  );
}

function Rows({ rows, detail, empty }: { rows: MarketRow[]; detail: (row: MarketRow) => React.ReactNode; empty: string }) {
  if (rows.length === 0) return <p className="text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map((row) => (
        <li key={row.symbol} className="flex items-center gap-2 py-2">
          <div className="min-w-0 flex-1">
            <TickerLink ticker={row.ticker} />
            <div className="truncate text-[11px] text-slate-500">{row.name}</div>
          </div>
          <div className="shrink-0 text-right">
            <div className="tabular-nums text-slate-700">{priceText(row)}</div>
            <Change row={row} />
          </div>
          <div className="w-20 shrink-0 text-right text-[11px] text-slate-500 tabular-nums">{detail(row)}</div>
        </li>
      ))}
    </ul>
  );
}

/** The market of the day, starting with what the user already has. */
export function MarketPage({ portfolioVersion, onNotify }: MarketPageProps) {
  const [data, setData] = useState<MarketOverview | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    () =>
      api.getMarketOverview().then(
        (res) => {
          setData(res);
          setFailed(false);
        },
        () => setFailed(true)
      ),
    []
  );
  useEffect(() => void load(), [load, portfolioVersion]);
  useUsQuotes(data ? [...data.held, ...data.followed] : [], load);

  if (!data) {
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-3 text-xs text-slate-500">
        {failed ? 'Não foi possível carregar o mercado.' : 'Carregando o mercado...'}
        {failed && (
          <button type="button" onClick={load} className="rounded-xl bg-slate-900 px-3 py-2 font-semibold text-white cursor-pointer">
            Tentar de novo
          </button>
        )}
      </div>
    );
  }
  if (!data.price_date) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center text-xs text-slate-600">
        O catálogo do mercado ainda não foi baixado. O app faz isso ao iniciar e leva alguns segundos.
        <div className="mt-3">
          <a href={pageHref('settings')} className="font-semibold text-blue-700 underline-offset-2 hover:underline">
            Ver a situação em Configurações
          </a>
        </div>
      </div>
    );
  }

  const inSession = data.held.filter((r) => r.exchange === 'B3' && r.price_date === data.price_date && r.change_pct != null);
  const effect = inSession.reduce((sum, r) => sum + ((r.weight_pct ?? 0) * (r.change_pct ?? 0)) / 100, 0);
  const up = data.up + data.down > 0 ? Math.round((data.up / (data.up + data.down)) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-xs text-slate-600 shadow-xs">
        <p>
          Pregão da B3 de <strong className="text-slate-900">{formatDateBR(data.price_date)}</strong>:{' '}
          <strong className="text-emerald-700">{data.up} ações subiram</strong> e{' '}
          <strong className="text-rose-700">{data.down} caíram</strong> ({up}% em alta, entre as mais líquidas).
        </p>
        <a href={pageHref('explore')} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800">
          Explorar todos os ativos
          <ArrowRight className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Sua carteira no mercado"
          note={
            inSession.length > 0
              ? `Efeito estimado do pregão na carteira: ${formatPct(effect, true)}, só com os ativos da B3 que negociaram.`
              : undefined
          }
        >
          <Rows
            rows={data.held}
            empty="Nenhum ativo da carteira está no catálogo."
            detail={(r) => <span title="Peso na carteira">{formatPct(r.weight_pct ?? 0)}</span>}
          />
        </Card>
        <Card title="Acompanhando" note="Ativos que você marcou com a estrela, no app ou na lista do Terminal.">
          <Rows
            rows={data.followed}
            empty="Você ainda não acompanha nenhum ativo. Use a estrela em Explorar ou na página do ativo."
            detail={(r) => <FollowButton row={r} onChanged={load} onNotify={onNotify} />}
          />
        </Card>
      </div>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {(
          [
            ['Maiores altas', data.gainers],
            ['Maiores baixas', data.losers],
            ['Mais negociadas', data.most_traded],
          ] as const
        ).map(([title, rows]) => (
          <Card key={title} title={title}>
            <Rows
              rows={rows}
              empty="Sem dados neste pregão."
              detail={(r) =>
                r.weight_pct != null ? (
                  <span className="font-semibold text-blue-700">Na carteira</span>
                ) : (
                  <span title="Média negociada por dia">{formatCompact(r.liquidity ?? 0)}/dia</span>
                )
              }
            />
          </Card>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">
        Altas e baixas consideram ações com mais de R$ 1 milhão negociados por dia e deixam de fora as que ficaram ex-provento no
        pregão. Preços do arquivo oficial da B3, publicado à noite; nos EUA, do Yahoo.
      </p>
    </div>
  );
}
