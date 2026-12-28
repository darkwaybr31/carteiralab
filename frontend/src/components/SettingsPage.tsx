import type { ReactNode } from 'react';
import { pageHref, terminalHref } from '../utils/navigation';
import { CatalogStatusRow } from './CatalogStatusRow';
import { Section } from './Ui';

interface SettingsPageProps {
  valuesHidden: boolean;
  onToggleValues: () => void;
  onOpenBackup: () => void;
  onResetSeed: () => void;
}

export function SettingsRow({ title, text, children }: { title: string; text: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-t border-line py-3.5">
      <div className="max-w-prose min-w-0 flex-1 basis-72">
        <h3 className="text-body font-medium text-ink">{title}</h3>
        <div className="text-body text-muted">{text}</div>
      </div>
      {children}
    </li>
  );
}

export function SettingsPage({ valuesHidden, onToggleValues, onOpenBackup, onResetSeed }: SettingsPageProps) {
  return (
    <>
      <Section title="Seus dados">
        <ul>
          <SettingsRow title="Backup" text="Baixe, salve ou restaure tudo. Guarde uma cópia fora deste computador.">
            <button type="button" onClick={onOpenBackup} className="btn btn-primary">
              Abrir backup
            </button>
          </SettingsRow>
          <SettingsRow title="Privacidade" text="Esconde valores e quantidades da sua carteira. Preços de mercado, percentuais e campos de formulário continuam à vista.">
            <button type="button" onClick={onToggleValues} aria-pressed={valuesHidden} className="btn">
              {valuesHidden ? 'Mostrar valores' : 'Ocultar valores'}
            </button>
          </SettingsRow>
        </ul>
      </Section>
      <Section title="Aplicativo">
        <ul>
          <SettingsRow title="Aparência" text="Tema, modo claro ou escuro, cantos e espaçamento.">
            <a href={pageHref('appearance')} className="btn">
              Escolher aparência
            </a>
          </SettingsRow>
          <CatalogStatusRow />
          <SettingsRow title="Terminal" text="Gráficos, balanços, juros e opções, em uma tela separada.">
            <a href={terminalHref()} className="btn">
              Abrir Terminal
            </a>
          </SettingsRow>
          <SettingsRow title="OpenBB" text="Testa a conexão com o OpenBB, que traz dados ao vivo para o Terminal.">
            <a href={pageHref('openbb')} className="btn">
              Testar conexão
            </a>
          </SettingsRow>
        </ul>
      </Section>
      <Section title="Recomeçar">
        <ul>
          <SettingsRow title="Carregar a carteira de exemplo" text="Troca todos os seus ativos e transações por uma carteira fictícia. O app pede confirmação e salva uma cópia antes.">
            <button type="button" onClick={onResetSeed} className="btn border-loss! text-loss!">
              Substituir meus dados
            </button>
          </SettingsRow>
        </ul>
      </Section>
    </>
  );
}
