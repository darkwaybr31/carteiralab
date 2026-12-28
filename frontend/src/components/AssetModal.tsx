import { useState } from 'react';
import type {
  AssetClass,
  AssetCreatePayload,
  AssetUpdatePayload,
  Currency,
  HoldingPosition,
  ListedAsset,
  RfIndexer,
  RfTax,
} from '../types';
import { TAX_LABELS } from '../utils/fixedIncome';
import { LISTED_FUND_NOTE, assetFromListed, describeListed } from '../utils/listed';
import { Dialog } from './Dialog';
import { TickerField } from './TickerField';

interface AssetModalProps {
  editingHolding?: HoldingPosition | null;
  onClose: () => void;
  onCreate: (payload: AssetCreatePayload) => Promise<void>;
  onUpdate: (assetId: number, payload: AssetUpdatePayload) => Promise<void>;
}

export function AssetModal({ editingHolding, onClose, onCreate, onUpdate }: AssetModalProps) {
  const isEdit = Boolean(editingHolding);

  const [ticker, setTicker] = useState(editingHolding?.ticker ?? '');
  const [name, setName] = useState(editingHolding?.name ?? '');
  const [assetClass, setAssetClass] = useState<AssetClass>(
    editingHolding?.asset_class ?? 'acoes_br'
  );
  const [currency, setCurrency] = useState<Currency>(editingHolding?.currency ?? 'BRL');
  const [sector, setSector] = useState(editingHolding?.sector ?? 'Geral');
  const [targetScore, setTargetScore] = useState<number>(editingHolding?.target_score ?? 7);
  const [thesisNotes, setThesisNotes] = useState(editingHolding?.thesis_notes ?? '');
  const [rfIndexer, setRfIndexer] = useState<RfIndexer>(editingHolding?.rf_indexer ?? 'CDI');
  const [rfRate, setRfRate] = useState<string>(
    editingHolding?.rf_rate != null ? String(editingHolding.rf_rate) : '100'
  );
  const [rfMaturity, setRfMaturity] = useState(editingHolding?.rf_maturity_date ?? '');
  const [rfTax, setRfTax] = useState<RfTax | ''>(editingHolding?.rf_tax ?? '');
  const [manualPrice, setManualPrice] = useState<string>(
    editingHolding && editingHolding.asset_class !== 'renda_fixa'
      ? String(editingHolding.current_price_native)
      : ''
  );
  // Resending an untouched price would mark a live quote as typed by hand
  const priceChanged = !editingHolding || Number(manualPrice) !== editingHolding.current_price_native;
  const [listed, setListed] = useState<ListedAsset | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClassChange = (nextClass: AssetClass) => {
    setAssetClass(nextClass);
    if (nextClass === 'internacional' || nextClass === 'cripto') {
      setCurrency('USD');
    } else {
      setCurrency('BRL');
    }
  };

  const applyListed = (item: ListedAsset) => {
    const suggested = assetFromListed(item);
    setListed(item);
    setTicker(suggested.ticker);
    setName(suggested.name);
    setAssetClass(suggested.asset_class);
    setCurrency(suggested.currency);
    setSector(suggested.sector ?? 'Geral');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const parsedPrice = manualPrice.trim() ? Number(manualPrice) : null;
      const parsedRate = assetClass === 'renda_fixa' && rfRate.trim() ? Number(rfRate) : null;

      if (isEdit && editingHolding) {
        await onUpdate(editingHolding.asset_id, {
          name: name.trim(),
          sector: sector.trim() || 'Geral',
          target_score: targetScore,
          thesis_notes: thesisNotes.trim() || null,
          rf_indexer: assetClass === 'renda_fixa' ? rfIndexer : null,
          rf_rate: parsedRate,
          rf_maturity_date: assetClass === 'renda_fixa' && rfMaturity ? rfMaturity : null,
          rf_tax: assetClass === 'renda_fixa' && rfTax ? rfTax : null,
          last_price:
            assetClass !== 'renda_fixa' && priceChanged && parsedPrice && parsedPrice > 0 ? parsedPrice : undefined,
        });
      } else {
        await onCreate({
          ticker: ticker.trim().toUpperCase(),
          // Only while the choice still describes what will be saved
          yahoo_symbol: listed && listed.currency === currency ? listed.symbol : undefined,
          name: name.trim(),
          asset_class: assetClass,
          currency,
          sector: sector.trim() || 'Geral',
          target_score: targetScore,
          thesis_notes: thesisNotes.trim() || null,
          rf_indexer: assetClass === 'renda_fixa' ? rfIndexer : null,
          rf_rate: parsedRate,
          rf_maturity_date: assetClass === 'renda_fixa' && rfMaturity ? rfMaturity : null,
          rf_tax: assetClass === 'renda_fixa' && rfTax ? rfTax : null,
          last_price: assetClass !== 'renda_fixa' && parsedPrice && parsedPrice > 0 ? parsedPrice : null,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar ativo.');
    } finally {
      setSaving(false);
    }
  };

  const isBond = assetClass === 'renda_fixa';
  const text = (label: string, value: string, set: (v: string) => void, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="field-label">{label}</span>
      <input type="text" value={value} onChange={(e) => set(e.target.value)} className="field" {...extra} />
    </label>
  );

  return (
    <Dialog
      title={isEdit ? `Editar ${editingHolding?.ticker}` : 'Novo ativo'}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">
            Cancelar
          </button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? 'Salvando...' : isEdit ? 'Salvar' : 'Cadastrar'}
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
        {!isEdit && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="asset-code" className="field-label">
                  Código
                </label>
                <TickerField
                  id="asset-code"
                  value={ticker}
                  disabled={false}
                  suggest={assetClass !== 'renda_fixa' && assetClass !== 'cripto'}
                  onChange={(next) => {
                    setTicker(next);
                    setListed(null);
                  }}
                  onChoose={applyListed}
                />
              </div>
              <label>
                <span className="field-label">Classe</span>
                <select value={assetClass} onChange={(e) => handleClassChange(e.target.value as AssetClass)} className="field">
                  <option value="acoes_br">Ações da B3</option>
                  <option value="fiis">FIIs</option>
                  <option value="renda_fixa">Renda fixa</option>
                  <option value="internacional">Internacional</option>
                  <option value="cripto">Criptomoedas</option>
                </select>
              </label>
            </div>
            {listed && (
              <p role="status" className="text-note text-muted">
                {listed.ticker}: {describeListed(listed)}. {listed.kind === 'fundo' && LISTED_FUND_NOTE}
              </p>
            )}
          </>
        )}

        {text('Nome', name, setName, { required: true, placeholder: isBond ? 'CDB Banco X 2029' : '' })}

        {isBond && (
          <fieldset className="grid gap-4 rounded-block bg-panel p-4 sm:grid-cols-3">
            <legend className="sr-only">Condições do título</legend>
            <label>
              <span className="field-label">Rende</span>
              <select value={rfIndexer} onChange={(e) => setRfIndexer(e.target.value as RfIndexer)} className="field">
                <option value="CDI">uma parte do CDI</option>
                <option value="IPCA">IPCA mais uma taxa</option>
                <option value="PRE">taxa fixa</option>
              </select>
            </label>
            {text(rfIndexer === 'CDI' ? '% do CDI' : 'Taxa (% ao ano)', rfRate, setRfRate, { type: 'number', step: 0.01, min: 0, max: 500, placeholder: rfIndexer === 'CDI' ? '105' : '6.5' })}
            {text('Vencimento', rfMaturity, setRfMaturity, { type: 'date' })}
            <label className="sm:col-span-3">
              <span className="field-label">Imposto</span>
              <select value={rfTax} onChange={(e) => setRfTax(e.target.value as RfTax | '')} className="field">
                <option value="">Deduzir pelo nome do título</option>
                {(Object.keys(TAX_LABELS) as RfTax[]).map((k) => (
                  <option key={k} value={k}>
                    {TAX_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {text('Setor', sector, setSector)}
          <label>
            <span className="field-label">Nota: quanto deve pesar na classe, de 0 a 10</span>
            <input type="number" min={0} max={10} step={1} value={targetScore} onChange={(e) => setTargetScore(Number(e.target.value))} className="field tabular-nums" />
          </label>
          {!isBond && text(`Preço atual (${currency === 'BRL' ? 'R$' : currency}), opcional`, manualPrice, setManualPrice, { type: 'number', step: 'any', min: 0, placeholder: 'o app busca a cotação' })}
          {!isEdit && (assetClass === 'internacional' || assetClass === 'cripto') && (
            <label>
              <span className="field-label">Moeda</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className="field">
                <option value="USD">Dólar</option>
                <option value="BRL">Real</option>
              </select>
            </label>
          )}
        </div>

        {!isEdit && (
          <label className="block">
            <span className="field-label">Por que este ativo? (opcional)</span>
            <textarea rows={3} value={thesisNotes} onChange={(e) => setThesisNotes(e.target.value)} className="field" />
          </label>
        )}
      </div>
    </Dialog>
  );
}
