import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { CatalogStatus } from '../types';
import { SettingsRow } from './SettingsPage';

const CHECK_MS = 1500;
const count = (value: number) => value.toLocaleString('pt-BR');

function describe(status: CatalogStatus | null, failed: boolean): string {
  if (failed) return 'Não foi possível ler a situação do catálogo.';
  if (!status) return 'Carregando...';
  if (status.updating) return 'Baixando as listas da B3 e das bolsas dos EUA...';
  const parts = [
    status.b3 + status.us > 0
      ? `${count(status.b3)} ativos da B3 e ${count(status.us)} dos EUA, para a busca e o cadastro.`
      : 'Ainda não foi baixado. Ele traz os ativos da B3 e das bolsas dos EUA para a busca e o cadastro.',
  ];
  if (status.updated_at) parts.push(`Atualizado em ${new Date(status.updated_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`);
  if (status.failed) parts.push(`Não respondeu na última tentativa: ${status.failed}.`);
  return parts.join(' ');
}

export function CatalogStatusRow() {
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const updating = status?.updating ?? false;

  const read = (request: Promise<CatalogStatus>) =>
    request.then(
      (res) => {
        setStatus(res);
        setFailed(false);
      },
      () => setFailed(true)
    );

  useEffect(() => {
    void read(api.getCatalogStatus());
  }, []);
  useEffect(() => {
    if (!updating || failed) return;
    const timer = window.setInterval(() => void read(api.getCatalogStatus()), CHECK_MS);
    return () => window.clearInterval(timer);
  }, [updating, failed]);

  return (
    <SettingsRow title="Catálogo de ativos" text={<p role="status">{describe(status, failed)}</p>}>
      <button type="button" disabled={updating} onClick={() => void read(api.syncCatalog())} className="btn">
        {updating ? 'Atualizando...' : 'Atualizar catálogo'}
      </button>
    </SettingsRow>
  );
}
