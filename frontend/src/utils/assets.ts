import type { AssetCreatePayload, ScreenerItem } from '../types';

/** Registers an asset of the Screener in the portfolio. */
export function assetFromScreener(item: ScreenerItem): AssetCreatePayload {
  const isBond = item.asset_class === 'renda_fixa';
  const isIpca = item.ticker.includes('IPCA');
  return {
    ticker: item.ticker,
    name: item.name,
    asset_class: item.asset_class,
    currency: item.currency,
    sector: item.sector,
    target_score: 6,
    thesis_notes: item.summary,
    // The catalog price is old: storing it would suggest it as today's purchase price
    last_price: isBond ? 1 : item.price_from_catalog ? null : item.price,
    rf_indexer: isBond ? (isIpca ? 'IPCA' : 'CDI') : null,
    rf_rate: isBond ? (isIpca ? 6.35 : 100) : null,
  };
}
