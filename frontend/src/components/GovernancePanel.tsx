import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookMarked,
  CheckCircle2,
  FileText,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AlertRuleEvaluated,
  AlertRuleType,
  DecisionLog,
  HoldingPosition,
  PolicyStatement,
  PolicyStatementUpdate,
} from '../types';
import { formatDateBR, formatPct } from '../utils/format';

interface GovernancePanelProps {
  portfolioVersion: number;
  holdings: HoldingPosition[];
  onNotify: (msg: string) => void;
}

const RULE_TYPE_LABELS: Record<AlertRuleType, string> = {
  price_below: 'Preço abaixo de (Alvo de Compra)',
  price_above: 'Preço acima de (Alvo de Realização)',
  mos_above: 'Margem de Segurança ≥ (%)',
  weight_above: 'Peso na Carteira ≥ (%)',
  tax_acoes_near_limit: 'Vendas Ações BR no mês ≥ (R$)',
};

export function GovernancePanel({
  portfolioVersion,
  holdings,
  onNotify,
}: GovernancePanelProps) {
  const [subTab, setSubTab] = useState<'ips' | 'journal' | 'alerts'>('ips');
  const [ips, setIps] = useState<PolicyStatement | null>(null);
  const [ipsDraft, setIpsDraft] = useState<PolicyStatementUpdate | null>(null);
  const [savingIps, setSavingIps] = useState(false);

  const [journal, setJournal] = useState<DecisionLog[]>([]);
  const [alerts, setAlerts] = useState<AlertRuleEvaluated[]>([]);
  const [loading, setLoading] = useState(true);

  // New Journal Entry state
  const [jTicker, setJTicker] = useState(holdings[0]?.ticker ?? 'WEGE3');
  const [jAction, setJAction] = useState<'compra' | 'venda' | 'manter' | 'revisao'>('compra');
  const [jDate, setJDate] = useState(new Date().toISOString().slice(0, 10));
  const [jPrice, setJPrice] = useState('');
  const [jConviction, setJConviction] = useState(4);
  const [jRationale, setJRationale] = useState('');
  const [jPremortem, setJPremortem] = useState('');
  const [jCatalyst, setJCatalyst] = useState('');
  const [jReviewDate, setJReviewDate] = useState('');
  const [savingJournal, setSavingJournal] = useState(false);

  // New Alert state
  const [aType, setAType] = useState<AlertRuleType>('price_below');
  const [aTicker, setATicker] = useState(holdings[0]?.ticker ?? '');
  const [aThreshold, setAThreshold] = useState('35');
  const [aLabel, setALabel] = useState('');
  const [savingAlert, setSavingAlert] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ipsData, journalData, alertsData] = await Promise.all([
        api.getIps(),
        api.getJournal(),
        api.getAlerts(),
      ]);
      setIps(ipsData);
      setIpsDraft({
        investor_profile: ipsData.investor_profile,
        horizon_years: ipsData.horizon_years,
        monthly_contribution_goal_brl: ipsData.monthly_contribution_goal_brl,
        emergency_fund_months: ipsData.emergency_fund_months,
        max_single_asset_pct: ipsData.max_single_asset_pct,
        max_sector_pct: ipsData.max_sector_pct,
        min_usd_exposure_pct: ipsData.min_usd_exposure_pct,
        min_quality_score: ipsData.min_quality_score,
        rebalance_band_pp: ipsData.rebalance_band_pp,
        sell_criteria: ipsData.sell_criteria,
        mission_statement: ipsData.mission_statement,
      });
      setJournal(journalData);
      setAlerts(alertsData);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [portfolioVersion]);

  const handleSaveIps = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ipsDraft) return;
    setSavingIps(true);
    try {
      const updated = await api.updateIps(ipsDraft);
      setIps(updated);
      onNotify('Política de Investimentos (IPS) atualizada e auditada!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar IPS.');
    } finally {
      setSavingIps(false);
    }
  };

  const handleCreateDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jTicker.trim() || !jRationale.trim() || !jPremortem.trim()) {
      onNotify('Preencha ticker, tese (por quê?) e Pre-Mortem (o que invalidaria a tese?).');
      return;
    }
    setSavingJournal(true);
    try {
      const created = await api.createDecisionLog({
        ticker: jTicker.trim().toUpperCase(),
        action: jAction,
        decision_date: jDate,
        price_at_decision: jPrice.trim() ? Number(jPrice) : null,
        conviction: jConviction,
        thesis_rationale: jRationale.trim(),
        premortem_risks: jPremortem.trim(),
        expected_catalyst: jCatalyst.trim() || null,
        review_date: jReviewDate.trim() || null,
      });
      setJournal((prev) => [created, ...prev]);
      setJRationale('');
      setJPremortem('');
      setJCatalyst('');
      setJPrice('');
      onNotify(`Decisão em ${created.ticker} registrada no Diário!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar decisão.');
    } finally {
      setSavingJournal(false);
    }
  };

  const handleOutcomeChange = async (
    logId: number,
    outcome: 'em_andamento' | 'acerto' | 'erro'
  ) => {
    const updated = await api.updateDecisionLog(logId, { postmortem_outcome: outcome });
    setJournal((prev) => prev.map((j) => (j.id === logId ? updated : j)));
    onNotify('Desfecho Post-Mortem atualizado.');
  };

  const handleDeleteDecision = async (logId: number) => {
    await api.deleteDecisionLog(logId);
    setJournal((prev) => prev.filter((j) => j.id !== logId));
  };

  const handleCreateAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const thr = Number(aThreshold);
    if (!Number.isFinite(thr) || thr < 0) return;
    const autoLabel =
      aLabel.trim() ||
      `${aType === 'tax_acoes_near_limit' ? 'Fiscal Ações' : aTicker || 'Carteira'} · ${RULE_TYPE_LABELS[aType]} (${thr})`;
    setSavingAlert(true);
    try {
      const created = await api.createAlert({
        ticker: aType === 'tax_acoes_near_limit' ? null : aTicker.trim().toUpperCase() || null,
        rule_type: aType,
        threshold: thr,
        label: autoLabel,
      });
      setAlerts((prev) => [created, ...prev]);
      setALabel('');
      onNotify('Regra de alerta inteligente criada!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao criar alerta.');
    } finally {
      setSavingAlert(false);
    }
  };

  const handleToggleAlert = async (ruleId: number) => {
    const updated = await api.toggleAlert(ruleId);
    setAlerts((prev) => prev.map((a) => (a.id === ruleId ? updated : a)));
  };

  const handleDeleteAlert = async (ruleId: number) => {
    await api.deleteAlert(ruleId);
    setAlerts((prev) => prev.filter((a) => a.id !== ruleId));
  };

  const triggeredCount = alerts.filter((a) => a.triggered).length;
  const dueReviewCount = journal.filter((j) => j.review_due).length;

  if (loading && !ips) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Carregando Política de Investimentos, Diário de Decisões e Alertas...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Tear-Sheet Export Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Governança, IPS, Diário de Decisões &amp; Alertas
          </h2>
          <p className="text-xs text-slate-500">
            Constituição de investidor (IPS), auditoria automática de regras, diário Pre/Post-Mortem e Tear-Sheet institucional
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={api.getTearsheetUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
          >
            <FileText className="h-3.5 w-3.5" />
            Exportar Tear-Sheet (HTML / PDF)
          </a>

          <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
            <button
              onClick={() => setSubTab('ips')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                subTab === 'ips' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              IPS{ips?.adherence_score_pct != null ? ` (${ips.adherence_score_pct}%)` : ''}
            </button>
            <button
              onClick={() => setSubTab('journal')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                subTab === 'journal' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookMarked className="h-3.5 w-3.5" />
              Diário ({journal.length})
              {dueReviewCount > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-slate-950">
                  {dueReviewCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setSubTab('alerts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                subTab === 'alerts' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              Alertas
              {triggeredCount > 0 && (
                <span className="rounded-full bg-rose-700 px-1.5 text-[10px] font-bold text-white">
                  {triggeredCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* TAB 1: IPS & COMPLIANCE AUDIT */}
      {subTab === 'ips' && ips && ipsDraft && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Compliance Audit Card */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Score de Aderência ao IPS
                  </div>
                  <div
                    className={`mt-1 text-3xl font-extrabold tabular-nums ${
                      (ips.adherence_score_pct ?? 0) >= 80
                        ? 'text-emerald-600'
                        : (ips.adherence_score_pct ?? 0) >= 60
                          ? 'text-amber-600'
                          : 'text-rose-600'
                    }`}
                  >
                    {ips.adherence_score_pct != null ? `${ips.adherence_score_pct}%` : 'Não aplicável'}
                  </div>
                </div>
                <span className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold capitalize text-slate-700">
                  Perfil {ips.investor_profile}
                </span>
              </div>

              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    (ips.adherence_score_pct ?? 0) >= 80
                      ? 'bg-emerald-500'
                      : (ips.adherence_score_pct ?? 0) >= 60
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${ips.adherence_score_pct ?? 0}%` }}
                />
              </div>

              <div className="mt-4 space-y-2.5">
                {ips.checks.length === 0 && (
                  <p className="text-xs text-slate-500">
                    Registre a primeira compra para comparar a carteira com a sua política.
                  </p>
                )}
                {ips.checks.map((c) => (
                  <div
                    key={c.rule_key}
                    className={`rounded-xl border p-3 text-xs ${
                      c.status === 'ok'
                        ? 'border-emerald-200 bg-emerald-50/50'
                        : c.status === 'warning'
                          ? 'border-amber-200 bg-amber-50/60'
                          : 'border-rose-200 bg-rose-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{c.label}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          c.status === 'ok'
                            ? 'bg-emerald-100 text-emerald-800'
                            : c.status === 'warning'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {c.status === 'ok' ? 'Aderente' : c.status === 'warning' ? 'Atenção' : 'Violação'}
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] text-slate-700 tabular-nums">
                      <span>Atual: <strong>{c.current_value}</strong></span>
                      <span>Regra: <strong>{c.limit_value}</strong></span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">{c.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* IPS Editor Form */}
          <form
            onSubmit={handleSaveIps}
            className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs lg:col-span-7"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Sua Constituição de Investidor (IPS)
              </h3>
              <button
                type="submit"
                disabled={savingIps}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                {savingIps ? 'Salvando...' : 'Salvar & Reauditar IPS'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label htmlFor="governance-panel-1" className="font-semibold text-slate-700">Perfil de Risco</label>
                <select id="governance-panel-1"
                  value={ipsDraft.investor_profile}
                  onChange={(e) =>
                    setIpsDraft({
                      ...ipsDraft,
                      investor_profile: e.target.value as PolicyStatementUpdate['investor_profile'],
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="conservador">Conservador</option>
                  <option value="moderado">Moderado</option>
                  <option value="arrojado">Arrojado</option>
                </select>
              </div>
              <div>
                <label htmlFor="governance-panel-2" className="font-semibold text-slate-700">Horizonte (anos)</label>
                <input id="governance-panel-2"
                  type="number"
                  min={1}
                  max={60}
                  value={ipsDraft.horizon_years}
                  onChange={(e) => setIpsDraft({ ...ipsDraft, horizon_years: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-3" className="font-semibold text-slate-700">Meta Aporte Mensal (R$)</label>
                <input id="governance-panel-3"
                  type="number"
                  min={0}
                  step={100}
                  value={ipsDraft.monthly_contribution_goal_brl}
                  onChange={(e) =>
                    setIpsDraft({ ...ipsDraft, monthly_contribution_goal_brl: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
              <div>
                <label htmlFor="governance-panel-4" className="font-semibold text-slate-700">Máx/Ativo (%)</label>
                <input id="governance-panel-4"
                  type="number"
                  min={1}
                  max={100}
                  step={0.5}
                  value={ipsDraft.max_single_asset_pct}
                  onChange={(e) =>
                    setIpsDraft({ ...ipsDraft, max_single_asset_pct: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-5" className="font-semibold text-slate-700">Máx/Setor (%)</label>
                <input id="governance-panel-5"
                  type="number"
                  min={5}
                  max={100}
                  step={1}
                  value={ipsDraft.max_sector_pct}
                  onChange={(e) => setIpsDraft({ ...ipsDraft, max_sector_pct: Number(e.target.value) })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-6" className="font-semibold text-slate-700">Mín USD (%)</label>
                <input id="governance-panel-6"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={ipsDraft.min_usd_exposure_pct}
                  onChange={(e) =>
                    setIpsDraft({ ...ipsDraft, min_usd_exposure_pct: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-7" className="font-semibold text-slate-700">Nota Mínima</label>
                <input id="governance-panel-7"
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={ipsDraft.min_quality_score}
                  onChange={(e) =>
                    setIpsDraft({ ...ipsDraft, min_quality_score: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-8" className="font-semibold text-slate-700">Banda (±p.p.)</label>
                <input id="governance-panel-8"
                  type="number"
                  min={1}
                  max={25}
                  step={0.5}
                  value={ipsDraft.rebalance_band_pp}
                  onChange={(e) =>
                    setIpsDraft({ ...ipsDraft, rebalance_band_pp: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 tabular-nums"
                />
              </div>
            </div>

            <div className="text-xs">
              <label htmlFor="governance-panel-9" className="font-semibold text-slate-700">Declaração de Missão &amp; Filosofia</label>
              <textarea id="governance-panel-9"
                rows={3}
                value={ipsDraft.mission_statement}
                onChange={(e) => setIpsDraft({ ...ipsDraft, mission_statement: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs"
              />
            </div>

            <div className="text-xs">
              <label htmlFor="governance-panel-10" className="font-semibold text-slate-700">Critérios Objetivos de Saída / Venda</label>
              <textarea id="governance-panel-10"
                rows={3}
                value={ipsDraft.sell_criteria}
                onChange={(e) => setIpsDraft({ ...ipsDraft, sell_criteria: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs"
              />
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: DECISION JOURNAL (PRE-MORTEM & POST-MORTEM) */}
      {subTab === 'journal' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateDecision}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Novo Registro no Diário de Decisões (Pre-Mortem)
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-xs">
              <div>
                <label htmlFor="governance-panel-11" className="font-semibold text-slate-700">Ticker</label>
                <input id="governance-panel-11"
                  type="text"
                  required
                  value={jTicker}
                  onChange={(e) => setJTicker(e.target.value.toUpperCase())}
                  placeholder="WEGE3"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-bold uppercase"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-12" className="font-semibold text-slate-700">Decisão</label>
                <select id="governance-panel-12"
                  value={jAction}
                  onChange={(e) => setJAction(e.target.value as DecisionLog['action'])}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="compra">Compra</option>
                  <option value="venda">Venda</option>
                  <option value="manter">Manter</option>
                  <option value="revisao">Revisão</option>
                </select>
              </div>
              <div>
                <label htmlFor="governance-panel-13" className="font-semibold text-slate-700">Data</label>
                <input id="governance-panel-13"
                  type="date"
                  value={jDate}
                  onChange={(e) => setJDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-14" className="font-semibold text-slate-700">Preço na Data</label>
                <input id="governance-panel-14"
                  type="number"
                  step="any"
                  value={jPrice}
                  onChange={(e) => setJPrice(e.target.value)}
                  placeholder="Opcional"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-15" className="font-semibold text-slate-700">Convicção (1–5)</label>
                <input id="governance-panel-15"
                  type="number"
                  min={1}
                  max={5}
                  value={jConviction}
                  onChange={(e) => setJConviction(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-16" className="font-semibold text-slate-700">Revisão Post-Mortem</label>
                <input id="governance-panel-16"
                  type="date"
                  value={jReviewDate}
                  onChange={(e) => setJReviewDate(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
              <div>
                <label htmlFor="governance-panel-17" className="font-semibold text-slate-700">
                  Por que estou tomando esta decisão? (Tese)
                </label>
                <textarea id="governance-panel-17"
                  rows={2}
                  required
                  value={jRationale}
                  onChange={(e) => setJRationale(e.target.value)}
                  placeholder="Ex: Margem de segurança > 20%, ROIC crescente e caixa líquido."
                  className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-18" className="font-semibold text-slate-700">
                  Pre-Mortem: o que invalidaria esta tese em 12 meses?
                </label>
                <textarea id="governance-panel-18"
                  rows={2}
                  required
                  value={jPremortem}
                  onChange={(e) => setJPremortem(e.target.value)}
                  placeholder="Ex: Queda estrutural de margem EBITDA abaixo de 15% ou aumento de alavancagem > 3x."
                  className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={jCatalyst}
                onChange={(e) => setJCatalyst(e.target.value)}
                placeholder="Catalisador esperado (opcional)"
                className="flex-1 min-w-[220px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={savingJournal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingJournal ? 'Registrando...' : 'Registrar no Diário'}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {journal.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                Nenhuma decisão registrada ainda. Documentar o porquê de cada aporte elimina vieses emocionais no longo prazo.
              </div>
            ) : (
              journal.map((j) => (
                <div
                  key={j.id}
                  className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-slate-900">{j.ticker}</span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                        {j.action}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {formatDateBR(j.decision_date)} · Convicção {j.conviction}/5
                      </span>
                      {j.return_since_decision_pct != null && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                            j.return_since_decision_pct >= 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {j.action === 'venda' ? 'Resultado da venda' : 'Desde decisão'}: {formatPct(j.return_since_decision_pct, true)}
                        </span>
                      )}
                      {j.review_due && (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          Revisão Post-Mortem pendente!
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={j.postmortem_outcome}
                        onChange={(e) =>
                          handleOutcomeChange(
                            j.id,
                            e.target.value as DecisionLog['postmortem_outcome']
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold"
                      >
                        <option value="em_andamento">Em andamento</option>
                        <option value="acerto">Post-Mortem: Acerto</option>
                        <option value="erro">Post-Mortem: Erro / Lição</option>
                      </select>
                      <button
                        onClick={() => handleDeleteDecision(j.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
                    <div className="rounded-xl bg-slate-50 p-3">
                      <div className="font-semibold text-slate-700">Tese &amp; Racional</div>
                      <p className="mt-1 text-slate-600">{j.thesis_rationale}</p>
                    </div>
                    <div className="rounded-xl bg-amber-50/60 p-3">
                      <div className="font-semibold text-amber-900">Pre-Mortem (Riscos de Invalidação)</div>
                      <p className="mt-1 text-amber-800">{j.premortem_risks}</p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SMART ALERTS */}
      {subTab === 'alerts' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateAlert}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Nova Regra de Alerta Inteligente
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
              <div>
                <label htmlFor="governance-panel-19" className="font-semibold text-slate-700">Tipo de Gatilho</label>
                <select id="governance-panel-19"
                  value={aType}
                  onChange={(e) => setAType(e.target.value as AlertRuleType)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2"
                >
                  {(Object.entries(RULE_TYPE_LABELS) as Array<[AlertRuleType, string]>).map(
                    ([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="governance-panel-20" className="font-semibold text-slate-700">
                  Ticker {aType === 'weight_above' ? '(vazio = qualquer)' : ''}
                </label>
                <input id="governance-panel-20"
                  type="text"
                  disabled={aType === 'tax_acoes_near_limit'}
                  value={aType === 'tax_acoes_near_limit' ? '' : aTicker}
                  onChange={(e) => setATicker(e.target.value.toUpperCase())}
                  placeholder="Ex: ITUB4"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 uppercase disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-21" className="font-semibold text-slate-700">Gatilho (Valor / %)</label>
                <input id="governance-panel-21"
                  type="number"
                  step="any"
                  required
                  value={aThreshold}
                  onChange={(e) => setAThreshold(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="governance-panel-22" className="font-semibold text-slate-700">Descrição Curta</label>
                <input id="governance-panel-22"
                  type="text"
                  value={aLabel}
                  onChange={(e) => setALabel(e.target.value)}
                  placeholder="Opcional (gerado automaticamente)"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingAlert}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingAlert ? 'Criando...' : 'Adicionar Alerta'}
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {alerts.map((al) => (
              <div
                key={al.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-xs shadow-xs ${
                  al.triggered
                    ? al.severity === 'good'
                      ? 'border-emerald-300 bg-emerald-50/70'
                      : 'border-amber-300 bg-amber-50/70'
                    : 'border-slate-200 bg-white'
                } ${!al.is_active ? 'opacity-55' : ''}`}
              >
                <div className="flex items-start gap-3">
                  {al.triggered ? (
                    al.severity === 'good' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    )
                  ) : (
                    <Bell className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{al.label}</span>
                      {al.triggered && (
                        <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">
                          DISPARADO
                        </span>
                      )}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
                        Atual: {al.current_value_label}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-600">{al.message}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleAlert(al.id)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {al.is_active ? 'Pausar' : 'Ativar'}
                  </button>
                  <button
                    onClick={() => handleDeleteAlert(al.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
