import { useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../api/client';
import type { MarketRow } from '../types';
import { formatNative, formatPct } from '../utils/format';

/** Change of the last session. The arrow repeats the colour for who cannot tell red from green. */
export function Change({ row }: { row: Pick<MarketRow, 'change_pct' | 'ex_rights'> }) {
  if (row.change_pct == null) return <span className="text-slate-500">—</span>;
  const tone = row.change_pct > 0 ? 'text-emerald-700' : row.change_pct < 0 ? 'text-rose-700' : 'text-slate-600';
  return (
    <span className={`font-semibold tabular-nums whitespace-nowrap ${tone}`}>
      {row.change_pct > 0 ? '▲ ' : row.change_pct < 0 ? '▼ ' : ''}
      {formatPct(row.change_pct, true)}
      {row.ex_rights && (
        <abbr title="Ex-provento: parte da variação é o provento que saiu do preço neste dia" className="ml-1 text-[10px] font-medium text-slate-500 no-underline">
          ex
        </abbr>
      )}
    </span>
  );
}

export const priceText = (row: MarketRow) => (row.price == null ? '—' : formatNative(row.price, row.currency));

/** How the asset relates to the user: in the portfolio, followed or neither. */
export function RelationBadge({ row }: { row: Pick<MarketRow, 'weight_pct'> }) {
  if (row.weight_pct == null) return null;
  return (
    <span className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-blue-800">
      Na carteira · {formatPct(row.weight_pct)}
    </span>
  );
}

interface FollowButtonProps {
  row: MarketRow;
  onChanged: (row: MarketRow) => void;
  onNotify: (msg: string) => void;
  withLabel?: boolean;
}

export function FollowButton({ row, onChanged, onNotify, withLabel = false }: FollowButtonProps) {
  const [busy, setBusy] = useState(false);
  const label = row.followed ? 'Deixar de acompanhar' : 'Acompanhar';

  const toggle = async () => {
    setBusy(true);
    try {
      if (row.followed) await api.unfollowAsset(row.symbol);
      else await api.followAsset(row.ticker);
      onChanged({ ...row, followed: !row.followed });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível alterar a sua lista.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={row.followed}
      aria-label={withLabel ? undefined : `${label} ${row.ticker}`}
      title={label}
      className={
        withLabel
          ? 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer'
          : 'rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 cursor-pointer'
      }
    >
      <Star className={`h-4 w-4 ${row.followed ? 'fill-amber-400 text-amber-600' : ''}`} />
      {withLabel && (row.followed ? 'Acompanhando' : 'Acompanhar')}
    </button>
  );
}
