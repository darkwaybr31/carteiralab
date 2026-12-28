import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { HoldingPosition, StudyChecklistItem } from '../types';
import { formatDecimal, formatNative, toneOf } from '../utils/format';
import { assetHref } from '../utils/navigation';
import { Choice } from './Ui';

type Show = 'carteira' | 'estudo';

/** Beyond this the bar is full. */
const FULL = 50;

/** Every thesis side by side; each one is written on the page of its asset. */
export function ThesesPage({ holdings, portfolioVersion }: { holdings: HoldingPosition[]; portfolioVersion: number }) {
  const [items, setItems] = useState<StudyChecklistItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState<Show>('carteira');

  useEffect(() => {
    let cancelled = false;
    api.getChecklists().then(
      (rows) => !cancelled && setItems(rows),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const held = useMemo(() => new Set(holdings.filter((h) => h.quantity > 0).map((h) => h.asset_id)), [holdings]);
  if (failed) return <p role="alert" className="text-body text-loss">Não foi possível carregar as teses.</p>;
  if (!items) return <p className="py-12 text-body text-muted">Carregando...</p>;

  const rows = items
    .filter((i) => i.asset_class !== 'renda_fixa' && held.has(i.asset_id) === (show === 'carteira'))
    .sort((a, b) => (b.margin_of_safety_pct ?? -Infinity) - (a.margin_of_safety_pct ?? -Infinity) || a.ticker.localeCompare(b.ticker));
  const priced = rows.filter((r) => r.margin_of_safety_pct !== null);
  const below = priced.filter((r) => (r.margin_of_safety_pct ?? 0) >= 0).length;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 rounded-block bg-hero p-5 lg:p-6">
        <div>
          <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">
            {priced.length} de {rows.length}
          </p>
          <p className="text-body text-ink">
            {show === 'carteira' ? 'ativos da carteira' : 'ativos em estudo'} com preço-teto
            {priced.length > 0 && `; ${below} ${below === 1 ? 'está' : 'estão'} abaixo do teto`}
          </p>
        </div>
        <Choice
          label="Quais ativos"
          value={show}
          onChange={setShow}
          options={[
            ['carteira', 'Na carteira'],
            ['estudo', 'Em estudo'],
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <p className="text-body text-muted">
          {show === 'carteira' ? 'Nenhum ativo na carteira.' : 'Nenhum ativo em estudo. São os que você cadastrou, mas não tem posição.'}
        </p>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th scope="col">Ativo</th>
              <th scope="col" className="num max-sm:hidden">Preço</th>
              <th scope="col" className="num">Seu preço-teto</th>
              <th scope="col" className="max-md:hidden">Margem até o teto</th>
              <th scope="col">Avaliação</th>
              <th scope="col" className="max-lg:hidden">Tese</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.asset_id}>
                <td>
                  <a href={assetHref(r.ticker, 'tese')} className="font-medium text-ink underline-offset-2 hover:underline">
                    {r.ticker}
                  </a>
                  <p className="text-note text-muted">{r.name}</p>
                </td>
                <td className="num max-sm:hidden">{formatNative(r.current_price_native, r.currency)}</td>
                <td className="num">
                  {r.fair_price !== null ? (
                    formatNative(r.fair_price, r.currency)
                  ) : (
                    <a href={assetHref(r.ticker, r.asset_class === 'cripto' ? 'tese' : 'preco')} className="link">
                      Definir
                    </a>
                  )}
                  {r.margin_of_safety_pct !== null && <span className={`block text-note md:hidden ${toneOf(r.margin_of_safety_pct)}`}>{margin(r.margin_of_safety_pct)}</span>}
                </td>
                <td className="w-56 max-md:hidden">{r.margin_of_safety_pct !== null && <Margin value={r.margin_of_safety_pct} />}</td>
                <td className="whitespace-nowrap">
                  {r.reviewed ? (
                    <>
                      <span aria-hidden="true" className="inline-flex gap-0.5 align-middle">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <span key={n} className={`h-2.5 w-2.5 rounded-[50%] ${n <= r.checklist_score ? 'bg-accent' : 'bg-line'}`} />
                        ))}
                      </span>
                      <span className="ml-2 text-note text-muted tabular-nums">{r.checklist_score} de 5</span>
                    </>
                  ) : (
                    <span className="text-note text-muted">não avaliado</span>
                  )}
                </td>
                <td className="max-w-md max-lg:hidden">
                  {r.thesis_notes ? <p className="line-clamp-2 text-ink">{r.thesis_notes}</p> : <span className="text-muted">não escrita</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const margin = (value: number) => `${formatDecimal(Math.abs(value), 1)}% ${value >= 0 ? 'abaixo do teto' : 'acima do teto'}`;

/** To the right there is room until the ceiling; to the left it has already passed. */
function Margin({ value }: { value: number }) {
  const width = (Math.min(FULL, Math.abs(value)) / FULL) * 50;
  return (
    <>
      <div aria-hidden="true" className="relative mt-1 h-2.5 bg-line">
        <span className="absolute inset-y-0" style={{ left: `${value < 0 ? 50 - width : 50}%`, width: `${width}%`, backgroundColor: value < 0 ? 'var(--map-down)' : 'var(--map-up)' }} />
        <span className="absolute -inset-y-0.5 left-1/2 w-0.5 -translate-x-1/2 bg-ink" />
      </div>
      <p className={`mt-1 text-note tabular-nums ${toneOf(value)}`}>{margin(value)}</p>
    </>
  );
}
