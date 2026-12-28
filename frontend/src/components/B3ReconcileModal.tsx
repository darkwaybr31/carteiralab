import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, X } from 'lucide-react';
import { api } from '../api/client';
import type { B3Reconciliation, B3ReconciliationRow, B3ReconciliationStatus } from '../types';
import { formatBRL, formatDateBR } from '../utils/format';
import { maskAmount } from '../utils/privacy';

interface B3ReconcileModalProps {
  /** Changes whenever the portfolio does, so the comparison runs again after each correction. */
  portfolioVersion: number;
  onRegister: (row: B3ReconciliationRow) => void;
  onClose: () => void;
}

const STATUS: Record<B3ReconciliationStatus, { label: string; style: string }> = {
  quantidade: { label: 'Quantidade diferente', style: 'bg-rose-50 text-rose-700' },
  so_b3: { label: 'Só na B3', style: 'bg-rose-50 text-rose-700' },
  so_app: { label: 'Só no app', style: 'bg-rose-50 text-rose-700' },
  valor: { label: 'Valor diferente', style: 'bg-amber-50 text-amber-700' },
  em_liquidacao: { label: 'Em liquidação', style: 'bg-blue-50 text-blue-700' },
  ok: { label: 'Confere', style: 'bg-emerald-50 text-emerald-700' },
  corretora: { label: 'Outra corretora', style: 'bg-amber-50 text-amber-800' },
};

const quantity = (value: number) => maskAmount(value.toLocaleString('pt-BR', { maximumFractionDigits: 6 }));

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(file);
  });

export function B3ReconcileModal({ portfolioVersion, onRegister, onClose }: B3ReconcileModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [date, setDate] = useState('');
  const [result, setResult] = useState<B3Reconciliation | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const compare = useCallback(async (source: { name: string; content: string }, day: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.reconcileB3({
        filename: source.name,
        content_base64: source.content,
        reference_date: day || null,
      });
      setResult(res);
      setDate(res.reference_date);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Não foi possível comparar.');
    } finally {
      setLoading(false);
    }
  }, []);

  const lastVersion = useRef(portfolioVersion);
  useEffect(() => {
    if (lastVersion.current === portfolioVersion) return;
    lastVersion.current = portfolioVersion;
    if (file) void compare(file, date);
  }, [portfolioVersion, file, date, compare]);

  const handleFile = async (chosen: File) => {
    try {
      const source = { name: chosen.name, content: await readBase64(chosen) };
      setFile(source);
      await compare(source, '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ler o arquivo.');
    }
  };

  const rows = result?.rows.filter((r) => showAll || (r.status !== 'ok' && r.status !== 'em_liquidacao')) ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reconcile-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div>
            <h3 id="reconcile-title" className="text-base font-semibold text-slate-900">
              Conferir com a B3
            </h3>
            <p className="text-xs text-slate-500">
              Compara as quantidades da B3 com as da carteira. Nada é alterado sem você lançar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar conferência"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-6 text-xs">
          <div className="flex flex-wrap items-end gap-3">
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx"
              aria-label="Arquivo de Posição da B3"
              className="hidden"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                if (chosen) void handleFile(chosen);
              }}
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="h-4 w-4" />
              {loading ? 'Comparando...' : file ? 'Trocar arquivo' : 'Escolher arquivo'}
            </button>
            {file && (
              <label htmlFor="reconcile-date" className="font-semibold text-slate-700">
                Data do extrato
                <input
                  id="reconcile-date"
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    if (e.target.value) void compare(file, e.target.value);
                  }}
                  className="ml-2 rounded-lg border border-slate-300 px-2 py-1.5 font-normal tabular-nums"
                />
              </label>
            )}
          </div>

          {!file && (
            <ol className="list-decimal space-y-1 pl-5 text-slate-600">
              <li>Entre na Área do Investidor da B3 (investidor.b3.com.br).</li>
              <li>Abra Extratos, escolha Posição e baixe em Excel.</li>
              <li>Envie o arquivo aqui sem mudar o nome: a data do extrato está nele.</li>
            </ol>
          )}

          {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-rose-700">{error}</div>}

          {result && (
            <>
              {result.warnings.map((w) => (
                <div key={w} className="rounded-xl bg-amber-50 px-3 py-2 text-amber-800">
                  {w}
                </div>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-700">
                  Em {formatDateBR(result.reference_date)}: <strong>{result.matched}</strong>{' '}
                  {result.matched === 1 ? 'ativo confere' : 'ativos conferem'} e <strong>{result.differences}</strong>{' '}
                  {result.differences === 1 ? 'precisa' : 'precisam'} de atenção.
                </p>
                <label htmlFor="reconcile-all" className="inline-flex items-center gap-1.5 text-slate-600">
                  <input
                    id="reconcile-all"
                    type="checkbox"
                    checked={showAll}
                    onChange={(e) => setShowAll(e.target.checked)}
                  />
                  Mostrar os que conferem
                </label>
              </div>

              {result.differences === 0 && !showAll && (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-4 text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Tudo confere com a B3.
                </div>
              )}

              {rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase text-slate-500">
                        <th className="py-2 pr-3">Ativo</th>
                        <th className="px-3 py-2 text-right">B3</th>
                        <th className="px-3 py-2 text-right">App</th>
                        <th className="px-3 py-2">Situação</th>
                        <th className="py-2 pl-3 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((r) => (
                        <tr key={`${r.ticker}-${r.asset_id}`}>
                          <td className="py-2.5 pr-3 align-top">
                            <strong className="text-slate-900">{r.ticker}</strong>
                            {r.institutions.length > 0 && (
                              <div className="text-[11px] text-slate-500">{r.institutions.join(' + ')}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right align-top text-slate-700">
                            {r.is_bond && r.status !== 'so_b3' ? formatOptional(r.b3_value_brl) : quantity(r.b3_quantity)}
                          </td>
                          <td className="px-3 py-2.5 text-right align-top text-slate-700">
                            {r.is_bond && r.status !== 'so_b3' ? formatOptional(r.app_value_brl) : quantity(r.app_quantity)}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS[r.status].style}`}>
                              {STATUS[r.status].label}
                            </span>
                            {r.note && <div className="mt-1 max-w-sm text-[11px] text-slate-500">{r.note}</div>}
                            {r.by_broker.length > 0 && (
                              <ul className="mt-1 text-[11px] text-slate-700">
                                {r.by_broker.map((b) => (
                                  <li key={b.broker ?? ''}>
                                    <strong>{b.broker}</strong>: {quantity(b.b3_quantity)} na B3, {quantity(b.app_quantity)} no app
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 text-right align-top">
                            {r.suggested_type && (
                              <button
                                type="button"
                                onClick={() => onRegister(r)}
                                aria-label={`Lançar a diferença de ${r.ticker}`}
                                className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
                              >
                                Lançar
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {result.outside_b3.length > 0 && (
                <p className="text-slate-500">
                  Fora da comparação, por não ficarem na B3: {result.outside_b3.join(', ')}.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function formatOptional(value: number | null): string {
  return value === null ? '—' : formatBRL(value);
}
