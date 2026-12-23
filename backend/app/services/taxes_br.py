"""Brazilian Investor Tax Engine (IRPF / Receita Federal + Lei 14.754/2023):

Strictly enforces separate tax regimes (zero illegal cross-class loss offsetting):
1. Ações BR (B3 Swing Trade, DARF 6015):
   - Monthly gross sales <= R$ 20,000.00 -> capital gain EXEMPT (does not consume carryforward loss).
   - Monthly gross sales > R$ 20,000.00 -> 15% over net profit after offsetting accumulated Ações BR losses.
2. FIIs (B3, DARF 8523):
   - NO R$ 20k exemption; 20% over net profit after offsetting accumulated FIIs losses ONLY.
   - Monthly FII yields are exempt for individuals.
3. Internacional / Exterior (Lei nº 14.754/2023 — DAA Annual 15%):
   - NO monthly exemption; annual consolidation of realized gains/losses + foreign dividends.
   - Offsets accumulated Exterior losses ONLY; taxed at 15% annually.
4. Criptoativos:
   - Exchange Nacional: monthly sales <= R$ 35,000.00 exempt; above R$ 35k progressive 15%..22.5% (DARF 4600);
     NO loss offsetting between operations.
   - Exchange Estrangeira (Lei 14.754/2023): consolidated into the Exterior 15% annual regime with loss offsetting.
5. Tax-Loss Harvesting Scanner & IRPF 31/12 "Bens e Direitos" report generator.
"""

from datetime import date
from sqlalchemy.orm import Session, selectinload

from app.models import Asset, Transaction
from app.schemas import (
    AnnualExteriorTaxRowOut,
    IrpfPositionRowOut,
    MonthlyTaxRowOut,
    TaxLossHarvestCandidateOut,
    TaxReportResponse,
)
from app.services.portfolio import build_portfolio_summary

ACOES_EXEMPTION_LIMIT = 20_000.0
CRIPTO_BR_EXEMPTION_LIMIT = 35_000.0


def _progressive_gcap_rate(gain_brl: float) -> float:
    """Brazilian progressive capital gains tax rate (GCAP) for domestic crypto exchanges."""
    if gain_brl <= 5_000_000.0:
        return 0.15
    if gain_brl <= 10_000_000.0:
        return 0.175
    if gain_brl <= 30_000_000.0:
        return 0.20
    return 0.225


def _rfb_group_code(asset: Asset) -> tuple[str, str]:
    """Return Receita Federal IRPF 'Bens e Direitos' Group and Code for each asset class."""
    cls = asset.asset_class
    if cls == "acoes_br":
        return "03 - Participações Societárias", "01 - Ações (inclusive as listadas em bolsa)"
    if cls == "fiis":
        return "07 - Fundos", "03 - Fundos de Investimento Imobiliário (FII)"
    if cls == "renda_fixa":
        if "TESOURO" in asset.ticker.upper() or "TESOURO" in asset.name.upper():
            return "04 - Aplicações e Investimentos", "02 - Títulos públicos e privados sujeitos à tributação (Tesouro/CDB)"
        return "04 - Aplicações e Investimentos", "02 - Títulos públicos e privados sujeitos à tributação"
    if cls == "internacional":
        return "03 - Participações Societárias", "01 - Ações / ETFs no Exterior (Lei 14.754/2023)"
    # cripto
    t = asset.ticker.upper()
    if t == "BTC":
        return "08 - Criptoativos", "01 - Criptoativo Bitcoin (BTC)"
    if t in ("ETH", "SOL", "ADA", "DOT"):
        return "08 - Criptoativos", "02 - Outras criptomoedas (altcoins)"
    return "08 - Criptoativos", "99 - Outros criptoativos"


