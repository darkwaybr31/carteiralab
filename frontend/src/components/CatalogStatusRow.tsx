import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { CatalogStatus } from '../types';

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

export function CatalogStatusRow({ buttonClass }: { buttonClass: string }) {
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
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="max-w-xl">
        <h3 className="text-sm font-semibold text-slate-900">Catálogo de ativos</h3>
        <p role="status" className="mt-0.5 text-xs text-slate-500">
          {describe(status, failed)}
        </p>
      </div>
      <button
        type="button"
        disabled={updating}
        onClick={() => void read(api.syncCatalog())}
        className={`${buttonClass} disabled:opacity-50`}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${updating ? 'animate-spin' : ''}`} />
        Atualizar catálogo
      </button>
    </div>
  );
}
