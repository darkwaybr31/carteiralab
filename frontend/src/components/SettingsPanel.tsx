import { Database, Eye, EyeOff, FlaskConical, Moon, RotateCcw, Sun, Terminal } from 'lucide-react';
import type { ReactNode } from 'react';
import { pageHref, terminalHref } from '../utils/navigation';
import { CatalogStatusRow } from './CatalogStatusRow';

interface SettingsPanelProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  valuesHidden: boolean;
  onToggleValues: () => void;
  onOpenBackup: () => void;
  onResetSeed: () => void;
}

const BUTTON =
  'inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer';

function Row({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="max-w-xl">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{text}</p>
      </div>
      {children}
    </div>
  );
}

export function SettingsPanel({
  darkMode,
  onToggleDarkMode,
  valuesHidden,
  onToggleValues,
  onOpenBackup,
  onResetSeed,
}: SettingsPanelProps) {
  return (
    <div className="space-y-5">
      <section className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <Row title="Aparência" text={`O app está no modo ${darkMode ? 'escuro' : 'claro'}. O Terminal tem um botão próprio.`}>
          <button type="button" onClick={onToggleDarkMode} className={BUTTON}>
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            Usar modo {darkMode ? 'claro' : 'escuro'}
          </button>
        </Row>
        <Row
          title="Privacidade"
          text="Oculta valores e quantidades da sua carteira nas telas. Preços de mercado, percentuais e campos de formulário continuam visíveis."
        >
          <button type="button" onClick={onToggleValues} aria-pressed={valuesHidden} className={BUTTON}>
            {valuesHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {valuesHidden ? 'Mostrar valores' : 'Ocultar valores'}
          </button>
        </Row>
        <Row title="Backup" text="Baixe, salve ou restaure todos os dados. Guarde uma cópia fora deste computador.">
          <button type="button" onClick={onOpenBackup} className={BUTTON}>
            <Database className="h-3.5 w-3.5" />
            Abrir backup
          </button>
        </Row>
        <CatalogStatusRow buttonClass={BUTTON} />
        <Row title="Terminal" text="Gráficos, balanços, pares, juros e opções, em uma tela separada.">
          <a href={terminalHref()} className={BUTTON}>
            <Terminal className="h-3.5 w-3.5" />
            Abrir Terminal
          </a>
        </Row>
        <Row title="OpenBB Lab" text="Testa a conexão com o OpenBB, usado para dados ao vivo no Terminal.">
          <a href={pageHref('openbb')} className={BUTTON}>
            <FlaskConical className="h-3.5 w-3.5" />
            Abrir OpenBB Lab
          </a>
        </Row>
      </section>

      <section className="rounded-2xl border border-rose-200 bg-white shadow-xs">
        <Row
          title="Restaurar carteira de exemplo"
          text="Substitui todos os seus ativos e transações pela carteira fictícia. O app pede confirmação e salva uma cópia antes."
        >
          <button
            type="button"
            onClick={onResetSeed}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Substituir meus dados
          </button>
        </Row>
      </section>
    </div>
  );
}
