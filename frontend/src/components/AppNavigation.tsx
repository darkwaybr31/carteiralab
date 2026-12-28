import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookMarked,
  Building2,
  Calculator,
  ClipboardCheck,
  Coins,
  Compass,
  FileText,
  Filter,
  FlaskConical,
  Globe,
  House,
  Landmark,
  Newspaper,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Scale,
  ScanSearch,
  Settings,
  ShieldCheck,
  Target,
  Terminal,
  Wallet,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Pulse } from '../types';
import { formatDateBR, formatPct } from '../utils/format';
import {
  NAV_AREAS,
  assetHref,
  navItems,
  pageHref,
  terminalHref,
  type AreaKey,
  type NavArea,
  type NavItem,
  type NavPage,
  type PageKey,
} from '../utils/navigation';

export const PAGE_ICONS: Record<PageKey, typeof Wallet> = {
  home: House,
  overview: BarChart3,
  transactions: ArrowLeftRight,
  rebalance: Calculator,
  fixed_income: Percent,
  brokers: Building2,
  performance: Activity,
  dividends: Coins,
  risk: ShieldCheck,
  taxes: Landmark,
  tax_results: Landmark,
  tax_return: Landmark,
  market: Globe,
  explore: Filter,
  screener: ScanSearch,
  valuation: Scale,
  checklists: ClipboardCheck,
  announcements: FileText,
  news: Newspaper,
  goals: Target,
  ips: ShieldCheck,
  journal: BookMarked,
  alerts: Bell,
  simulator: Compass,
  settings: Settings,
  appearance: Palette,
  openbb: FlaskConical,
};

const AREA_ICONS: Record<AreaKey, typeof Wallet> = {
  carteira: Wallet,
  resultados: Activity,
  impostos: Landmark,
  mercado: Globe,
  planejamento: Compass,
  configuracoes: Settings,
};

/** Items waiting for the user, by page. */
export type NavBadges = Partial<Record<PageKey, { count: number; label: string }>>;

interface NavProps {
  /** Null on the page of an asset. */
  activePage: PageKey | null;
  badges: NavBadges;
}

const pendingOf = (pages: NavPage[], badges: NavBadges) => pages.reduce((sum, p) => sum + (badges[p.key]?.count ?? 0), 0);

const MENU_KEY = 'carteiralab_menu';

