import { useMemo, useState } from 'react';
import { FileSpreadsheet, ListChecks } from 'lucide-react';
import type { TransactionItem, TxType } from '../types';
import { B3ImportModal } from './B3ImportModal';
import { TransactionsTable } from './TransactionsTable';

interface TransactionsPanelProps {
  transactions: TransactionItem[];
  onEditTransaction: (tx: TransactionItem) => void;
  onOpenReconcile: () => void;
  onDeleteTransaction: (txId: number) => Promise<void>;
  onImportedB3?: (summaryMsg: string) => Promise<void>;
}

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

      <TransactionsTable
        transactions={filtered}
        emptyText="Nenhuma transação registrada neste filtro."
        onEdit={onEditTransaction}
        onDelete={onDeleteTransaction}
      />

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
