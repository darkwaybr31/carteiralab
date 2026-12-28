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
  Percent,
  Scale,
  ScanSearch,
  Settings,
  ShieldCheck,
  Target,
  Terminal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { NAV_AREAS, pageHref, terminalHref, type AreaKey, type NavArea, type NavContext, type PageKey } from '../utils/navigation';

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

function Badge({ badge }: { badge: NavBadges[PageKey] }) {
  if (!badge || badge.count === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-rose-700 px-1.5 text-[10px] font-bold text-white" title={badge.label}>
      {badge.count}
      <span className="sr-only"> {badge.label}</span>
    </span>
  );
}

function PageLink({ pageKey, label, activePage, badges }: NavProps & { pageKey: PageKey; label: string }) {
  const Icon = PAGE_ICONS[pageKey];
  const active = activePage === pageKey;
  return (
    <a
      href={pageHref(pageKey)}
      aria-current={active ? 'page' : undefined}
      className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition lg:[@media(max-height:820px)]:py-1 ${
        active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {label}
      <Badge badge={badges[pageKey]} />
    </a>
  );
}

const CONTEXTS: Array<{ key: NavContext; label: string; home: PageKey }> = [
  { key: 'carteira', label: 'Carteira', home: 'home' },
  { key: 'mercado', label: 'Mercado', home: 'market' },
];

/** Computer: the pages of the side of the app in use, and the way to the other one. */
export function Sidebar({ activePage, badges, context }: NavProps & { context: NavContext }) {
  const areas = NAV_AREAS.filter((a) => a.context === context);
  const pendingIn = (key: NavContext) =>
    NAV_AREAS.filter((a) => a.context === key)
      .flatMap((a) => a.pages)
      .reduce((sum, p) => sum + (badges[p.key]?.count ?? 0), 0);
  return (
    <aside className="sticky top-0 hidden h-screen w-52 shrink-0 flex-col border-r border-slate-200/80 bg-white lg:flex">
      <a href={pageHref('home')} className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
          <TrendingUp className="h-4 w-4" />
        </span>
        <span className="text-sm font-bold tracking-tight text-slate-900">CarteiraLab</span>
      </a>
      <nav aria-label="Carteira ou mercado" className="mx-2.5 mb-3 flex shrink-0 rounded-xl bg-slate-100 p-1">
        {CONTEXTS.map((c) => {
          const active = c.key === context;
          const pending = active ? 0 : pendingIn(c.key);
          return (
            <a
              key={c.key}
              href={pageHref(c.home)}
              aria-current={active ? 'true' : undefined}
              className={`relative flex-1 rounded-lg py-1.5 text-center text-xs font-bold transition ${
                active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {c.label}
              {pending > 0 && (
                <span className="absolute -top-1 right-0.5 rounded-full bg-rose-700 px-1 text-[10px] font-bold text-white">
                  {pending}
                  <span className="sr-only"> itens para ver</span>
                </span>
              )}
            </a>
          );
        })}
      </nav>
      <nav aria-label="Menu principal" className="flex-1 space-y-3 overflow-y-auto px-2.5 pb-3">
        {areas.map((area) => (
          <div key={area.key} role="group" aria-label={area.label}>
            {area.pages.length > 1 && (
              <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{area.label}</div>
            )}
            {area.pages.map((page) => (
              <PageLink key={page.key} pageKey={page.key} label={page.label} activePage={activePage} badges={badges} />
            ))}
          </div>
        ))}
      </nav>
      <div className="shrink-0 space-y-1 border-t border-slate-100 p-2.5">
        <a
          href={terminalHref()}
          className="flex items-center gap-2.5 rounded-lg bg-amber-500 px-2.5 py-1.5 font-mono text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
        >
          <Terminal className="h-4 w-4" />
          Terminal
        </a>
        <PageLink pageKey="settings" label="Configurações" activePage={activePage === 'openbb' ? 'settings' : activePage} badges={badges} />
      </div>
    </aside>
  );
}

/** Phone and tablet: the areas at the bottom, within reach of the thumb. */
export function BottomBar({ activeArea, badges }: { activeArea: AreaKey; badges: NavBadges }) {
  return (
    <nav
      aria-label="Menu principal"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {NAV_AREAS.map((area) => {
        const Icon = AREA_ICONS[area.key];
        const active = area.key === activeArea;
        const pending = area.pages.reduce((sum, p) => sum + (badges[p.key]?.count ?? 0), 0);
        return (
          <a
            key={area.key}
            href={pageHref(area.pages[0].key)}
            aria-current={active ? 'true' : undefined}
            className={`relative flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-semibold ${
              active ? 'text-blue-700' : 'text-slate-600'
            }`}
          >
            <Icon className="h-5 w-5" />
            {area.shortLabel}
            {pending > 0 && (
              <span className="absolute top-1 left-1/2 ml-1.5 rounded-full bg-rose-700 px-1 text-[10px] font-bold text-white">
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

/** Phone and tablet: the pages of the current area. */
export function AreaTabs({ area, activePage, badges }: NavProps & { area: NavArea }) {
  const stripRef = useRef<HTMLElement | null>(null);

  // Bring the current tab into the strip without moving the page
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && tab) strip.scrollLeft = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [activePage]);

  if (area.pages.length < 2) return null;
  return (
    <nav ref={stripRef} aria-label={`Páginas de ${area.label}`} className="relative flex gap-1 overflow-x-auto border-b border-slate-200/80 bg-white px-3 py-2 lg:hidden">
      {area.pages.map((page) => (
        <div key={page.key} className="shrink-0">
          <PageLink pageKey={page.key} label={page.label} activePage={activePage} badges={badges} />
        </div>
      ))}
    </nav>
  );
}
