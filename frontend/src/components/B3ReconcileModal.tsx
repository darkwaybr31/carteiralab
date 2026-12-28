import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { B3Reconciliation, B3ReconciliationRow, B3ReconciliationStatus } from '../types';
import { formatBRL, formatDateBR } from '../utils/format';
import { Dialog } from './Dialog';
import { maskAmount } from '../utils/privacy';

interface B3ReconcileModalProps {
  /** Changes whenever the portfolio does, so the comparison runs again after each correction. */
  portfolioVersion: number;
  onRegister: (row: B3ReconciliationRow) => void;
  onClose: () => void;
}

const STATUS: Record<B3ReconciliationStatus, { label: string; look: string }> = {
  quantidade: { label: 'Quantidade diferente', look: 'text-loss' },
  so_b3: { label: 'Só na B3', look: 'text-loss' },
  so_app: { label: 'Só no app', look: 'text-loss' },
  valor: { label: 'Valor diferente', look: 'text-warn' },
  em_liquidacao: { label: 'Em liquidação', look: 'text-muted' },
  ok: { label: 'Confere', look: 'text-gain' },
  corretora: { label: 'Outra corretora', look: 'text-warn' },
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
    <Dialog title="Conferir com a B3" size="xl" onClose={onClose}>
      <div className="space-y-5 text-body text-ink">
        {!file && (
          <div>
            <p className="text-muted">Compara as quantidades da B3 com as da sua carteira. Nada muda sem você lançar.</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5">
              <li>Entre na Área do Investidor da B3 (investidor.b3.com.br).</li>
              <li>Abra Extratos, escolha Posição e baixe em Excel.</li>
              <li>Envie o arquivo aqui sem mudar o nome: a data do extrato está nele.</li>
            </ol>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-4">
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
          <button type="button" disabled={loading} onClick={() => inputRef.current?.click()} className={`btn ${file ? '' : 'btn-primary'}`}>
            {loading ? 'Comparando...' : file ? 'Trocar arquivo' : 'Escolher arquivo'}
          </button>
          {file && (
            <label>
              <span className="field-label">Data do extrato</span>
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (e.target.value) void compare(file, e.target.value);
                }}
                className="field tabular-nums"
              />
            </label>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-box bg-warn-soft p-3">
            {error}
          </p>
        )}

        {result && (
          <>
            {result.warnings.map((w) => (
              <p key={w} className="border-l-2 border-warn pl-3">
                {w}
              </p>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                Em {formatDateBR(result.reference_date)}, <strong className="font-semibold">{result.matched}</strong> {result.matched === 1 ? 'ativo confere' : 'ativos conferem'} e{' '}
                <strong className="font-semibold">{result.differences}</strong> {result.differences === 1 ? 'precisa' : 'precisam'} de atenção.
              </p>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Mostrar os que conferem
              </label>
            </div>
            {result.differences === 0 && !showAll && <p className="font-medium text-gain">Tudo confere com a B3.</p>}
            {rows.length > 0 && (
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Ativo</th>
                    <th scope="col" className="num">B3</th>
                    <th scope="col" className="num">App</th>
                    <th scope="col">Situação</th>
                    <th scope="col">
                      <span className="sr-only">Ação</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.ticker}-${r.asset_id}`}>
                      <td>
                        <span className="font-medium">{r.ticker}</span>
                        {r.institutions.length > 0 && <p className="text-note text-muted">{r.institutions.join(' + ')}</p>}
                      </td>
                      <td className="num">{r.is_bond && r.status !== 'so_b3' ? formatOptional(r.b3_value_brl) : quantity(r.b3_quantity)}</td>
                      <td className="num">{r.is_bond && r.status !== 'so_b3' ? formatOptional(r.app_value_brl) : quantity(r.app_quantity)}</td>
                      <td>
                        <span className={`font-medium ${STATUS[r.status].look}`}>{STATUS[r.status].label}</span>
                        {r.note && <p className="max-w-sm text-note text-muted">{r.note}</p>}
                        {r.by_broker.length > 0 && (
                          <ul className="mt-1 text-note">
                            {r.by_broker.map((b) => (
                              <li key={b.broker ?? ''}>
                                {b.broker}: {quantity(b.b3_quantity)} na B3, {quantity(b.app_quantity)} no app
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="num">
                        {r.suggested_type && (
                          <button type="button" onClick={() => onRegister(r)} aria-label={`Lançar a diferença de ${r.ticker}`} className="btn btn-primary">
                            Lançar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {result.outside_b3.length > 0 && <p className="text-note text-muted">Fora da comparação, por não ficarem na B3: {result.outside_b3.join(', ')}.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

function formatOptional(value: number | null): string {
  return value === null ? '–' : formatBRL(value);
}
