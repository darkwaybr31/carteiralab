import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type {
  HoldingPosition,
  TransactionCreatePayload,
  TransactionItem,
  TransactionUpdatePayload,
  TxType,
} from '../types';
import { formatBRL } from '../utils/format';

export interface TransactionPrefill {
  asset_id: number;
  tx_type?: TxType;
  trade_date?: string;
  quantity?: number;
  unit_price?: number;
  /** Leave the price empty instead of suggesting the current quote. */
  blank_price?: boolean;
  notes?: string;
  broker?: string;
}

interface TransactionModalProps {
  holdings: HoldingPosition[];
  usdBrl: number;
  /** Used to suggest the broker. */
  transactions: TransactionItem[];
  prefill?: TransactionPrefill | null;
  editing?: TransactionItem | null;
  onClose: () => void;
  onCreate: (payload: TransactionCreatePayload) => Promise<void>;
  onUpdate?: (txId: number, payload: TransactionUpdatePayload) => Promise<void>;
}

/** Broker of the last transaction of the asset, or the only one in use. */
function suggestBroker(transactions: TransactionItem[], assetId: number): string {
  const informed = transactions.filter((t) => t.broker); // newest first
  const names = new Set(informed.map((t) => t.broker));
  return informed.find((t) => t.asset_id === assetId)?.broker ?? (names.size === 1 ? informed[0].broker : null) ?? '';
}

