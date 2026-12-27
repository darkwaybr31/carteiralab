import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { B3ImportPreviewResponse, B3ImportRow, TxType } from '../types';
import { formatBRL, formatDateBR } from '../utils/format';

interface B3ImportModalProps {
  onClose: () => void;
  onImported: (summaryMsg: string) => Promise<void>;
}

const TX_LABEL: Record<TxType, { label: string; style: string }> = {
  buy: { label: 'Compra', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  sell: { label: 'Venda', style: 'bg-rose-50 text-rose-700 border-rose-200' },
  dividend: { label: 'Provento', style: 'bg-amber-50 text-amber-700 border-amber-200' },
  jcp: { label: 'JCP', style: 'bg-amber-50 text-amber-700 border-amber-200' },
  split: { label: 'Desdobr./Grup.', style: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  bonus: { label: 'Bonificação', style: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
};

const SAMPLE_B3_CSV = [
  'Entrada/Saída;Data;Movimentação;Produto;Instituição;Quantidade;Preço unitário;Valor da Operação',
  'Credito;15/01/2025;Transferência - Liquidação;WEGE3F - WEG S.A.;CORRETORA;10;R$ 51,80;R$ 518,00',
  'Credito;18/02/2025;Dividendo;ITUB4 - ITAU UNIBANCO HOLDING S.A.;CORRETORA;100;R$ 0,45;R$ 45,00',
  'Credito;10/03/2025;Rendimento;HGLG11 - CSHG LOGÍSTICA FII;CORRETORA;25;R$ 1,10;R$ 27,50',
  'Credito;20/03/2025;Bonificação em Ativos;ITUB4 - ITAU UNIBANCO HOLDING S.A.;CORRETORA;5;R$ 15,00;R$ 75,00',
].join('\n');

export function B3ImportModal({ onClose, onImported }: B3ImportModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<B3ImportPreviewResponse | null>(null);
  const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
  // Split factors as typed by the user, keyed by row
  const [factors, setFactors] = useState<Record<number, string>>({});
  const [createMissing, setCreateMissing] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const processFile = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler arquivo local.'));
        reader.readAsDataURL(file);
      });
      const res = await api.previewB3Import({
        filename: file.name,
        content_base64: b64,
      });
      setPreview(res);
      const sel: Record<number, boolean> = {};
      for (const r of res.rows) {
        sel[r.row_index] = !r.is_duplicate && !r.needs_review;
      }
      setSelectedRows(sel);
      setFactors(
        Object.fromEntries(
          res.rows
            .filter((r) => r.tx_type === 'split')
            .map((r) => [r.row_index, r.quantity === 1 ? '' : String(r.quantity).replace('.', ',')])
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao processar arquivo B3.');
    } finally {
      setLoading(false);
    }
  };

  const factorOf = (r: B3ImportRow) => Number((factors[r.row_index] ?? '').replace(',', '.'));
  const hasValidFactor = (r: B3ImportRow) => {
    const factor = factorOf(r);
    return Number.isFinite(factor) && factor > 0 && factor !== 1;
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void processFile(f);
  };

  const handleDownloadSample = () => {
    const blob = new Blob(['\uFEFF' + SAMPLE_B3_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'exemplo_movimentacao_b3.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCommit = async () => {
    if (!preview) return;
    // Selecting a row marked for review is the user's confirmation.
    const chosen: B3ImportRow[] = preview.rows
      .filter((r) => selectedRows[r.row_index])
      .map((r) => ({
        ...r,
        needs_review: false,
        quantity: r.tx_type === 'split' ? factorOf(r) : r.quantity,
      }));
    if (chosen.length === 0) {
      setError('Selecione pelo menos uma linha para importar.');
      return;
    }
    setCommitting(true);
    setError(null);
    try {
      const res = await api.commitB3Import({
        rows: chosen,
        skip_duplicates: skipDuplicates,
        create_missing_assets: createMissing,
      });
      const msg = `B3 importada: ${res.transactions_created} transação(ões), ${res.assets_created.length} novo(s) ativo(s), ${res.duplicates_skipped} duplicata(s) ignorada(s).`;
      await onImported(msg);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar transações da B3.');
    } finally {
      setCommitting(false);
    }
  };

  const chosenCount = preview
    ? preview.rows.filter((r) => selectedRows[r.row_index]).length
    : 0;
  const pendingReview = preview
    ? preview.rows.filter((r) => r.needs_review && !selectedRows[r.row_index]).length
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Importador B3 — Área do Investidor (CSV / XLSX)
              </h3>
              <p className="text-xs text-slate-500">
                Aceita relatórios de <strong>Negociação</strong> e <strong>Movimentação</strong> com deduplicação, fracionários (F), desdobramentos e bonificações
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!preview ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileRef.current?.click()}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition cursor-pointer ${
                  dragging
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                <Upload className="h-9 w-9 text-slate-400" />
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  {loading
                    ? 'Analisando arquivo B3...'
                    : 'Arraste seu arquivo .csv ou .xlsx da B3 aqui (ou clique para selecionar)'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Processamento 100% local — seus dados nunca saem do computador
                </p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void processFile(f);
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                <span>Quer testar o importador agora com um extrato no padrão oficial B3?</span>
                <button
                  type="button"
                  onClick={handleDownloadSample}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar CSV Exemplo B3
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] text-slate-500">Formato Detectado</div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {preview.detected_format === 'negociacao_b3'
                      ? 'Negociação B3'
                      : preview.detected_format === 'movimentacao_b3'
                        ? 'Movimentação B3'
                        : 'Genérico B3'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-emerald-50/70 p-3">
                  <div className="text-[11px] text-emerald-700">Linhas Válidas</div>
                  <div className="mt-0.5 text-sm font-bold text-emerald-900 tabular-nums">
                    {preview.valid_rows}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-amber-50/70 p-3">
                  <div className="text-[11px] text-amber-700">Duplicatas Detectadas</div>
                  <div className="mt-0.5 text-sm font-bold text-amber-900 tabular-nums">
                    {preview.duplicate_rows}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-indigo-50/70 p-3">
                  <div className="text-[11px] text-indigo-700">Novos Ativos</div>
                  <div className="mt-0.5 truncate text-sm font-bold text-indigo-900">
                    {preview.new_assets_to_create.length > 0
                      ? preview.new_assets_to_create.join(', ')
                      : 'Nenhum (todos cadastrados)'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createMissing}
                      onChange={(e) => setCreateMissing(e.target.checked)}
                    />
                    Criar ativos ausentes automaticamente
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                    />
                    Ignorar duplicatas automaticamente
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setError(null);
                  }}
                  className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  Escolher outro arquivo
                </button>
              </div>

              {preview.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <div className="font-semibold">Avisos do parser ({preview.warnings.length}):</div>
                  <ul className="mt-1 list-disc pl-4 space-y-0.5">
                    {preview.warnings.slice(0, 5).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {pendingReview > 0 && (
                <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <strong>{pendingReview} linha(s) para revisar</strong> não serão importadas até você marcá-las. Leia o
                  aviso de cada uma antes.
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                      <th className="px-3 py-2.5">Importar</th>
                      <th className="px-3 py-2.5">Data</th>
                      <th className="px-3 py-2.5">Tipo</th>
                      <th className="px-3 py-2.5">Ticker</th>
                      <th className="px-3 py-2.5 text-right">Qtd / Fator</th>
                      <th className="px-3 py-2.5 text-right">Preço Unit.</th>
                      <th className="px-3 py-2.5 text-right">Total (BRL)</th>
                      <th className="px-3 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.rows.map((r) => {
                      const badge = TX_LABEL[r.tx_type];
                      return (
                        <tr
                          key={r.row_index}
                          className={r.is_duplicate ? 'bg-slate-50/70 opacity-60' : 'hover:bg-slate-50/50'}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              aria-label={`Importar linha ${r.row_index}: ${badge.label} de ${r.ticker}`}
                              checked={!!selectedRows[r.row_index]}
                              disabled={r.tx_type === 'split' && !hasValidFactor(r)}
                              onChange={(e) =>
                                setSelectedRows((prev) => ({
                                  ...prev,
                                  [r.row_index]: e.target.checked,
                                }))
                              }
                            />
                          </td>
                          <td className="px-3 py-2 tabular-nums">{formatDateBR(r.trade_date)}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.style}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-bold text-slate-900">
                            {r.ticker}
                            {!r.asset_exists && (
                              <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                novo
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {r.tx_type === 'split' ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Fator de ${r.ticker} em ${formatDateBR(r.trade_date)}`}
                                placeholder="fator"
                                value={factors[r.row_index] ?? ''}
                                onChange={(e) => {
                                  // A new factor must be confirmed again.
                                  setFactors((prev) => ({ ...prev, [r.row_index]: e.target.value }));
                                  setSelectedRows((prev) => ({ ...prev, [r.row_index]: false }));
                                }}
                                className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs text-slate-900"
                              />
                            ) : (
                              r.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 6 })
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {r.tx_type === 'split' ? '—' : formatBRL(r.unit_price)}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {r.tx_type === 'split' ? 'Ajuste PM' : formatBRL(r.total_brl)}
                          </td>
                          <td className="px-3 py-2">
                            {r.is_duplicate ? (
                              <span className="text-[11px] font-semibold text-amber-700">
                                Duplicata
                                {r.warning && <span className="block max-w-56 font-normal">{r.warning}</span>}
                              </span>
                            ) : r.warning ? (
                              <span className="block max-w-56 text-[11px] text-amber-700">
                                <strong>{r.needs_review ? 'Revisar: ' : 'Atenção: '}</strong>
                                {r.warning}
                              </span>
                            ) : r.tx_type === 'split' ? (
                              <span className="block max-w-56 text-[11px] text-slate-600">{r.notes}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" /> Pronto
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Cancelar
          </button>
          {preview && (
            <button
              type="button"
              disabled={committing || chosenCount === 0}
              onClick={handleCommit}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {committing ? 'Importando...' : `Confirmar Importação (${chosenCount})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
