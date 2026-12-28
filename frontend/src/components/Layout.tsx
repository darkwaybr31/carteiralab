import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  applyPreset,
  bandsOf,
  defaultLayout,
  moveBlock,
  readLayout,
  saveLayout,
  type BlockState,
  type PageLayout,
  type Place,
} from '../utils/layout';

interface LayoutProps {
  page: PageLayout;
  /** Content of each block. A null one has nothing to show now, and takes no space. */
  blocks: Record<string, ReactNode>;
  /** Width of the two columns on a computer. */
  columns: string;
  editing: boolean;
  onClose: () => void;
}

/** Draws a page in the arrangement chosen by the user, with the editor on top of it when asked for. */
export function Layout({ page, blocks, columns, editing, onClose }: LayoutProps) {
  const [layout, setLayout] = useState<BlockState[]>(() => readLayout(page));
  const change = (next: BlockState[]) => {
    setLayout(next);
    saveLayout(page, next);
  };
  const bands = bandsOf(layout.filter((b) => blocks[b.id] != null));
  const stack = (ids: string[]) => ids.map((id) => <Fragment key={id}>{blocks[id]}</Fragment>);

  return (
    <>
      {editing && <LayoutEditor page={page} layout={layout} onChange={change} onClose={onClose} />}
      {bands.length === 0 && <p className="text-body text-muted">Nenhum bloco à mostra. Escolha ao menos um em Personalizar.</p>}
      {bands.map((band) =>
        band.kind === 'inteira' ? (
          <Fragment key={band.ids.join()}>{stack(band.ids)}</Fragment>
        ) : (
          <div key={[...band.left, ...band.right].join()} className={`grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) ${columns}`}>
            <div className="min-w-0 space-y-(--gap)">{stack(band.left)}</div>
            <div className="min-w-0 space-y-(--gap)">{stack(band.right)}</div>
          </div>
        )
      )}
    </>
  );
}

const PLACE_LABELS: Record<Place, string> = {
  inteira: 'Largura toda',
  esquerda: 'Coluna da esquerda',
  direita: 'Coluna da direita',
};

function LayoutEditor({
  page,
  layout,
  onChange,
  onClose,
}: {
  page: PageLayout;
  layout: BlockState[];
  onChange: (next: BlockState[]) => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLElement>(null);
  const [said, setSaid] = useState('');
  useEffect(() => boxRef.current?.focus(), []);

  const nameOf = (id: string) => page.blocks.find((b) => b.id === id)?.label ?? id;
  const same = (a: BlockState[], b: BlockState[]) => {
    const shown = (l: BlockState[]) => JSON.stringify(l.filter((x) => x.on).map((x) => [x.id, x.place]));
    return shown(a) === shown(b);
  };
  const move = (id: string, step: -1 | 1) => {
    onChange(moveBlock(layout, id, step));
    setSaid(`${nameOf(id)} foi para a posição ${layout.findIndex((b) => b.id === id) + step + 1}.`);
  };

  return (
    <section
      ref={boxRef}
      tabIndex={-1}
      aria-labelledby="layout-title"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="arrive rounded-block border border-line-strong bg-panel p-4 outline-none"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="layout-title" className="mr-auto text-lead font-semibold text-ink">
          Personalizar esta tela
        </h2>
        {page.presets.map((preset) => {
          const next = applyPreset(page, preset);
          return (
            <button key={preset.label} type="button" aria-pressed={same(next, layout)} onClick={() => onChange(next)} className="btn aria-pressed:border-accent aria-pressed:text-accent">
              {preset.label}
            </button>
          );
        })}
      </div>
      <ul className="mt-3 border-t border-line">
        {layout.map((block, i) => (
          <li key={block.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-1.5 text-body">
            <label className="flex min-w-56 flex-1 cursor-pointer items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={block.on}
                onChange={() => onChange(layout.map((b) => (b.id === block.id ? { ...b, on: !b.on } : b)))}
              />
              {nameOf(block.id)}
            </label>
            <select
              aria-label={`Lugar de ${nameOf(block.id)}`}
              value={block.place}
              disabled={!block.on}
              onChange={(e) => onChange(layout.map((b) => (b.id === block.id ? { ...b, place: e.target.value as Place } : b)))}
              className="field w-auto! disabled:opacity-50 max-lg:hidden"
            >
              {(Object.keys(PLACE_LABELS) as Place[]).map((place) => (
                <option key={place} value={place}>
                  {PLACE_LABELS[place]}
                </option>
              ))}
            </select>
            <button type="button" aria-label={`Subir ${nameOf(block.id)}`} disabled={i === 0} onClick={() => move(block.id, -1)} className="btn px-2!">
              <ArrowUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label={`Descer ${nameOf(block.id)}`} disabled={i === layout.length - 1} onClick={() => move(block.id, 1)} className="btn px-2!">
              <ArrowDown className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <p role="status" className="sr-only">
        {said}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-note text-muted">
          Vale na hora e fica salvo neste navegador. Em telas estreitas, a coluna da direita vem embaixo da esquerda.
        </p>
        <button type="button" onClick={() => onChange(defaultLayout(page))} className="btn">
          Voltar ao padrão
        </button>
        <button type="button" onClick={onClose} className="btn btn-primary">
          Concluir
        </button>
      </div>
    </section>
  );
}
