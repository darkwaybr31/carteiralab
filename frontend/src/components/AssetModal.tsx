import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 id="asset-modal-title" className="text-base font-semibold text-slate-900">
            {isEdit ? `Editar Ativo — ${editingHolding?.ticker}` : 'Novo Ativo na Carteira'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de ativo"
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
              <label htmlFor="asset-modal-1" className="block text-xs font-semibold text-slate-700">Ticker / Código</label>
              <TickerField
                id="asset-modal-1"
                value={ticker}
                disabled={isEdit}
                suggest={assetClass !== 'renda_fixa' && assetClass !== 'cripto'}
                onChange={(next) => {
                  setTicker(next);
                  setListed(null);
                }}
                onChoose={applyListed}
              />
            </div>

            <div>
              <label htmlFor="asset-modal-2" className="block text-xs font-semibold text-slate-700">Classe de Ativo</label>
              <select id="asset-modal-2"
                value={assetClass}
                disabled={isEdit}
                onChange={(e) => handleClassChange(e.target.value as AssetClass)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="acoes_br">Ações BR (B3)</option>
                <option value="fiis">FIIs</option>
                <option value="renda_fixa">Renda Fixa</option>
                <option value="internacional">Internacional (EUA/Global)</option>
                <option value="cripto">Criptomoedas</option>
              </select>
            </div>
          </div>

          {listed && (
            <p role="status" className="text-xs text-slate-600">
              {listed.ticker}: {describeListed(listed)}. {listed.kind === 'fundo' && LISTED_FUND_NOTE}
            </p>
          )}

          <div>
            <label htmlFor="asset-modal-3" className="block text-xs font-semibold text-slate-700">Nome do Ativo</label>
            <input id="asset-modal-3"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Banco do Brasil ON / Tesouro IPCA+ 2045"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="asset-modal-4" className="block text-xs font-semibold text-slate-700">Moeda</label>
              <select id="asset-modal-4"
                value={currency}
                disabled={isEdit}
                onChange={(e) => setCurrency(e.target.value as Currency)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
              >
                <option value="BRL">BRL (R$)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>

            <div>
              <label htmlFor="asset-modal-5" className="block text-xs font-semibold text-slate-700">Setor / Segmento</label>
              <input id="asset-modal-5"
                type="text"
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                placeholder="Ex: Financeiro, Logística"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="asset-modal-6" className="block text-xs font-semibold text-slate-700">
                Nota na Classe (0–10)
              </label>
              <input id="asset-modal-6"
                type="number"
                min={0}
                max={10}
                step={1}
                value={targetScore}
                onChange={(e) => setTargetScore(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          {assetClass === 'renda_fixa' ? (
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 sm:grid-cols-3">
              <div>
                <label htmlFor="asset-modal-7" className="block text-xs font-semibold text-emerald-900">Indexador</label>
                <select id="asset-modal-7"
                  value={rfIndexer}
                  onChange={(e) => setRfIndexer(e.target.value as RfIndexer)}
                  className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="CDI">% do CDI</option>
                  <option value="IPCA">IPCA + taxa</option>
                  <option value="PRE">Prefixado a.a.</option>
                </select>
              </div>
              <div>
                <label htmlFor="asset-modal-8" className="block text-xs font-semibold text-emerald-900">
                  {rfIndexer === 'CDI' ? '% do CDI' : 'Taxa (% a.a.)'}
                </label>
                <input id="asset-modal-8"
                  type="number"
                  step="0.05"
                  min={0}
                  max={500}
                  value={rfRate}
                  onChange={(e) => setRfRate(e.target.value)}
                  placeholder={rfIndexer === 'CDI' ? '105' : '6.5'}
                  className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="asset-modal-9" className="block text-xs font-semibold text-emerald-900">Vencimento</label>
                <input id="asset-modal-9"
                  type="date"
                  value={rfMaturity}
                  onChange={(e) => setRfMaturity(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="asset-modal-12" className="block text-xs font-semibold text-emerald-900">Imposto</label>
                <select id="asset-modal-12"
                  value={rfTax}
                  onChange={(e) => setRfTax(e.target.value as RfTax | '')}
                  className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">Deduzir pelo nome do título</option>
                  {(Object.keys(TAX_LABELS) as RfTax[]).map((k) => (
                    <option key={k} value={k}>{TAX_LABELS[k]}</option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="asset-modal-10" className="block text-xs font-semibold text-slate-700">
                Preço Atual de Referência ({currency}) — opcional
              </label>
              <input id="asset-modal-10"
                type="number"
                step="any"
                min={0}
                value={manualPrice}
                onChange={(e) => setManualPrice(e.target.value)}
                placeholder="Deixe vazio para buscar na cotação ou usar o preço da compra"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-slate-900 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="asset-modal-11" className="block text-xs font-semibold text-slate-700">
              Tese de Investimento / Anotações de Estudo
            </label>
            <textarea id="asset-modal-11"
              rows={3}
              value={thesisNotes}
              onChange={(e) => setThesisNotes(e.target.value)}
              placeholder="Por que este ativo está na carteira? Quais riscos monitorar?"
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
              {saving ? 'Salvando...' : isEdit ? 'Salvar Alterações' : 'Cadastrar Ativo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
