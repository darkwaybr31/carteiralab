import { useMemo, useState } from 'react';
import type { TransactionItem, TxType } from '../types';
import { formatAxisBRL, signedBRL, toneOf } from '../utils/format';
import { lastMonths, monthName, netByMonth } from '../utils/months';
import { B3ImportModal } from './B3ImportModal';
import { MiniBars } from './MiniBars';
import { TransactionsTable } from './TransactionsTable';
import { Choice } from './Ui';

interface TransactionsPageProps {
  transactions: TransactionItem[];
  onEditTransaction: (tx: TransactionItem) => void;
  onOpenReconcile: () => void;
  onDeleteTransaction: (txId: number) => Promise<void>;
  onImportedB3: (summaryMsg: string) => Promise<void>;
}

type Kind = 'tudo' | 'compras' | 'vendas' | 'proventos' | 'eventos';
const KINDS: Record<Kind, TxType[]> = { tudo: [], compras: ['buy'], vendas: ['sell'], proventos: ['dividend', 'jcp'], eventos: ['split', 'bonus'] };
const PAGE = 60;

export function TransactionsPage({ transactions, onEditTransaction, onOpenReconcile, onDeleteTransaction, onImportedB3 }: TransactionsPageProps) {
  const [kind, setKind] = useState<Kind>('tudo');
  const [broker, setBroker] = useState(''); // '': all, '-': not informed
  const [text, setText] = useState('');
  const [size, setSize] = useState(PAGE);
  const [importOpen, setImportOpen] = useState(false);

  const search = text.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      transactions.filter(
        (tx) =>
          (kind === 'tudo' || KINDS[kind].includes(tx.tx_type)) &&
          (broker === '' || (broker === '-' ? tx.broker === null && tx.tx_type !== 'split' : tx.broker === broker)) &&
          (search === '' || [tx.ticker, tx.asset_name, tx.notes ?? ''].some((s) => s.toLowerCase().includes(search)))
      ),
    [transactions, kind, broker, search]
  );
  const brokers = useMemo(() => [...new Set(transactions.map((t) => t.broker).filter((b): b is string => !!b))].sort(), [transactions]);
  const months = lastMonths(new Date(), 12);
  const net = netByMonth(transactions, months);
  const total = net.reduce((a, b) => a + b, 0);

  return (
    <>
      {transactions.length > 0 && (
        <section aria-label="Dinheiro que entrou e saiu" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:p-6">
          <div>
            <p className="text-body text-muted">Compras menos vendas, em 12 meses</p>
            <p className={`text-figure font-semibold tracking-tight tabular-nums ${toneOf(total)}`}>{signedBRL(total)}</p>
            <p className="mt-1 text-note text-muted">{total < 0 ? 'Saiu mais dinheiro da carteira do que entrou.' : 'Dinheiro novo, sem contar proventos nem valorização.'}</p>
          </div>
          <MiniBars
            label="Compras menos vendas em cada mês"
            minWidth="30rem"
            height={96}
            items={months.map((m, i) => ({ label: monthName(m), value: net[i], text: formatAxisBRL(net[i]).replace('R$ ', ''), title: signedBRL(net[i]) }))}
          />
        </section>
      )}

      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Choice
            label="Tipo de lançamento"
            value={kind}
            onChange={setKind}
            options={[
              ['tudo', 'Tudo'],
              ['compras', 'Compras'],
              ['vendas', 'Vendas'],
              ['proventos', 'Proventos'],
              ['eventos', 'Desdobramentos e bônus'],
            ]}
          />
          <input type="search" aria-label="Filtrar lançamentos" placeholder="Ativo ou observação" value={text} onChange={(e) => setText(e.target.value)} className="field w-48!" />
          {brokers.length > 0 && (
            <select aria-label="Corretora" value={broker} onChange={(e) => setBroker(e.target.value)} className="field w-auto!">
              <option value="">Todas as corretoras</option>
              {brokers.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              <option value="-">Não informada</option>
            </select>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" onClick={() => setImportOpen(true)} className="btn">
              Importar da B3
            </button>
            <button type="button" onClick={onOpenReconcile} className="btn">
              Conferir com a B3
            </button>
          </div>
        </div>
        <TransactionsTable
          transactions={filtered.slice(0, size)}
          emptyText={transactions.length === 0 ? 'Nenhum lançamento. Use Nova transação ou importe o extrato da B3.' : 'Nenhum lançamento com esses filtros.'}
          onEdit={onEditTransaction}
          onDelete={onDeleteTransaction}
        />
        {filtered.length > 0 && (
          <p className="mt-3 flex items-center gap-4 text-note text-muted tabular-nums">
            {Math.min(size, filtered.length)} de {filtered.length} lançamentos
            {filtered.length > size && (
              <button type="button" onClick={() => setSize(size + PAGE)} className="btn">
                Mostrar mais
              </button>
            )}
          </p>
        )}
      </div>

      {importOpen && <B3ImportModal onClose={() => setImportOpen(false)} onImported={onImportedB3} />}
    </>
  );
}
