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
}

interface CommandPaletteProps {
  holdings: HoldingPosition[];
  actions: PaletteAction[];
  onNavigate: (href: string) => void;
  onClose: () => void;
}

const ITEM =
  'flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 data-[selected=true]:bg-blue-700 data-[selected=true]:text-white';
const heading = (text: string) => (
  <span className="block px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{text}</span>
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
      overlayClassName="fixed inset-0 z-50 bg-slate-950/50"
      contentClassName="fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg"
    >
      <div className="flex items-center gap-2.5 border-b border-slate-100 px-4">
        <Search className="h-4 w-4 shrink-0 text-slate-500" />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder="Buscar ativo, tela ou ação..."
          className="w-full bg-transparent! py-3.5 text-sm text-slate-900 outline-none placeholder:text-slate-500"
        />
      </div>
      <Command.List className="max-h-[55vh] overflow-y-auto p-2">
        <Command.Empty className="py-8 text-center text-xs text-slate-500">Nada encontrado para “{search}”.</Command.Empty>

        <Command.Group heading={heading('Ações')}>
          {actions.map((action) => (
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
              <span className="w-16 shrink-0 font-bold">{h.ticker}</span>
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
                <span className="w-16 shrink-0 font-bold">{item.ticker}</span>
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <span className="shrink-0 text-[10px] opacity-80">{describeListed(item)}</span>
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
      <div className="hidden gap-4 border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500 sm:flex">
        <span>↑↓ escolher</span>
        <span>Enter abrir</span>
        <span>Esc fechar</span>
      </div>
    </Command.Dialog>
  );
}
