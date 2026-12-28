import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { BackupInfo } from '../types';
import { formatDecimal } from '../utils/format';
import { Dialog } from './Dialog';

interface BackupModalProps {
  onClose: () => void;
  onRestored: () => Promise<void>;
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${formatDecimal(bytes / 1024 / 1024, 1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;

export function BackupModal({ onClose, onRestored }: BackupModalProps) {
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => setBackups(await api.getBackups()), []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível concluir a operação.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load().catch((err) => setError(err instanceof Error ? err.message : 'Erro ao listar backups.'));
  }, [load]);

  const restore = (source: File | string, label: string) => {
    if (
      !window.confirm(
        `Restaurar ${label}? Todos os dados atuais serão substituídos. Uma cópia deles será salva antes.`
      )
    ) {
      return;
    }
    void run(async () => {
      await api.restoreBackup(source);
      await onRestored();
    });
  };

  return (
    <Dialog title="Backup" onClose={() => !busy && onClose()}>
      <div className="space-y-6">
        {error && (
          <p role="alert" className="rounded-box bg-warn-soft p-3 text-body text-ink">
            {error}
          </p>
        )}
        <div>
          <a href={api.getBackupDownloadUrl()} download className="btn btn-primary">
            Baixar backup
          </a>
          <p className="mt-2 text-body text-muted">Leva tudo: carteira, transações, diário, alertas e regras. Guarde fora deste computador. O arquivo não tem senha.</p>
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-body font-semibold text-ink">Cópias neste computador</h3>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.createBackup();
                  await load();
                })
              }
              className="btn"
            >
              Salvar uma cópia agora
            </button>
          </div>
          {backups === null ? (
            !error && <p className="mt-2 text-body text-muted">Carregando...</p>
          ) : backups.length === 0 ? (
            <p className="mt-2 text-body text-muted">Nenhuma ainda. O app cria uma antes de restaurar um backup ou a carteira de exemplo.</p>
          ) : (
            <ul className="mt-2 max-h-72 overflow-y-auto">
              {backups.map((b) => {
                const when = new Date(b.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
                return (
                  <li key={b.name} className="flex items-center justify-between gap-3 border-t border-line py-2 text-body">
                    <div>
                      <p className="font-medium text-ink tabular-nums">{when}</p>
                      <p className="text-note text-muted">
                        {b.reason_label}, {formatSize(b.size_bytes)}
                      </p>
                    </div>
                    <button type="button" disabled={busy} onClick={() => restore(b.name, `a cópia de ${when}`)} aria-label={`Restaurar a cópia de ${when}`} className="btn">
                      Restaurar
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="border-t border-line pt-4">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="btn">
            Restaurar de um arquivo
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".db"
            aria-label="Arquivo de backup"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) restore(file, `o arquivo ${file.name}`);
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}
