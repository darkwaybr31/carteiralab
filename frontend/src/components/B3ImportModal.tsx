import { useRef, useState } from 'react';
import { api } from '../api/client';
import type { B3ImportPreviewResponse, B3ImportRow } from '../types';
import { formatBRL, formatDateBR } from '../utils/format';
import { Dialog } from './Dialog';
import { TX_KIND } from './TransactionsTable';

interface B3ImportModalProps {
  onClose: () => void;
  onImported: (summaryMsg: string) => Promise<void>;
}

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
      const msg = [
        `${res.transactions_created} ${res.transactions_created === 1 ? 'lançamento importado' : 'lançamentos importados'}`,
        res.assets_created.length > 0 && `${res.assets_created.length} ${res.assets_created.length === 1 ? 'ativo novo' : 'ativos novos'}`,
        res.duplicates_skipped > 0 && `${res.duplicates_skipped} já ${res.duplicates_skipped === 1 ? 'existia' : 'existiam'}`,
      ]
        .filter(Boolean)
        .join(', ') + '.';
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

  const formats: Record<string, string> = { negociacao_b3: 'Extrato de Negociação', movimentacao_b3: 'Extrato de Movimentação' };

  return (
    <Dialog
      title="Importar da B3"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancelar
          </button>
          {preview && (
            <button type="button" disabled={committing || chosenCount === 0} onClick={handleCommit} className="btn btn-primary">
              {committing ? 'Importando...' : `Importar ${chosenCount} ${chosenCount === 1 ? 'linha' : 'linhas'}`}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-5 text-body text-ink">
        {error && (
          <p role="alert" className="rounded-box bg-warn-soft p-3">
            {error}
          </p>
        )}
        {!preview ? (
          <>
            <button
              type="button"
              disabled={loading}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileRef.current?.click()}
              className={`block w-full cursor-pointer rounded-block border-2 border-dashed p-10 text-center transition-colors ${dragging ? 'border-accent bg-accent-soft' : 'border-line-strong bg-panel hover:border-ink'}`}
            >
              <span className="block text-lead font-semibold">{loading ? 'Lendo o arquivo...' : 'Escolha o arquivo, ou solte aqui'}</span>
              <span className="mt-1 block text-muted">Negociação ou Movimentação, em .xlsx ou .csv. O arquivo não sai do seu computador.</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              aria-label="Arquivo da B3"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void processFile(f);
              }}
            />
            <p className="text-muted">
              Baixe o extrato na Área do Investidor (investidor.b3.com.br). Para compras e vendas, prefira o de Negociação: ele traz a data do negócio, que define o mês do imposto.{' '}
              <button type="button" onClick={handleDownloadSample} className="link cursor-pointer">
                Baixar um exemplo
              </button>
            </p>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
              <p>
                <strong className="font-semibold">{formats[preview.detected_format] ?? 'Extrato'}</strong>: {preview.valid_rows} {preview.valid_rows === 1 ? 'linha lida' : 'linhas lidas'}
                {preview.duplicate_rows > 0 && `, ${preview.duplicate_rows} já ${preview.duplicate_rows === 1 ? 'lançada' : 'lançadas'}`}.
                {preview.new_assets_to_create.length > 0 && ` Ativos novos: ${preview.new_assets_to_create.join(', ')}.`}
              </p>
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setError(null);
                }}
                className="link cursor-pointer"
              >
                Escolher outro arquivo
              </button>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} />
                Cadastrar os ativos que faltam
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} />
                Pular o que já foi lançado
              </label>
            </div>
            {preview.warnings.length > 0 && (
              <ul className="space-y-1 border-l-2 border-warn pl-3">
                {preview.warnings.slice(0, 5).map((w) => (
                  <li key={w}>{w}</li>
                ))}
                {preview.warnings.length > 5 && <li className="text-muted">e mais {preview.warnings.length - 5} avisos.</li>}
              </ul>
            )}
            {pendingReview > 0 && (
              <p role="status" className="rounded-box bg-warn-soft p-3">
                <strong className="font-semibold">{pendingReview === 1 ? '1 linha para revisar.' : `${pendingReview} linhas para revisar.`}</strong> Só entram se você marcar. Leia o aviso de cada uma antes.
              </p>
            )}
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Importar</span>
                  </th>
                  <th scope="col">Data</th>
                  <th scope="col">Lançamento</th>
                  <th scope="col" className="num">Quantidade</th>
                  <th scope="col" className="num max-md:hidden">Preço</th>
                  <th scope="col" className="num">Total</th>
                  <th scope="col" className="max-md:hidden">Aviso</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => {
                  const kind = TX_KIND[r.tx_type];
                  const notice = r.is_duplicate ? `Já lançada. ${r.warning ?? ''}` : r.warning ? `${r.needs_review ? 'Revise: ' : ''}${r.warning}` : r.tx_type === 'split' ? r.notes : '';
                  return (
                    <tr key={r.row_index} className={r.is_duplicate ? 'text-muted' : ''}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Importar linha ${r.row_index}: ${kind.label} de ${r.ticker}`}
                          checked={!!selectedRows[r.row_index]}
                          disabled={r.tx_type === 'split' && !hasValidFactor(r)}
                          onChange={(e) => setSelectedRows((prev) => ({ ...prev, [r.row_index]: e.target.checked }))}
                        />
                      </td>
                      <td className="whitespace-nowrap tabular-nums">{formatDateBR(r.trade_date)}</td>
                      <td>
                        <span aria-hidden="true" className={`mr-2 inline-block h-2.5 w-2.5 rounded-xs ${kind.mark}`} />
                        {kind.label} de <strong className="font-medium">{r.ticker}</strong>
                        {!r.asset_exists && <span className="text-note text-muted"> (novo)</span>}
                        {notice && <p className={`text-note md:hidden ${r.needs_review ? 'text-warn' : 'text-muted'}`}>{notice}</p>}
                      </td>
                      <td className="num">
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
                            className="field -my-1.5 w-24! text-right"
                          />
                        ) : (
                          r.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 6 })
                        )}
                      </td>
                      <td className="num max-md:hidden">{r.tx_type !== 'split' && formatBRL(r.unit_price)}</td>
                      <td className="num font-medium">{r.tx_type !== 'split' && formatBRL(r.total_brl)}</td>
                      <td className={`max-w-60 text-note max-md:hidden ${r.needs_review ? 'text-warn' : 'text-muted'}`}>{notice}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Dialog>
  );
}
