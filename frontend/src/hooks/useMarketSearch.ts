import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ListedAsset } from '../types';

const PAUSE_MS = 120;

/** Papers of B3 and of the US exchanges that match what is being typed. Empty while there is nothing to look for. */
export function useMarketSearch(query: string, limit = 8): ListedAsset[] {
  const [found, setFound] = useState<ListedAsset[]>([]);
  const text = query.trim();

  useEffect(() => {
    if (text.length < 2) {
      setFound([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.searchMarket(text, limit, controller.signal).then(
        (rows) => !controller.signal.aborted && setFound(rows),
        () => !controller.signal.aborted && setFound([]) // the rest of the search keeps working
      );
    }, PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text, limit]);

  return found;
}
