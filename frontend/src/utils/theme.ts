import { contrast, hexToOklch, isHex, oklchToHex } from './color.ts';

/** Themes defined in index.css, for the light and the dark mode. */
export const THEMES = [
  { key: 'grafite', label: 'Grafite', hint: 'Menu preto, telas neutras, links azuis' },
  { key: 'azul', label: 'Cobalto', hint: 'Azul profundo no menu e nos botões' },
  { key: 'petroleo', label: 'Petróleo', hint: 'Azul-esverdeado, calmo' },
  { key: 'ameixa', label: 'Ameixa', hint: 'Roxo-avermelhado, quente' },
  { key: 'canarinho', label: 'Canarinho', hint: 'Menu amarelo com azul, o mais alegre' },
  { key: 'nevoa', label: 'Névoa', hint: 'Menu claro, o mais leve' },
] as const;

export type ThemeKey = (typeof THEMES)[number]['key'] | 'proprio';
export type Mode = 'claro' | 'escuro' | 'auto';
export type Corners = 'retos' | 'suaves' | 'redondos';
export type Density = 'compacta' | 'normal' | 'ampla';
export type MenuStyle = 'vivo' | 'escuro' | 'claro';

export interface Appearance {
  theme: ThemeKey;
  mode: Mode;
  corners: Corners;
  density: Density;
  /** Of the theme made by the user. */
  color: string;
  menu: MenuStyle;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'grafite',
  mode: 'auto',
  corners: 'suaves',
  density: 'normal',
  color: '#c2410c',
  menu: 'escuro',
};

const OPTIONS: { [K in keyof Appearance]?: readonly string[] } = {
  theme: [...THEMES.map((t) => t.key), 'proprio'],
  mode: ['claro', 'escuro', 'auto'],
  corners: ['retos', 'suaves', 'redondos'],
  density: ['compacta', 'normal', 'ampla'],
  menu: ['vivo', 'escuro', 'claro'],
};

/** Anything unknown goes back to the default. */
export function cleanAppearance(saved: unknown): Appearance {
  const given = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_APPEARANCE } as Record<string, unknown>;
  for (const [key, options] of Object.entries(OPTIONS)) if (options?.includes(given[key] as string)) out[key] = given[key];
  if (isHex(given.color)) out.color = given.color.toLowerCase();
  return out as unknown as Appearance;
}

export type Tokens = Record<
  | 'ground' | 'panel' | 'line' | 'line-strong' | 'ink' | 'muted' | 'accent' | 'accent-strong' | 'accent-soft'
  | 'action' | 'action-strong' | 'on-action' | 'hero'
  | 'nav' | 'on-nav' | 'nav-muted' | 'nav-active' | 'on-nav-active' | 'nav-line',
  string
>;

/** White or near black, whichever reads better. On a few mid tones only pure black gets to 4.5. */
function inkOn(ground: string): string {
  const best = contrast('#ffffff', ground) >= contrast('#141414', ground) ? '#ffffff' : '#141414';
  return contrast(best, ground) >= 4.5 ? best : '#000000';
}

/** Walks the lightness until the colour can be read on every ground given. */
function readable(l: number, c: number, h: number, grounds: string[], least: number, towards: 0 | 1): string {
  let light = l;
  let hex = oklchToHex({ l: light, c, h });
  while (grounds.some((g) => contrast(hex, g) < least) && light > 0.02 && light < 0.98) {
    light += towards ? 0.01 : -0.01;
    hex = oklchToHex({ l: light, c, h });
  }
  return hex;
}