export function TransactionModal({
  holdings,
  usdBrl,
  transactions,
  prefill: initialPrefill,
  editing,
  onClose,
  onCreate,
  onUpdate,
}: TransactionModalProps) {
  const prefill: Partial<TransactionItem> | TransactionPrefill | null | undefined = editing ?? initialPrefill;
  const defaultAssetId = prefill?.asset_id ?? holdings[0]?.asset_id ?? 0;
  const [assetId, setAssetId] = useState<number>(defaultAssetId);
  const [txType, setTxType] = useState<TxType>(prefill?.tx_type ?? 'buy');
  const [tradeDate, setTradeDate] = useState<string>(prefill?.trade_date ?? new Date().toISOString().slice(0, 10));

  const selectedAsset = holdings.find((h) => h.asset_id === assetId);
  const isRendaFixa = selectedAsset?.asset_class === 'renda_fixa';
  const isUsd = selectedAsset?.currency === 'USD';

  const [quantity, setQuantity] = useState<string>(
    prefill?.quantity != null ? String(prefill.quantity) : isRendaFixa ? '1000' : '10'
  );
  const [unitPrice, setUnitPrice] = useState<string>(
    prefill?.unit_price != null
      ? String(prefill.unit_price)
      : initialPrefill?.blank_price
        ? ''
      : selectedAsset
        ? String(isRendaFixa ? 1 : selectedAsset.current_price_native || '')
        : ''
  );
  const [fees, setFees] = useState<string>(String(editing?.fees ?? 0));
  // Tax withheld on JCP; null until typed, so the estimate follows the amounts and the date
  const [jcpTax, setJcpTax] = useState<string | null>(
    editing?.tx_type === 'jcp' ? String(editing.fees) : null
  );
  const [fxRate, setFxRate] = useState<string>(String(editing?.fx_rate ?? usdBrl));
  // Null until typed, so the suggestion follows the chosen asset
  const [typedBroker, setTypedBroker] = useState<string | null>(editing ? editing.broker ?? '' : initialPrefill?.broker ?? null);
  const broker = typedBroker ?? suggestBroker(transactions, assetId);
  const brokerNames = [...new Set(transactions.map((t) => t.broker).filter((b): b is string => !!b))].sort();
  const [notes, setNotes] = useState<string>(prefill?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isJcp = txType === 'jcp';
  const jcpRate = tradeDate >= '2026-01-01' ? 0.175 : 0.15;
  const jcpTaxValue = jcpTax ?? ((Number(quantity) || 0) * (Number(unitPrice) || 0) * jcpRate).toFixed(2);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleAssetChange = (nextId: number) => {
    setAssetId(nextId);
    const nextAsset = holdings.find((h) => h.asset_id === nextId);
    if (nextAsset) {
      if (nextAsset.asset_class === 'renda_fixa') {
        setUnitPrice('1');
      } else if (nextAsset.current_price_native > 0) {
        setUnitPrice(String(nextAsset.current_price_native));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetId) {
      setError('Cadastre pelo menos um ativo antes de lançar uma transação.');
      return;
    }
    if (txType === 'sell' && selectedAsset && !editing) {
      const qtyNum = Number(quantity);
      const maxAvailable = isRendaFixa ? selectedAsset.current_value_brl : selectedAsset.quantity;
      if (qtyNum > maxAvailable + 1e-6) {
        setError(
          isRendaFixa
            ? `Resgate excede o valor atual na curva (${formatBRL(maxAvailable)}).`
            : `Quantidade de venda excede o saldo disponível (${maxAvailable}).`
        );
        return;
      }
    }
    if (txType === 'split') {
      if (Number(quantity) <= 0) {
        setError('Informe um fator positivo para o desdobramento/grupamento (ex.: 2 para 1:2 ou 0.1 para 10:1).');
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const payload: TransactionUpdatePayload = {
        tx_type: txType,
        trade_date: tradeDate,
        quantity: Number(quantity),
        unit_price: txType === 'split' ? 0 : Number(unitPrice),
        fees: isJcp
          ? Number(jcpTaxValue) || 0
          : txType === 'split' || txType === 'bonus'
            ? 0
            : Number(fees) || 0,
        fx_rate: isUsd ? Number(fxRate) || usdBrl : 1.0,
        notes: notes.trim() || null,
        broker: txType === 'split' ? null : broker.trim() || null,
      };
      if (editing && onUpdate) {
        await onUpdate(editing.id, payload);
      } else {
        await onCreate({ asset_id: assetId, ...payload });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar transação.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 id="tx-modal-title" className="text-base font-semibold text-slate-900">{editing ? 'Editar Transação' : 'Nova Transação'}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de transação"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {error && (
            <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="transaction-modal-1" className="block text-xs font-semibold text-slate-700">Ativo</label>
              <select id="transaction-modal-1"
                value={assetId}
                disabled={Boolean(editing)}
                onChange={(e) => handleAssetChange(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                {holdings.map((h) => (
                  <option key={h.asset_id} value={h.asset_id}>
                    {h.ticker} — {h.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="transaction-modal-2" className="block text-xs font-semibold text-slate-700">Operação</label>
              <select id="transaction-modal-2"
                value={txType}
                onChange={(e) => setTxType(e.target.value as TxType)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="buy">Compra / Aplicação</option>
                <option value="sell">Venda / Resgate</option>
                <option value="dividend">Provento / Dividendo</option>
                {(selectedAsset?.asset_class === 'acoes_br' || isJcp) && (
                  <option value="jcp">Juros sobre Capital Próprio (JCP)</option>
                )}
                <option value="split">Desdobramento / Grupamento (Split)</option>
                <option value="bonus">Bonificação em Ações</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="transaction-modal-3" className="block text-xs font-semibold text-slate-700">Data</label>
              <input id="transaction-modal-3"
                type="date"
                required
                value={tradeDate}
                onChange={(e) => setTradeDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="transaction-modal-4" className="block text-xs font-semibold text-slate-700">
                {txType === 'split'
                  ? 'Fator Multiplicador (ex: 2 p/ 1:2, 0.1 p/ 10:1)'
                  : txType === 'bonus'
                    ? 'Ações Recebidas na Bonificação'
                    : isRendaFixa
                      ? 'Valor Aplicado (R$)'
                      : 'Quantidade'}
              </label>
              <input id="transaction-modal-4"
                type="number"
                required
                step="any"
                min={0.000001}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="transaction-modal-5" className="block text-xs font-semibold text-slate-700">
                {txType === 'split'
                  ? 'Preço Unit. (não aplicável)'
                  : txType === 'bonus'
                    ? `Custo Atribuído / Ação (${selectedAsset?.currency ?? 'BRL'})`
                    : isJcp
                      ? 'Valor BRUTO por ação (BRL)'
                      : txType === 'dividend'
                      ? `Valor por cota (${selectedAsset?.currency ?? 'BRL'})`
                      : isRendaFixa
                        ? 'PU (use 1)'
                        : `Preço Unit. (${selectedAsset?.currency ?? 'BRL'})`}
              </label>
              <input id="transaction-modal-5"
                type="number"
                required={txType !== 'split'}
                disabled={txType === 'split'}
                step="any"
                min={0}
                value={txType === 'split' ? '0' : unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums disabled:bg-slate-100 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="transaction-modal-6" className="block text-xs font-semibold text-slate-700">
                {isJcp
                  ? 'IR retido na fonte (R$)'
                  : `Taxas / Corretagem (${selectedAsset?.currency ?? 'BRL'})`}
              </label>
              <input id="transaction-modal-6"
                type="number"
                step="any"
                min={0}
                value={isJcp ? jcpTaxValue : fees}
                onChange={(e) => (isJcp ? setJcpTax(e.target.value) : setFees(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
              {isJcp && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Estimado em {(jcpRate * 100).toLocaleString('pt-BR')}% do bruto. Ajuste pelo informe, se for diferente.
                </p>
              )}
            </div>

            {isUsd && (
              <div>
                <label htmlFor="transaction-modal-7" className="block text-xs font-semibold text-slate-700">
                  Câmbio USD/BRL na Data
                </label>
                <input id="transaction-modal-7"
                  type="number"
                  step="0.0001"
                  min={0.1}
                  value={fxRate}
                  onChange={(e) => setFxRate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
            )}
          </div>

          {txType !== 'split' && (
            <div>
              <label htmlFor="transaction-modal-9" className="block text-xs font-semibold text-slate-700">Corretora (opcional)</label>
              <input id="transaction-modal-9"
                type="text"
                list="transaction-brokers"
                maxLength={60}
                value={broker}
                onChange={(e) => setTypedBroker(e.target.value)}
                placeholder="Ex: XP, Inter, BTG"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
              <datalist id="transaction-brokers">
                {brokerNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
          )}

          <div>
            <label htmlFor="transaction-modal-8" className="block text-xs font-semibold text-slate-700">Observação</label>
            <input id="transaction-modal-8"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Aporte mensal de rebalanceamento"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Registrar Transação'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
