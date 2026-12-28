import { Command } from 'cmdk';
import { LineChart, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useMarketSearch } from '../hooks/useMarketSearch';
import type { HoldingPosition } from '../types';
import { CLASS_META } from '../utils/format';
import { describeListed } from '../utils/listed';
import { NAV_AREAS, assetHref, marketSymbol, matchScore, pageHref, terminalHref } from '../utils/navigation';
import { PAGE_ICONS } from './AppNavigation';

export interface PaletteAction {
  label: string;
  keywords: string;
  icon: ReactNode;
  run: () => void;
  /** Shown only while searching, to keep the list short. */
  quiet?: boolean;
}

interface CommandPaletteProps {
  holdings: HoldingPosition[];
  actions: PaletteAction[];
  onNavigate: (href: string) => void;
  onClose: () => void;
}

const ITEM =
  'flex cursor-pointer items-center gap-2.5 rounded-box px-3 py-2 text-body text-ink data-[selected=true]:bg-action data-[selected=true]:text-on-action';
const heading = (text: string) => (
  <span className="block px-3 pt-3 pb-1 text-note font-medium text-muted">{text}</span>
);

export function CommandPalette({ holdings, actions, onNavigate, onClose }: CommandPaletteProps) {
  const [search, setSearch] = useState('');
  const held = new Set(holdings.map((h) => h.ticker));
  const market = useMarketSearch(search).filter((item) => !held.has(item.ticker));
  const choose = (run: () => void) => () => {
    onClose();
    run();
  };

  return (
    <Command.Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      label="Buscar ativo, tela ou ação"
      loop
      filter={matchScore}
      overlayClassName="fixed inset-0 z-50 bg-black/50"
      contentClassName="fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-block border border-line-strong bg-ground shadow-md"
    >
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="h-4 w-4 shrink-0 text-muted" />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder="Buscar ativo, tela ou ação..."
          className="w-full bg-transparent! py-3.5 text-lead text-ink outline-none! placeholder:text-muted"
        />
      </div>
      <Command.List className="max-h-[55vh] overflow-y-auto p-2">
        <Command.Empty className="py-8 text-center text-body text-muted">Nada encontrado para “{search}”.</Command.Empty>

        <Command.Group heading={heading('Ações')}>
          {actions.filter((action) => !action.quiet || search.trim()).map((action) => (
            <Command.Item
              key={action.label}
              value={action.label}
              keywords={[action.keywords]}
              onSelect={choose(action.run)}
              className={ITEM}
            >
              {action.icon}
              {action.label}
            </Command.Item>
          ))}
        </Command.Group>

        <Command.Group heading={heading('Ativos da carteira')}>
          {holdings.map((h) => (
            <Command.Item
              key={h.asset_id}
              value={`${h.ticker} ${h.name}`}
              keywords={[h.sector, CLASS_META[h.asset_class].label]}
              onSelect={choose(() => onNavigate(assetHref(h.ticker)))}
              className={ITEM}
            >
              <span className="w-16 shrink-0 font-semibold">{h.ticker}</span>
              <span className="truncate">{h.name}</span>
            </Command.Item>
          ))}
        </Command.Group>

        {market.length > 0 && (
          <Command.Group heading={heading('B3 e bolsas dos EUA')}>
            {market.map((item) => (
              <Command.Item
                key={item.symbol}
                value={`${item.ticker} ${item.symbol} ${item.name}`}
                keywords={[search]} // the server has already chosen them
                onSelect={choose(() => onNavigate(assetHref(item.ticker)))}
                className={ITEM}
              >
                <span className="w-16 shrink-0 font-semibold">{item.ticker}</span>
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <span className="shrink-0 text-note">{describeListed(item)}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        <Command.Group heading={heading('Telas')}>
          {NAV_AREAS.flatMap((area) =>
            area.pages.map((page) => {
              const Icon = PAGE_ICONS[page.key];
              return (
                <Command.Item
                  key={page.key}
                  value={page.label}
                  keywords={[area.label, page.keywords]}
                  onSelect={choose(() => onNavigate(pageHref(page.key)))}
                  className={ITEM}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {page.label}
                </Command.Item>
              );
            })
          )}
        </Command.Group>

        {/* Only while searching: it would double the list of assets */}
        {search.trim() && (
          <Command.Group heading={heading('Gráfico no Terminal')}>
            {holdings
              .filter((h) => h.asset_class !== 'renda_fixa')
              .map((h) => (
                <Command.Item
                  key={h.asset_id}
                  value={`${h.ticker} no Terminal`}
                  keywords={[h.name, 'gráfico']}
                  onSelect={choose(() => onNavigate(terminalHref(marketSymbol(h))))}
                  className={ITEM}
                >
                  <LineChart className="h-4 w-4 shrink-0" />
                  {h.ticker} no Terminal
                </Command.Item>
              ))}
          </Command.Group>
        )}
      </Command.List>
      <div className="hidden gap-4 border-t border-line px-4 py-2 text-note text-muted sm:flex">
        <span>↑↓ escolher</span>
        <span>Enter abrir</span>
        <span>Esc fechar</span>
      </div>
    </Command.Dialog>
  );
}
