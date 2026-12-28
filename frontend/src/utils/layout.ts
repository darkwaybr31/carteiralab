/** Arrangement of a page: which blocks are shown, in which order and in which column. */

export type Place = 'inteira' | 'esquerda' | 'direita';

export interface BlockDef {
  id: string;
  label: string;
  place: Place;
  /** Hidden until the user asks for it. */
  optional?: boolean;
}

export interface BlockState {
  id: string;
  place: Place;
  on: boolean;
}

export interface Preset {
  label: string;
  /** Blocks shown, in order. */
  blocks: Array<[id: string, place: Place]>;
}

export interface PageLayout {
  key: string;
  blocks: BlockDef[];
  presets: Preset[];
}

const PLACES: Place[] = ['inteira', 'esquerda', 'direita'];

export const defaultLayout = (page: PageLayout): BlockState[] =>
  page.blocks.map((b) => ({ id: b.id, place: b.place, on: !b.optional }));

/** Accepts what was saved by another version: unknown blocks are dropped and new ones get their default. */
export function mergeLayout(page: PageLayout, saved: unknown): BlockState[] {
  const defaults = defaultLayout(page);
  if (!Array.isArray(saved)) return defaults;
  const known: BlockState[] = [];
  for (const item of saved as Array<Partial<BlockState> | null>) {
    const def = defaults.find((d) => d.id === item?.id);
    if (!def || known.some((k) => k.id === def.id)) continue;
    known.push({
      id: def.id,
      place: PLACES.includes(item?.place as Place) ? (item?.place as Place) : def.place,
      on: typeof item?.on === 'boolean' ? item.on : def.on,
    });
  }
  // A new block goes after the one that comes before it by default
  defaults.forEach((def, i) => {
    if (known.some((k) => k.id === def.id)) return;
    const before = defaults.slice(0, i).reverse().find((d) => known.some((k) => k.id === d.id));
    known.splice(before ? known.findIndex((k) => k.id === before.id) + 1 : 0, 0, def);
  });
  return known;
}

export function applyPreset(page: PageLayout, preset: Preset): BlockState[] {
  const shown = preset.blocks.map(([id, place]) => ({ id, place, on: true }));
  return [...shown, ...defaultLayout(page).filter((d) => !shown.some((s) => s.id === d.id)).map((d) => ({ ...d, on: false }))];
}

