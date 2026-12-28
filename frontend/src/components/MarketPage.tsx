import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useUsQuotes } from '../hooks/useUsQuotes';
import type { MarketOverview, MarketRow } from '../types';
import { formatDateBR, formatPct, formatPublicBRL, toneOf } from '../utils/format';
import { pageHref } from '../utils/navigation';
import { tint } from '../utils/tint';
import { Change, FollowButton, priceText } from './MarketBits';
import { TickerLink } from './TickerLink';
import { Choice, Section } from './Ui';

interface MarketPageProps {
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

type Movers = 'altas' | 'baixas' | 'negociadas';

/** The market of the day, starting with what the user already has. */
export function MarketPage({ portfolioVersion, onNotify }: MarketPageProps) {
  const [data, setData] = useState<MarketOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [movers, setMovers] = useState<Movers>('altas');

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

  if (!data)
    return (
      <p className="py-12 text-body text-muted">
        {failed ? 'Não foi possível carregar o mercado. ' : 'Carregando o mercado...'}
        {failed && (
          <button type="button" onClick={() => void load()} className="link cursor-pointer">
            Tentar de novo
          </button>
        )}
      </p>
    );
  if (!data.price_date)
    return (
      <p className="rounded-block bg-panel p-5 text-body text-ink">
        O catálogo do mercado ainda não foi baixado. O app faz isso ao iniciar e leva alguns segundos.{' '}
        <a href={pageHref('settings')} className="link">
          Ver a situação em Configurações
        </a>
      </p>
    );

  const inSession = data.held.filter((r) => r.exchange === 'B3' && r.price_date === data.price_date && r.change_pct != null);
  const effect = inSession.reduce((sum, r) => sum + ((r.weight_pct ?? 0) * (r.change_pct ?? 0)) / 100, 0);
  const moved = data.up + data.down;
  const share = moved > 0 ? (data.up / moved) * 100 : 50;
  const lists: Record<Movers, MarketRow[]> = { altas: data.gainers, baixas: data.losers, negociadas: data.most_traded };

  return (
    <>
      <section aria-label="Pregão" className="grid items-end gap-x-10 gap-y-5 rounded-block bg-hero p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:p-6">
        <div>
          <p className="text-body text-muted">Pregão da B3 de {formatDateBR(data.price_date)}</p>
          <p className="mt-1 flex justify-between gap-3 text-lead font-semibold tabular-nums">
            <span className="text-gain">▲ {data.up} subiram</span>
            <span className="text-loss">{data.down} caíram ▼</span>
          </p>
          <div aria-hidden="true" className="mt-2 flex h-4 gap-0.5">
            <span className="grow bg-(--map-up)" style={{ width: `${share}%` }} />
            <span className="flex-1 bg-(--map-down)" />
          </div>
          <p className="mt-1 text-note text-muted">ações com mais de R$ 1 milhão negociados por dia</p>
        </div>
        {inSession.length > 0 ? (
          <div>
            <p className="text-body text-muted">Efeito na sua carteira</p>
            <p className={`text-figure font-semibold tracking-tight tabular-nums ${toneOf(effect)}`}>{formatPct(effect, true)}</p>
            <p className="text-note text-muted">estimado, só com os ativos da B3 que negociaram</p>
          </div>
        ) : (
          <span />
        )}
        <a href={pageHref('explore')} className="btn btn-primary">
          Explorar todos os ativos
        </a>
      </section>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-2">
        <Section title="Seus ativos">
          <Rows rows={data.held} empty="Nenhum ativo da carteira está no catálogo." detail={(r) => <span className="text-note text-muted tabular-nums">{formatPct(r.weight_pct ?? 0)} da carteira</span>} />
        </Section>
        <div className="space-y-(--gap)">
          <Section
            title="Movimento do dia"
            action={
              <Choice
                label="Lista"
                value={movers}
                onChange={setMovers}
                options={[
                  ['altas', 'Altas'],
                  ['baixas', 'Baixas'],
                  ['negociadas', 'Mais negociadas'],
                ]}
              />
            }
          >
            <Rows
              rows={lists[movers]}
              empty="Sem dados neste pregão."
              detail={(r) => <span className="text-note text-muted tabular-nums">{r.weight_pct != null ? 'na sua carteira' : `${formatPublicBRL(r.liquidity ?? 0)} por dia`}</span>}
            />
          </Section>
          <Section title="Você acompanha">
            <Rows rows={data.followed} empty="Nenhum ainda. Use a estrela em Explorar ou na página do ativo." detail={(r) => <FollowButton row={r} onChanged={load} onNotify={onNotify} />} />
          </Section>
        </div>
      </div>
      <p className="max-w-prose text-note text-muted">
        As listas deixam de fora as ações que ficaram ex-provento no pregão. Preços do arquivo oficial da B3, publicado à noite; nos EUA, do Yahoo.
      </p>
    </>
  );
}

function Rows({ rows, detail, empty }: { rows: MarketRow[]; detail: (row: MarketRow) => React.ReactNode; empty: string }) {
  if (rows.length === 0) return <p className="text-body text-muted">{empty}</p>;
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.symbol} className="grid grid-cols-[minmax(0,1fr)_auto_5.5rem] items-center gap-4 border-t border-line py-2 text-body">
          <div className="min-w-0">
            <TickerLink ticker={row.ticker} className="font-medium text-ink" />
            <p className="truncate text-note text-muted">{row.name}</p>
          </div>
          <div className="text-right">
            <p className="text-ink tabular-nums">{priceText(row)}</p>
            {detail(row)}
          </div>
          <span className="rounded-box px-2 py-1 text-center text-ink" style={{ backgroundColor: tint(row.change_pct, 4) }}>
            <Change row={row} plain />
          </span>
        </li>
      ))}
    </ul>
  );
}
