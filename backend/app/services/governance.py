"""Wave 5 Governance Engine:
1. Investment Policy Statement (IPS) + Automated Portfolio Compliance Audit
2. Investment Decision Journal (Pre-Mortem & Post-Mortem tracking with live return since decision)
3. Smart Alerts Evaluator (Price, Valuation MoS, Portfolio Concentration, Monthly R$ 20k Tax Limit)
4. Institutional Portfolio Tear-Sheet HTML/PDF Export (QuantStats-inspired standalone printable report)
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import html
import math

from sqlalchemy.orm import Session

from app.models import AlertRule, Asset, InvestmentDecisionLog, PolicyStatement, SplitEvent, StudyChecklist
from app.schemas import (
    AlertRuleCreate,
    AlertRuleEvaluatedOut,
    DecisionLogCreate,
    DecisionLogOut,
    DecisionLogUpdate,
    IpsCheckItemOut,
    PolicyStatementOut,
    PolicyStatementUpdate,
)
from app.services.dividends import build_dividends_summary
from app.services.fiscal import fmt_number, fmt_signed
from app.services.performance import build_portfolio_performance
from app.services.portfolio import build_portfolio_summary
from app.services.quant_lab import build_quant_lab
from app.services.risk import build_risk_analysis
from app.services.taxes_br import build_tax_report


SELL_ACTIONS = ("venda",)  # a falling price proves the decision right


def ensure_default_ips(db: Session) -> PolicyStatement:
    ips = db.get(PolicyStatement, 1)
    if ips is None:
        ips = PolicyStatement(id=1)
        db.add(ips)
        db.commit()
        db.refresh(ips)
    return ips


def evaluate_ips_with_compliance(db: Session) -> PolicyStatementOut:
    ips = ensure_default_ips(db)
    summary = build_portfolio_summary(db)
    active_holdings = [h for h in summary.holdings if h.current_value_brl > 1.0]

    checks: list[IpsCheckItemOut] = []
    if not active_holdings:
        return _policy_out(ips, None, checks)  # nothing to measure against the policy yet

    # 1) Max single asset weight
    if active_holdings:
        top = max(active_holdings, key=lambda h: h.current_weight_pct)
        status_1 = (
            "breach"
            if top.current_weight_pct > ips.max_single_asset_pct + 0.01
            else ("warning" if top.current_weight_pct >= ips.max_single_asset_pct * 0.9 else "ok")
        )
        checks.append(
            IpsCheckItemOut(
                rule_key="max_single_asset",
                label="Limite Máximo por Ativo Individual",
                status=status_1,
                current_value=f"{top.ticker}: {fmt_number(top.current_weight_pct, 1)}%",
                limit_value=f"≤ {fmt_number(ips.max_single_asset_pct, 1)}%",
                detail=(
                    f"{top.ticker} ultrapassou o teto individual definido no IPS."
                    if status_1 == "breach"
                    else f"Maior posição individual ({top.ticker}) dentro da faixa definida."
                ),
            )
        )

    # 2) Max sector weight (excluding renda fixa cash)
    sector_weights: dict[str, float] = {}
    for h in active_holdings:
        if h.asset_class == "renda_fixa":
            continue
        sector_weights[h.sector] = sector_weights.get(h.sector, 0.0) + h.current_weight_pct
    if sector_weights:
        top_sec, top_sec_w = max(sector_weights.items(), key=lambda x: x[1])
        status_2 = "breach" if top_sec_w > ips.max_sector_pct + 0.01 else "ok"
        checks.append(
            IpsCheckItemOut(
                rule_key="max_sector",
                label="Limite Máximo por Setor (Renda Variável)",
                status=status_2,
                current_value=f"{top_sec}: {fmt_number(top_sec_w, 1)}%",
                limit_value=f"≤ {fmt_number(ips.max_sector_pct, 1)}%",
                detail=(
                    f"Setor '{top_sec}' excede o limite setorial de {fmt_number(ips.max_sector_pct, 1)}%."
                    if status_2 == "breach"
                    else f"Concentração setorial controlada (maior: {top_sec})."
                ),
            )
        )

    # 3) Min USD / FX protection
    usd_w = summary.usd_exposure_pct
    status_3 = (
        "ok"
        if usd_w >= ips.min_usd_exposure_pct - 0.01
        else ("warning" if usd_w >= ips.min_usd_exposure_pct * 0.75 else "breach")
    )
    checks.append(
        IpsCheckItemOut(
            rule_key="min_usd",
            label="Proteção Cambial Mínima (USD)",
            status=status_3,
            current_value=f"{fmt_number(usd_w, 1)}% em USD",
            limit_value=f"≥ {fmt_number(ips.min_usd_exposure_pct, 1)}%",
            detail=(
                "Exposição cambial abaixo da meta mínima do IPS — priorize aportes internacionais."
                if status_3 != "ok"
                else "Exposição em moeda forte alinhada à política de proteção cambial."
            ),
        )
    )

    # 4) Min asset quality score (target_score)
    low_score = [h for h in active_holdings if h.target_score < ips.min_quality_score]
    status_4 = "breach" if low_score else "ok"
    checks.append(
        IpsCheckItemOut(
            rule_key="min_quality_score",
            label="Qualidade Fundamentalista Mínima (Nota)",
            status=status_4,
            current_value=(
                f"{len(low_score)} ativo(s) abaixo ({', '.join(h.ticker for h in low_score[:3])})"
                if low_score
                else "100% aprovados"
            ),
            limit_value=f"Nota ≥ {fmt_number(ips.min_quality_score, 1)}",
            detail=(
                "Revise a tese dos ativos com nota inferior ao mínimo exigido no IPS."
                if low_score
                else "Todos os ativos ativos atendem à nota mínima fundamentalista."
            ),
        )
    )

    # 5) Rebalance tolerance bands (Larry Swedroe 5/25 style)
    breached_classes = [c for c in summary.by_class if abs(c.diff_pct) > ips.rebalance_band_pp + 0.01]
    status_5 = "warning" if breached_classes else "ok"
    checks.append(
        IpsCheckItemOut(
            rule_key="rebalance_band",
            label="Banda de Tolerância por Classe (Rebalanceamento)",
            status=status_5,
            current_value=(
                ", ".join(f"{c.label} ({fmt_signed(c.diff_pct, 1)} p.p.)" for c in breached_classes[:2])
                if breached_classes
                else "Todas dentro da banda"
            ),
            limit_value=f"± {fmt_number(ips.rebalance_band_pp, 1)} p.p.",
            detail=(
                "Há classes fora da banda de tolerância: use a Calculadora de Rebalanceamento para convergir via aporte."
                if breached_classes
                else "Alocação macro disciplinada dentro das bandas estratégicas."
            ),
        )
    )

    pts = sum(1.0 if c.status == "ok" else (0.5 if c.status == "warning" else 0.0) for c in checks)
    return _policy_out(ips, int(round((pts / len(checks)) * 100.0)), checks)


def _policy_out(ips: PolicyStatement, adherence: int | None, checks: list[IpsCheckItemOut]) -> PolicyStatementOut:
    return PolicyStatementOut(
        id=ips.id,
        investor_profile=ips.investor_profile,  # type: ignore[arg-type]
        horizon_years=ips.horizon_years,
        monthly_contribution_goal_brl=ips.monthly_contribution_goal_brl,
        emergency_fund_months=ips.emergency_fund_months,
        max_single_asset_pct=ips.max_single_asset_pct,
        max_sector_pct=ips.max_sector_pct,
        min_usd_exposure_pct=ips.min_usd_exposure_pct,
        min_quality_score=ips.min_quality_score,
        rebalance_band_pp=ips.rebalance_band_pp,
        sell_criteria=ips.sell_criteria,
        mission_statement=ips.mission_statement,
        updated_at=ips.updated_at,
        adherence_score_pct=adherence,
        checks=checks,
    )


def update_ips(db: Session, payload: PolicyStatementUpdate) -> PolicyStatementOut:
    ips = ensure_default_ips(db)
    for field, val in payload.model_dump().items():
        setattr(ips, field, val)
    ips.updated_at = datetime.now(timezone.utc)
    db.commit()
    return evaluate_ips_with_compliance(db)


# ------------------------------------------------------------
# Decision Journal (Pre-Mortem & Post-Mortem)
# ------------------------------------------------------------
def _splits_by_ticker(db: Session) -> dict[str, list[SplitEvent]]:
    by_symbol: dict[str, list[SplitEvent]] = {}
    for event in db.query(SplitEvent).all():
        by_symbol.setdefault(event.symbol, []).append(event)
    return {a.ticker.upper(): by_symbol.get(a.yahoo_symbol or "", []) for a in db.query(Asset).all()}


def _new_shares_since(day: date, splits: list[SplitEvent]) -> float:
    return math.prod(e.factor for e in splits if e.event_date > day)


def list_decision_logs(db: Session) -> list[DecisionLogOut]:
    summary = build_portfolio_summary(db)
    price_by_ticker = {h.ticker.upper(): h.current_price_native for h in summary.holdings}
    splits_by_ticker = _splits_by_ticker(db)
    today = date.today()
    rows = (
        db.query(InvestmentDecisionLog)
        .order_by(InvestmentDecisionLog.decision_date.desc(), InvestmentDecisionLog.id.desc())
        .all()
    )
    out: list[DecisionLogOut] = []
    for r in rows:
        cur_p = price_by_ticker.get(r.ticker.upper())
        ret_pct = None
        if cur_p is not None and r.price_at_decision and r.price_at_decision > 0:
            # Quotes are adjusted for later splits; the price written down on that day was not
            change = cur_p * _new_shares_since(r.decision_date, splits_by_ticker.get(r.ticker.upper(), [])) / r.price_at_decision - 1.0
            ret_pct = round((-change if r.action in SELL_ACTIONS else change) * 100.0, 2)
        due = bool(r.review_date and r.review_date <= today and r.postmortem_outcome == "em_andamento")
        out.append(
            DecisionLogOut(
                id=r.id,
                ticker=r.ticker,
                action=r.action,  # type: ignore[arg-type]
                decision_date=r.decision_date,
                price_at_decision=r.price_at_decision,
                current_price=cur_p,
                return_since_decision_pct=ret_pct,
                conviction=r.conviction,
                thesis_rationale=r.thesis_rationale,
                premortem_risks=r.premortem_risks,
                expected_catalyst=r.expected_catalyst,
                review_date=r.review_date,
                review_due=due,
                postmortem_outcome=r.postmortem_outcome,  # type: ignore[arg-type]
                postmortem_notes=r.postmortem_notes,
                created_at=r.created_at,
            )
        )
    return out


def create_decision_log(db: Session, payload: DecisionLogCreate) -> DecisionLogOut:
    row = InvestmentDecisionLog(
        ticker=payload.ticker.strip().upper(),
        action=payload.action,
        decision_date=payload.decision_date,
        price_at_decision=payload.price_at_decision,
        conviction=payload.conviction,
        thesis_rationale=payload.thesis_rationale.strip(),
        premortem_risks=payload.premortem_risks.strip(),
        expected_catalyst=payload.expected_catalyst.strip() if payload.expected_catalyst else None,
        review_date=payload.review_date,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return next(d for d in list_decision_logs(db) if d.id == row.id)


def update_decision_log(db: Session, log_id: int, payload: DecisionLogUpdate) -> DecisionLogOut | None:
    row = db.get(InvestmentDecisionLog, log_id)
    if row is None:
        return None
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    row.updated_at = datetime.now(timezone.utc)
    db.commit()
    return next((d for d in list_decision_logs(db) if d.id == log_id), None)


# ------------------------------------------------------------
# Smart Alert Rules Engine
# ------------------------------------------------------------
def ensure_default_alerts(db: Session) -> None:
    if db.query(AlertRule).count() > 0:
        return
    defaults = [
        AlertRule(
            ticker=None,
            rule_type="tax_acoes_near_limit",
            threshold=17000.0,
            label="Isentômetro Ações BR próximo de R$ 20k/mês",
            is_active=True,
        ),
        AlertRule(
            ticker=None,
            rule_type="weight_above",
            threshold=15.0,
            label="Qualquer ativo acima de 15% da carteira",
            is_active=True,
        ),
    ]
    db.add_all(defaults)
    db.commit()


def evaluate_alert_rules(db: Session) -> list[AlertRuleEvaluatedOut]:
    ensure_default_alerts(db)
    rules = db.query(AlertRule).order_by(AlertRule.id.desc()).all()
    summary = build_portfolio_summary(db)
    holdings_by_tk = {h.ticker.upper(): h for h in summary.holdings}
    checklists_by_asset = {c.asset_id: c for c in db.query(StudyChecklist).all()}
    tax = build_tax_report(db)

    out: list[AlertRuleEvaluatedOut] = []
    for r in rules:
        tk = (r.ticker or "").upper().strip() or None
        h = holdings_by_tk.get(tk) if tk else None
        triggered = False
        severity = "info"
        cur_label = "—"
        msg = "Regra monitorada."

        if r.rule_type == "price_below":
            if h is not None:
                cur_label = f"{h.currency} {fmt_number(h.current_price_native, 2)}"
                if r.is_active and h.current_price_native <= r.threshold:
                    triggered = True
                    severity = "good"
                    msg = f"Oportunidade: {h.ticker} está em {cur_label} (abaixo do alvo {fmt_number(r.threshold, 2)})."
                else:
                    msg = f"Aguardando {h.ticker} atingir ≤ {fmt_number(r.threshold, 2)} (atual: {cur_label})."
            else:
                msg = f"Ativo {tk or '?'} não encontrado na carteira."

        elif r.rule_type == "price_above":
            if h is not None:
                cur_label = f"{h.currency} {fmt_number(h.current_price_native, 2)}"
                if r.is_active and h.current_price_native >= r.threshold:
                    triggered = True
                    severity = "warning"
                    msg = f"Alvo atingido: {h.ticker} superou {fmt_number(r.threshold, 2)} (atual: {cur_label})."
                else:
                    msg = f"Monitorando {h.ticker} ≥ {fmt_number(r.threshold, 2)} (atual: {cur_label})."
            else:
                msg = f"Ativo {tk or '?'} não encontrado na carteira."

        elif r.rule_type == "mos_above":
            if h is not None:
                ck = checklists_by_asset.get(h.asset_id)
                if ck and ck.fair_price and h.current_price_native > 0:
                    mos = ((ck.fair_price / h.current_price_native) - 1.0) * 100.0
                    cur_label = f"{fmt_signed(mos, 1)}%"
                    if r.is_active and mos >= r.threshold:
                        triggered = True
                        severity = "good"
                        msg = f"Margem de Segurança atrativa em {h.ticker}: {fmt_signed(mos, 1)}% (alvo ≥ {fmt_number(r.threshold, 1)}%)."
                    else:
                        msg = f"MoS atual de {h.ticker}: {fmt_signed(mos, 1)}% vs. gatilho {fmt_number(r.threshold, 1)}%."
                else:
                    msg = f"Defina um Preço-Teto no Checklist de {h.ticker} para monitorar Margem de Segurança."
            else:
                msg = f"Ativo {tk or '?'} não encontrado na carteira."

        elif r.rule_type == "weight_above":
            if h is not None:
                cur_label = f"{fmt_number(h.current_weight_pct, 1)}%"
                if r.is_active and h.current_weight_pct >= r.threshold:
                    triggered = True
                    severity = "warning"
                    msg = f"Concentração: {h.ticker} atingiu {fmt_number(h.current_weight_pct, 1)}% (limite {fmt_number(r.threshold, 1)}%)."
                else:
                    msg = f"Peso atual de {h.ticker}: {fmt_number(h.current_weight_pct, 1)}% (limite {fmt_number(r.threshold, 1)}%)."
            elif tk is not None:
                msg = f"Ativo {tk} não encontrado na carteira."
            else:
                active = [x for x in summary.holdings if x.current_value_brl > 1.0]
                if active:
                    top = max(active, key=lambda x: x.current_weight_pct)
                    cur_label = f"{top.ticker} ({fmt_number(top.current_weight_pct, 1)}%)"
                    if r.is_active and top.current_weight_pct >= r.threshold:
                        triggered = True
                        severity = "warning"
                        msg = f"Concentração global: {top.ticker} está com {fmt_number(top.current_weight_pct, 1)}% (teto {fmt_number(r.threshold, 1)}%)."
                    else:
                        msg = f"Maior posição ({top.ticker}: {fmt_number(top.current_weight_pct, 1)}%) abaixo do teto de {fmt_number(r.threshold, 1)}%."

        elif r.rule_type == "tax_acoes_near_limit":
            cur_sales = tax.acoes_month_sales_brl
            cur_label = f"R$ {fmt_number(cur_sales)}"
            if r.is_active and cur_sales >= r.threshold:
                triggered = True
                severity = "warning"
                msg = f"Atenção fiscal: vendas de Ações BR em {tax.current_month} somam R$ {fmt_number(cur_sales)} (limite isento R$ 20.000,00)."
            else:
                msg = f"Vendas de Ações BR no mês: R$ {fmt_number(cur_sales)} (restam R$ {fmt_number(tax.acoes_remaining_exempt_brl)} isentos)."

        out.append(
            AlertRuleEvaluatedOut(
                id=r.id,
                ticker=tk,
                rule_type=r.rule_type,  # type: ignore[arg-type]
                threshold=r.threshold,
                label=r.label,
                is_active=r.is_active,
                triggered=triggered,
                severity=severity,  # type: ignore[arg-type]
                current_value_label=cur_label,
                message=msg,
                created_at=r.created_at,
            )
        )
    return out


def create_alert_rule(db: Session, payload: AlertRuleCreate) -> AlertRuleEvaluatedOut:
    rule = AlertRule(
        ticker=payload.ticker.strip().upper() if payload.ticker and payload.ticker.strip() else None,
        rule_type=payload.rule_type,
        threshold=payload.threshold,
        label=payload.label.strip(),
        is_active=True,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return next(a for a in evaluate_alert_rules(db) if a.id == rule.id)


# ------------------------------------------------------------
# Institutional Portfolio Tear-Sheet (Standalone Printable HTML/PDF)
# ------------------------------------------------------------
def _fmt_brl(v: float) -> str:
    return f"R$ {fmt_number(v)}"


def build_tearsheet_html(db: Session) -> str:
    summary = build_portfolio_summary(db)
    perf = build_portfolio_performance(db, period="all")
    risk = build_risk_analysis(db, period="all")
    divs = build_dividends_summary(db)
    taxes = build_tax_report(db)
    quant = build_quant_lab(db)
    ips = evaluate_ips_with_compliance(db)
    journal = list_decision_logs(db)[:6]

    esc = html.escape
    today_str = date.today().strftime("%d/%m/%Y")
    m = perf.metrics
    rm = risk.metrics

    holdings_rows = "".join(
        f"""
        <tr>
          <td><strong>{esc(h.ticker)}</strong><br><span class="muted">{esc(h.name)}</span></td>
          <td>{esc(h.asset_class_label)}</td>
          <td class="num">{fmt_number(h.current_weight_pct, 1)}% <span class="muted">(meta {fmt_number(h.target_weight_pct, 1)}%)</span></td>
          <td class="num">{_fmt_brl(h.cost_basis_brl)}</td>
          <td class="num"><strong>{_fmt_brl(h.current_value_brl)}</strong></td>
          <td class="num {'pos' if h.result_brl >= 0 else 'neg'}">{fmt_signed(h.result_pct, 2)}%</td>
        </tr>
        """
        for h in summary.holdings
        if h.current_value_brl > 0.5
    )

    stress_rows = "".join(
        f"""
        <tr>
          <td><strong>{esc(s.name)}</strong></td>
          <td class="num {'neg' if s.portfolio_impact_pct < 0 else 'pos'}">{fmt_signed(s.portfolio_impact_pct, 2)}%</td>
          <td class="num">{_fmt_brl(s.portfolio_impact_brl)}</td>
          <td class="num">{_fmt_brl(s.post_shock_value_brl)}</td>
        </tr>
        """
        for s in quant.stress_tests
    )

    ips_rows = "".join(
        f"""
        <tr>
          <td><span class="pill {c.status}">{c.status.upper()}</span></td>
          <td><strong>{esc(c.label)}</strong></td>
          <td>{esc(c.current_value)}</td>
          <td>{esc(c.limit_value)}</td>
        </tr>
        """
        for c in ips.checks
    )

    journal_rows = "".join(
        f"""
        <tr>
          <td>{j.decision_date.strftime('%d/%m/%Y')}</td>
          <td><strong>{esc(j.ticker)}</strong> ({esc(j.action)})</td>
          <td>{esc(j.thesis_rationale[:180])}</td>
          <td>{esc(j.postmortem_outcome)}</td>
        </tr>
        """
        for j in journal
    ) or '<tr><td colspan="4" class="muted">Nenhuma decisão registrada no Diário ainda.</td></tr>'

    xirr_str = f"{fmt_signed(m.xirr_annual_pct, 2)}% a.a." if m.xirr_annual_pct is not None else "N/D"
    adherence_str = f"{ips.adherence_score_pct}%" if ips.adherence_score_pct is not None else "N/D"
    twr_ann_str = f"{fmt_signed(m.twr_annual_pct, 2)}% a.a." if m.twr_annual_pct is not None else "N/D"

    return f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>CarteiraLab — Tear-Sheet Institucional ({today_str})</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{ font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 28px; }}
    .page {{ max-width: 1020px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 32px; box-shadow: 0 4px 20px rgba(15,23,42,.05); }}
    .header {{ display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 22px; }}
    h1 {{ margin: 0; font-size: 22px; letter-spacing: -0.02em; }}
    h2 {{ margin: 26px 0 10px; font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }}
    .muted {{ color: #64748b; font-size: 11px; }}
    .grid {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }}
    .card {{ background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; }}
    .card-k {{ font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; }}
    .card-v {{ font-size: 18px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; }}
    .pos {{ color: #059669; font-weight: 700; }}
    .neg {{ color: #e11d48; font-weight: 700; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }}
    th, td {{ padding: 8px 10px; border-bottom: 1px solid #f1f5f9; text-align: left; vertical-align: top; }}
    th {{ font-size: 10px; text-transform: uppercase; color: #64748b; background: #f8fafc; }}
    .num {{ text-align: right; font-variant-numeric: tabular-nums; }}
    .pill {{ display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; }}
    .pill.ok {{ background: #d1fae5; color: #065f46; }}
    .pill.warning {{ background: #fef3c7; color: #92400e; }}
    .pill.breach {{ background: #ffe4e6; color: #9f1239; }}
    .actions {{ margin-bottom: 16px; text-align: right; }}
    .btn {{ background: #0f172a; color: #fff; border: none; border-radius: 8px; padding: 8px 14px; font-size: 12px; font-weight: 700; cursor: pointer; }}
    @media print {{ body {{ background: #fff; padding: 0; }} .page {{ border: none; box-shadow: none; padding: 12px; }} .actions {{ display: none; }} }}
  </style>
</head>
<body>
  <div class="page">
    <div class="actions">
      <button class="btn" onclick="window.print()">Imprimir / Salvar PDF</button>
    </div>
    <div class="header">
      <div>
        <h1>CarteiraLab — Tear-Sheet Institucional</h1>
        <div class="muted">Relatório consolidado de patrimônio, performance, risco, impostos e governança (IPS)</div>
      </div>
      <div style="text-align:right">
        <div style="font-weight:700;font-size:13px;">Data-base: {today_str}</div>
        <div class="muted">USD/BRL R$ {fmt_number(summary.indicators.usd_brl, 2)} · CDI {fmt_number(summary.indicators.cdi_annual, 2)}% · IPCA {fmt_number(summary.indicators.ipca_annual, 2)}%</div>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="card-k">Patrimônio Total</div>
        <div class="card-v">{_fmt_brl(summary.total_value_brl)}</div>
        <div class="muted">Custo: {_fmt_brl(summary.total_cost_brl)}</div>
      </div>
      <div class="card">
        <div class="card-k">Resultado Acumulado</div>
        <div class="card-v {'pos' if summary.total_result_brl >= 0 else 'neg'}">{fmt_signed(summary.total_result_pct, 2)}%</div>
        <div class="muted">{_fmt_brl(summary.total_result_brl)}, com vendas ({_fmt_brl(summary.total_realized_brl)}) e proventos ({_fmt_brl(summary.total_dividends_brl)})</div>
      </div>
      <div class="card">
        <div class="card-k">TWR vs. XIRR (Anualizado)</div>
        <div class="card-v">{twr_ann_str}</div>
        <div class="muted">XIRR Investidor: {xirr_str}</div>
      </div>
      <div class="card">
        <div class="card-k">Aderência ao IPS</div>
        <div class="card-v {'pos' if (ips.adherence_score_pct or 0) >= 80 else 'neg'}">{adherence_str}</div>
        <div class="muted">Perfil {esc(ips.investor_profile)} · USD {fmt_number(summary.usd_exposure_pct, 1)}%</div>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="card-k">Volatilidade / Sharpe</div>
        <div class="card-v">{fmt_number(rm.annualized_vol_pct, 2)}% / {fmt_number(rm.sharpe_ratio, 2)}</div>
        <div class="muted">Sortino: {fmt_number(rm.sortino_ratio, 2)} · Beta IBOV: {fmt_number(rm.beta_vs_ibov, 2)}</div>
      </div>
      <div class="card">
        <div class="card-k">Max Drawdown / VaR 95%</div>
        <div class="card-v neg">{fmt_number(rm.max_drawdown_pct, 2)}%</div>
        <div class="muted">VaR 95% diário: {_fmt_brl(rm.var_95_daily_brl)}</div>
      </div>
      <div class="card">
        <div class="card-k">Bola de Neve 12m (Proj.)</div>
        <div class="card-v pos">{_fmt_brl(divs.projected_12m_brl)}</div>
        <div class="muted">Média projetada: {_fmt_brl(divs.projected_monthly_avg_brl)}/mês</div>
      </div>
      <div class="card">
        <div class="card-k">IRPF &amp; Isentômetro ({taxes.current_month})</div>
        <div class="card-v">{_fmt_brl(taxes.acoes_remaining_exempt_brl)}</div>
        <div class="muted">Saldo isento ações BR · DARFs ano: {_fmt_brl(taxes.total_darf_due_year_brl)}</div>
      </div>
    </div>

    <h2>1. Composição da Carteira ({summary.asset_count} ativos)</h2>
    <table>
      <thead>
        <tr>
          <th>Ativo</th>
          <th>Classe</th>
          <th class="num">Peso / Meta</th>
          <th class="num">Custo (BRL)</th>
          <th class="num">Valor Atual</th>
          <th class="num">Resultado</th>
        </tr>
      </thead>
      <tbody>{holdings_rows}</tbody>
    </table>

    <h2>2. Stress Testing — Crises Históricas &amp; Choques Macro</h2>
    <table>
      <thead>
        <tr>
          <th>Cenário</th>
          <th class="num">Impacto %</th>
          <th class="num">Impacto R$</th>
          <th class="num">Patrimônio Pós-Choque</th>
        </tr>
      </thead>
      <tbody>{stress_rows}</tbody>
    </table>

    <h2>3. Auditoria da Política de Investimentos (IPS)</h2>
    <p class="muted" style="margin-top:0"><strong>Missão:</strong> {esc(ips.mission_statement)}</p>
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Regra IPS</th>
          <th>Atual</th>
          <th>Limite</th>
        </tr>
      </thead>
      <tbody>{ips_rows}</tbody>
    </table>

    <h2>4. Diário de Decisões Recentes (Pre-Mortem &amp; Post-Mortem)</h2>
    <table>
      <thead>
        <tr>
          <th>Data</th>
          <th>Ativo / Ação</th>
          <th>Racional da Tese</th>
          <th>Desfecho</th>
        </tr>
      </thead>
      <tbody>{journal_rows}</tbody>
    </table>

    <p class="muted" style="margin-top:24px;border-top:1px solid #e2e8f0;padding-top:10px;">
      Relatório gerado localmente pelo CarteiraLab para fins de estudo, governança e acompanhamento patrimonial.
    </p>
  </div>
</body>
</html>"""