export function moveBlock(layout: BlockState[], id: string, step: -1 | 1): BlockState[] {
  const from = layout.findIndex((b) => b.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layout.length) return layout;
  const next = [...layout];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export type Band = { kind: 'inteira'; ids: string[] } | { kind: 'colunas'; left: string[]; right: string[] };

/**
 * Bands from top to bottom. Neighbours that are not full width share two columns, each one stacked on its own, so that a
 * tall block does not leave a hole beside it. A band with a single column takes the whole width.
 */
export function bandsOf(layout: BlockState[]): Band[] {
  const bands: Band[] = [];
  for (const block of layout) {
    if (!block.on) continue;
    const last = bands[bands.length - 1];
    if (block.place === 'inteira') bands.push({ kind: 'inteira', ids: [block.id] });
    else {
      const band = last?.kind === 'colunas' ? last : { kind: 'colunas' as const, left: [], right: [] };
      if (band !== last) bands.push(band);
      band[block.place === 'esquerda' ? 'left' : 'right'].push(block.id);
    }
  }
  return bands.map((b) => (b.kind === 'colunas' && (!b.left.length || !b.right.length) ? { kind: 'inteira', ids: [...b.left, ...b.right] } : b));
}

const storageKey = (page: PageLayout) => `carteiralab_layout_${page.key}`;

export function readLayout(page: PageLayout): BlockState[] {
  try {
    return mergeLayout(page, JSON.parse(localStorage.getItem(storageKey(page)) ?? 'null'));
  } catch {
    return defaultLayout(page);
  }
}

export function saveLayout(page: PageLayout, layout: BlockState[]): void {
  try {
    localStorage.setItem(storageKey(page), JSON.stringify(layout));
  } catch {
    // blocked storage: it lasts while the page is open
  }
}

const CHARTS: BlockDef[] = [
  { id: 'rosca', label: 'Gráfico: divisão por classe', place: 'esquerda', optional: true },
  { id: 'barras', label: 'Gráfico: atual e meta', place: 'direita', optional: true },
];

const MAP: BlockDef = { id: 'mapa', label: 'Mapa da carteira', place: 'esquerda' };

export const HOME_LAYOUT: PageLayout = {
  key: 'inicio',
  blocks: [
    { id: 'patrimonio', label: 'Patrimônio e evolução', place: 'inteira' },
    MAP,
    { id: 'pendencias', label: 'Pendências', place: 'esquerda' },
    { id: 'agenda', label: 'Próximos 30 dias', place: 'direita' },
    { id: 'metas', label: 'Metas', place: 'direita' },
    ...CHARTS,
  ],
  presets: [
    { label: 'Completo', blocks: [['patrimonio', 'inteira'], ['mapa', 'esquerda'], ['pendencias', 'esquerda'], ['agenda', 'direita'], ['metas', 'direita']] },
    { label: 'Essencial', blocks: [['patrimonio', 'inteira'], ['pendencias', 'esquerda'], ['agenda', 'direita']] },
    {
      label: 'Com todos os gráficos',
      blocks: [['patrimonio', 'inteira'], ['mapa', 'esquerda'], ['barras', 'esquerda'], ['pendencias', 'esquerda'], ['rosca', 'direita'], ['agenda', 'direita'], ['metas', 'direita']],
    },
  ],
};

export const POSITIONS_LAYOUT: PageLayout = {
  key: 'posicoes',
  blocks: [
    { id: 'resumo', label: 'Resumo', place: 'inteira' },
    { ...MAP, place: 'inteira' },
    ...CHARTS,
    { id: 'tabela', label: 'Tabela de ativos', place: 'inteira' },
  ],
  presets: [
    { label: 'Mapa e tabela', blocks: [['resumo', 'inteira'], ['mapa', 'inteira'], ['tabela', 'inteira']] },
    { label: 'Só a tabela', blocks: [['resumo', 'inteira'], ['tabela', 'inteira']] },
    { label: 'Gráficos e tabela', blocks: [['resumo', 'inteira'], ['mapa', 'inteira'], ['rosca', 'esquerda'], ['barras', 'direita'], ['tabela', 'inteira']] },
  ],
};

export const PERFORMANCE_LAYOUT: PageLayout = {
  key: 'rentabilidade',
  blocks: [
    { id: 'comparacao', label: 'Retorno e comparação', place: 'inteira' },
    { id: 'meses', label: 'Mês a mês', place: 'inteira' },
    { id: 'origem', label: 'De onde veio o resultado', place: 'esquerda' },
    { id: 'ativos', label: 'Quem mais pesou', place: 'direita' },
    { id: 'aportes', label: 'O efeito das datas dos aportes', place: 'inteira' },
    { id: 'classes', label: 'Resultado por classe', place: 'inteira' },
    { id: 'evolucao', label: 'Gráfico: patrimônio e dinheiro aplicado', place: 'inteira', optional: true },
  ],
  presets: [
    { label: 'Completo', blocks: [['comparacao', 'inteira'], ['meses', 'inteira'], ['origem', 'esquerda'], ['ativos', 'direita'], ['aportes', 'inteira'], ['classes', 'inteira']] },
    { label: 'Só o retorno', blocks: [['comparacao', 'inteira'], ['meses', 'inteira']] },
    { label: 'Só o resultado em reais', blocks: [['evolucao', 'inteira'], ['origem', 'esquerda'], ['ativos', 'direita'], ['classes', 'inteira']] },
  ],
};