/** A whole theme from one colour. Every text of it has a contrast of 4.5 or more, whatever the colour. */
export function buildTheme(color: string, menu: MenuStyle, dark: boolean): Tokens {
  const { c: chroma, h } = hexToOklch(color);
  const tint = Math.min(chroma, 0.1); // greys stay grey
  const at = (l: number, c: number) => oklchToHex({ l, c, h });

  const ground = dark ? at(0.2, tint * 0.08) : '#ffffff';
  const panel = dark ? at(0.25, tint * 0.1) : at(0.972, tint * 0.06);
  const line = dark ? at(0.325, tint * 0.12) : at(0.912, tint * 0.08);
  const soft = dark ? at(0.31, tint * 0.42) : at(0.935, tint * 0.28);
  const hero = dark ? at(0.27, tint * 0.32) : at(0.955, tint * 0.22);
  const grounds = [ground, panel, soft, hero];
  const towards = dark ? 1 : 0;
  const strong = Math.min(chroma, 0.19);
  const accent = readable(dark ? 0.78 : 0.5, dark ? Math.min(chroma, 0.12) : strong, h, grounds, 4.6, towards);
  const accentL = hexToOklch(accent).l;

  // The button is the colour chosen by the user, exactly as it is
  const onAction = inkOn(color);
  const base = hexToOklch(color).l;
  const step = onAction === '#ffffff' ? -0.06 : 0.05;

  const navInk = (nav: string, l: number, c: number) => {
    const lightText = inkOn(nav) === '#ffffff';
    const ink = readable(l, c, h, [nav], 4.6, lightText ? 1 : 0);
    return contrast(ink, nav) >= 4.5 ? ink : inkOn(nav);
  };
  const nav =
    menu === 'vivo' ? color : menu === 'claro' ? (dark ? panel : at(0.955, tint * 0.14)) : dark ? at(0.155, tint * 0.14) : at(0.27, Math.min(chroma, 0.075));
  const onNav = menu === 'claro' ? (dark ? at(0.95, tint * 0.04) : at(0.22, tint * 0.2)) : inkOn(nav);
  // On a vivid menu the current item is drawn inside out
  const navActive = menu === 'vivo' ? onNav : menu === 'claro' ? (dark ? at(0.4, tint * 0.5) : '#ffffff') : dark ? at(0.36, tint * 0.75) : at(0.43, Math.min(chroma, 0.115));
  const lightNav = inkOn(nav) !== '#ffffff';

  return {
    ground,
    panel,
    line,
    'line-strong': dark ? at(0.47, tint * 0.16) : at(0.775, tint * 0.14),
    ink: dark ? at(0.95, tint * 0.05) : at(0.21, tint * 0.2),
    muted: readable(dark ? 0.72 : 0.47, tint * 0.25, h, grounds, 4.6, towards),
    accent,
    'accent-strong': at(accentL + (dark ? 0.07 : -0.09), Math.min(chroma, 0.15)),
    'accent-soft': soft,
    action: color,
    'action-strong': readable(base + step, chroma, h, [onAction], 4.6, onAction === '#ffffff' ? 0 : 1),
    'on-action': onAction,
    hero,
    nav,
    'on-nav': onNav,
    'nav-muted': navInk(nav, lightNav ? 0.42 : 0.82, tint * 0.5),
    'nav-active': navActive,
    'on-nav-active': menu === 'vivo' ? inkOn(navActive) : menu === 'claro' ? onNav : '#ffffff',
    'nav-line': oklchToHex({ ...hexToOklch(nav), l: hexToOklch(nav).l + (lightNav ? -0.07 : 0.08) }),
  };
}

const block = (selector: string, tokens: Tokens) =>
  `${selector}{${Object.entries(tokens)
    .map(([name, value]) => `--${name}:${value}`)
    .join(';')}}`;

export function themeCss(color: string, menu: MenuStyle): string {
  const own = '[data-theme="proprio"]';
  return block(own, buildTheme(color, menu, false)) + block(`.dark${own},.dark ${own}`, buildTheme(color, menu, true));
}

/** Also read by index.html, before the first paint. */
const KEY = 'carteiralab_aparencia';
const CSS_KEY = 'carteiralab_aparencia_css';

export function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return cleanAppearance(JSON.parse(saved));
    // Before the themes there were only the mode and a palette
    const mode = localStorage.getItem('carteiralab-theme');
    return cleanAppearance({ theme: localStorage.getItem('carteiralab_palette') ?? undefined, mode: mode === 'dark' ? 'escuro' : mode === 'light' ? 'claro' : 'auto' });
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function applyAppearance(value: Appearance, systemIsDark: boolean): void {
  const root = document.documentElement;
  root.classList.toggle('dark', value.mode === 'escuro' || (value.mode === 'auto' && systemIsDark));
  root.dataset.theme = value.theme;
  root.dataset.corners = value.corners;
  root.dataset.density = value.density;

  const css = themeCss(value.color, value.menu); // the gallery shows it even when it is not in use
  let style = document.getElementById('own-theme');
  if (!style) {
    style = document.createElement('style');
    style.id = 'own-theme';
    document.head.append(style);
  }
  if (style.textContent !== css) style.textContent = css;
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    localStorage.setItem(CSS_KEY, css);
  } catch {
    // blocked storage: it lasts until the page is closed
  }
}
