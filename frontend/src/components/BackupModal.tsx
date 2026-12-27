import { useCallback, useEffect, useRef, useState } from 'react';
import { Database, Download, Plus, RotateCcw, Upload, X } from 'lucide-react';
import { api } from '../api/client';
import type { BackupInfo } from '../types';
import { formatDecimal } from '../utils/format';

interface BackupModalProps {
  onClose: () => void;
  onRestored: () => Promise<void>;
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${formatDecimal(bytes / 1024 / 1024, 1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;

const secondaryBtn =
  'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 cursor-pointer';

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-slate-500" />
            <div>
              <h3 id="backup-title" className="text-base font-semibold text-slate-900">
                Backup dos dados
              </h3>
              <p className="text-xs text-slate-500">
                Inclui carteira, transações, diário, alertas e configurações
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Fechar"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <a href={api.getBackupDownloadUrl()} download className={secondaryBtn}>
              <Download className="h-3.5 w-3.5" />
              Baixar backup
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.createBackup();
                  await load();
                })
              }
              className={secondaryBtn}
            >
              <Plus className="h-3.5 w-3.5" />
              Salvar cópia neste computador
            </button>
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={secondaryBtn}>
              <Upload className="h-3.5 w-3.5" />
              Restaurar de arquivo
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

          <div>
            <h4 className="text-xs font-semibold text-slate-700">Cópias neste computador</h4>
            {backups === null ? (
              !error && <p className="mt-2 text-xs text-slate-500">Carregando...</p>
            ) : backups.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                Nenhuma cópia ainda. O app cria uma antes de restaurar um backup ou a carteira de exemplo.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {backups.map((b) => {
                  const when = new Date(b.created_at).toLocaleString('pt-BR');
                  return (
                    <li
                      key={b.name}
                      className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 tabular-nums">{when}</div>
                        <div className="text-slate-500">
                          {b.reason_label} · {formatSize(b.size_bytes)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => restore(b.name, `a cópia de ${when}`)}
                        aria-label={`Restaurar a cópia de ${when}`}
                        className={secondaryBtn}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restaurar
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
