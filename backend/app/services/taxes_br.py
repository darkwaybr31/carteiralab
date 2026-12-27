"""Brazilian investor tax engine (IRPF, B3 rules and Lei 14.754/2023).

Regimes, each with its own loss pool:
1. Common operations on B3 (15%, DARF 6015): stocks, ETFs, BDRs and options share one loss pool.
   Only stocks are exempt while the month's stock sales stay within R$ 20,000; an exempt gain uses no loss.
2. Day trade on B3 (20%, DARF 6015): same asset bought and sold on the same day. Never exempt; its losses only
   offset day-trade gains. Matched shares never touch the average cost of the position.
3. FIIs (20%, DARF 6015): never exempt, isolated losses. Day trades stay here, since the rate is the same.
4. Foreign investments (Lei 14.754/2023, 15% yearly, from 2024 on): gains and dividends net of foreign losses.
5. Crypto on a Brazilian exchange: exempt up to R$ 35,000 sold in the month, then progressive GCAP rates (DARF 4600)
   without loss offsetting. On a foreign exchange it follows regime 4.

Not modelled: income tax withheld by the broker (0.005% / 1%), which is deductible, and taxes paid abroad.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from itertools import groupby

from sqlalchemy.orm import Session, selectinload

from app.models import Asset, Transaction
from app.schemas import (
    AnnualExteriorTaxRowOut,
    DarfMonthOut,
    IrpfPositionRowOut,
    MonthlyTaxRowOut,
    TaxLossHarvestCandidateOut,
    TaxReportResponse,
)
from app.services.balance import replay_key
from app.services.fiscal import (
    INCOME_TYPES,
    fiscal_kind,
    fmt_number,
    fmt_quantity,
    income_gross_brl,
    is_ambiguous_unit,
    is_jcp_booked_as_dividend,
    last_business_day_of_next_month,
    rfb_group_code,
)
from app.services.fixed_income import calculate_fixed_income_position
from app.services.market_data import get_indicators_dict
from app.services.portfolio import build_portfolio_summary
from app.services.rate_history import load_rate_history

ACOES_EXEMPTION_LIMIT = 20_000.0
CRIPTO_BR_EXEMPTION_LIMIT = 35_000.0
MIN_DARF_BRL = 10.0
EXTERIOR_REGIME_START = 2024
DIVIDEND_MONTHLY_LIMIT = 50_000.0  # Lei 15.270/2025: above it, 10% is withheld per paying company
GCAP_BRACKETS = ((5_000_000.0, 0.15), (10_000_000.0, 0.175), (30_000_000.0, 0.20), (float("inf"), 0.225))

DAY_TRADE_KINDS = ("acao", "etf", "bdr", "opcao", "fii")
KIND_REGIME = {"acao": "acoes_br", "etf": "etf_bdr", "bdr": "etf_bdr", "opcao": "etf_bdr", "fii": "fiis"}


def progressive_gcap_tax(gain_brl: float) -> float:
    """Capital gains tax charged bracket by bracket."""
    tax = 0.0
    floor = 0.0
    for ceiling, rate in GCAP_BRACKETS:
        if gain_brl <= floor:
            break
        tax += (min(gain_brl, ceiling) - floor) * rate
        floor = ceiling
    return tax


@dataclass
class _Sale:
    day: date
    gross_brl: float
    pnl_brl: float
    day_trade: bool = False


@dataclass
class _Replay:
    """Realized sales of one asset and its (quantity, cost) at the end of each requested day."""

    sales: list[_Sale] = field(default_factory=list)
    positions: dict[date, tuple[float, float]] = field(default_factory=dict)


def _match_day_trades(day_txs: list[Transaction]) -> tuple[list[_Sale], dict[int, float]]:
    """Pair same-day buys and sells first-in first-out; return the sales and the quantity used per transaction."""
    buys = [t for t in day_txs if t.tx_type == "buy"]
    sells = [t for t in day_txs if t.tx_type == "sell"]
    used: dict[int, float] = defaultdict(float)
    sales: list[_Sale] = []
    for sell in sells:
        for buy in buys:
            matched = min(sell.quantity - used[id(sell)], buy.quantity - used[id(buy)])
            if matched <= 1e-9:
                continue
            used[id(sell)] += matched
            used[id(buy)] += matched
            gross = matched * sell.unit_price * sell.fx_rate
            net = gross - sell.fees * sell.fx_rate * matched / sell.quantity
            cost = (buy.quantity * buy.unit_price + buy.fees) * buy.fx_rate * matched / buy.quantity
            sales.append(_Sale(sell.trade_date, gross, net - cost, day_trade=True))
    return sales, used


def _replay_asset(asset: Asset, kind: str, cutoffs: tuple[date, ...]) -> _Replay:
    result = _Replay()
    quantity = 0.0
    cost = 0.0
    pending = sorted(cutoffs)
    ordered = sorted(asset.transactions, key=lambda t: (*replay_key(t), t.id or 0))

    for day, group in groupby(ordered, key=lambda t: t.trade_date):
        while pending and pending[0] < day:
            result.positions[pending.pop(0)] = (quantity, cost)
        day_txs = list(group)
        used: dict[int, float] = {}
        if kind in DAY_TRADE_KINDS:
            day_sales, used = _match_day_trades(day_txs)
            result.sales.extend(day_sales)

        for tx in day_txs:
            amount = tx.quantity - used.get(id(tx), 0.0)
            if amount <= 1e-9:
                continue
            share = amount / tx.quantity
            if tx.tx_type == "buy":
                quantity += amount
                cost += (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate * share
            elif tx.tx_type == "split" and quantity > 1e-9:
                quantity *= tx.quantity
            elif tx.tx_type == "bonus":
                quantity += amount
                cost += amount * max(0.0, tx.unit_price) * tx.fx_rate
            elif tx.tx_type == "sell" and quantity > 1e-9:
                sold = min(amount, quantity)
                gross = sold * tx.unit_price * tx.fx_rate
                net = gross - tx.fees * tx.fx_rate * sold / tx.quantity
                cost_sold = cost * sold / quantity
                quantity = max(0.0, quantity - sold)
                cost = max(0.0, cost - cost_sold)
                result.sales.append(_Sale(day, gross, net - cost_sold))

    for cutoff in pending:
        result.positions[cutoff] = (quantity, cost)
    return result


@dataclass
class _Bucket:
    sales: float = 0.0
    pnl: float = 0.0
    gains: float = 0.0  # positive results only; domestic crypto cannot net losses

    def add(self, sale: _Sale) -> None:
        self.sales += sale.gross_brl
        self.pnl += sale.pnl_brl
        self.gains += max(0.0, sale.pnl_brl)


def _monthly_rows(
    buckets: dict[tuple[str, str], _Bucket], ref_year: int
) -> tuple[list[MonthlyTaxRowOut], dict[str, float]]:
    """Assess every month up to the reference year; return its rows and the loss pools on December 31st."""
    pools = {"comum": 0.0, "day_trade": 0.0, "fiis": 0.0}
    rows: list[MonthlyTaxRowOut] = []

    for ym in sorted({ym for ym, _ in buckets if int(ym[:4]) <= ref_year}):
        month = {regime: b for (m, regime), b in buckets.items() if m == ym}

        def assess(regime: str, pool: str, rate: float, taxed_note: str, loss_note: str) -> None:
            bucket = month.get(regime)
            if bucket is None:
                return
            offset = taxable = 0.0
            exempt = False
            if bucket.pnl < 0:
                note = loss_note  # already added to the pool below
            elif regime == "acoes_br" and bucket.sales <= ACOES_EXEMPTION_LIMIT:
                exempt = True
                note = f"Isento: vendas de ações no mês (R$ {fmt_number(bucket.sales)}) dentro do limite de R$ 20.000,00."
            else:
                offset = min(pools[pool], bucket.pnl)
                pools[pool] -= offset
                taxable = bucket.pnl - offset
                note = taxed_note
            rows.append(_row(ym, regime, "6015", bucket, offset, taxable, rate * 100.0, taxable * rate, exempt, note))

        # Losses of the month enter the pools first, so they also offset gains of the same month
        for regime, pool in (("acoes_br", "comum"), ("etf_bdr", "comum"), ("day_trade", "day_trade"), ("fiis", "fiis")):
            if regime in month and month[regime].pnl < 0:
                pools[pool] -= month[regime].pnl

        common_loss = "Prejuízo em operações comuns: compensa lucros tributáveis de ações, ETFs, BDRs e opções."
        assess("acoes_br", "comum", 0.15, "Vendas de ações acima de R$ 20 mil no mês: 15% sobre o lucro líquido.", common_loss)
        assess("etf_bdr", "comum", 0.15, "ETFs, BDRs e opções não têm isenção: 15% sobre o lucro líquido.", common_loss)
        assess(
            "day_trade", "day_trade", 0.20,
            "Day trade não tem isenção: 20% sobre o lucro líquido.",
            "Prejuízo em day trade: compensa apenas lucros de day trade.",
        )
        assess(
            "fiis", "fiis", 0.20,
            "FIIs não têm isenção: 20% sobre o lucro líquido.",
            "Prejuízo em FIIs: compensa apenas lucros em FIIs.",
        )

        crypto = month.get("cripto_br")
        if crypto is not None:
            exempt = crypto.sales <= CRIPTO_BR_EXEMPTION_LIMIT
            taxable = 0.0 if exempt else crypto.gains
            tax = progressive_gcap_tax(taxable)
            rate_pct = tax / taxable * 100.0 if taxable > 0 else 15.0
            note = (
                "Isento: vendas de cripto em corretora nacional até R$ 35.000,00 no mês."
                if exempt
                else "Vendas acima de R$ 35 mil no mês: alíquota progressiva (GCAP), sem compensar prejuízo."
            )
            rows.append(_row(ym, "cripto_br", "4600", crypto, 0.0, taxable, rate_pct, tax, exempt, note))

    return rows, pools


def _row(
    ym: str, regime: str, darf: str, bucket: _Bucket, offset: float, taxable: float,
    rate_pct: float, tax: float, exempt: bool, note: str,
) -> MonthlyTaxRowOut:
    return MonthlyTaxRowOut(
        month=ym,
        regime=regime,  # type: ignore[arg-type]
        darf_code=darf,
        gross_sales_brl=round(bucket.sales, 2),
        realized_pnl_brl=round(bucket.pnl, 2),
        loss_offset_brl=round(offset, 2),
        taxable_gain_brl=round(taxable, 2),
        tax_rate_pct=round(rate_pct, 2),
        tax_due_brl=round(tax, 2),
        exempt=exempt,
        note=note,
    )


def _darf_schedule(rows: list[MonthlyTaxRowOut], ref_year: int) -> list[DarfMonthOut]:
    """One DARF per month and code; amounts under R$ 10 are carried to the next month with tax due."""
    tax_by_key: dict[tuple[str, str], float] = defaultdict(float)
    for r in rows:
        tax_by_key[(r.month, r.darf_code)] += r.tax_due_brl
    carried: dict[str, float] = defaultdict(float)
    out: list[DarfMonthOut] = []
    for (ym, code), tax in sorted(tax_by_key.items()):
        if tax < 0.005:
            continue
        previous = carried[code]
        total = round(previous + tax, 2)
        payable = total if total >= MIN_DARF_BRL else 0.0
        carried[code] = 0.0 if payable else total
        if int(ym[:4]) == ref_year:
            out.append(
                DarfMonthOut(
                    month=ym,
                    darf_code=code,
                    tax_brl=round(tax, 2),
                    carried_in_brl=round(previous, 2),
                    payable_brl=payable,
                    due_date=last_business_day_of_next_month(ym),
                )
            )
    return out


def _exterior_rows(
    realized: dict[int, float], dividends: dict[int, float], ref_year: int
) -> tuple[list[AnnualExteriorTaxRowOut], float]:
    loss = 0.0
    rows: list[AnnualExteriorTaxRowOut] = []
    for yr in sorted(y for y in {*realized, *dividends, ref_year} if y <= ref_year):
        pnl = realized.get(yr, 0.0)
        div = dividends.get(yr, 0.0)
        result = pnl + div
        offset = taxable = 0.0
        if yr < EXTERIOR_REGIME_START:
            note = (
                "Anterior à Lei 14.754/2023: valiam as regras mensais (ganho de capital e carnê-leão), que o app não apura. "
                "Prejuízos deste ano não são levados para 2024 em diante."
            )
        elif result < 0:
            loss -= result
            note = "Prejuízo líquido no exterior: compensa ganhos no exterior em anos futuros."
        elif result > 0:
            offset = min(loss, result)
            loss -= offset
            taxable = result - offset
            note = "Apuração anual na declaração: 15% sobre ganhos e dividendos. O IR retido nos EUA pode ser compensado."
        else:
            note = "Sem eventos tributáveis no exterior neste ano."
        if abs(pnl) + abs(div) > 1e-4 or yr == ref_year:
            rows.append(
                AnnualExteriorTaxRowOut(
                    year=yr,
                    realized_pnl_brl=round(pnl, 2),
                    dividends_brl=round(div, 2),
                    gross_result_brl=round(result, 2),
                    loss_offset_brl=round(offset, 2),
                    taxable_base_brl=round(taxable, 2),
                    tax_rate_pct=15.0,
                    tax_due_brl=round(taxable * 0.15, 2),
                    note=note,
                )
            )
    return rows, loss


@dataclass
class _Income:
    """Income of the reference year, by tax treatment."""

    dividends: float = 0.0
    fii: float = 0.0
    exterior: float = 0.0
    bdr: float = 0.0
    etf: float = 0.0
    jcp_gross: float = 0.0
    jcp_withheld: float = 0.0
    jcp_as_dividend: float = 0.0
    jcp_without_tax: int = 0
    by_payer_month: dict[tuple[str, str], float] = field(default_factory=lambda: defaultdict(float))

    def add(self, asset: Asset, kind: str, tx: Transaction) -> None:
        amount = income_gross_brl(tx)
        if tx.tx_type == "jcp":
            self.jcp_gross += amount
            self.jcp_withheld += tx.fees * tx.fx_rate
            self.jcp_without_tax += tx.fees <= 0
        elif kind == "acao" and is_jcp_booked_as_dividend(tx):
            self.jcp_as_dividend += amount
        elif kind == "acao":
            self.dividends += amount
            self.by_payer_month[(asset.ticker[:4].upper(), tx.trade_date.strftime("%Y-%m"))] += amount
        elif kind == "fii":
            self.fii += amount
        elif kind == "bdr":
            self.bdr += amount
        elif kind in ("etf", "etf_rf"):
            self.etf += amount
        elif kind == "exterior":
            self.exterior += amount

    def warnings(self) -> list[str]:
        out: list[str] = []
        if self.jcp_as_dividend > 0:
            out.append(
                f"R$ {fmt_number(self.jcp_as_dividend)} em proventos com \"JCP\" na observação estão lançados como dividendo. "
                "Eles ficaram fora dos dividendos isentos: relance como JCP, com o IR retido, para somar corretamente."
            )
        if self.jcp_without_tax:
            out.append("Há JCP lançado sem IR retido. Confira o valor no informe de rendimentos.")
        if self.bdr > 0:
            out.append(
                f"R$ {fmt_number(self.bdr)} em dividendos de BDRs são tributáveis (carnê-leão e ajuste anual) "
                "e não entram no imposto calculado aqui."
            )
        if self.etf > 0:
            out.append(f"R$ {fmt_number(self.etf)} em rendimentos de ETFs não são isentos: confira a tributação no informe.")
        for (payer, ym), amount in sorted(self.by_payer_month.items()):
            if ym >= "2026" and amount > DIVIDEND_MONTHLY_LIMIT:
                out.append(
                    f"{payer}: R$ {fmt_number(amount)} em dividendos em {ym[5:]}/{ym[:4]}. Acima de R$ 50 mil no mês por "
                    "empresa há retenção de 10% (Lei 15.270/2025), que o app não calcula."
                )
        return out


def _discrimination(asset: Asset, quantity: float, cost: float) -> str:
    if quantity <= 1e-9:
        return f"Posição de {asset.ticker} ({asset.name}) encerrada no ano."
    unit = "" if asset.asset_class == "renda_fixa" else f", custo médio R$ {fmt_number(cost / quantity)}"
    foreign = f" Ativo negociado em {asset.currency}." if asset.currency != "BRL" else ""
    return (
        f"{fmt_quantity(quantity)} un. de {asset.ticker} ({asset.name}){unit}, "
        f"custo total de aquisição R$ {fmt_number(cost)}.{foreign}"
    )


def _harvest(holdings, kinds: dict[int, str], custody: str) -> list[TaxLossHarvestCandidateOut]:
    out: list[TaxLossHarvestCandidateOut] = []
    for h in holdings:
        kind = kinds.get(h.asset_id)
        if kind is None or h.quantity <= 1e-9 or h.pnl_brl >= -50.0:
            continue
        if kind in ("acao", "etf", "bdr", "opcao"):
            rate, label = 15.0, "Operações comuns B3 (15%)"
            note = "O prejuízo realizado abate lucros tributáveis de ações, ETFs, BDRs e opções."
        elif kind == "fii":
            rate, label = 20.0, "FIIs (20%)"
            note = "O prejuízo realizado abate apenas lucros futuros em FIIs."
        elif kind == "exterior" or (kind == "cripto" and custody == "exterior"):
            rate, label = 15.0, "Exterior — Lei 14.754 (15%)"
            note = "O prejuízo realizado abate ganhos e dividendos no exterior na declaração anual."
        else:
            continue  # domestic crypto, fixed income and bond ETFs have no loss offsetting here
        loss = abs(h.pnl_brl)
        out.append(
            TaxLossHarvestCandidateOut(
                asset_id=h.asset_id,
                ticker=h.ticker,
                name=h.name,
                asset_class=h.asset_class,
                regime_label=label,
                unrealized_loss_brl=round(loss, 2),
                potential_tax_saving_brl=round(loss * rate / 100.0, 2),
                applicable_rate_pct=rate,
                note=note,
            )
        )
    return sorted(out, key=lambda x: x.potential_tax_saving_brl, reverse=True)


def build_tax_report(
    db: Session,
    year: int | None = None,
    crypto_custody: str = "nacional",
) -> TaxReportResponse:
    today = date.today()
    ref_year = year or today.year
    custody = "exterior" if crypto_custody == "exterior" else "nacional"
    current_ym = today.strftime("%Y-%m")
    position_date = min(date(ref_year, 12, 31), today)
    previous_date = date(ref_year - 1, 12, 31)

    assets = db.query(Asset).options(selectinload(Asset.transactions)).order_by(Asset.id).all()
    kinds = {a.id: fiscal_kind(a) for a in assets}
    indicators, _, _ = get_indicators_dict(db)
    rates = load_rate_history(db, indicators["CDI_ANNUAL"], indicators["IPCA_ANNUAL"])
    summary = build_portfolio_summary(db)
    holdings = {h.asset_id: h for h in summary.holdings}

    buckets: dict[tuple[str, str], _Bucket] = defaultdict(_Bucket)
    ext_realized: dict[int, float] = defaultdict(float)
    ext_dividends: dict[int, float] = defaultdict(float)
    income = _Income()
    warnings: list[str] = []
    irpf_positions: list[IrpfPositionRowOut] = []

    for asset in assets:
        kind = kinds[asset.id]
        sales: list[_Sale] = []
        if kind == "renda_fixa":
            # Taxed at source on redemption; only the acquisition cost matters here
            positions = {
                day: calculate_fixed_income_position(
                    asset=asset,
                    transactions=asset.transactions,
                    cdi_annual=indicators["CDI_ANNUAL"],
                    ipca_annual=indicators["IPCA_ANNUAL"],
                    as_of=day,
                    rates=rates,
                )[:2]
                for day in (previous_date, position_date)
            }
        else:
            replay = _replay_asset(asset, kind, tuple({previous_date, position_date}))
            sales, positions = replay.sales, replay.positions

        for sale in sales:
            if kind == "exterior" or (kind == "cripto" and custody == "exterior"):
                ext_realized[sale.day.year] += sale.pnl_brl
            elif kind != "etf_rf":
                regime = "cripto_br" if kind == "cripto" else KIND_REGIME[kind]
                if sale.day_trade and kind != "fii":
                    regime = "day_trade"
                buckets[(sale.day.strftime("%Y-%m"), regime)].add(sale)

        sold_in_year = any(s.day.year == ref_year for s in sales)
        if kind == "etf_rf" and sold_in_year:
            warnings.append(f"{asset.ticker}: ETF de renda fixa tem IR retido na fonte e não gera DARF nem entra na apuração.")
        if is_ambiguous_unit(asset) and sold_in_year:
            warnings.append(
                f"{asset.ticker} foi tratado como ETF (sem isenção). Se for uma unit de ações, a isenção de R$ 20 mil pode valer."
            )

        for tx in asset.transactions:
            if tx.tx_type in INCOME_TYPES:
                if kind == "exterior":
                    ext_dividends[tx.trade_date.year] += income_gross_brl(tx)
                if tx.trade_date.year == ref_year:
                    income.add(asset, kind, tx)

        quantity, cost = positions[position_date]
        prev_quantity, prev_cost = positions[previous_date]
        if quantity <= 1e-9 and prev_quantity <= 1e-9:
            continue
        group, code = rfb_group_code(asset)
        holding = holdings.get(asset.id)
        irpf_positions.append(
            IrpfPositionRowOut(
                ticker=asset.ticker,
                name=asset.name,
                asset_class=asset.asset_class,
                rfb_group=group,
                rfb_code=code,
                quantity=round(quantity, 8),
                avg_cost_brl=round(cost / quantity, 4) if quantity > 1e-9 else 0.0,
                previous_cost_brl=round(prev_cost, 2) if prev_quantity > 1e-9 else 0.0,
                total_cost_brl=round(cost, 2) if quantity > 1e-9 else 0.0,
                current_value_brl=round(holding.current_value_brl, 2) if holding and position_date == today else None,
                discrimination=_discrimination(asset, quantity, cost),
            )
        )

    all_rows, pools = _monthly_rows(buckets, ref_year)
    monthly_rows = [r for r in all_rows if int(r.month[:4]) == ref_year]
    exterior_rows, loss_exterior = _exterior_rows(ext_realized, ext_dividends, ref_year)
    exterior_tax = next((r.tax_due_brl for r in exterior_rows if r.year == ref_year), 0.0)

    stock_sales = buckets[(current_ym, "acoes_br")].sales
    crypto_sales = buckets[(current_ym, "cripto_br")].sales

    return TaxReportResponse(
        reference_year=ref_year,
        crypto_custody=custody,  # type: ignore[arg-type]
        current_month=current_ym,
        position_date=position_date,
        acoes_month_sales_brl=round(stock_sales, 2),
        acoes_exemption_limit_brl=ACOES_EXEMPTION_LIMIT,
        acoes_remaining_exempt_brl=round(max(0.0, ACOES_EXEMPTION_LIMIT - stock_sales), 2),
        acoes_exemption_used_pct=round(min(100.0, stock_sales / ACOES_EXEMPTION_LIMIT * 100.0), 1),
        cripto_month_sales_brl=round(crypto_sales, 2),
        cripto_exemption_limit_brl=CRIPTO_BR_EXEMPTION_LIMIT,
        cripto_remaining_exempt_brl=round(max(0.0, CRIPTO_BR_EXEMPTION_LIMIT - crypto_sales), 2),
        loss_carryforward_acoes_brl=round(pools["comum"], 2),
        loss_carryforward_day_trade_brl=round(pools["day_trade"], 2),
        loss_carryforward_fiis_brl=round(pools["fiis"], 2),
        loss_carryforward_exterior_brl=round(loss_exterior, 2),
        total_darf_due_year_brl=round(sum(r.tax_due_brl for r in monthly_rows), 2),
        exterior_tax_due_year_brl=exterior_tax,
        exempt_dividends_year_brl=round(income.dividends, 2),
        exempt_fii_income_year_brl=round(income.fii, 2),
        exterior_dividends_year_brl=round(income.exterior, 2),
        bdr_dividends_year_brl=round(income.bdr, 2),
        jcp_gross_year_brl=round(income.jcp_gross, 2),
        jcp_withheld_year_brl=round(income.jcp_withheld, 2),
        monthly_apurations=monthly_rows,
        darf_schedule=_darf_schedule(all_rows, ref_year),
        exterior_annual=exterior_rows,
        harvest_opportunities=_harvest(summary.holdings, kinds, custody),
        irpf_positions=irpf_positions,
        warnings=[*warnings, *income.warnings()],
        disclaimer=(
            "Apuração estimada para estudo e planejamento, com base nas operações lançadas no CarteiraLab. "
            "O IR retido pela corretora (0,005% ou 1% em day trade) não é descontado. "
            "Antes de pagar DARFs ou declarar, confira com as notas de corretagem, o informe de rendimentos e um contador."
        ),
    )
