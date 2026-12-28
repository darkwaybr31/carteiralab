import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Search } from 'lucide-react';
import { useMarketSearch } from '../hooks/useMarketSearch';
import { describeListed } from '../utils/listed';
import { typedAsset, terminalSuggestions } from '../utils/terminalCommands';

interface TerminalCommandBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  activeSymbol: string;
  assets: Array<{ symbol: string; label: string; desc: string }>;
  dark: boolean;
  onExecute: (command: string) => void;
}

/** Command line with suggestions: arrows choose, Enter runs, Tab completes, Esc closes. */
export function TerminalCommandBar({ inputRef, activeSymbol, assets, dark, onExecute }: TerminalCommandBarProps) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(-1); // -1: what was typed
  const listId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const listed = useMarketSearch(open ? typedAsset(text) : '', 6);
  const suggestions = useMemo(() => {
    if (!open) return [];
    const known = new Set(assets.map((a) => a.symbol));
    const others = listed
      .filter((a) => !known.has(a.symbol))
      .map((a) => ({ symbol: a.symbol, label: a.ticker, desc: `${a.name} · ${describeListed(a)}`, found: true }));
    return terminalSuggestions(text, activeSymbol, [...assets, ...others]);
  }, [open, text, activeSymbol, assets, listed]);
  const shown = suggestions.length > 0;

  const run = (command: string) => {
    if (!command.trim()) return;
    onExecute(command);
    setText('');
    setOpen(false);
    setChosen(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      // One more position than suggestions: the text typed is also a choice
      const size = suggestions.length + 1;
      setChosen((prev) => ((prev + 1 + (e.key === 'ArrowDown' ? 1 : -1) + size) % size) - 1);
    } else if (e.key === 'Tab' && !e.shiftKey && shown && chosen >= 0) {
      e.preventDefault();
      setText(`${suggestions[chosen].command} `);
      setChosen(-1);
    } else if (e.key === 'Escape') {
      if (open) setOpen(false);
      else setText('');
      setChosen(-1);
    }
  };

  return (
    <div className="relative max-w-xl flex-1">
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          run(suggestions[chosen]?.command ?? text);
        }}
        onBlur={(e) => {
          if (!formRef.current?.contains(e.relatedTarget)) setOpen(false);
        }}
        className="flex items-center"
      >
        <div className="relative w-full">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-amber-500" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Linha de comando do Terminal"
            aria-expanded={shown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown && chosen >= 0 ? `${listId}-${chosen}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={text}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
              setChosen(-1);
            }}
            placeholder="Comando: ITUB4 FA | WEGE3 RV | YCRV | MOST | WEGE3 COMP IBOV  [/]"
            className={`w-full rounded-l-lg border py-1.5 pr-3 pl-9 font-mono text-xs font-semibold uppercase tracking-wide focus:outline-none ${
              dark
                ? 'border-[#253147] bg-[#06090f] text-amber-300 placeholder:text-slate-500 focus:border-amber-500'
                : 'border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
            }`}
          />
        </div>
        <button
          type="submit"
          className="cursor-pointer rounded-r-lg bg-amber-500 px-3.5 py-1.5 font-mono text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
        >
          GO
        </button>
      </form>

      <ul
        id={listId}
        role="listbox"
        aria-label="Sugestões de comando"
        hidden={!shown}
        className={`absolute right-0 left-0 z-40 mt-1 rounded-xl border p-1.5 font-mono text-[11px] shadow-2xl ${
          dark ? 'border-[#253147] bg-[#0b101b]' : 'border-slate-200 bg-white'
        }`}
      >
        {suggestions.map((s, i) => (
          <li
            key={s.command}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === chosen}
            onMouseDown={(e) => e.preventDefault()} // keeps the focus on the command line
            onClick={() => run(s.command)}
            onMouseMove={() => setChosen(i)}
            className={`flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 ${
              i === chosen ? 'bg-amber-500 text-slate-950' : dark ? 'text-amber-300' : 'text-slate-900'
            }`}
          >
            <span className="shrink-0 font-bold">{s.command}</span>
            <span className={`truncate text-[10px] ${i === chosen ? '' : dark ? 'text-slate-400' : 'text-slate-600'}`}>{s.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
