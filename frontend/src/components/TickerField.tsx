import { useId, useState, type KeyboardEvent } from 'react';
import { useMarketSearch } from '../hooks/useMarketSearch';
import type { ListedAsset } from '../types';
import { describeListed } from '../utils/listed';

interface TickerFieldProps {
  id: string;
  value: string;
  disabled: boolean;
  /** Fixed income and crypto are not in the catalogue. */
  suggest: boolean;
  onChange: (value: string) => void;
  onChoose: (item: ListedAsset) => void;
}

/** Code of the asset, with suggestions of everything listed on B3 and in the US. Any other code can still be typed. */
export function TickerField({ id, value, disabled, suggest, onChange, onChoose }: TickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const items = useMarketSearch(open && suggest ? value : '', 6);
  const shown = open && items.length > 0;

  const choose = (item: ListedAsset) => {
    onChoose(item);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const size = items.length + 1;
      setActive((prev) => ((prev + 1 + (e.key === 'ArrowDown' ? 1 : -1) + size) % size) - 1);
    } else if (e.key === 'Enter' && active >= 0 && items[active]) {
      e.preventDefault(); // chooses, and does not send the form
      choose(items[active]);
    } else if (e.key === 'Escape') {
      e.nativeEvent.stopImmediatePropagation(); // closes the list, and not the window
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        required
        disabled={disabled}
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        placeholder="Código ou nome: BBAS3, Apple, BTC"
        className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm uppercase placeholder:normal-case focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Ativos listados"
        hidden={!shown}
        className="absolute left-0 z-10 mt-1 w-[min(26rem,calc(100vw-5rem))] rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
      >
        {items.map((item, i) => (
          <li
            key={item.symbol}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()} // the field must not lose the focus before the click
            onClick={() => choose(item)}
            onMouseMove={() => setActive(i)}
            className={`flex cursor-pointer items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
              i === active ? 'bg-blue-700 text-white' : 'text-slate-700'
            }`}
          >
            <span className="w-14 shrink-0 font-bold">{item.ticker}</span>
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            <span className="shrink-0 text-[10px]">{describeListed(item)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
