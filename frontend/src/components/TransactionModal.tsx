import { useState } from 'react';
import type {
  HoldingPosition,
  TransactionCreatePayload,
  TransactionItem,
  TransactionUpdatePayload,
  TxType,
} from '../types';
import { localDay } from '../utils/day';
import { formatBRL, formatNative, formatQty, signedBRL, toneOf } from '../utils/format';
import { Dialog } from './Dialog';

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
  const [tradeDate, setTradeDate] = useState<string>(prefill?.trade_date ?? localDay());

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
            ? `O resgate é maior que o valor de hoje, ${formatBRL(maxAvailable)}.`
            : `Você só tem ${formatQty(maxAvailable, selectedAsset.asset_class)} para vender.`
        );
        return;
      }
    }
    if (txType === 'split') {
      if (Number(quantity) <= 0) {
        setError('Informe um número maior que zero.');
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

  const currency = selectedAsset?.currency ?? 'BRL';
  const unit = currency === 'BRL' ? 'R$' : currency;
  const isEvent = txType === 'split' || txType === 'bonus';
  const fx = isUsd ? Number(fxRate) || usdBrl : 1;
  const amount = (Number(quantity) || 0) * (Number(unitPrice) || 0);
  const cost = isJcp ? Number(jcpTaxValue) || 0 : Number(fees) || 0;
  const total = (txType === 'buy' ? amount + cost : amount - cost) * fx;
  // Only for a new sale: the average price already leaves out what is being edited
  const gain = txType === 'sell' && !editing && !isRendaFixa && selectedAsset && selectedAsset.quantity > 0 ? total - (Number(quantity) || 0) * (selectedAsset.cost_basis_brl / selectedAsset.quantity) : null;
  const quantityLabel = txType === 'split' ? 'Cada ação vira' : txType === 'bonus' ? 'Ações recebidas' : isRendaFixa ? 'Valor (R$)' : 'Quantidade';
  const priceLabel =
    txType === 'bonus' ? `Custo por ação (${unit})` : isJcp ? 'Valor bruto por ação (R$)' : txType === 'dividend' ? `Valor por unidade (${unit})` : isRendaFixa ? 'Preço da unidade (use 1)' : `Preço (${unit})`;
  const field = (label: string, value: string, set: (v: string) => void, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="field-label">{label}</span>
      <input type="number" step="any" min={0} value={value} onChange={(e) => set(e.target.value)} className="field tabular-nums" {...extra} />
    </label>
  );

  return (
    <Dialog
      title={editing ? 'Editar transação' : 'Nova transação'}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Salvando...' : editing ? 'Salvar' : 'Registrar'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p role="alert" className="rounded-box bg-warn-soft p-3 text-body text-ink">
            {error}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="field-label">Ativo</span>
            <select value={assetId} disabled={Boolean(editing)} onChange={(e) => handleAssetChange(Number(e.target.value))} className="field font-medium">
              {holdings.map((h) => (
                <option key={h.asset_id} value={h.asset_id}>
                  {h.ticker} · {h.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">O que aconteceu</span>
            <select value={txType} onChange={(e) => setTxType(e.target.value as TxType)} className="field font-medium">
              <option value="buy">{isRendaFixa ? 'Apliquei' : 'Comprei'}</option>
              <option value="sell">{isRendaFixa ? 'Resgatei' : 'Vendi'}</option>
              <option value="dividend">Recebi um provento</option>
              {(selectedAsset?.asset_class === 'acoes_br' || isJcp) && <option value="jcp">Recebi JCP</option>}
              <option value="split">Desdobramento ou grupamento</option>
              <option value="bonus">Bonificação em ações</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {field('Data', tradeDate, setTradeDate, { type: 'date', required: true, max: localDay(), step: undefined, min: undefined })}
          {field(quantityLabel, quantity, setQuantity, { required: true, min: 0.000001 })}
          {txType !== 'split' && field(priceLabel, unitPrice, setUnitPrice, { required: true })}
          {!isEvent && field(isJcp ? 'IR retido (R$)' : `Taxas (${unit})`, isJcp ? jcpTaxValue : fees, isJcp ? setJcpTax : setFees)}
          {isUsd && txType !== 'split' && field('Dólar na data (R$)', fxRate, setFxRate, { min: 0.1 })}
        </div>
        {txType === 'split' && <p className="text-note text-muted">Use 2 quando cada ação virar duas, e 0,1 quando dez virarem uma.</p>}
        {txType === 'bonus' && <p className="text-note text-muted">O custo é divulgado pela empresa e entra no seu preço médio do imposto de renda.</p>}
        {isJcp && <p className="text-note text-muted">O IR foi estimado em {(jcpRate * 100).toLocaleString('pt-BR')}% do bruto. Ajuste pelo informe, se for diferente.</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          {txType !== 'split' && (
            <label>
              <span className="field-label">Corretora (opcional)</span>
              <input type="text" list="transaction-brokers" maxLength={60} value={broker} onChange={(e) => setTypedBroker(e.target.value)} className="field" />
              <datalist id="transaction-brokers">
                {brokerNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
          )}
          <label>
            <span className="field-label">Observação (opcional)</span>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className="field" />
          </label>
        </div>

        {!isEvent && total !== 0 && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-box bg-hero px-4 py-3 text-body text-ink tabular-nums">
            <span>
              {txType === 'buy' ? 'Você paga' : 'Você recebe'} <strong className="text-lead font-semibold">{formatBRL(total)}</strong>
              {isUsd && <span className="ml-1 text-note text-muted">({formatNative(total / fx, 'USD')})</span>}
            </span>
            {gain !== null && (
              <span>
                Resultado da venda: <strong className={`font-semibold ${toneOf(gain)}`}>{signedBRL(gain)}</strong>
              </span>
            )}
            {txType === 'sell' && !editing && selectedAsset && (
              <span className="w-full text-note text-muted">
                Você tem {isRendaFixa ? formatBRL(selectedAsset.current_value_brl) : formatQty(selectedAsset.quantity, selectedAsset.asset_class)}.
              </span>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
