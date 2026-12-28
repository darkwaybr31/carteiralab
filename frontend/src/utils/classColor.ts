import type { AssetClass } from '../types';

/** The colour belongs to the class, whatever is hidden or how large it is. */
export const CLASS_COLOR: Record<AssetClass, string> = {
  acoes_br: 'var(--chart-1)',
  fiis: 'var(--chart-2)',
  renda_fixa: 'var(--chart-3)',
  internacional: 'var(--chart-4)',
  cripto: 'var(--chart-5)',
};

export const CLASS_SHORT: Record<AssetClass, string> = {
  acoes_br: 'Ações',
  fiis: 'FIIs',
  renda_fixa: 'Renda fixa',
  internacional: 'Internacional',
  cripto: 'Cripto',
};
