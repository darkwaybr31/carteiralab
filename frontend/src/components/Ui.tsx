import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal, SlidersHorizontal } from 'lucide-react';
import { itemOf, pageHref, type PageKey } from '../utils/navigation';

/** Name of the subject and, when it has more than one page, the way to the others. */
export function PageHead({ page, onCustomize, customizing = false }: { page: PageKey; onCustomize?: () => void; customizing?: boolean }) {
  const item = itemOf(page);
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <h1 className="text-head font-semibold text-ink">{item.label}</h1>
      {item.pages.length > 1 && (
        <nav aria-label={item.label} className="flex max-w-full gap-1 overflow-x-auto rounded-box bg-panel p-1">
          {item.pages.map((p) => {
            const current = p.key === page;
            return (
              <a
                key={p.key}
                href={pageHref(p.key)}
                aria-current={current ? 'page' : undefined}
                className={`rounded-box px-3 py-1 text-body whitespace-nowrap transition-colors ${
                  current ? 'bg-action font-medium text-on-action' : 'text-muted hover:bg-line hover:text-ink'
                }`}
              >
                {p.tab ?? p.label}
              </a>
            );
          })}
        </nav>
      )}
      {onCustomize && (
        <button type="button" aria-expanded={customizing} onClick={onCustomize} className="btn btn-quiet ml-auto text-muted">
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Personalizar
        </button>
      )}
    </header>
  );
}

/** One out of a few options, all in sight. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-box border border-line-strong bg-ground p-0.5">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`cursor-pointer rounded-box px-2.5 py-1 text-note font-medium whitespace-nowrap transition-colors ${
            value === key ? 'bg-action text-on-action' : 'text-muted hover:text-ink'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** A part of the page. On a panel it stands apart from the main text, as what goes beside it. */
export function Section({
  title,
  note,
  action,
  children,
  className = '',
  panel = false,
}: {
  title: string;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  panel?: boolean;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`min-w-0 ${panel ? 'rounded-block bg-panel p-5' : ''} ${className}`}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-lead font-semibold text-ink">
          {title}
        </h2>
        {action}
      </div>
      {note && <p className="mb-3 max-w-prose text-body text-muted">{note}</p>}
      {children}
    </section>
  );
}

/** Figures side by side, without boxes. */
export function Figures({ items }: { items: Array<{ label: string; value: ReactNode; note?: ReactNode }> }) {
  return (
    <dl className="flex flex-wrap justify-between gap-x-8 gap-y-3 after:flex-auto after:content-[''] xl:after:hidden">
      {items.map((item) => (
        <div key={item.label}>
          <dt className="text-note text-muted">{item.label}</dt>
          <dd className="text-lead font-semibold text-ink tabular-nums">{item.value}</dd>
          {item.note && <dd className="text-note text-muted tabular-nums">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Weight as a bar, with a mark on the target. The numbers are always written beside it. */
export function WeightBar({ value, target, max }: { value: number; target: number; max: number }) {
  const place = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div aria-hidden="true" className="relative h-1.5 w-full bg-line">
      <div className="grow h-full bg-accent" style={{ width: place(value) }} />
      <div className="absolute -top-1 h-3.5 w-0.5 bg-ink" style={{ left: `min(${place(target)}, calc(100% - 2px))` }} />
    </div>
  );
}

export interface MenuAction {
  label: string;
  run: () => void;
  danger?: boolean;
}

/** Less used actions of a row. */
export function RowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = place !== null;

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('button')?.focus();
    const close = () => setPlace(null);
    const onPointer = (e: PointerEvent) => {
      if (!listRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('scroll', close, true); // the list is fixed on the screen
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const toggle = () => {
    const box = buttonRef.current?.getBoundingClientRect();
    if (open || !box) return setPlace(null);
    const height = actions.length * 36 + 10;
    const top = box.bottom + height > window.innerHeight ? box.top - height : box.bottom + 2;
    setPlace({ top, right: document.documentElement.clientWidth - box.right });
  };
  const leave = () => {
    setPlace(null);
    buttonRef.current?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="btn btn-quiet -my-1.5 text-muted"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {place && (
        <div
          ref={listRef}
          role="menu"
          aria-label={label}
          style={place}
          onKeyDown={(e) => {
            const items = [...(listRef.current?.querySelectorAll('button') ?? [])];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'Escape' || e.key === 'Tab') {
              e.preventDefault();
              leave();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
            }
          }}
          className="fixed z-40 min-w-40 rounded-box border border-line-strong bg-ground py-1 text-left shadow-md"
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              onClick={() => {
                leave();
                action.run();
              }}
              className={`block w-full cursor-pointer px-3 py-2 text-left text-body font-normal hover:bg-panel ${action.danger ? 'text-loss' : 'text-ink'}`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
