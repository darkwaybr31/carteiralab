"""Institutional-grade fundamental diagnostics & valuation analytics:

- DuPont ROE Decomposition (Net Margin x Asset Turnover x Equity Multiplier)
- WACC & Economic Value Added (ROIC - WACC spread)
- Piotroski F-Score (0-9) multi-year accounting quality scorecard
- Altman Z-Score (corporate solvency; guarded for financials/FIIs)
- Reverse DCF (implied 5-year annual growth baked into current market price)
- 5x5 DCF Sensitivity Matrix (Discount Rate x Terminal Growth)
"""

from app.schemas import (
    AltmanZScoreOut,
    DuPontBreakdownOut,
    FinancialYearRow,
    FundamentalProOut,
    PiotroskiCriterionOut,
    PiotroskiScoreOut,
    ReverseDcfOut,
    SensitivityCellOut,
    WaccEvaOut,
)


def _two_stage_dcf_price(
    base_fcf_per_share: float,
    growth_stage_pct: float,
    discount_rate_pct: float,
    terminal_growth_pct: float,
    projection_years: int = 5,
) -> float | None:
    ke = discount_rate_pct / 100.0
    g_term = terminal_growth_pct / 100.0
    g_stage = growth_stage_pct / 100.0
    if base_fcf_per_share <= 0 or ke <= g_term + 0.005:
        return None
    pv_flows = 0.0
    fcf_t = base_fcf_per_share
    for t in range(1, projection_years + 1):
        fcf_t *= 1.0 + g_stage
        pv_flows += fcf_t / ((1.0 + ke) ** t)
    terminal_val = (fcf_t * (1.0 + g_term)) / (ke - g_term)
    pv_terminal = terminal_val / ((1.0 + ke) ** projection_years)
    return pv_flows + pv_terminal


def compute_reverse_dcf(
    current_price: float,
    base_fcf_per_share: float,
    discount_rate_pct: float = 12.5,
    terminal_growth_pct: float = 4.5,
    projection_years: int = 5,
) -> ReverseDcfOut:
    """Solve numerically for the 5Y annual FCF/EPS growth rate implied by `current_price`."""
    if current_price <= 0 or base_fcf_per_share <= 0 or discount_rate_pct <= terminal_growth_pct + 0.5:
        return ReverseDcfOut(
            implied_growth_5y_pct=None,
            discount_rate_pct=round(discount_rate_pct, 2),
            terminal_growth_pct=round(terminal_growth_pct, 2),
            verdict="Indisponível (requer LPA/FCF base positivo e TMA > g perpétuo).",
        )

    lo, hi = -35.0, 65.0
    v_lo = _two_stage_dcf_price(base_fcf_per_share, lo, discount_rate_pct, terminal_growth_pct, projection_years)
    v_hi = _two_stage_dcf_price(base_fcf_per_share, hi, discount_rate_pct, terminal_growth_pct, projection_years)
    if v_lo is None or v_hi is None:
        return ReverseDcfOut(
            implied_growth_5y_pct=None,
            discount_rate_pct=round(discount_rate_pct, 2),
            terminal_growth_pct=round(terminal_growth_pct, 2),
            verdict="Parâmetros insuficientes para DCF Reverso.",
        )

    if current_price <= v_lo:
        implied = lo
    elif current_price >= v_hi:
        implied = hi
    else:
        for _ in range(60):
            mid = 0.5 * (lo + hi)
            v_mid = _two_stage_dcf_price(base_fcf_per_share, mid, discount_rate_pct, terminal_growth_pct, projection_years)
            if v_mid is None:
                break
            if abs(v_mid - current_price) < 1e-4 or (hi - lo) < 1e-4:
                lo = hi = mid
                break
            if v_mid < current_price:
                lo = mid
            else:
                hi = mid
        implied = 0.5 * (lo + hi)

    implied_r = round(implied, 2)
    if implied_r <= 5.0:
        verdict = "Exige crescimento baixo/conservador — margem de segurança implícita favorável."
    elif implied_r <= 14.0:
        verdict = "Precifica crescimento moderado e consistente com empresas consolidadas."
    elif implied_r <= 25.0:
        verdict = "Embute crescimento robusto — exige boa execução operacional."
    else:
        verdict = "Expectativa muito esticada — qualquer desaceleração tende a comprimir múltiplos."

    return ReverseDcfOut(
        implied_growth_5y_pct=implied_r,
        discount_rate_pct=round(discount_rate_pct, 2),
        terminal_growth_pct=round(terminal_growth_pct, 2),
        verdict=verdict,
    )


