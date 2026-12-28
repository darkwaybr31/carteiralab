import { Pencil, Trash2 } from 'lucide-react';
import type { TransactionItem, TxType } from '../types';
import { CLASS_META, formatBRL, formatDateBR, formatDecimal, formatNative, formatQty } from '../utils/format';
import { TickerLink } from './TickerLink';

interface TransactionsTableProps {
  transactions: TransactionItem[];
  /** On the page of one asset the column would repeat it. */
  hideAsset?: boolean;
  emptyText: string;
  onEdit: (tx: TransactionItem) => void;
  onDelete: (txId: number) => Promise<void>;
}

/** Money that comes in, money that goes out, and what only changes the quantity. */
export const TX_KIND: Record<TxType, { label: string; mark: string }> = {
  buy: { label: 'Compra', mark: 'bg-accent' },
  sell: { label: 'Venda', mark: 'bg-chart-2' },
  dividend: { label: 'Provento', mark: 'bg-chart-3' },
  jcp: { label: 'JCP', mark: 'bg-chart-3' },
  split: { label: 'Desdobramento', mark: 'bg-line-strong' },
  bonus: { label: 'Bonificação', mark: 'bg-line-strong' },
};

export function TransactionsTable({ transactions, hideAsset = false, emptyText, onEdit, onDelete }: TransactionsTableProps) {
  if (transactions.length === 0) return <p className="rounded-block bg-panel p-5 text-body text-muted">{emptyText}</p>;
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th scope="col">Data</th>
          <th scope="col">Lançamento</th>
          <th scope="col" className="num max-md:hidden">Quantidade</th>
          <th scope="col" className="num max-md:hidden">Preço</th>
          <th scope="col" className="num">Total</th>
          <th scope="col" className="max-lg:hidden">Corretora e observação</th>
          <th scope="col">
            <span className="sr-only">Ações</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {transactions.map((tx) => {
          const kind = TX_KIND[tx.tx_type] ?? TX_KIND.buy;
          const quantity = tx.tx_type === 'split' ? `1 para ${formatDecimal(tx.quantity, tx.quantity % 1 ? 2 : 0)}` : formatQty(tx.quantity, tx.asset_class);
          return (
            <tr key={tx.id}>
              <td className="whitespace-nowrap text-muted tabular-nums">{formatDateBR(tx.trade_date)}</td>
              <td>
                <span className="flex items-baseline gap-2">
                  <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-xs ${kind.mark}`} />
                  <span>
                    <span className="font-medium text-ink">{kind.label}</span>
                    {!hideAsset && (
                      <>
                        {' de '}
                        <TickerLink ticker={tx.ticker} className="font-medium text-ink" />
                        <span className="block text-note text-muted max-sm:hidden">{CLASS_META[tx.asset_class].label.replace(' (B3)', '')}</span>
                      </>
                    )}
                    <span className="block text-note text-muted tabular-nums md:hidden">
                      {quantity}
                      {tx.tx_type !== 'split' && ` a ${formatNative(tx.unit_price, tx.currency)}`}
                    </span>
                  </span>
                </span>
              </td>
              <td className="num max-md:hidden">{quantity}</td>
              <td className="num max-md:hidden">
                {tx.tx_type !== 'split' && formatNative(tx.unit_price, tx.currency)}
                {tx.currency === 'USD' && tx.tx_type !== 'split' && <div className="text-note text-muted">dólar a R$ {formatDecimal(tx.fx_rate, 2)}</div>}
                {tx.price_warning && (
                  <div title={tx.price_warning} className="text-note font-medium text-warn">
                    longe da cotação
                  </div>
                )}
              </td>
              <td className="num font-medium text-ink">{tx.tx_type !== 'split' && formatBRL(tx.total_brl)}</td>
              <td className="max-w-56 max-lg:hidden">
                {tx.broker && <p>{tx.broker}</p>}
                {tx.notes && (
                  <p title={tx.notes} className="truncate text-note text-muted">
                    {tx.notes}
                  </p>
                )}
              </td>
              <td className="num">
                <span className="-my-1.5 inline-flex">
                  <button type="button" onClick={() => onEdit(tx)} title="Editar" aria-label={`Editar ${kind.label} de ${tx.ticker}, ${formatDateBR(tx.trade_date)}`} className="btn btn-quiet text-muted">
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => void onDelete(tx.id)} title="Excluir" aria-label={`Excluir ${kind.label} de ${tx.ticker}, ${formatDateBR(tx.trade_date)}`} className="btn btn-quiet text-muted">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
