import { useMemo, useState } from 'react';
import { FileSpreadsheet, ListChecks, Pencil, Trash2 } from 'lucide-react';
import type { TransactionItem, TxType } from '../types';
import {
  CLASS_META,
  formatBRL,
  formatDateBR,
  formatDecimal,
  formatNative,
  formatQty,
} from '../utils/format';
import { B3ImportModal } from './B3ImportModal';

interface TransactionsPanelProps {
  transactions: TransactionItem[];
  onEditTransaction: (tx: TransactionItem) => void;
  onOpenReconcile: () => void;
  onDeleteTransaction: (txId: number) => Promise<void>;
  onImportedB3?: (summaryMsg: string) => Promise<void>;
}

const TX_BADGE: Record<TxType, { label: string; style: string }> = {
  buy: { label: 'Compra', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  sell: { label: 'Venda', style: 'bg-rose-50 text-rose-700 border-rose-200' },
  dividend: { label: 'Provento', style: 'bg-amber-50 text-amber-700 border-amber-200' },
  jcp: { label: 'JCP', style: 'bg-amber-50 text-amber-700 border-amber-200' },
  split: { label: 'Split / Grup.', style: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  bonus: { label: 'Bonificação', style: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
};

export function TransactionsPanel({
  transactions,
  onEditTransaction,
  onOpenReconcile,
  onDeleteTransaction,
  onImportedB3,
}: TransactionsPanelProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | TxType>('all');
  const [importOpen, setImportOpen] = useState(false);

  const filtered = useMemo(
    () =>
      transactions.filter((tx) => (typeFilter === 'all' ? true : tx.tx_type === typeFilter)),
    [transactions, typeFilter]
  );

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Extrato de Transações</h2>
          <p className="text-xs text-slate-500">
            Histórico completo de compras, vendas, proventos, desdobramentos e bonificações usados no cálculo da carteira
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Importar B3 (CSV / XLSX)
          </button>
          <button
            type="button"
            onClick={onOpenReconcile}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
          >
            <ListChecks className="h-3.5 w-3.5" />
            Conferir com a B3
          </button>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { value: 'all', label: 'Todas' },
                { value: 'buy', label: 'Compras' },
                { value: 'sell', label: 'Vendas' },
                { value: 'dividend', label: 'Proventos' },
                { value: 'jcp', label: 'JCP' },
                { value: 'split', label: 'Splits' },
                { value: 'bonus', label: 'Bonif.' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                onClick={() => setTypeFilter(tab.value)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                  typeFilter === tab.value
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <th className="py-3 pr-3 pl-5">Data</th>
              <th className="px-3 py-3">Tipo</th>
              <th className="px-3 py-3">Ativo</th>
              <th className="px-3 py-3 text-right">Qtd / Fator</th>
              <th className="px-3 py-3 text-right">Preço Unit.</th>
              <th className="px-3 py-3 text-right">Câmbio</th>
              <th className="px-3 py-3 text-right">Total (BRL)</th>
              <th className="px-3 py-3">Obs.</th>
              <th className="py-3 pr-5 pl-3 text-right">Ação</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-sm text-slate-400">
                  Nenhuma transação registrada neste filtro.
                </td>
              </tr>
            ) : (
              filtered.map((tx) => {
                const badge = TX_BADGE[tx.tx_type] ?? TX_BADGE.buy;
                const classMeta = CLASS_META[tx.asset_class];
                return (
                  <tr key={tx.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-3 pl-5 font-medium text-slate-700 tabular-nums">
                      {formatDateBR(tx.trade_date)}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${badge.style}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-900">{tx.ticker}</span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] ${classMeta.badge}`}
                        >
                          {classMeta.label.replace(' (B3)', '')}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700">
                      {tx.tx_type === 'split'
                        ? `${tx.quantity}×`
                        : formatQty(tx.quantity, tx.asset_class)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700">
                      {tx.tx_type === 'split' ? '—' : formatNative(tx.unit_price, tx.currency)}
                      {tx.price_warning && (
                        <div title={tx.price_warning} className="text-[10px] font-semibold text-amber-700">
                          Longe da cotação
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-500">
                      {tx.currency === 'USD' ? `R$ ${formatDecimal(tx.fx_rate, 2)}` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-900 tabular-nums">
                      {tx.tx_type === 'split' ? 'Ajuste PM' : formatBRL(tx.total_brl)}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-3 text-slate-500">
                      {tx.notes || '—'}
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => onEditTransaction(tx)}
                        title="Editar transação"
                        aria-label={`Editar ${badge.label} de ${tx.ticker}`}
                        className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onDeleteTransaction(tx.id)}
                        title="Excluir transação"
                        aria-label={`Excluir ${badge.label} de ${tx.ticker}`}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {importOpen && (
        <B3ImportModal
          onClose={() => setImportOpen(false)}
          onImported={async (msg) => {
            if (onImportedB3) {
              await onImportedB3(msg);
            }
          }}
        />
      )}
    </div>
  );
}