def compute_dcf_sensitivity_matrix(
    current_price: float,
    base_fcf_per_share: float,
    growth_5y_pct: float,
    discount_rate_pct: float,
    terminal_growth_pct: float,
    projection_years: int = 5,
) -> list[SensitivityCellOut]:
    """Build a 5x5 sensitivity grid (Discount Rate x Terminal Growth) for 2-stage DCF."""
    if current_price <= 0 or base_fcf_per_share <= 0:
        return []

    ke_steps = [round(max(4.0, discount_rate_pct + d), 2) for d in (-2.0, -1.0, 0.0, 1.0, 2.0)]
    g_steps = [round(max(0.0, terminal_growth_pct + d), 2) for d in (-1.0, -0.5, 0.0, 0.5, 1.0)]

    cells: list[SensitivityCellOut] = []
    for ke in ke_steps:
        for gt in g_steps:
            fp = _two_stage_dcf_price(base_fcf_per_share, growth_5y_pct, ke, gt, projection_years)
            if fp is not None:
                fp_r = round(fp, 2)
                up = round(((fp_r / current_price) - 1.0) * 100.0, 1)
            else:
                fp_r, up = None, None
            cells.append(
                SensitivityCellOut(
                    discount_rate_pct=ke,
                    terminal_growth_pct=gt,
                    fair_price=fp_r,
                    upside_pct=up,
                )
            )
    return cells