/** Assets of the portfolio that moved the most in the last session. */
function DayMovers({ pulse }: { pulse: Pulse }) {
  const movers = [...pulse.assets].sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct)).slice(0, 4);
  if (!pulse.day || movers.length === 0) return null;
  return (
    <section aria-label="Quem mais mexeu no último fechamento" className="mx-3 mb-2 shrink-0 rounded-box border border-nav-line p-3 text-note text-nav-muted [@media(max-height:859px)]:hidden">
      <h2 className="mb-1.5" title={`Dados até ${formatDateBR(pulse.day)}`}>
        No último fechamento
      </h2>
      <ul className="space-y-0.5">
        {movers.map((m) => (
          <li key={m.asset_id}>
            <a href={assetHref(m.ticker)} className="flex justify-between gap-2 py-0.5 text-on-nav underline-offset-2 hover:underline">
              <span className="truncate font-medium">{m.ticker}</span>
              <span className="tabular-nums">
                {m.change_pct > 0 ? '▲' : m.change_pct < 0 ? '▼' : ''} {formatPct(Math.abs(m.change_pct))}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Computer: every subject of the app, always in sight. It can be folded to leave only the icons. */
export function Sidebar({ activePage, badges, pulse }: NavProps & { pulse: Pulse | null }) {
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(MENU_KEY) === 'recolhido';
    } catch {
      return false;
    }
  });
  const navRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);

  // One mark that glides to the current item, instead of one that blinks in each
  useLayoutEffect(() => {
    const place = () => {
      const [box, mark] = [navRef.current, markRef.current];
      const item = box?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!box || !mark) return;
      mark.style.opacity = item ? '1' : '0';
      if (!item) return;
      mark.style.height = `${item.offsetHeight}px`;
      mark.style.transform = `translateY(${item.getBoundingClientRect().top - box.getBoundingClientRect().top}px)`;
      item.scrollIntoView({ block: 'nearest' });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [activePage, folded, pulse]);

  const fold = () => {
    setFolded(!folded);
    try {
      localStorage.setItem(MENU_KEY, folded ? 'aberto' : 'recolhido');
    } catch {
      // blocked storage: it lasts while the page is open
    }
  };

  const link = (item: NavItem) => {
    const active = item.pages.some((p) => p.key === activePage);
    const pending = pendingOf(item.pages, badges);
    const Icon = PAGE_ICONS[item.pages[0].key];
    // Opens straight on what is waiting for the user
    const target = item.pages.find((p) => (badges[p.key]?.count ?? 0) > 0) ?? item.pages[0];
    return (
      <a
        key={item.label}
        href={pageHref(target.key)}
        title={folded ? item.label : undefined}
        aria-current={active ? 'page' : undefined}
        className={`relative mx-3 flex items-center gap-3 rounded-box px-2.5 py-1.5 text-body transition-colors [@media(max-height:720px)]:py-1 ${
          active ? 'font-semibold text-on-nav-active' : 'text-nav-muted hover:text-on-nav'
        }`}
      >
        <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
        <span className={folded ? 'sr-only' : 'truncate'}>{item.label}</span>
        {pending > 0 && (
          <span
            className={`rounded-box bg-on-nav px-1.5 text-note font-semibold text-nav tabular-nums ${folded ? 'absolute -top-0.5 right-0' : 'ml-auto'}`}
            title={item.pages.map((p) => badges[p.key]?.label).filter(Boolean).join(', ')}
          >
            {pending}
            <span className="sr-only"> itens para ver</span>
          </span>
        )}
      </a>
    );
  };

  return (
    <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col bg-nav text-on-nav transition-[width] duration-200 lg:flex ${folded ? 'w-16' : 'w-60'}`}>
      <div className={`flex h-14 shrink-0 items-center ${folded ? 'justify-center' : 'justify-between pr-3 pl-5'}`}>
        {!folded && (
          <a href={pageHref('home')} className="text-lead font-semibold tracking-tight text-on-nav">
            CarteiraLab
          </a>
        )}
        <button
          type="button"
          onClick={fold}
          aria-expanded={!folded}
          aria-label={folded ? 'Abrir o menu' : 'Recolher o menu'}
          title={folded ? 'Abrir o menu' : 'Recolher o menu'}
          className="cursor-pointer rounded-box p-2 text-nav-muted hover:text-on-nav"
        >
          {folded ? <PanelLeftOpen className="h-4.5 w-4.5" /> : <PanelLeftClose className="h-4.5 w-4.5" />}
        </button>
      </div>
      <div ref={navRef} className="relative flex min-h-0 flex-1 flex-col">
        <span ref={markRef} aria-hidden="true" className="glide absolute inset-x-3 top-0 rounded-box bg-nav-active" />
        <nav aria-label="Menu principal" className="flex-1 overflow-y-auto pb-3 [scrollbar-color:var(--nav-line)_transparent] [scrollbar-width:thin]">
          {NAV_AREAS.filter((a) => a.key !== 'configuracoes').map((area, i) => {
            const items = navItems(area);
            return (
              <div key={area.key} role="group" aria-label={area.label} className={i > 0 ? 'mt-3 border-t border-nav-line pt-3 [@media(max-height:720px)]:mt-1.5 [@media(max-height:720px)]:pt-1.5' : ''}>
                {items.map(link)}
              </div>
            );
          })}
        </nav>
        {!folded && pulse && <DayMovers pulse={pulse} />}
        <div className="shrink-0 border-t border-nav-line py-2">
          <a
            href={terminalHref()}
            title={folded ? 'Terminal' : undefined}
            className="mx-3 flex items-center gap-3 rounded-box px-2.5 py-1.5 text-body text-nav-muted transition-colors hover:text-on-nav"
          >
            <Terminal className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            <span className={folded ? 'sr-only' : ''}>Terminal</span>
          </a>
          {navItems(NAV_AREAS[NAV_AREAS.length - 1]).map(link)}
        </div>
      </div>
    </aside>
  );
}

/** Phone and tablet: the areas at the bottom, within reach of the thumb. */
export function BottomBar({ activeArea, badges }: { activeArea: AreaKey; badges: NavBadges }) {
  return (
    <nav
      aria-label="Menu principal"
      className="fixed inset-x-0 bottom-0 z-30 flex bg-nav pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {NAV_AREAS.map((area) => {
        const Icon = AREA_ICONS[area.key];
        const active = area.key === activeArea;
        const pending = pendingOf(area.pages, badges);
        return (
          <a
            key={area.key}
            href={pageHref(area.pages[0].key)}
            aria-current={active ? 'true' : undefined}
            className={`relative m-1 flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-box py-1.5 text-note transition-colors ${
              active ? 'bg-nav-active font-semibold text-on-nav-active' : 'text-nav-muted'
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {area.shortLabel}
            {pending > 0 && (
              <span className="absolute top-0 left-1/2 ml-1.5 rounded-box bg-on-nav px-1 text-note font-semibold text-nav">
                {pending}
                <span className="sr-only"> itens para ver</span>
              </span>
            )}
          </a>
        );
      })}
    </nav>
  );
}

/** Phone and tablet: the subjects of the current area. */
export function AreaTabs({ area, activePage }: { area: NavArea; activePage: PageKey }) {
  const stripRef = useRef<HTMLElement | null>(null);
  const items = navItems(area);

  // Bring the current subject into the strip without moving the page
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && tab) strip.scrollLeft = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [activePage]);

  if (items.length < 2) return null;
  return (
    <nav ref={stripRef} aria-label={`Páginas de ${area.label}`} className="relative flex gap-1 overflow-x-auto border-b border-line bg-panel px-2 lg:hidden">
      {items.map((item) => {
        const active = item.pages.some((p) => p.key === activePage);
        return (
          <a
            key={item.label}
            href={pageHref(item.pages[0].key)}
            aria-current={active ? 'page' : undefined}
            className={`shrink-0 px-2.5 py-3 text-body whitespace-nowrap ${active ? 'font-semibold text-ink' : 'text-muted'}`}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}
