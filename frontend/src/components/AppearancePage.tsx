import type { ReactNode } from 'react';
import { DEFAULT_APPEARANCE, THEMES, type Appearance, type ThemeKey } from '../utils/theme';
import { Choice, Section } from './Ui';

interface AppearancePageProps {
  value: Appearance;
  onChange: (value: Appearance) => void;
}

/** A small app drawn in the colours of the theme. */
function Preview() {
  return (
    <span aria-hidden="true" className="flex h-24 overflow-hidden border-b border-line bg-ground">
      <span className="flex w-1/4 flex-col gap-1.5 bg-nav p-2">
        <span className="h-1.5 w-3/4 bg-on-nav" />
        <span className="mt-1 h-3 rounded-[3px] bg-nav-active" />
        <span className="h-1 w-2/3 bg-nav-muted" />
        <span className="h-1 w-1/2 bg-nav-muted" />
        <span className="h-1 w-3/5 bg-nav-muted" />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-2">
        <span className="flex h-9 items-end gap-1 rounded-[3px] bg-hero p-1.5">
          <span className="mr-auto h-2 w-8 self-start bg-ink" />
          <span className="h-2 w-1.5 bg-accent" />
          <span className="h-3.5 w-1.5 bg-accent" />
          <span className="h-3 w-1.5 bg-accent" />
          <span className="h-5 w-1.5 bg-accent" />
        </span>
        <span className="flex items-center gap-2">
          <span className="h-1 flex-1 bg-line-strong" />
          <span className="h-1.5 w-4 bg-gain" />
        </span>
        <span className="flex items-center gap-2">
          <span className="h-1 flex-1 bg-line-strong" />
          <span className="h-1.5 w-3 bg-loss" />
        </span>
        <span className="mt-auto h-3 w-9 self-end rounded-[3px] bg-action" />
      </span>
    </span>
  );
}

function ThemeCard({ theme, label, hint, selected, onSelect, wide = false, children }: { theme: ThemeKey; label: string; hint: string; selected: boolean; onSelect: () => void; wide?: boolean; children?: ReactNode }) {
  return (
    <div
      data-theme={theme}
      className={`${wide ? 'xl:col-span-2 xl:flex' : ''} overflow-hidden rounded-block border bg-ground text-ink transition-shadow has-[input[type=radio]:focus-visible]:outline-2 has-[input[type=radio]:focus-visible]:outline-offset-2 has-[input[type=radio]:focus-visible]:outline-accent ${
        selected ? 'border-ink ring-1 ring-ink' : 'border-line-strong hover:border-ink'
      }`}
    >
      <label className={`block cursor-pointer ${wide ? 'xl:flex-1' : ''}`}>
        <Preview />
        <span className="flex items-start gap-2 p-3">
          <input type="radio" name="theme" value={theme} checked={selected} onChange={onSelect} className="mt-1 accent-(--accent)" />
          <span>
            <span className="block text-body font-semibold">{label}</span>
            <span className="block text-note text-muted">{hint}</span>
          </span>
        </span>
      </label>
      {children}
    </div>
  );
}

/** Everything about how the app looks. It changes at once, behind this page as well. */
export function AppearancePage({ value, onChange }: AppearancePageProps) {
  const set = (next: Partial<Appearance>) => onChange({ ...value, ...next });
  const option = (title: string, note: string, control: ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3">
      <div>
        <h3 className="text-body font-medium text-ink">{title}</h3>
        <p className="text-note text-muted">{note}</p>
      </div>
      {control}
    </div>
  );

  return (
    <>
      <Section title="Tema" note="Muda na hora, em todo o app. O Terminal tem cores próprias.">
        <div role="radiogroup" aria-label="Tema" className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {THEMES.map((t) => (
            <ThemeCard key={t.key} theme={t.key} label={t.label} hint={t.hint} selected={value.theme === t.key} onSelect={() => set({ theme: t.key })} />
          ))}
          <ThemeCard theme="proprio" wide label="Seu tema" hint="Escolha uma cor, e o app monta o resto" selected={value.theme === 'proprio'} onSelect={() => set({ theme: 'proprio' })}>
            <div className="flex gap-3 border-t border-line p-3 xl:w-48 xl:flex-col xl:border-t-0 xl:border-l">
              <label className="text-note text-muted">
                Cor
                <input
                  type="color"
                  value={value.color}
                  onChange={(e) => set({ theme: 'proprio', color: e.target.value })}
                  className="mt-1 block h-8 w-12 cursor-pointer border border-line-strong bg-ground p-0.5"
                />
              </label>
              <label className="flex-1 text-note text-muted">
                Menu
                <select value={value.menu} onChange={(e) => set({ theme: 'proprio', menu: e.target.value as Appearance['menu'] })} className="field mt-1">
                  <option value="vivo">Na sua cor</option>
                  <option value="escuro">Escuro</option>
                  <option value="claro">Claro</option>
                </select>
              </label>
            </div>
          </ThemeCard>
        </div>
        <p className="mt-3 max-w-prose text-note text-muted">
          No seu tema, o botão fica exatamente na cor escolhida. As outras são ajustadas para que todo texto continue fácil de ler.
        </p>
      </Section>

      <Section title="Ajustes">
        <div className="border-t border-line">
          {option(
            'Modo',
            'Automático segue o seu sistema.',
            <Choice label="Modo" value={value.mode} onChange={(mode) => set({ mode })} options={[['claro', 'Claro'], ['escuro', 'Escuro'], ['auto', 'Automático']]} />
          )}
          {option(
            'Cantos',
            'De botões, campos e blocos.',
            <Choice label="Cantos" value={value.corners} onChange={(corners) => set({ corners })} options={[['retos', 'Retos'], ['suaves', 'Suaves'], ['redondos', 'Redondos']]} />
          )}
          {option(
            'Espaçamento',
            'Altura das linhas das tabelas e distância entre os blocos.',
            <Choice label="Espaçamento" value={value.density} onChange={(density) => set({ density })} options={[['compacta', 'Compacto'], ['normal', 'Normal'], ['ampla', 'Amplo']]} />
          )}
        </div>
        <button type="button" onClick={() => onChange(DEFAULT_APPEARANCE)} className="btn mt-4">
          Voltar ao padrão
        </button>
      </Section>
    </>
  );
}