def build_fundamental_pro_diagnostics(
    rows: list[FinancialYearRow],
    *,
    currency: str = "BRL",
    asset_class: str | None = None,
    sector: str | None = None,
    beta: float | None = None,
    catalog_roic_pct: float | None = None,
    current_price: float | None = None,
    eps: float | None = None,
) -> FundamentalProOut | None:
    """Compute DuPont, WACC/EVA, Piotroski F-Score, Altman Z-Score, and Reverse DCF from annual statements."""
    if not rows:
        return None

    ordered = sorted(rows, key=lambda r: r.year)
    curr = ordered[-1]
    prev = ordered[-2] if len(ordered) >= 2 else None

    sec_lower = (sector or "").lower()
    is_financial = any(k in sec_lower for k in ("banco", "financ", "segur", "bank", "insur"))
    is_fii = asset_class == "fiis" or "fii" in sec_lower or "imobili" in sec_lower

    # 1. DuPont ROE Decomposition
    dupont: DuPontBreakdownOut | None = None
    if curr.revenue > 0 and curr.total_assets and curr.total_assets > 0 and curr.equity and curr.equity > 0:
        nm = (curr.net_income / curr.revenue) * 100.0
        at = curr.revenue / curr.total_assets
        em = curr.total_assets / curr.equity
        dp_roe = nm * at * em
        if em >= 3.5:
            driver = "Alavancagem Financeira"
        elif nm >= 18.0:
            driver = "Margem Líquida (Poder de Preço)"
        elif at >= 1.1:
            driver = "Giro de Ativos (Eficiência)"
        else:
            driver = "Equilíbrio entre Margem e Giro"
        dupont = DuPontBreakdownOut(
            net_margin_pct=round(nm, 2),
            asset_turnover=round(at, 2),
            equity_multiplier=round(em, 2),
            dupont_roe_pct=round(dp_roe, 2),
            primary_driver=driver,
        )

    # 2. WACC & EVA (ROIC - WACC)
    is_br = currency.upper() == "BRL"
    rf = 11.5 if is_br else 4.4
    erp = 5.5 if is_br else 5.0
    tax = 0.34 if is_br else 0.21
    b_val = beta if (beta is not None and 0.2 <= beta <= 3.0) else 1.0
    ke = rf + b_val * erp
    kd_after_tax = (rf + 1.8) * (1.0 - tax)

    eq_w = max(curr.equity or 0.0, 0.0)
    debt_w = max(curr.total_debt or 0.0, 0.0)
    if eq_w + debt_w > 0:
        w_e = eq_w / (eq_w + debt_w)
        w_d = debt_w / (eq_w + debt_w)
    else:
        w_e, w_d = 1.0, 0.0
    wacc = w_e * ke + w_d * kd_after_tax

    roic = catalog_roic_pct
    if roic is None and not is_financial and curr.equity is not None:
        invested_cap = (curr.equity or 0.0) + (curr.total_debt or 0.0) - (curr.cash_and_equiv or 0.0)
        ebit_proxy = (curr.ebitda * 0.82) if curr.ebitda is not None else (curr.net_income / max(1.0 - tax, 0.5))
        if invested_cap > 0.2:
            roic = round(((ebit_proxy * (1.0 - tax)) / invested_cap) * 100.0, 2)

    eva_spread = round(roic - wacc, 2) if roic is not None else None
    wacc_eva = WaccEvaOut(
        cost_of_equity_pct=round(ke, 2),
        cost_of_debt_after_tax_pct=round(kd_after_tax, 2),
        wacc_pct=round(wacc, 2),
        roic_pct=round(roic, 2) if roic is not None else None,
        eva_spread_pct=eva_spread,
        creates_value=(eva_spread > 0) if eva_spread is not None else None,
    )

    # 3. Piotroski F-Score (0-9)
    roa_curr = (curr.net_income / curr.total_assets) if (curr.total_assets and curr.total_assets > 0) else None
    roa_prev = (prev.net_income / prev.total_assets) if (prev and prev.total_assets and prev.total_assets > 0) else None
    lev_curr = (curr.total_debt / curr.total_assets) if (curr.total_debt is not None and curr.total_assets and curr.total_assets > 0) else None
    lev_prev = (prev.total_debt / prev.total_assets) if (prev and prev.total_debt is not None and prev.total_assets and prev.total_assets > 0) else None
    cash_cov_curr = (curr.cash_and_equiv / max(curr.total_debt or 0.0, 0.05)) if curr.cash_and_equiv is not None else None
    cash_cov_prev = (prev.cash_and_equiv / max(prev.total_debt or 0.0, 0.05)) if (prev and prev.cash_and_equiv is not None) else None
    m_curr = curr.ebitda_margin_pct if curr.ebitda_margin_pct is not None else curr.net_margin_pct
    m_prev = (prev.ebitda_margin_pct if prev.ebitda_margin_pct is not None else prev.net_margin_pct) if prev else None
    at_curr = (curr.revenue / curr.total_assets) if (curr.total_assets and curr.total_assets > 0) else None
    at_prev = (prev.revenue / prev.total_assets) if (prev and prev.total_assets and prev.total_assets > 0) else None

    criteria: list[PiotroskiCriterionOut] = [
        PiotroskiCriterionOut(
            code="F1",
            label="Lucro Líquido Positivo",
            passed=curr.net_income > 0,
            detail=f"Lucro {curr.year}: {curr.net_income:.2f}",
        ),
        PiotroskiCriterionOut(
            code="F2",
            label="Caixa Operacional (FCO) > 0",
            passed=(curr.operating_cash_flow is not None and curr.operating_cash_flow > 0),
            detail=f"FCO {curr.year}: {curr.operating_cash_flow:.2f}" if curr.operating_cash_flow is not None else "FCO indisponível",
        ),
        PiotroskiCriterionOut(
            code="F3",
            label="ROA em Expansão",
            passed=bool(roa_curr is not None and roa_prev is not None and roa_curr >= roa_prev - 1e-4),
            detail=f"{roa_curr * 100:.1f}% vs {roa_prev * 100:.1f}%" if (roa_curr is not None and roa_prev is not None) else "Requer 2 anos",
        ),
        PiotroskiCriterionOut(
            code="F4",
            label="Qualidade do Lucro (FCO > Lucro)",
            passed=bool(curr.operating_cash_flow is not None and curr.operating_cash_flow >= curr.net_income),
            detail="Caixa confirma o lucro contábil" if (curr.operating_cash_flow is not None and curr.operating_cash_flow >= curr.net_income) else "Accruals acima do caixa",
        ),
        PiotroskiCriterionOut(
            code="F5",
            label="Alavancagem Estável/Menor",
            passed=bool(lev_curr is not None and lev_prev is not None and lev_curr <= lev_prev + 0.005),
            detail=f"Dív/Ativo {lev_curr * 100:.1f}% vs {lev_prev * 100:.1f}%" if (lev_curr is not None and lev_prev is not None) else "Requer 2 anos",
        ),
        PiotroskiCriterionOut(
            code="F6",
            label="Cobertura de Caixa Estável/Maior",
            passed=bool(cash_cov_curr is not None and cash_cov_prev is not None and cash_cov_curr >= cash_cov_prev - 0.02),
            detail="Liquidez preservada" if (cash_cov_curr is not None and cash_cov_prev is not None and cash_cov_curr >= cash_cov_prev - 0.02) else "Cobertura de caixa caiu",
        ),
        PiotroskiCriterionOut(
            code="F7",
            label="Geração de Caixa Livre (FCF > 0)",
            passed=bool(curr.free_cash_flow is not None and curr.free_cash_flow > 0),
            detail=f"FCF {curr.year}: {curr.free_cash_flow:.2f}" if curr.free_cash_flow is not None else "FCF indisponível",
        ),
        PiotroskiCriterionOut(
            code="F8",
            label="Margem Operacional Estável/Maior",
            passed=bool(m_curr is not None and m_prev is not None and m_curr >= m_prev - 0.1),
            detail=f"{m_curr:.1f}% vs {m_prev:.1f}%" if (m_curr is not None and m_prev is not None) else "Requer 2 anos",
        ),
        PiotroskiCriterionOut(
            code="F9",
            label="Giro do Ativo Estável/Maior",
            passed=bool(at_curr is not None and at_prev is not None and at_curr >= at_prev - 0.01),
            detail=f"{at_curr:.2f}x vs {at_prev:.2f}x" if (at_curr is not None and at_prev is not None) else "Requer 2 anos",
        ),
    ]
    f_score = sum(1 for c in criteria if c.passed)
    f_grade = "forte" if f_score >= 7 else ("moderado" if f_score >= 4 else "fraco")
    piotroski = PiotroskiScoreOut(score=f_score, max_score=9, grade=f_grade, criteria=criteria)

    # 4. Altman Z-Score (guarded for financials/FIIs)
    if is_financial or is_fii:
        altman = AltmanZScoreOut(
            z_score=None,
            zone="nao_aplicavel",
            note="Altman Z-Score não se aplica a bancos, seguradoras ou FIIs pela estrutura de passivos própria.",
        )
    elif curr.total_assets and curr.total_assets > 0 and curr.equity is not None:
        total_liab = max(curr.total_assets - curr.equity, 0.05)
        x1 = (curr.cash_and_equiv or 0.0) / curr.total_assets
        x2 = curr.net_income / curr.total_assets
        ebit_est = (curr.ebitda * 0.82) if curr.ebitda is not None else curr.net_income
        x3 = ebit_est / curr.total_assets
        x4 = curr.equity / total_liab
        x5 = curr.revenue / curr.total_assets
        z = round(1.2 * x1 + 1.4 * x2 + 3.3 * x3 + 0.6 * x4 + 1.0 * x5, 2)
        if z >= 2.99:
            zone = "segura"
            z_note = "Zona segura (Z ≥ 2,99): baixo risco de estresse financeiro."
        elif z >= 1.81:
            zone = "cinza"
            z_note = "Zona cinza (1,81 ≤ Z < 2,99): monitorar alavancagem e cobertura de juros."
        else:
            zone = "alerta"
            z_note = "Zona de alerta (Z < 1,81): balanço alavancado ou pressão de lucratividade."
        altman = AltmanZScoreOut(z_score=z, zone=zone, note=z_note)
    else:
        altman = AltmanZScoreOut(
            z_score=None,
            zone="nao_aplicavel",
            note="Dados de balanço insuficientes para calcular Altman Z-Score.",
        )

    # 5. Reverse DCF (when price and positive EPS are available)
    reverse_dcf: ReverseDcfOut | None = None
    if current_price and current_price > 0 and eps and eps > 0:
        g_term = 4.5 if is_br else 2.5
        reverse_dcf = compute_reverse_dcf(
            current_price=current_price,
            base_fcf_per_share=eps,
            discount_rate_pct=round(ke, 2),
            terminal_growth_pct=g_term,
            projection_years=5,
        )

    return FundamentalProOut(
        dupont=dupont,
        wacc_eva=wacc_eva,
        piotroski=piotroski,
        altman=altman,
        reverse_dcf=reverse_dcf,
    )
