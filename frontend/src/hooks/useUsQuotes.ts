import { useEffect, useRef } from 'react';
import { api } from '../api/client';
import type { MarketRow } from '../types';

/** Asks for the US prices of what is on the screen, once for each set of assets, and says when there are new ones. */
export function useUsQuotes(rows: MarketRow[], onUpdated: () => void): void {
  const asked = useRef('');
  const update = useRef(onUpdated);
  update.current = onUpdated;
  const symbols = rows
    .filter((r) => r.exchange !== 'B3')
    .map((r) => r.symbol)
    .join(' ');

  useEffect(() => {
    if (!symbols || asked.current === symbols) return;
    asked.current = symbols;
    api.refreshMarketQuotes(symbols.split(' ')).then(
      (res) => res.updated > 0 && update.current(),
      () => undefined // the last known prices stay
    );
  }, [symbols]);
}
