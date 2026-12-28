import type { RfIndexer, RfTax } from '../types';

export const TAX_LABELS: Record<RfTax, string> = {
  regressivo: 'Tabela regressiva (Tesouro, CDB, LC)',
  letra: 'LCI, LCA, CRI, CRA ou LIG',
  isento: 'Isento (debênture incentivada, poupança)',
};

export const TAX_SHORT: Record<RfTax, string> = { regressivo: 'Regressivo', letra: 'Letra', isento: 'Isento' };

export function rateLabel(indexer: RfIndexer | string | null, rate: number | null): string {
  if (rate === null) return '—';
  const text = rate.toLocaleString('pt-BR');
  return indexer === 'CDI' ? `${text}% do CDI` : indexer === 'IPCA' ? `IPCA + ${text}%` : `${text}% a.a.`;
}

/** "10.000", "10.000,50", "10000,5" and "10000.50"; NaN when it is not a number. */
export function parseAmount(text: string): number {
  const clean = text.replace(/[R$\s]/g, '');
  if (!clean) return NaN;
  const thousands = clean.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(clean);
  return Number(thousands ? clean.replace(/\./g, '').replace(',', '.') : clean);
}