def build_tax_report(
    db: Session,
    year: int | None = None,
    crypto_custody: str = "nacional",
) -> TaxReportResponse:
    ref_year = year or date.today().year
    custody = "exterior" if crypto_custody == "exterior" else "nacional"
    today = date.today()
    current_ym = today.strftime("%Y-%m")

    assets = (
        db.query(Asset)
        .options(selectinload(Asset.transactions))
        .order_by(Asset.id)
        .all()
    )
    asset_map = {a.id: a for a in assets}

    all_txs: list[Transaction] = []
    for a in assets:
        all_txs.extend(a.transactions)
    all_txs.sort(
        key=lambda t: (
            t.trade_date,
            0 if t.tx_type == "buy" else 1 if t.tx_type in ("split", "bonus") else 2,
            t.id,
        )
    )

    # Running weighted-average cost per asset (BRL)
    qty_map: dict[int, float] = {a.id: 0.0 for a in assets}
    cost_map: dict[int, float] = {a.id: 0.0 for a in assets}

    # Monthly buckets for Brazilian regimes: key = (ym, regime)
    monthly_sales: dict[tuple[str, str], float] = {}
    monthly_pnl: dict[tuple[str, str], float] = {}
    # For domestic crypto, gains cannot be offset by losses -> track positive gains separately!
    monthly_cripto_positive_gains: dict[str, float] = {}

    # Annual buckets for Exterior (Lei 14.754/2023)
    ext_realized_by_year: dict[int, float] = {}
    ext_dividends_by_year: dict[int, float] = {}

    # Exempt/income counters for ref_year
    exempt_div_year = 0.0
    exempt_fii_year = 0.0
    ext_div_year = 0.0

    for tx in all_txs:
        asset = asset_map[tx.asset_id]
        cls = asset.asset_class
        ym = tx.trade_date.strftime("%Y-%m")
        tx_yr = tx.trade_date.year

        if tx.tx_type == "buy":
            tx_cost_brl = (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate
            qty_map[asset.id] += tx.quantity
            cost_map[asset.id] += tx_cost_brl
        elif tx.tx_type == "split" and qty_map[asset.id] > 1e-9 and tx.quantity > 0:
            qty_map[asset.id] *= tx.quantity
        elif tx.tx_type == "bonus" and tx.quantity > 0:
            qty_map[asset.id] += tx.quantity
            cost_map[asset.id] += tx.quantity * max(0.0, tx.unit_price) * tx.fx_rate
        elif tx.tx_type == "sell":
            cur_qty = qty_map[asset.id]
            if cur_qty <= 1e-9:
                continue
            sold = min(tx.quantity, cur_qty)
            frac = sold / tx.quantity if tx.quantity > 1e-9 else 0.0
            gross_brl = sold * tx.unit_price * tx.fx_rate
            net_brl = gross_brl - (tx.fees * frac * tx.fx_rate)
            avg_cost_unit = cost_map[asset.id] / cur_qty
            cost_sold_brl = avg_cost_unit * sold
            pnl_brl = net_brl - cost_sold_brl

            qty_map[asset.id] = max(0.0, cur_qty - sold)
            cost_map[asset.id] = max(0.0, cost_map[asset.id] - cost_sold_brl)

            if cls == "acoes_br":
                monthly_sales[(ym, "acoes_br")] = monthly_sales.get((ym, "acoes_br"), 0.0) + gross_brl
                monthly_pnl[(ym, "acoes_br")] = monthly_pnl.get((ym, "acoes_br"), 0.0) + pnl_brl
            elif cls == "fiis":
                monthly_sales[(ym, "fiis")] = monthly_sales.get((ym, "fiis"), 0.0) + gross_brl
                monthly_pnl[(ym, "fiis")] = monthly_pnl.get((ym, "fiis"), 0.0) + pnl_brl
            elif cls == "internacional" or (cls == "cripto" and custody == "exterior"):
                ext_realized_by_year[tx_yr] = ext_realized_by_year.get(tx_yr, 0.0) + pnl_brl
            elif cls == "cripto" and custody == "nacional":
                monthly_sales[(ym, "cripto_br")] = monthly_sales.get((ym, "cripto_br"), 0.0) + gross_brl
                monthly_pnl[(ym, "cripto_br")] = monthly_pnl.get((ym, "cripto_br"), 0.0) + pnl_brl
                if pnl_brl > 0:
                    monthly_cripto_positive_gains[ym] = monthly_cripto_positive_gains.get(ym, 0.0) + pnl_brl
        elif tx.tx_type == "dividend":
            div_brl = tx.quantity * tx.unit_price * tx.fx_rate
            if cls == "internacional":
                ext_dividends_by_year[tx_yr] = ext_dividends_by_year.get(tx_yr, 0.0) + div_brl
                if tx_yr == ref_year:
                    ext_div_year += div_brl
            elif cls == "acoes_br" and tx_yr == ref_year:
                exempt_div_year += div_brl
            elif cls == "fiis" and tx_yr == ref_year:
                exempt_fii_year += div_brl

    # Chronological monthly apuration with strictly isolated loss carryforwards
    all_months = sorted({ym for ym, _ in monthly_sales.keys()})
    loss_acoes = 0.0
    loss_fiis = 0.0
    monthly_rows: list[MonthlyTaxRowOut] = []
    total_darf_year = 0.0

    for ym in all_months:
        yr_m = int(ym[:4])

        # 1) Ações BR (Swing Trade — R$ 20k exemption, 15%, DARF 6015)
        if (ym, "acoes_br") in monthly_sales:
            sales = monthly_sales[(ym, "acoes_br")]
            pnl = monthly_pnl[(ym, "acoes_br")]
            offset = 0.0
            taxable = 0.0
            tax_due = 0.0
            exempt = False

            if pnl < 0:
                loss_acoes += abs(pnl)
                note = "Prejuízo acumulado na classe Ações BR (compensável apenas com futuros lucros tributáveis em Ações)."
            elif sales <= ACOES_EXEMPTION_LIMIT:
                exempt = True
                note = f"Isento: vendas totais de ações no mês ({sales:,.2f}) abaixo do limite de R$ 20.000,00."
            else:
                offset = min(loss_acoes, pnl)
                loss_acoes -= offset
                taxable = max(0.0, pnl - offset)
                tax_due = taxable * 0.15
                note = "Vendas acima de R$ 20 mil/mês: 15% sobre lucro líquido (DARF 6015 até último dia útil do mês seguinte)."

            if yr_m == ref_year:
                total_darf_year += tax_due
                monthly_rows.append(
                    MonthlyTaxRowOut(
                        month=ym,
                        regime="acoes_br",
                        darf_code="6015",
                        gross_sales_brl=round(sales, 2),
                        realized_pnl_brl=round(pnl, 2),
                        loss_offset_brl=round(offset, 2),
                        taxable_gain_brl=round(taxable, 2),
                        tax_rate_pct=15.0,
                        tax_due_brl=round(tax_due, 2),
                        exempt=exempt,
                        note=note,
                    )
                )

        # 2) FIIs (No exemption, 20%, DARF 8523 — strictly isolated loss pool)
        if (ym, "fiis") in monthly_sales:
            sales = monthly_sales[(ym, "fiis")]
            pnl = monthly_pnl[(ym, "fiis")]
            offset = 0.0
            taxable = 0.0
            tax_due = 0.0

            if pnl < 0:
                loss_fiis += abs(pnl)
                note = "Prejuízo acumulado em FIIs (compensável exclusivamente com lucros futuros em FIIs)."
            else:
                offset = min(loss_fiis, pnl)
                loss_fiis -= offset
                taxable = max(0.0, pnl - offset)
                tax_due = taxable * 0.20
                note = "FIIs não possuem faixa de isenção: 20% sobre ganho de capital líquido (DARF 8523)."

            if yr_m == ref_year:
                total_darf_year += tax_due
                monthly_rows.append(
                    MonthlyTaxRowOut(
                        month=ym,
                        regime="fiis",
                        darf_code="8523",
                        gross_sales_brl=round(sales, 2),
                        realized_pnl_brl=round(pnl, 2),
                        loss_offset_brl=round(offset, 2),
                        taxable_gain_brl=round(taxable, 2),
                        tax_rate_pct=20.0,
                        tax_due_brl=round(tax_due, 2),
                        exempt=False,
                        note=note,
                    )
                )

        # 3) Cripto Exchange Nacional (R$ 35k exemption, GCAP progressive 15%..22.5%, NO loss offsetting)
        if (ym, "cripto_br") in monthly_sales:
            sales = monthly_sales[(ym, "cripto_br")]
            pnl = monthly_pnl[(ym, "cripto_br")]
            pos_gain = monthly_cripto_positive_gains.get(ym, 0.0)
            exempt = sales <= CRIPTO_BR_EXEMPTION_LIMIT
            rate = _progressive_gcap_rate(pos_gain)
            taxable = 0.0 if exempt else pos_gain
            tax_due = taxable * rate
            note = (
                "Isento: alienações de cripto em exchange nacional até R$ 35.000,00 no mês."
                if exempt
                else "GCAP Exchange Nacional: acima de R$ 35 mil/mês, alíquota progressiva sem compensação de prejuízo (DARF 4600)."
            )

            if yr_m == ref_year:
                total_darf_year += tax_due
                monthly_rows.append(
                    MonthlyTaxRowOut(
                        month=ym,
                        regime="cripto_br",
                        darf_code="4600",
                        gross_sales_brl=round(sales, 2),
                        realized_pnl_brl=round(pnl, 2),
                        loss_offset_brl=0.0,
                        taxable_gain_brl=round(taxable, 2),
                        tax_rate_pct=round(rate * 100.0, 1),
                        tax_due_brl=round(tax_due, 2),
                        exempt=exempt,
                        note=note,
                    )
                )

    # 4) Exterior (Lei 14.754/2023 — annual consolidation, 15%, loss carryforward allowed)
    ext_years = sorted(set(ext_realized_by_year.keys()) | set(ext_dividends_by_year.keys()) | {ref_year})
    loss_exterior = 0.0
    exterior_rows: list[AnnualExteriorTaxRowOut] = []
    exterior_tax_ref_year = 0.0

    for yr in ext_years:
        r_pnl = ext_realized_by_year.get(yr, 0.0)
        r_div = ext_dividends_by_year.get(yr, 0.0)
        gross_res = r_pnl + r_div
        offset = 0.0
        taxable = 0.0
        tax_due = 0.0

        if gross_res < 0:
            loss_exterior += abs(gross_res)
            note = "Prejuízo líquido anual no exterior (Lei 14.754/2023): compensável em anos futuros no mesmo regime."
        elif gross_res > 0:
            offset = min(loss_exterior, gross_res)
            loss_exterior -= offset
            taxable = max(0.0, gross_res - offset)
            tax_due = taxable * 0.15
            note = "Apuração anual na DAA (15% sobre ganhos + dividendos no exterior; IR retido nos EUA pode ser compensado conforme acordo)."
        else:
            note = "Sem eventos tributáveis no exterior neste ano."

        if yr == ref_year:
            exterior_tax_ref_year = tax_due

        if abs(gross_res) > 1e-4 or yr == ref_year:
            exterior_rows.append(
                AnnualExteriorTaxRowOut(
                    year=yr,
                    realized_pnl_brl=round(r_pnl, 2),
                    dividends_brl=round(r_div, 2),
                    gross_result_brl=round(gross_res, 2),
                    loss_offset_brl=round(offset, 2),
                    taxable_base_brl=round(taxable, 2),
                    tax_rate_pct=15.0,
                    tax_due_brl=round(tax_due, 2),
                    note=note,
                )
            )

    # Current month Isentômetro (Ações BR R$ 20k & Cripto BR R$ 35k)
    acoes_cur_sales = round(monthly_sales.get((current_ym, "acoes_br"), 0.0), 2)
    acoes_rem = round(max(0.0, ACOES_EXEMPTION_LIMIT - acoes_cur_sales), 2)
    acoes_pct = round(min(100.0, (acoes_cur_sales / ACOES_EXEMPTION_LIMIT) * 100.0), 1)

    cripto_cur_sales = round(monthly_sales.get((current_ym, "cripto_br"), 0.0), 2)
    cripto_rem = round(max(0.0, CRIPTO_BR_EXEMPTION_LIMIT - cripto_cur_sales), 2)

    # 5) Tax-Loss Harvesting Scanner & IRPF Bens e Direitos
    summary = build_portfolio_summary(db)
    harvest: list[TaxLossHarvestCandidateOut] = []
    irpf_positions: list[IrpfPositionRowOut] = []

    for h in summary.holdings:
        asset = asset_map.get(h.asset_id)
        if asset is None or h.quantity <= 1e-9:
            continue

        # Bens e Direitos row
        grp, code = _rfb_group_code(asset)
        avg_cost_brl = h.cost_basis_brl / h.quantity if h.quantity > 1e-9 else 0.0
        cur_txt = f" | Moeda original: {h.currency} (PM {h.avg_price_native:.2f})" if h.currency != "BRL" else ""
        disc = (
            f"{h.quantity:g} un. de {h.ticker} ({h.name}), custo médio R$ {avg_cost_brl:.2f}, "
            f"custo total de aquisição R$ {h.cost_basis_brl:,.2f}{cur_txt}."
        )
        irpf_positions.append(
            IrpfPositionRowOut(
                ticker=h.ticker,
                name=h.name,
                asset_class=h.asset_class,
                rfb_group=grp,
                rfb_code=code,
                quantity=round(h.quantity, 6),
                avg_cost_brl=round(avg_cost_brl, 4),
                total_cost_brl=round(h.cost_basis_brl, 2),
                current_value_brl=round(h.current_value_brl, 2),
                discrimination=disc,
            )
        )

        # Tax-Loss Harvesting opportunity (unrealized capital loss > R$ 50)
        if h.pnl_brl < -50.0 and h.asset_class != "renda_fixa":
            if h.asset_class == "acoes_br":
                rate, reg_lbl = 15.0, "Ações BR (Swing 15%)"
                h_note = "Realizar prejuízo gera crédito fiscal para abater lucros tributáveis (> R$ 20k/mês) em Ações BR."
            elif h.asset_class == "fiis":
                rate, reg_lbl = 20.0, "FIIs (20%)"
                h_note = "Realizar prejuízo abate 20% de IR sobre lucros futuros exclusivamente em vendas de FIIs."
            elif h.asset_class == "internacional" or (h.asset_class == "cripto" and custody == "exterior"):
                rate, reg_lbl = 15.0, "Exterior — Lei 14.754 (15%)"
                h_note = "Prejuízo realizado abate ganhos e dividendos tributáveis no exterior na DAA anual (15%)."
            else:
                # Domestic crypto exchange does NOT allow loss offsetting!
                continue

            loss_abs = abs(h.pnl_brl)
            harvest.append(
                TaxLossHarvestCandidateOut(
                    asset_id=h.asset_id,
                    ticker=h.ticker,
                    name=h.name,
                    asset_class=h.asset_class,
                    regime_label=reg_lbl,
                    unrealized_loss_brl=round(loss_abs, 2),
                    potential_tax_saving_brl=round(loss_abs * (rate / 100.0), 2),
                    applicable_rate_pct=rate,
                    note=h_note,
                )
            )

    harvest.sort(key=lambda x: x.potential_tax_saving_brl, reverse=True)

    return TaxReportResponse(
        reference_year=ref_year,
        crypto_custody=custody,  # type: ignore[arg-type]
        current_month=current_ym,
        acoes_month_sales_brl=acoes_cur_sales,
        acoes_exemption_limit_brl=ACOES_EXEMPTION_LIMIT,
        acoes_remaining_exempt_brl=acoes_rem,
        acoes_exemption_used_pct=acoes_pct,
        cripto_month_sales_brl=cripto_cur_sales,
        cripto_exemption_limit_brl=CRIPTO_BR_EXEMPTION_LIMIT,
        cripto_remaining_exempt_brl=cripto_rem,
        loss_carryforward_acoes_brl=round(loss_acoes, 2),
        loss_carryforward_fiis_brl=round(loss_fiis, 2),
        loss_carryforward_exterior_brl=round(loss_exterior, 2),
        total_darf_due_year_brl=round(total_darf_year, 2),
        exterior_tax_due_year_brl=round(exterior_tax_ref_year, 2),
        exempt_dividends_year_brl=round(exempt_div_year, 2),
        exempt_fii_income_year_brl=round(exempt_fii_year, 2),
        exterior_dividends_year_brl=round(ext_div_year, 2),
        monthly_apurations=monthly_rows,
        exterior_annual=exterior_rows,
        harvest_opportunities=harvest,
        irpf_positions=irpf_positions,
        disclaimer=(
            "Apuração estimada para fins de estudo e planejamento tributário com base nas operações lançadas no CarteiraLab. "
            "Para emissão oficial de DARFs e entrega da Declaração de Ajuste Anual (IRPF), valide com suas notas de corretagem e informe de rendimentos."
        ),
    )
