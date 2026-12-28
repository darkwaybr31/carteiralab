import type { AssetCreatePayload, ListedAsset, ListedKind } from '../types';

export const KIND_LABELS: Record<ListedKind, string> = {
  acao: 'Ação',
  unit: 'Unit',
  fii: 'FII',
  fiagro: 'Fiagro',
  etf: 'ETF',
  fundo: 'Fundo listado',
  bdr: 'BDR',
  outro: 'Outro papel',
};

export const describeListed = (item: ListedAsset) => `${KIND_LABELS[item.kind]} · ${item.exchange}`;

/** What the user should check before relying on the taxes of the app. */
export const LISTED_FUND_NOTE =
  'Fundos de infraestrutura e de participações podem ter regras próprias de imposto. O app os trata como FII: confira no informe do fundo.';

/** The sector is not in the catalogue, so it starts as the type of the paper. */
export function assetFromListed(item: ListedAsset): AssetCreatePayload {
  return {
    ticker: item.ticker,
    yahoo_symbol: item.symbol,
    name: item.name,
    asset_class: item.asset_class,
    currency: item.currency,
    sector: item.kind === 'acao' ? 'Geral' : KIND_LABELS[item.kind],
    target_score: 5,
  };
}
