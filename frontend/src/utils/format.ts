import type { AssetClass } from '../types';
import { maskAmount, maskBRL } from './privacy.ts';

const brl = (value: number) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);

/** Amount that belongs to the user: hidden in privacy mode. Market prices go through formatNative. */
export function formatBRL(value: number): string {
  return maskBRL(brl(value));
}

/** The same, with the plus sign of a gain. */
export const signedBRL = (value: number): string => `${value > 0 ? '+' : ''}${formatBRL(value)}`;

/** Colour of a result. The sign is always written as well. */
export const toneOf = (value: number): string => (value > 0 ? 'text-gain' : value < 0 ? 'text-loss' : 'text-ink');

/** Chart axis: 850, 12k, 1,5M. */
export function formatAxisBRL(value: number): string {
  const size = Math.abs(value);
  const [scaled, unit] = size >= 1_000_000 ? [value / 1_000_000, 'M'] : size >= 1000 ? [value / 1000, 'k'] : [value, ''];
  const text = scaled.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return maskAmount(`R$ ${text}${unit}`);
}

/** -0.001 with two places would be written as -0,00. */
const noMinusZero = (value: number, decimals: number): number => (Math.abs(value) < 0.5 / 10 ** decimals ? 0 : value);

/** 1234.5 -> '1.234,50' */
export function formatDecimal(value: number, decimals = 2): string {
  return noMinusZero(value, decimals).toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Public amounts in reais: 850 mil, 12,3 mi, 1,5 bi. */
export function formatCompact(value: number): string {
  const size = Math.abs(value);
  const [scaled, unit] = size >= 1e9 ? [value / 1e9, 'bi'] : size >= 1e6 ? [value / 1e6, 'mi'] : [value / 1e3, 'mil'];
  return `${scaled.toLocaleString('pt-BR', { maximumFractionDigits: Math.abs(scaled) < 100 ? 1 : 0 })} ${unit}`;
}

/** Figures of a company or fund: they are public, so privacy mode leaves them. */
export const formatPublicBRL = (value: number): string => `R$ ${formatCompact(value)}`;

export function formatNative(value: number, currency: string): string {
  const code = (currency || 'BRL').trim().toUpperCase();
  if (code === 'BRL') {
    return brl(value);
  }
  const locale = code === 'EUR' ? 'de-DE' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(2)}`;
  }
}

export function safeExternalHref(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function formatPct(value: number, signed = false): string {
  const shown = noMinusZero(value, 2);
  return `${signed && shown > 0 ? '+' : ''}${shown.toFixed(2).replace('.', ',')}%`;
}

export function formatQty(value: number, assetClass: AssetClass): string {
  const maxDecimals = assetClass === 'cripto' ? 6 : assetClass === 'internacional' ? 4 : 2;
  return maskAmount(
    new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: maxDecimals }).format(value)
  );
}

export function formatDateBR(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export const CLASS_META: Record<AssetClass, { label: string; badge: string; color: string }> = {
  acoes_br: { label: 'Ações BR (B3)', badge: 'border-line bg-panel text-muted', color: '#2563eb' },
  fiis: { label: 'FIIs', badge: 'border-line bg-panel text-muted', color: '#0891b2' },
  renda_fixa: { label: 'Renda Fixa', badge: 'border-line bg-panel text-muted', color: '#10b981' },
  internacional: { label: 'Internacional', badge: 'border-line bg-panel text-muted', color: '#8b5cf6' },
  cripto: { label: 'Criptomoedas', badge: 'border-line bg-panel text-muted', color: '#f59e0b' },
};
