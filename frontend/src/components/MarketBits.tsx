import { useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../api/client';
import type { MarketRow } from '../types';
import { formatNative, formatPct } from '../utils/format';

/** Change of the last session. The arrow repeats the colour for who cannot tell red from green. */
export function Change({ row, plain = false }: { row: Pick<MarketRow, 'change_pct' | 'ex_rights'>; /** On a coloured ground. */ plain?: boolean }) {
  if (row.change_pct == null) return <span className="text-muted">–</span>;
  const tone = plain ? 'text-ink' : row.change_pct > 0 ? 'text-gain' : row.change_pct < 0 ? 'text-loss' : 'text-ink';
  return (
    <span className={`font-semibold tabular-nums whitespace-nowrap ${tone}`}>
      {row.change_pct > 0 ? '▲ ' : row.change_pct < 0 ? '▼ ' : ''}
      {formatPct(row.change_pct, true)}
      {row.ex_rights && (
        <abbr title="Ex-provento: parte da variação é o provento que saiu do preço neste dia" className={`ml-1 text-note font-normal no-underline ${plain ? '' : 'text-muted'}`}>
          ex
        </abbr>
      )}
    </span>
  );
}

export const priceText = (row: MarketRow) => (row.price == null ? '–' : formatNative(row.price, row.currency));

/** How the asset relates to the user: in the portfolio, followed or neither. */
export function RelationBadge({ row }: { row: Pick<MarketRow, 'weight_pct'> }) {
  if (row.weight_pct == null) return null;
  return (
    <span className="rounded-box bg-accent-soft px-1.5 py-0.5 text-note font-medium whitespace-nowrap text-ink">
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
          ? 'btn'
          : 'btn btn-quiet text-muted'
      }
    >
      <Star className={`h-4 w-4 ${row.followed ? 'fill-chart-4 text-warn' : ''}`} />
      {withLabel && (row.followed ? 'Acompanhando' : 'Acompanhar')}
    </button>
  );
}
