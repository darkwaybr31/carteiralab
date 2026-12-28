from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import hashlib
import math

import httpx
from sqlalchemy.orm import Session

from app.schemas import (
    AnalystConsensusOut,
    AnalystRevisionRow,
    DividendHistoryRow,
    EarningsAnalysisOut,
    EarningsQuarterRow,
    EconomicEventItem,
    FinancialStatementsOut,
    FinancialYearRow,
    InsiderTradeRow,
    InstitutionalHolderRow,
    MacroNowcastCardOut,
    MacroStatItem,
    MarketMoverItem,
    MarketMoversOut,
    OptionSmilePointOut,
    OptionsMonitorOut,
    OptionStrikeRowOut,
    OwnershipAnalysisOut,
    PeerComparisonOut,
    PeerComparisonRow,
    SecurityDescriptionOut,
    SegmentExcerptRow,
    ShortInterestPoint,
    YieldCurveMacroOut,
    YieldCurvePoint,
)
from app.services.br_official_data import (
    cached_tesouro_curve,
    fetch_bcb_focus_expectations,
    fetch_tesouro_direto_yield_curve,
    last_known_nominal_rate,
    restore_tesouro_curve,
    save_tesouro_curve,
)
from app.services.cvm_data import B3_CVM_COMPANY_MAP, _clean_b3_ticker, get_cached_cvm_financials
from app.services.cvm_quarterly import list_quarters
from app.services.fundamental_pro import build_fundamental_pro_diagnostics
from app.services.fundamentals import CATALOG_SOURCE, Fundamentals
from app.services.http import http_session, single_flight
from app.services.market_data import HEADERS, get_indicators_dict
from app.services.market_universe import (
    MARKET_UNIVERSE,
    find_market_entry,
    infer_currency_from_symbol,
    infer_market_asset_class,
    resolve_ticker_alias,
)
from app.services.openbb_bridge import (
    DEFAULT_OPENBB_PROVIDER,
    OPENBB_V5_EQUITY_PROVIDERS,
    OPENBB_V5_MACRO_PROVIDERS,
    _cache_get,
    _cache_set,
    _extract_first_record,
    _extract_records_list,
    _fetch_rest_results,
    _find_catalog_entry,
    _format_symbol_for_v5,
    _load_obb_sdk,
    _normalize_pct,
    _resolve_attr_path,
    _to_float,
    fetch_market_facts,
    fetch_openbb_fundamentals,
    fetch_openbb_quote,
    fetch_rest_batch,
    status_for_symbol,
    fetch_yahoo_dividends,
    get_openbb_status,
    resolve_openbb_provider,
    validate_openbb_api_url,
    yahoo_price_and_change,
)
from app.services.screener import _compute_pillars_and_valuation
from app.services.slow_sources import SLOW_SOURCES


YAHOO_BATCH = 20  # symbols per spark request


def _currency_unit_label(currency: str) -> str:
    symbols = {
        "BRL": "R$",
        "USD": "US$",
        "EUR": "€",
        "CAD": "CA$",
        "GBP": "£",
    }
    prefix = symbols.get(currency.upper(), currency.upper())
    return f"{prefix} bilhões"


def _currency_prefix(currency: str) -> str:
    return {
        "BRL": "R$",
        "USD": "US$",
        "EUR": "€",
        "CAD": "CA$",
        "GBP": "£",
    }.get(currency.upper(), currency.upper())


def _infer_exchange_country(sym: str) -> tuple[str, str]:
    up = sym.upper()
    if up.endswith(".SA"):
        return "B3 (SAO)", "Brasil"
    if up.endswith(".PA"):
        return "Euronext Paris", "França"
    if up.endswith(".DE"):
        return "Xetra (FRA)", "Alemanha"
    if up.endswith(".TO"):
        return "TSX (Toronto)", "Canadá"
    if up.endswith(".L"):
        return "London Stock Exchange", "Reino Unido"
    if up.endswith("-USD"):
        return "Mercado Cripto 24/7", "Global"
    return "NYSE / NASDAQ", "Estados Unidos"


def _first_not_none(rec: dict, *keys: str) -> float | None:
    """Return the first key that parses to a valid float, preserving 0.0 values."""
    for k in keys:
        if k in rec and rec[k] is not None and rec[k] != "":
            val = _to_float(rec[k])
            if val is not None:
                return val
    return None


# ============================================================
# FA — Financial Statements (Income, Balance Sheet, Cash Flow)
# OpenBB v5:
#   - obb.sec.income_statement / balance_sheet / cash_flow (EDGAR raw USD)
#   - obb.nasdaq.equity.fundamental.income / balance / cash ($000s)
#   - obb.tmx.equity.fundamental.income / balance / cash (TSX raw CAD)
# ============================================================
def _v5_statement_providers_order(prv: str, sym: str) -> list[str]:
    if prv == "tmx" or sym.endswith(".TO") or sym.endswith(".V"):
        return ["tmx"]
    if prv == "sec":
        return ["sec", "nasdaq"]
    if prv == "nasdaq":
        return ["nasdaq", "sec"]
    # Cboe has no financial statements -> SEC EDGAR (audited full USD) then Nasdaq
    return ["sec", "nasdaq"]


def _fetch_v5_statement_triple(
    mode: str,
    obb,
    url: str,
    sym: str,
    stmt_prv: str,
) -> tuple[list[dict], list[dict], list[dict]]:
    p_sym = _format_symbol_for_v5(sym, stmt_prv)
    if stmt_prv == "sec":
        specs = (
            ("sec.income_statement", "/api/v1/sec/income_statement"),
            ("sec.balance_sheet", "/api/v1/sec/balance_sheet"),
            ("sec.cash_flow", "/api/v1/sec/cash_flow"),
        )
    elif stmt_prv == "tmx":
        specs = (
            ("tmx.equity.fundamental.income", "/api/v1/tmx/equity/fundamental/income"),
            ("tmx.equity.fundamental.balance", "/api/v1/tmx/equity/fundamental/balance"),
            ("tmx.equity.fundamental.cash", "/api/v1/tmx/equity/fundamental/cash"),
        )
    else:
        specs = (
            ("nasdaq.equity.fundamental.income", "/api/v1/nasdaq/equity/fundamental/income"),
            ("nasdaq.equity.fundamental.balance", "/api/v1/nasdaq/equity/fundamental/balance"),
            ("nasdaq.equity.fundamental.cash", "/api/v1/nasdaq/equity/fundamental/cash"),
        )

    params = {"symbol": p_sym, "period": "annual", "limit": 5}
    if mode == "rest_api":
        income, balance, cash = fetch_rest_batch(_fetch_rest_results, url, [(rest_path, params) for _, rest_path in specs])
        return income, balance, cash
    out_lists: list[list[dict]] = [[], [], []]
    for idx, (sdk_path, _) in enumerate(specs):
        if mode == "sdk" and obb is not None:
            fn = _resolve_attr_path(obb, sdk_path)
            if callable(fn):
                try:
                    out_lists[idx] = _extract_records_list(fn(**params))
                except Exception:
                    out_lists[idx] = []
    return out_lists[0], out_lists[1], out_lists[2]


def _brazil_risk_free_pct(db: Session | None) -> float | None:
    """10-year Tesouro Prefixado when the curve was already read, otherwise the stored CDI."""
    ten_years = last_known_nominal_rate("10A")
    if ten_years is not None or db is None:
        return ten_years
    return get_indicators_dict(db)[0]["CDI_ANNUAL"]


def _stored_price_and_eps(db: Session | None, sym: str) -> tuple[float | None, float | None]:
    """Same price and earnings per share as the Screener; empty without a real quote."""
    if db is None:
        return None, None
    book = Fundamentals(db)
    row = book.row_for(sym, _find_catalog_entry(sym))
    price = book.stored_price(row) if row else None
    return (price, book.effective(row, price).get("lpa")) if row and price else (None, None)


@single_flight
def fetch_financial_statements(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
    db: Session | None = None,
) -> FinancialStatementsOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("financials", sym, prv, url)
    # Bypass in-memory fallback cache if CVM DB statements are freshly synced for B3 equities
    cvm_rows = get_cached_cvm_financials(db, sym) if (db is not None and sym.endswith(".SA")) else []
    if cvm_rows:
        cat = _find_catalog_entry(sym)
        price, eps = _stored_price_and_eps(db, sym)
        diag = build_fundamental_pro_diagnostics(
            cvm_rows,
            currency="BRL",
            asset_class=cat.get("asset_class") if cat else infer_market_asset_class(sym),
            sector=cat.get("sector") if cat else None,
            catalog_roic_pct=cat.get("roic_pct") if cat else None,
            current_price=price,  # without a real quote there is no reverse DCF
            eps=eps,
            risk_free_pct=_brazil_risk_free_pct(db),
        )
        return FinancialStatementsOut(
            symbol=sym,
            currency="BRL",
            unit_label=_currency_unit_label("BRL"),
            provider="cvm_dfp",
            mode="rest_api",
            data_origin="live",
            note="Demonstrações financeiras anuais oficiais (DFP) obtidas da CVM Dados Abertos em cache local SQLite.",
            rows=cvm_rows,
            quality_diagnostics=diag,
        )

    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    cat = _find_catalog_entry(sym)
    currency = cat["currency"] if cat else infer_currency_from_symbol(sym)
    unit_label = _currency_unit_label(currency)

    def _row_year(rec: dict) -> str:
        raw_y = rec.get("period_ending") or rec.get("date") or rec.get("fiscal_year") or ""
        return str(raw_y)[:4]

    def _map_openbb_statements(
        inc_rows: list[dict],
        bal_rows: list[dict],
        cf_rows: list[dict],
        mode_lbl: str,
        used_prv: str,
    ):
        # Nasdaq publishes company financial tables in thousands ($000s); SEC & TMX use full units
        scale_div = 1e6 if used_prv == "nasdaq" else 1e9

        bal_by_y = {_row_year(r): r for r in bal_rows if _row_year(r)}
        cf_by_y = {_row_year(r): r for r in cf_rows if _row_year(r)}
        out_rows: list[FinancialYearRow] = []

        for r in inc_rows[:5]:
            y = _row_year(r)
            if not y:
                continue

            b = bal_by_y.get(y, {})
            cf = cf_by_y.get(y, {})

            rev_raw = _first_not_none(r, "total_revenue", "revenue", "operating_revenue")
            rev = (rev_raw if rev_raw is not None else 0.0) / scale_div

            ebitda = _first_not_none(r, "ebitda")
            if ebitda is None:
                ebit = _first_not_none(r, "ebit", "operating_income", "total_operating_income")
                da = _first_not_none(r, "depreciation_and_amortization")
                if da is None:
                    da = _first_not_none(cf, "depreciation_and_amortization", "depreciation_expense")
                if ebit is not None and da is not None:
                    ebitda = ebit + abs(da)
                elif ebit is not None:
                    ebitda = ebit
            ebitda_b = (ebitda / scale_div) if ebitda is not None else None

            ni_raw = _first_not_none(
                r,
                "net_income",
                "consolidated_net_income",
                "net_income_to_common",
                "net_income_continuing",
            )
            ni = (ni_raw if ni_raw is not None else 0.0) / scale_div

            assets = _first_not_none(b, "total_assets")
            cash = _first_not_none(
                b,
                "cash_and_cash_equivalents",
                "cash_and_equivalents",
                "cash_cash_equivalents_and_short_term_investments",
            )
            debt = _first_not_none(b, "total_debt")
            if debt is None:
                st_debt = _first_not_none(b, "short_term_debt", "current_portion_of_long_term_debt", "current_debt")
                lt_debt = _first_not_none(b, "long_term_debt")
                if st_debt is not None or lt_debt is not None:
                    debt = (st_debt if st_debt is not None else 0.0) + (lt_debt if lt_debt is not None else 0.0)

            eq = _first_not_none(
                b,
                "total_equity_non_controlling_interests",
                "total_equity_and_noncontrolling_interests",
                "total_equity",
                "total_shareholders_equity",
                "stockholders_equity",
                "total_common_equity",
                "common_stock_equity",
            )

            ocf = _first_not_none(
                cf,
                "operating_cash_flow",
                "net_cash_from_operating_activities",
                "net_cash_flow_from_operating_activities",
                "net_cash_from_continuing_operating_activities",
                "cash_flow_from_continuing_operating_activities",
            )
            capex = _first_not_none(
                cf,
                "capital_expenditure",
                "purchase_of_plant_property_and_equipment",
                "capital_expenditure_reported",
            )
            fcf = _first_not_none(cf, "free_cash_flow")
            if fcf is None and ocf is not None and capex is not None:
                fcf = ocf - abs(capex)
            divs = _first_not_none(cf, "cash_dividends_paid", "payment_of_dividends")

            # Preserve exact accounting identity: Net Debt = Total Debt - Cash
            if debt is not None or cash is not None:
                net_debt_b = ((debt if debt is not None else 0.0) - (cash if cash is not None else 0.0)) / scale_div
            else:
                net_debt_b = None

            out_rows.append(
                FinancialYearRow(
                    year=y,
                    revenue=round(rev, 2),
                    ebitda=round(ebitda_b, 2) if ebitda_b is not None else None,
                    net_income=round(ni, 2),
                    ebitda_margin_pct=round((ebitda_b / rev) * 100.0, 1) if (ebitda_b is not None and rev > 0) else None,
                    net_margin_pct=round((ni / rev) * 100.0, 1) if rev > 0 else None,
                    total_assets=round(assets / scale_div, 2) if assets is not None else None,
                    cash_and_equiv=round(cash / scale_div, 2) if cash is not None else None,
                    total_debt=round(debt / scale_div, 2) if debt is not None else None,
                    net_debt=round(net_debt_b, 2) if net_debt_b is not None else None,
                    equity=round(eq / scale_div, 2) if eq is not None else None,
                    operating_cash_flow=round(ocf / scale_div, 2) if ocf is not None else None,
                    capex=round(abs(capex) / scale_div, 2) if capex is not None else None,
                    free_cash_flow=round(fcf / scale_div, 2) if fcf is not None else None,
                    dividends_paid=round(abs(divs) / scale_div, 2) if divs is not None else None,
                )
            )

        out_rows.sort(key=lambda x: x.year)
        if out_rows:
            price, eps = _stored_price_and_eps(db, sym)
            diag = build_fundamental_pro_diagnostics(
                out_rows,
                currency=currency,
                asset_class=cat.get("asset_class") if cat else infer_market_asset_class(sym),
                sector=cat.get("sector") if cat else None,
                catalog_roic_pct=cat.get("roic_pct") if cat else None,
                current_price=price,
                eps=eps,
                risk_free_pct=_brazil_risk_free_pct(db) if currency == "BRL" else None,
            )
            return FinancialStatementsOut(
                symbol=sym,
                currency=currency,
                unit_label=unit_label,
                provider=used_prv,
                mode=mode_lbl,  # type: ignore[arg-type]
                data_origin="live",
                rows=out_rows,
                quality_diagnostics=diag,
            )
        return None

    if status.mode in ("sdk", "rest_api"):
        obb = _load_obb_sdk()[0] if status.mode == "sdk" else None
        for stmt_prv in _v5_statement_providers_order(prv, sym):
            inc, bal, cf = _fetch_v5_statement_triple(status.mode, obb, url, sym, stmt_prv)
            if inc:
                res = _map_openbb_statements(inc, bal, cf, status.mode, stmt_prv)
                if res:
                    _cache_set(cache_key, res)
                    return res

    # Never model statements from catalog ratios: they would look like the company's real history
    if not sym.endswith(".SA"):
        source = "Conecte o OpenBB v5 (SEC EDGAR, Nasdaq ou TMX) para obter os dados reais."
    elif _clean_b3_ticker(sym) in B3_CVM_COMPANY_MAP:
        source = "Clique em Sincronizar CVM, na aba Screener, para baixar os balanços oficiais."
    else:
        source = _not_covered(sym, "Fundos imobiliários não publicam balanço como as empresas. Veja P/VP e rendimentos em GP e DES.")
    out = FinancialStatementsOut(
        symbol=sym,
        currency=currency,
        unit_label=unit_label,
        provider=f"{prv} (unavailable)",
        mode="fallback",
        data_origin="unavailable",
        note=f"Demonstrações financeiras indisponíveis para {sym}. {source}",
        rows=[],
    )
    _cache_set(cache_key, out)
    return out


# ============================================================
# DES — Security Description + ANR Consensus + DVD History
# OpenBB v5:
#   - obb.nasdaq.equity.profile / obb.tmx.equity.profile / obb.sec.company_overview
#   - obb.nasdaq.equity.estimates.consensus / obb.tmx.equity.estimates.consensus
#   - obb.nasdaq.equity.fundamental.dividends / obb.tmx.equity.fundamental.dividends
# ============================================================
@single_flight
def fetch_security_description(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
) -> SecurityDescriptionOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("description", sym, prv, url)
    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    cat = _find_catalog_entry(sym)
    quote = fetch_openbb_quote(sym, provider=prv, api_url=url)
    px = quote.price if quote.price is not None else (float(cat["price"]) if cat else None)
    currency = quote.currency or (cat["currency"] if cat else infer_currency_from_symbol(sym))
    default_exchange, default_country = _infer_exchange_country(sym)

    profile_rec: dict = {}
    consensus_rec: dict = {}
    div_rows_raw: list[dict] = []
    mode_used = "fallback"
    used_prv = "tmx" if (prv == "tmx" or sym.endswith(".TO") or sym.endswith(".V")) else "nasdaq"
    p_sym = _format_symbol_for_v5(sym, used_prv)

    if status.mode == "sdk":
        obb, _ = _load_obb_sdk()
        if obb is not None:
            # Profile
            fn_prof = _resolve_attr_path(obb, f"{used_prv}.equity.profile")
            if callable(fn_prof):
                try:
                    profile_rec = _extract_first_record(fn_prof(symbol=p_sym))
                    if profile_rec:
                        mode_used = "sdk"
                except Exception:
                    pass
            # Optional SEC Item 1 Business overview when provider == "sec"
            if prv == "sec":
                fn_sec = _resolve_attr_path(obb, "sec.company_overview")
                if callable(fn_sec):
                    try:
                        ov = _extract_first_record(fn_sec(symbol=sym))
                        if ov.get("content"):
                            profile_rec = {**profile_rec, "long_description": str(ov["content"])[:2200]}
                            mode_used = "sdk"
                    except Exception:
                        pass
            # Dividends
            fn_div = _resolve_attr_path(obb, f"{used_prv}.equity.fundamental.dividends")
            if callable(fn_div):
                try:
                    div_rows_raw = _extract_records_list(fn_div(symbol=p_sym))
                except Exception:
                    pass
            # Analyst consensus (ANR)
            fn_cons = _resolve_attr_path(obb, f"{used_prv}.equity.estimates.consensus")
            if callable(fn_cons):
                try:
                    consensus_rec = _extract_first_record(fn_cons(symbol=p_sym))
                except Exception:
                    pass
    elif status.mode == "rest_api":
        requests: list[tuple[str, dict]] = [
            (f"/api/v1/{used_prv}/equity/profile", {"symbol": p_sym}),
            (f"/api/v1/{used_prv}/equity/fundamental/dividends", {"symbol": p_sym}),
            (f"/api/v1/{used_prv}/equity/estimates/consensus", {"symbol": p_sym}),
        ]
        if prv == "sec":
            requests.append(("/api/v1/sec/company_overview", {"symbol": sym}))
        p_list, div_rows_raw, c_list, *ov_list = fetch_rest_batch(_fetch_rest_results, url, requests)
        if p_list:
            profile_rec = p_list[0]
            mode_used = "rest_api"
        if ov_list and ov_list[0] and ov_list[0][0].get("content"):
            profile_rec = {**profile_rec, "long_description": str(ov_list[0][0]["content"])[:2200]}
            mode_used = "rest_api"
        if c_list:
            consensus_rec = c_list[0]

    found = bool(profile_rec or cat or px is not None)
    if not found:
        out = SecurityDescriptionOut(
            symbol=sym,
            name=sym,
            exchange=default_exchange,
            country=default_country,
            sector="Não identificado",
            industry="Ativo não encontrado",
            currency=currency,
            market_cap_label="N/D",
            beta=None,
            employees=None,
            website=None,
            description=(
                f"Símbolo {sym} não encontrado no catálogo local nem nos provedores ativos. "
                "Verifique o ticker (ex.: ITUB4.SA, EMBJ3.SA, AAPL, BTC-USD) ou conecte o OpenBB v5."
            ),
            provider=f"{prv} (unavailable)",
            mode="fallback",
            found=False,
            data_origin="unavailable",
            consensus_origin="unavailable",
            dividends_origin="unavailable",
            consensus=None,
            dividends=[],
        )
        _cache_set(cache_key, out)
        return out

    cur_prefix = _currency_prefix(currency)
    mc = _to_float(profile_rec.get("market_cap")) or _to_float(quote.raw.get("market_cap"))
    if mc and mc >= 1e9:
        mc_label = f"{cur_prefix} {mc / 1e9:.1f}B"
    elif mc and mc >= 1e6:
        mc_label = f"{cur_prefix} {mc / 1e6:.0f}M"
    else:
        mc_label = "N/D"

    # Analyst consensus (ANR) — OpenBB v5 uses `buy_ratings`, `hold_ratings`, `sell_ratings`, `target_consensus`
    consensus: AnalystConsensusOut | None = None
    consensus_origin = "unavailable"
    t_mean_live = _to_float(
        consensus_rec.get("target_consensus")
        or consensus_rec.get("target_median")
        or consensus_rec.get("target_mean")
        or consensus_rec.get("target_price")
    )
    if t_mean_live and t_mean_live > 0:
        t_low_live = _to_float(consensus_rec.get("target_low")) or t_mean_live
        t_high_live = _to_float(consensus_rec.get("target_high")) or t_mean_live
        buy_c = int(_to_float(consensus_rec.get("buy_ratings") or consensus_rec.get("buy") or consensus_rec.get("strong_buy")) or 0)
        hold_c = int(_to_float(consensus_rec.get("hold_ratings") or consensus_rec.get("hold")) or 0)
        sell_c = int(_to_float(consensus_rec.get("sell_ratings") or consensus_rec.get("sell") or consensus_rec.get("strong_sell")) or 0)
        raw_rating = str(consensus_rec.get("consensus_rating") or consensus_rec.get("consensus_action") or "").lower()
        if "strong" in raw_rating and "buy" in raw_rating:
            rating = "Compra Forte"
        elif "buy" in raw_rating or buy_c > hold_c + sell_c:
            rating = "Compra"
        elif "sell" in raw_rating or sell_c > buy_c + hold_c:
            rating = "Venda"
        else:
            rating = "Manter"
        consensus = AnalystConsensusOut(
            rating=rating,  # type: ignore[arg-type]
            buy_count=buy_c,
            hold_count=hold_c,
            sell_count=sell_c,
            target_low=round(t_low_live, 2),
            target_mean=round(t_mean_live, 2),
            target_high=round(t_high_live, 2),
            upside_pct=round(((t_mean_live / px) - 1.0) * 100.0, 2) if (px and px > 0) else None,
        )
        consensus_origin = "live"

    # Dividends history (DVD)
    dividends: list[DividendHistoryRow] = []
    dividends_origin = "unavailable"
    if div_rows_raw:
        for r in div_rows_raw[:8]:
            amt = _to_float(r.get("amount"))
            d = str(r.get("ex_dividend_date") or r.get("date") or "")[:10]
            if amt and amt > 0 and d:
                lbl = str(r.get("dividend_type") or "Dividendo")
                dividends.append(DividendHistoryRow(ex_date=d, amount=round(amt, 4), label=lbl))
        if dividends:
            dividends_origin = "live"
    if not dividends:
        dividends = [DividendHistoryRow(ex_date=d, amount=round(a, 4), label="Provento") for d, a in fetch_yahoo_dividends(sym)[:8]]
        dividends_origin = "live" if dividends else "unavailable"

    data_origin = "live" if mode_used != "fallback" else ("reference" if cat else "live")
    out = SecurityDescriptionOut(
        symbol=sym,
        name=str(profile_rec.get("name") or (cat["name"] if cat else quote.name or sym)),
        exchange=str(profile_rec.get("stock_exchange") or profile_rec.get("exchange") or default_exchange),
        country=str(profile_rec.get("hq_country") or profile_rec.get("country") or default_country),
        sector=str(profile_rec.get("sector") or (cat["sector"] if cat else "Mercado Global")),
        industry=str(profile_rec.get("industry_category") or profile_rec.get("industry_group") or (cat["sector"] if cat else "Ativo Listado")),
        currency=currency,
        market_cap_label=mc_label,
        beta=_to_float(profile_rec.get("beta")) or _to_float(quote.raw.get("beta")),
        employees=int(_to_float(profile_rec.get("employees")) or 0) or None,
        website=profile_rec.get("company_url"),
        description=str(
            profile_rec.get("long_description")
            or profile_rec.get("short_description")
            or (cat.get("summary") if cat and cat.get("summary") else f"Ativo {sym} acompanhado via ponte OpenBB v5 do CarteiraLab Terminal.")
        ),
        provider=used_prv if mode_used != "fallback" else f"{prv} (fallback)",
        mode=mode_used,  # type: ignore[arg-type]
        found=True,
        data_origin=data_origin,  # type: ignore[arg-type]
        consensus_origin=consensus_origin,  # type: ignore[arg-type]
        dividends_origin=dividends_origin,  # type: ignore[arg-type]
        consensus=consensus,
        dividends=dividends,
    )
    _cache_set(cache_key, out)
    return out


# ============================================================
# RV — Relative Valuation / Independent Sector Peers
# OpenBB v5 removed FMP-backed `equity.compare.peers`.
# Primary: strict institutional MARKET_UNIVERSE peer groups
# (100% decoupled from user portfolio).
# Secondary (when OpenBB v5 connected for unmapped US tickers):
#   obb.nasdaq.equity.profile -> obb.nasdaq.equity.screener(sector=...)
# ============================================================
def _filter_metric(
    vals: list[float | None],
    *,
    min_val: float | None = None,
    max_val: float | None = None,
    strictly_positive: bool = False,
) -> list[float]:
    clean: list[float] = []
    for v in vals:
        if v is None or not math.isfinite(v):
            continue
        if strictly_positive and v <= 0.0:
            continue
        if min_val is not None and v < min_val:
            continue
        if max_val is not None and v > max_val:
            continue
        clean.append(v)
    return clean


def _median(vals: list[float]) -> float | None:
    if not vals:
        return None
    s = sorted(vals)
    n = len(s)
    mid = n // 2
    if n % 2 == 1:
        return round(s[mid], 2)
    return round((s[mid - 1] + s[mid]) / 2.0, 2)


def _avg(vals: list[float]) -> float | None:
    return round(sum(vals) / len(vals), 2) if vals else None


def _discover_v5_sector_peers(mode: str, obb, url: str, sym: str) -> tuple[str | None, list[str]]:
    """Discover US sector peers via OpenBB v5 Nasdaq profile + screener when symbol is outside MARKET_UNIVERSE."""
    if "." in sym or "-" in sym:
        return None, []
    sector: str | None = None
    screener_rows: list[dict] = []

    if mode == "sdk" and obb is not None:
        fn_prof = _resolve_attr_path(obb, "nasdaq.equity.profile")
        fn_scr = _resolve_attr_path(obb, "nasdaq.equity.screener")
        try:
            if callable(fn_prof):
                prof = _extract_first_record(fn_prof(symbol=sym))
                sector = str(prof.get("sector") or "").strip() or None
            if sector and callable(fn_scr):
                screener_rows = _extract_records_list(fn_scr(sector=sector.lower().replace(" ", "_"), limit=6))
        except Exception:
            pass
    elif mode == "rest_api":
        try:
            p_rows = _fetch_rest_results(url, "/api/v1/nasdaq/equity/profile", {"symbol": sym})
            if p_rows:
                sector = str(p_rows[0].get("sector") or "").strip() or None
            if sector:
                screener_rows = _fetch_rest_results(
                    url,
                    "/api/v1/nasdaq/equity/screener",
                    {"sector": sector.lower().replace(" ", "_"), "limit": 6},
                )
        except Exception:
            pass

    syms = [str(r.get("symbol") or "").upper() for r in screener_rows if r.get("symbol")]
    return sector, [s for s in syms if s and s != sym][:5]


@single_flight
def fetch_peer_comparison(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
    db: Session | None = None,
) -> PeerComparisonOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    clean = sym.replace(".SA", "").replace("-USD", "")
    url = validate_openbb_api_url(api_url)
    book = Fundamentals(db) if db is not None else None
    cache_key = ("peers", sym, prv, url, book.version if book else None)
    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    target_entry = find_market_entry(sym)
    peers: list[PeerComparisonRow] = []
    peers_available = True
    used_live_screener = False
    note: str | None = None

    if target_entry is not None:
        # 1. Primary: Strict institutional sector peer group from MARKET_UNIVERSE (impartial, verified peers)
        peer_group_label = target_entry["peer_group"]
        target_canonical_ticker = target_entry["ticker"].upper()
        group_rows = [r for r in MARKET_UNIVERSE if r["peer_group"] == peer_group_label]
        group_rows.sort(
            key=lambda r: (
                0 if r["ticker"].upper() in (clean, target_canonical_ticker) else 1,
                -(r.get("roe_pct") or r.get("dividend_yield_pct") or 0),
            )
        )

        shown = group_rows[:6]
        facts = fetch_market_facts([r["symbol"] for r in shown]) if book else {}
        for catalog_row in shown:
            fact = facts.get(catalog_row["symbol"])
            price = fact.closes[-1][1] if fact else book.stored_price(catalog_row) if book else None
            # Without a current price, the catalog row stays whole: its price and multiples belong together
            row = book.effective(catalog_row, price, fact.splits if fact else ()) if book and price else catalog_row
            price = price or float(catalog_row["price"])
            _, q_score, _ = _compute_pillars_and_valuation(row, price)
            peers.append(
                PeerComparisonRow(
                    symbol=row["symbol"],
                    ticker=row["ticker"],
                    name=row["name"],
                    is_target=(
                        row["ticker"].upper() in (clean, target_canonical_ticker)
                        or row["symbol"].upper() == sym
                    ),
                    price=round(price, 2),
                    price_from_catalog=row is catalog_row,
                    fundamentals_source=row.get("fundamentals_source", CATALOG_SOURCE),
                    currency=row["currency"],
                    pe_ratio=row.get("pe_ratio"),
                    pb_ratio=row.get("pb_ratio"),
                    ev_ebitda=row.get("ev_ebitda"),
                    dividend_yield_pct=row.get("dividend_yield_pct"),
                    roe_pct=row.get("roe_pct"),
                    roic_pct=row.get("roic_pct"),
                    net_margin_pct=row.get("net_margin_pct"),
                    debt_ebitda=row.get("debt_ebitda"),
                    quality_score=q_score,
                )
            )
    else:
        # 2. Unmapped symbol: try OpenBB v5 Nasdaq screener peer discovery when connected
        live_sector: str | None = None
        live_peer_symbols: list[str] = []
        if status.mode in ("sdk", "rest_api"):
            obb = _load_obb_sdk()[0] if status.mode == "sdk" else None
            live_sector, live_peer_symbols = _discover_v5_sector_peers(status.mode, obb, url, sym)

        if live_peer_symbols:
            used_live_screener = True
            ordered_syms = [sym] + live_peer_symbols[:5]

            def _load_peer_row(p_sym: str) -> PeerComparisonRow:
                q = fetch_openbb_quote(p_sym, provider=prv, api_url=url)
                f = fetch_openbb_fundamentals(p_sym, provider=prv, api_url=url)
                m_ref = find_market_entry(p_sym)
                debt_ebitda_val = f.debt_ebitda if f.debt_ebitda is not None else (m_ref.get("debt_ebitda") if m_ref else None)
                row_dict = m_ref or {
                    "ticker": p_sym.replace(".SA", "").replace("-USD", ""),
                    "asset_class": infer_market_asset_class(p_sym),
                    "sector": live_sector or "Mercado",
                    "pe_ratio": f.pe_ratio,
                    "pb_ratio": f.pb_ratio,
                    "ev_ebitda": f.ev_ebitda,
                    "dividend_yield_pct": f.dividend_yield_pct,
                    "roe_pct": f.roe_pct,
                    "roic_pct": f.roic_pct,
                    "debt_ebitda": debt_ebitda_val,
                }
                px = q.price if q.price is not None else (float(m_ref["price"]) if m_ref else 0.0)
                _, q_score, _ = _compute_pillars_and_valuation(row_dict, px if px > 0 else 1.0)
                return PeerComparisonRow(
                    symbol=p_sym,
                    ticker=p_sym.replace(".SA", "").replace("-USD", ""),
                    name=q.name or (m_ref["name"] if m_ref else p_sym),
                    is_target=(p_sym == sym),
                    price=round(px, 2),
                    currency=q.currency or (m_ref["currency"] if m_ref else infer_currency_from_symbol(p_sym)),
                    pe_ratio=f.pe_ratio if f.pe_ratio is not None else (m_ref.get("pe_ratio") if m_ref else None),
                    pb_ratio=f.pb_ratio if f.pb_ratio is not None else (m_ref.get("pb_ratio") if m_ref else None),
                    ev_ebitda=f.ev_ebitda if f.ev_ebitda is not None else (m_ref.get("ev_ebitda") if m_ref else None),
                    dividend_yield_pct=f.dividend_yield_pct if f.dividend_yield_pct is not None else (m_ref.get("dividend_yield_pct") if m_ref else None),
                    roe_pct=f.roe_pct if f.roe_pct is not None else (m_ref.get("roe_pct") if m_ref else None),
                    roic_pct=f.roic_pct if f.roic_pct is not None else (m_ref.get("roic_pct") if m_ref else None),
                    net_margin_pct=m_ref.get("net_margin_pct") if m_ref else None,
                    debt_ebitda=debt_ebitda_val,
                    quality_score=q_score,
                )

            with ThreadPoolExecutor(max_workers=min(6, len(ordered_syms))) as pool:
                peers = list(pool.map(_load_peer_row, ordered_syms))
            peer_group_label = live_sector or "Pares OpenBB v5 (Nasdaq Screener)"
        else:
            # 3. Unknown symbol outside MARKET_UNIVERSE — NEVER fall back to an arbitrary wrong sector!
            peers_available = False
            peer_group_label = "Setor não mapeado"
            q = fetch_openbb_quote(sym, provider=prv, api_url=url)
            f = fetch_openbb_fundamentals(sym, provider=prv, api_url=url)
            if q.price is not None:
                row_dict = {
                    "ticker": clean,
                    "asset_class": infer_market_asset_class(sym),
                    "sector": "Mercado",
                    "pe_ratio": f.pe_ratio,
                    "pb_ratio": f.pb_ratio,
                    "ev_ebitda": f.ev_ebitda,
                    "dividend_yield_pct": f.dividend_yield_pct,
                    "roe_pct": f.roe_pct,
                    "roic_pct": f.roic_pct,
                    "debt_ebitda": f.debt_ebitda,
                }
                _, q_score, _ = _compute_pillars_and_valuation(row_dict, q.price if q.price > 0 else 1.0)
                peers.append(
                    PeerComparisonRow(
                        symbol=sym,
                        ticker=clean,
                        name=q.name or sym,
                        is_target=True,
                        price=round(q.price, 2),
                        currency=q.currency or infer_currency_from_symbol(sym),
                        pe_ratio=f.pe_ratio,
                        pb_ratio=f.pb_ratio,
                        ev_ebitda=f.ev_ebitda,
                        dividend_yield_pct=f.dividend_yield_pct,
                        roe_pct=f.roe_pct,
                        roic_pct=f.roic_pct,
                        net_margin_pct=None,
                        debt_ebitda=f.debt_ebitda,
                        quality_score=q_score,
                    )
                )
                note = (
                    f"O ativo {sym} não possui grupo setorial mapeado offline. "
                    "Conecte o OpenBB v5 (Nasdaq Screener) ou compare manualmente usando o comando COMP."
                )
            else:
                note = (
                    f"Símbolo {sym} não encontrado no universo setorial nem nos provedores ativos. "
                    "Evitamos exibir pares de setores não relacionados para manter a imparcialidade."
                )

    # Filter negative / extreme distortion multiples before computing sector averages & medians
    pe_vals = _filter_metric([p.pe_ratio for p in peers], strictly_positive=True, max_val=200.0)
    pb_vals = _filter_metric([p.pb_ratio for p in peers], strictly_positive=True, max_val=100.0)
    ev_vals = _filter_metric([p.ev_ebitda for p in peers], strictly_positive=True, max_val=100.0)
    dy_vals = _filter_metric([p.dividend_yield_pct for p in peers], min_val=0.0, max_val=50.0)
    roe_vals = _filter_metric([p.roe_pct for p in peers], min_val=-100.0, max_val=250.0)
    debt_vals = _filter_metric([p.debt_ebitda for p in peers], min_val=-20.0, max_val=25.0)

    currencies_present = {p.currency for p in peers}
    mixed_currencies = len(currencies_present) > 1
    if mixed_currencies and not note:
        note = (
            f"Grupo global com moedas distintas ({', '.join(sorted(currencies_present))}): "
            "múltiplos relativos (P/L, P/VP, EV/EBITDA, ROE, DY) são comparáveis diretamente; "
            "preços exibidos na moeda local de cada bolsa."
        )

    out = PeerComparisonOut(
        symbol=sym,
        sector=peer_group_label,
        provider=(
            "nasdaq (screener v5)"
            if used_live_screener
            else (f"{prv} (setor independente)" if peers_available else f"{prv} (sem pares mapeados)")
        ),
        mode=status.mode if used_live_screener else "fallback",
        peers_available=peers_available,
        mixed_currencies=mixed_currencies,
        note=note,
        peers=peers,
        sector_avg_pe=_avg(pe_vals),
        sector_avg_pb=_avg(pb_vals),
        sector_avg_ev_ebitda=_avg(ev_vals),
        sector_avg_dy=_avg(dy_vals),
        sector_avg_roe=_avg(roe_vals),
        sector_avg_debt_ebitda=_avg(debt_vals),
        sector_median_pe=_median(pe_vals),
        sector_median_pb=_median(pb_vals),
        sector_median_ev_ebitda=_median(ev_vals),
        sector_median_dy=_median(dy_vals),
        sector_median_roe=_median(roe_vals),
        sector_median_debt_ebitda=_median(debt_vals),
    )
    _cache_set(cache_key, out)
    return out


# ============================================================
# YCRV / ECST — Sovereign Yield Curve (BR + US) & Macro
# OpenBB v5:
#   - obb.federal_reserve.yield_curve()  (/api/v1/federal_reserve/yield_curve)
#   - obb.federal_reserve.ny.effr()      (/api/v1/federal_reserve/ny/effr)
#   - obb.fred.fixedincome.government.yield_curve() / obb.fred.economy.cpi()
#   - obb.ecb.yield_curve()              (/api/v1/ecb/yield_curve)
#   - obb.nasdaq.economy.calendar()      (/api/v1/nasdaq/economy/calendar)
# ============================================================
def _call_v5(mode: str, obb, url: str, sdk_path: str, params: dict, timeout: float = 10.0) -> list[dict]:
    """Rows of a provider-owned command through the SDK or the REST API; empty on any failure."""
    try:
        if mode == "sdk" and obb is not None:
            fn = _resolve_attr_path(obb, sdk_path)
            return _extract_records_list(fn(**params)) if callable(fn) else []
        if mode == "rest_api":
            return _fetch_rest_results(url, "/api/v1/" + sdk_path.replace(".", "/"), params, timeout)
    except Exception:  # providers raise anything from HTTP errors to validation errors
        pass
    return []


def _macro_feed(mode: str, obb, url: str, sdk_path: str, params: dict) -> list[dict]:
    """Slow official feeds (up to 12 s), kept for 15 minutes once they answer."""
    key = ("macro_feed", mode, url, sdk_path, tuple(sorted(params.items())))
    rows = _cache_get(key, 900.0)
    if rows is None:
        rows = _call_v5(mode, obb, url, sdk_path, params, timeout=25.0)
        if rows:
            _cache_set(key, rows)
    return rows  # type: ignore[return-value]


COUNTRY_CODES = {
    "BRAZIL": "BR", "UNITED STATES": "US", "EURO ZONE": "EU", "EUROZONE": "EU", "EUROPEAN UNION": "EU", "GERMANY": "DE",
    "FRANCE": "FR", "ITALY": "IT", "SPAIN": "ES", "UNITED KINGDOM": "GB", "CHINA": "CN", "JAPAN": "JP", "CANADA": "CA",
    "AUSTRALIA": "AU", "INDIA": "IN", "MEXICO": "MX", "SWITZERLAND": "CH", "SOUTH KOREA": "KR",
}


def _country_code(raw: object) -> str:
    name = str(raw or "").strip().upper()
    return COUNTRY_CODES.get(name) or (name if len(name) == 2 else name.title()[:14]) or "—"


@single_flight
def fetch_yield_curve_and_macro(
    db: Session,
    provider: str = "federal_reserve",
    api_url: str | None = None,
    wait: bool = True,
) -> YieldCurveMacroOut:
    """With ``wait=False`` answers at once with the last values, and ``pending`` tells what is still being read."""
    url = validate_openbb_api_url(api_url)
    prv = resolve_openbb_provider(provider, default="federal_reserve", allowed=OPENBB_V5_MACRO_PROVIDERS)
    status = get_openbb_status(url)
    ind_vals, ind_sources, _ = get_indicators_dict(db)
    cdi = ind_vals["CDI_ANNUAL"]
    ipca = ind_vals["IPCA_ANNUAL"]
    usd_brl = ind_vals["USD_BRL"]

    # Try real US/Euro Yield Curve + NY Fed EFFR + US CPI + Nasdaq Calendar + ECO Macro Nowcast via OpenBB v5
    us_curve_map: dict[str, float] = {}
    eu_curve_map: dict[str, float] = {}
    fed_funds_label: str | None = None
    no_source = "Sem fonte conectada"
    fed_funds_detail = no_source
    us_cpi_label: str | None = None
    us_cpi_detail = no_source
    live_calendar: list[EconomicEventItem] = []
    mode_used = "fallback"

    def _parse_yc_rows(rows: list[dict], target_map: dict[str, float] | None = None) -> None:
        dest = target_map if target_map is not None else us_curve_map
        for r in rows:
            mat = str(r.get("maturity") or "").upper()
            rate = _to_float(r.get("rate"))
            if mat and rate is not None:
                # OpenBB v5 yield_curve returns normalized decimals (0.0442 -> 4.42%); guard < 0.50
                dest[mat] = round(rate * 100.0 if abs(rate) < 0.50 else rate, 2)

    def _parse_effr_rows(rows: list[dict]) -> None:
        nonlocal fed_funds_label, fed_funds_detail
        if not rows:
            return
        latest = rows[-1]
        low = _normalize_pct(latest.get("target_range_lower"), from_decimal=True)
        high = _normalize_pct(latest.get("target_range_upper"), from_decimal=True)
        rate = _normalize_pct(latest.get("rate"), from_decimal=True)
        if low is not None and high is not None:
            fed_funds_label = f"{low:.2f}% – {high:.2f}%"
            fed_funds_detail = "NY Fed EFFR (OpenBB v5 Live)"
        elif rate is not None:
            fed_funds_label = f"{rate:.2f}%"
            fed_funds_detail = "NY Fed EFFR (OpenBB v5 Live)"

    def _parse_cpi_rows(rows: list[dict]) -> None:
        nonlocal us_cpi_label, us_cpi_detail
        if not rows:
            return
        val = _to_float(rows[-1].get("value"))
        if val is not None:
            pct = round(val * 100.0 if abs(val) < 0.50 else val, 2)
            us_cpi_label = f"{pct:.2f}%"
            us_cpi_detail = "FRED CPI YoY (OpenBB v5 Live)"

    def _parse_calendar_rows(rows: list[dict]) -> None:
        for r in rows:
            ev_name = str(r.get("event") or "").strip()
            ev_date = str(r.get("date") or "")[:10]
            if not ev_name or not ev_date:
                continue
            try:
                if date.fromisoformat(ev_date).weekday() >= 5:
                    continue
            except ValueError:
                continue
            imp_raw = str(r.get("importance") or "").lower()
            imp = "alto" if ("high" in imp_raw or "3" in imp_raw) else ("medio" if ("med" in imp_raw or "2" in imp_raw) else "baixo")
            cons = str(r.get("consensus") or r.get("actual") or r.get("previous") or "—")
            live_calendar.append(
                EconomicEventItem(
                    date=ev_date,
                    country=_country_code(r.get("country")),
                    event=ev_name[:120],
                    impact=imp,  # type: ignore[arg-type]
                    consensus=cons[:48],
                )
            )
            if len(live_calendar) >= 6:
                break

    us_curve_path = "fred.fixedincome.government.yield_curve" if prv == "fred" else "federal_reserve.yield_curve"
    today = date.today()
    recent = {"start_date": (today - timedelta(days=14)).isoformat()}
    half_year = {"start_date": (today - timedelta(days=180)).isoformat()}
    calendar_window = {"start_date": today.isoformat(), "end_date": (today + timedelta(days=14)).isoformat()}
    feeds: dict[str, tuple[str, dict]] = {
        "us_curve": (us_curve_path, {}),
        "eu_curve": ("ecb.yield_curve", {}),
        "effr": ("federal_reserve.ny.effr", recent),
        "calendar": ("nasdaq.economy.calendar", calendar_window),
        "gdpnow": ("federal_reserve.atlanta.gdpnow", half_year),
        "inflation": ("federal_reserve.cleveland.inflation_nowcast", half_year),
        "sofr": ("federal_reserve.ny.sofr", recent),
        "gscpi": ("federal_reserve.ny.supply_chain_pressure", half_year),
        "cmdi": ("federal_reserve.ny.corporate_bond_distress", half_year),
        "oecd_cli": ("oecd.composite_leading_indicator", {"country": "g20", **half_year}),
    }
    if prv == "fred":
        feeds["cpi"] = ("fred.economy.cpi", {"country": "united_states", "transform": "yoy"})

    tenors = [
        ("3M", 0.25),
        ("6M", 0.50),
        ("1A", 1.00),
        ("2A", 2.00),
        ("3A", 3.00),
        ("5A", 5.00),
        ("10A", 10.0),
    ]
    cdi_live = ind_sources.get("CDI_ANNUAL") == "bcb"
    connected = status.mode in ("sdk", "rest_api")
    obb = _load_obb_sdk()[0] if status.mode == "sdk" else None
    restore_tesouro_curve(db)

    def read_curve():
        return fetch_tesouro_direto_yield_curve(cdi_annual=cdi if cdi_live else None, tenors=tenors)

    def read_feed(key: str) -> list[dict]:
        path, params = feeds[key]
        return _macro_feed(status.mode, obb, url, path, params)

    raw: dict[str, list[dict]] = {key: [] for key in feeds}
    pending: list[str] = []
    if wait:
        with ThreadPoolExecutor(max_workers=6) as pool:
            br_future = pool.submit(read_curve)
            focus_future = pool.submit(fetch_bcb_focus_expectations)
            futures = {key: pool.submit(read_feed, key) for key in (feeds if connected else ())}
            raw.update({key: future.result() for key, future in futures.items()})
            curve_read = br_future.result()
            focus_read = focus_future.result()
    else:
        def only(origin: str, read):
            result = read()
            return result if result[1] == origin else None  # anything else is a failure or an old value

        sources = {("tesouro",): (lambda: only("live", read_curve), 1800.0), ("focus",): (lambda: only("live", fetch_bcb_focus_expectations), 21600.0)}
        for key in feeds if connected else ():
            sources[(status.mode, url, *map(str, feeds[key]), key)] = (lambda key=key: read_feed(key) or None, 900.0)
        values, unread = SLOW_SOURCES.collect(sources, grace=0.0 if cached_tesouro_curve() else 0.8)
        pending = [key[-1] for key in unread]
        raw.update({key[-1]: rows for key, rows in values.items() if key[-1] in feeds})
        curve_read = cached_tesouro_curve() or (
            {label: {"nominal": None, "real": None, "breakeven": None} for label, _ in tenors},
            "unavailable",
            "Lendo a curva no site do Tesouro, que pode demorar até 1 minuto." if "tesouro" in pending
            else "Curva do Tesouro Direto indisponível no momento.",
        )
        focus_read = values.get(("focus",)) or ([], "unavailable")
    br_curve_map, br_curve_origin, br_curve_note = curve_read
    focus_expectations, focus_origin = focus_read
    save_tesouro_curve(db)

    _parse_yc_rows(raw["us_curve"])
    _parse_yc_rows(raw["eu_curve"], eu_curve_map)
    _parse_effr_rows(raw["effr"])
    _parse_calendar_rows(raw["calendar"])
    _parse_cpi_rows(raw.get("cpi", []))
    if any(raw.values()):
        mode_used = status.mode

    curve_keys = {
        "3M": "MONTH_3", "6M": "MONTH_6", "1A": "YEAR_1", "2A": "YEAR_2", "3A": "YEAR_3", "5A": "YEAR_5", "10A": "YEAR_10",
    }
    curve = [
        YieldCurvePoint(
            maturity=m,
            years=y,
            br_rate_pct=br_curve_map[m]["nominal"],
            us_rate_pct=us_curve_map.get(curve_keys[m]),
            eu_rate_pct=eu_curve_map.get(curve_keys[m]),
            br_real_rate_pct=br_curve_map[m]["real"],
            br_breakeven_pct=br_curve_map[m]["breakeven"],
        )
        for m, y in tenors
    ]

    # ECO Macro Nowcast cards
    def _latest_val(feed: str, *keys: str) -> float | None:
        for row in reversed(raw[feed]):
            for k in keys:
                v = _to_float(row.get(k))
                if v is not None:
                    return v
        return None

    def _card(
        key: str, label: str, region: str, unit: str, source: str, detail: str,
        value: float | None, fmt: str, is_alert: bool, is_positive: bool,
    ) -> MacroNowcastCardOut:
        live = value is not None
        return MacroNowcastCardOut(
            key=key,
            label=label,
            region=region,  # type: ignore[arg-type]
            value=fmt.format(value) if live else "—",
            unit=unit if live else None,
            signal="neutro" if not live else "alerta" if is_alert else "positivo" if is_positive else "neutro",
            source=source,
            origin="live" if live else "unavailable",
            detail=detail if live else (
                "A fonte não respondeu agora." if connected else "Conecte o OpenBB v5 para ver este indicador."
            ),
        )

    gdp = _latest_val("gdpnow", "gdp_now", "gdpnow", "gdp", "value", "estimate")
    cpi_month = _latest_val("inflation", "CPI Inflation")  # already in % of the month, not a decimal
    sofr = _latest_val("sofr", "rate")
    sofr = sofr * 100.0 if sofr is not None else None
    gscpi = _latest_val("gscpi", "gscpi", "value")
    cmdi = _latest_val("cmdi", "market", "value")
    cli = _latest_val("oecd_cli", "value")
    nowcast_cards = [
        _card("gdpnow", "Atlanta Fed GDPNow (PIB EUA)", "US", "QoQ SAAR", "Federal Reserve Atlanta",
              "Estimativa em tempo real do PIB trimestral dos EUA",
              gdp, "{:+.2f}%", (gdp or 0) < 0, (gdp or 0) >= 1.5),
        _card("inflation_nowcast", "Cleveland Fed Inflation Nowcast", "US", "CPI no mês", "Federal Reserve Cleveland",
              "Projeção da variação mensal do CPI antes da divulgação oficial",
              cpi_month, "{:+.2f}%", (cpi_month or 0) >= 0.3, False),
        _card("sofr", "NY Fed SOFR Overnight", "US", "% a.a.", "Federal Reserve NY",
              "Taxa de financiamento garantido por Treasuries (substituta da LIBOR)",
              sofr, "{:.2f}%", False, False),
        _card("gscpi", "Supply Chain Pressure (GSCPI)", "GLOBAL", "Desvios-padrão", "Federal Reserve NY",
              "Pressão logística global (0 = média histórica; > +1σ = gargalo inflacionário)",
              gscpi, "{:+.2f} σ", (gscpi or 0) > 1.0, True),
        _card("cmdi", "Corporate Bond Distress (CMDI)", "US", "Índice 0–1", "Federal Reserve NY",
              "Estresse no mercado de crédito corporativo dos EUA (< 0,30 = crédito saudável)",
              cmdi, "{:.2f}", (cmdi or 0) >= 0.45, True),
        _card("oecd_cli", "OECD Composite Leading Indicator", "GLOBAL", "Base 100", "OECD (G20)",
              "Ciclo antecedente global (> 100 indica expansão econômica)",
              cli, "{:.1f}", (cli or 100) < 100.0, True),
    ]

    by_tenor = {c.maturity: c for c in curve}

    def _spread_bps(attr: str) -> int | None:
        short, long = getattr(by_tenor["2A"], attr), getattr(by_tenor["10A"], attr)
        return int(round((long - short) * 100)) if short is not None and long is not None else None

    br_spread = _spread_bps("br_rate_pct")
    us_spread = _spread_bps("us_rate_pct")
    us_10y = by_tenor["10A"].us_rate_pct
    br_real = round((((1.0 + cdi / 100.0) / (1.0 + ipca / 100.0)) - 1.0) * 100.0, 2)

    ipca_live = ind_sources.get("IPCA_ANNUAL") == "bcb"
    fx_live = ind_sources.get("USD_BRL") in ("yahoo", "bcb")

    macro_stats = [
        MacroStatItem(country="BR", label="Taxa Selic / CDI", value=f"{cdi:.2f}% a.a.", detail="BCB SGS (Real)" if cdi_live else "Referência local"),
        MacroStatItem(country="BR", label="IPCA Acum. 12m", value=f"{ipca:.2f}%", detail="BCB SGS (Real)" if ipca_live else "Referência local"),
        MacroStatItem(country="BR", label="Juro Real Ex-Post", value=f"{br_real:.2f}% a.a.", detail="Equação de Fisher (CDI/IPCA)"),
        MacroStatItem(country="BR", label="Câmbio USD/BRL", value=f"R$ {usd_brl:.2f}", detail="PTAX / Spot (Real)" if fx_live else "Referência local"),
        MacroStatItem(country="US", label="Fed Funds Rate", value=fed_funds_label or "—", detail=fed_funds_detail),
        MacroStatItem(country="US", label="US Treasury 10Y", value=f"{us_10y:.2f}%" if us_10y is not None else "—", detail="OpenBB v5 Live" if us_10y is not None else no_source),
        MacroStatItem(country="US", label="Spread US 10Y−2Y", value=f"{us_spread:+d} bps" if us_spread is not None else "—", detail="Termômetro de recessão" if us_spread is not None else no_source),
        MacroStatItem(country="US", label="US CPI (12m)", value=us_cpi_label or "—", detail=us_cpi_detail),
    ]

    return YieldCurveMacroOut(
        pending=pending,
        provider=prv if mode_used != "fallback" else "Tesouro Direto + BCB",
        mode=mode_used,  # type: ignore[arg-type]
        br_curve_origin=br_curve_origin,  # type: ignore[arg-type]
        us_curve_origin="live" if us_curve_map else "unavailable",
        eu_curve_origin="live" if eu_curve_map else "unavailable",
        macro_origin="live" if (cdi_live or ipca_live or fed_funds_label is not None) else "reference",
        calendar_origin="live" if live_calendar else "unavailable",
        focus_origin=focus_origin,  # type: ignore[arg-type]
        br_curve_note=br_curve_note,
        br_spread_10y_2y_bps=br_spread,
        us_spread_10y_2y_bps=us_spread,
        us_inverted=us_spread is not None and us_spread < 0,
        br_real_rate_pct=br_real,
        curve=curve,
        macro_stats=macro_stats,
        calendar=live_calendar,
        focus_expectations=focus_expectations,
        nowcast_indicators=nowcast_cards,
    )


# ============================================================
# MOST / HEAT — Market Movers & Sector Heatmap
# OpenBB v5:
#   - obb.nasdaq.markets.movers(provider="nasdaq", category="most_advanced"|"most_declined"|"most_active_share_volume")
#   - obb.tmx.markets.movers(provider="tmx", category="gainers"|"losers")
# Without OpenBB: Yahoo quotes of the catalog universe.
# ============================================================
def _fetch_yahoo_radar() -> list[MarketMoverItem]:
    entries = {row["symbol"]: row for row in MARKET_UNIVERSE}
    symbols = list(entries)
    batches = [symbols[i : i + YAHOO_BATCH] for i in range(0, len(symbols), YAHOO_BATCH)]

    def _batch(batch: list[str]) -> list[dict]:
        try:
            with http_session(HEADERS, timeout=8.0, follow_redirects=True) as client:
                resp = client.get(
                    "https://query1.finance.yahoo.com/v7/finance/spark",
                    params={"symbols": ",".join(batch), "range": "5d", "interval": "1d"},
                )
                resp.raise_for_status()
                return resp.json()["spark"]["result"] or []
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            return []

    items: list[MarketMoverItem] = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        for results in pool.map(_batch, batches):
            for result in results:
                row = entries.get(result.get("symbol"))
                responses = result.get("response") or []
                price, change = yahoo_price_and_change(responses[0]) if responses else (None, None)
                if row is None or price is None or change is None:
                    continue
                items.append(
                    MarketMoverItem(
                        symbol=row["symbol"],
                        ticker=row["ticker"],
                        name=row["name"],
                        market=row["market"],
                        sector=row["peer_group"],
                        price=round(price, 2),
                        currency=row["currency"],
                        change_pct=change,
                        volume_label="—",
                    )
                )
    return items


@single_flight
def fetch_market_movers(
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
) -> MarketMoversOut:
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    movers_prv = "tmx" if prv == "tmx" else "nasdaq"
    url = validate_openbb_api_url(api_url)
    cache_key = ("movers", movers_prv, url)
    cached = _cache_get(cache_key, 90.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = get_openbb_status(url)

    def _map_discovery_rows(rows: list[dict]) -> list[MarketMoverItem]:
        mapped: list[MarketMoverItem] = []
        for r in rows[:8]:
            sym = str(r.get("symbol") or "").upper()
            px = _to_float(r.get("price") or r.get("last_price"))
            chg = _to_float(r.get("change_percent") or r.get("percent_change"))
            if not sym or px is None or chg is None:
                continue
            # OpenBB v5 markets.movers returns normalized decimal change_percent
            chg_pct = round(chg * 100.0, 2)
            vol = _to_float(r.get("volume") or r.get("trade_volume")) or 0.0
            cur = "CAD" if movers_prv == "tmx" else infer_currency_from_symbol(sym)
            m_entry = find_market_entry(sym)
            market = (
                m_entry["market"]
                if m_entry
                else ("B3" if sym.endswith(".SA") else ("CRIPTO" if sym.endswith("-USD") else "EUA"))
            )
            mapped.append(
                MarketMoverItem(
                    symbol=sym,
                    ticker=sym.replace(".SA", "").replace("-USD", ""),
                    name=str(r.get("name") or (m_entry["name"] if m_entry else sym)),
                    market=market,  # type: ignore[arg-type]
                    sector=str(r.get("sector") or (m_entry["peer_group"] if m_entry else "Mercado")),
                    price=round(px, 2),
                    currency=cur,
                    change_pct=chg_pct,
                    volume_label=f"{vol / 1e6:.1f}M" if vol >= 1e6 else f"{int(vol)}",
                )
            )
        return mapped

    # 1. Provider-owned markets.movers; this router requires `provider` even inside its own namespace
    categories = ("gainers", "losers") if movers_prv == "tmx" else ("most_advanced", "most_declined", "most_active_share_volume")
    obb = _load_obb_sdk()[0] if status.mode == "sdk" else None

    def _category(category: str) -> list[MarketMoverItem]:
        params = {"provider": movers_prv, "category": category, "limit": 8}
        return _map_discovery_rows(_call_v5(status.mode, obb, url, f"{movers_prv}.markets.movers", params))

    lists: list[list[MarketMoverItem]] = [[], [], []]
    if status.mode in ("sdk", "rest_api"):
        with ThreadPoolExecutor(max_workers=3) as pool:
            for idx, rows in enumerate(pool.map(_category, categories)):
                lists[idx] = rows
    # TMX may answer both categories with the same mixed list, so the sign decides
    ranked = list({m.symbol: m for m in lists[0] + lists[1]}.values())
    live_gainers = sorted((m for m in ranked if m.change_pct > 0), key=lambda m: m.change_pct, reverse=True)
    live_losers = sorted((m for m in ranked if m.change_pct < 0), key=lambda m: m.change_pct)
    live_active = lists[2]

    if ranked:
        seen: set[str] = set()
        heatmap: list[MarketMoverItem] = []
        for item in live_gainers + live_losers + live_active:
            if item.symbol not in seen:
                seen.add(item.symbol)
                heatmap.append(item)
        out = MarketMoversOut(
            provider=movers_prv,
            mode=status.mode,
            data_origin="live",
            gainers=live_gainers[:6],
            losers=live_losers[:6],
            most_active=(live_active or heatmap)[:8],
            heatmap=heatmap,
        )
        _cache_set(cache_key, out)
        return out

    # 2. Real quotes of the catalog universe from Yahoo. It has no volume, so there is no "most active" list
    items = _fetch_yahoo_radar()
    out = MarketMoversOut(
        provider="yahoo" if items else f"{prv} (unavailable)",
        mode="fallback",
        data_origin="live" if items else "unavailable",
        gainers=sorted((i for i in items if i.change_pct > 0), key=lambda x: x.change_pct, reverse=True)[:6],
        losers=sorted((i for i in items if i.change_pct < 0), key=lambda x: x.change_pct)[:6],
        most_active=[],
        heatmap=items,
    )
    if items:
        _cache_set(cache_key, out)
    return out


# ============================================================
# ERN — Earnings Surprises & Analyst Target Revisions (F9)
# OpenBB v5:
#   - obb.nasdaq.equity.fundamental.historical_eps
#   - obb.nasdaq.equity.estimates.price_target
# ============================================================
def _not_covered(sym: str, about_funds: str) -> str:
    if infer_market_asset_class(sym) == "fiis":
        return about_funds
    return f"O app lê os balanços de {len(B3_CVM_COMPANY_MAP)} ações na CVM, e {_clean_b3_ticker(sym)} não está entre elas."


def _official_earnings(db: Session, sym: str) -> EarningsAnalysisOut:
    """B3: no free source publishes estimates, but the companies file every quarter at CVM."""
    ticker = _clean_b3_ticker(sym)
    quarters = list_quarters(db, sym)
    covered = ticker in B3_CVM_COMPANY_MAP
    if quarters:
        note = None
    elif covered:
        note = "Os balanços trimestrais ainda não foram baixados da CVM."
    else:
        note = _not_covered(sym, "Fundos imobiliários não publicam lucro trimestral como as empresas. Veja os rendimentos em DES.")
    return EarningsAnalysisOut(
        symbol=sym, currency="BRL", provider="cvm", mode="fallback", data_origin="live" if quarters else "unavailable",
        official_quarters=quarters, needs_cvm_sync=covered and not quarters, note=note,
    )


@single_flight
def fetch_earnings_analysis(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
    db: Session | None = None,
) -> EarningsAnalysisOut:
    sym = resolve_ticker_alias(symbol)
    if db is not None and sym.endswith(".SA"):
        return _official_earnings(db, sym)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("earnings", sym, prv, url)
    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    cat = _find_catalog_entry(sym)
    currency = cat["currency"] if cat else infer_currency_from_symbol(sym)

    eps_rows: list[dict] = []
    pt_rows: list[dict] = []

    if status.mode == "sdk":
        obb, _ = _load_obb_sdk()
        if obb is not None:
            fn_eps = _resolve_attr_path(obb, "nasdaq.equity.fundamental.historical_eps")
            fn_pt = _resolve_attr_path(obb, "nasdaq.equity.estimates.price_target")
            if callable(fn_eps):
                try:
                    eps_rows = _extract_records_list(fn_eps(symbol=sym))
                except Exception:
                    pass
            if callable(fn_pt):
                try:
                    pt_rows = _extract_records_list(fn_pt(symbol=sym, limit=8))
                except Exception:
                    pass
    elif status.mode == "rest_api":
        eps_rows, pt_rows = fetch_rest_batch(_fetch_rest_results, url, [
            ("/api/v1/nasdaq/equity/fundamental/historical_eps", {"symbol": sym}),
            ("/api/v1/nasdaq/equity/estimates/price_target", {"symbol": sym, "limit": 8}),
        ])

    quarters: list[EarningsQuarterRow] = []
    revisions: list[AnalystRevisionRow] = []

    if eps_rows or pt_rows:
        for r in eps_rows[:8]:
            period = str(r.get("fiscal_period_ending") or r.get("date") or "")[:10]
            rep_d = str(r.get("date") or "")[:10] or None
            est = _to_float(r.get("eps_estimated"))
            act = _to_float(r.get("eps_actual"))
            surp = _to_float(r.get("surprise_percent"))
            if surp is not None and abs(surp) <= 1.5 and est and act is not None:
                # Check if surprise_percent arrived as decimal vs percent
                expected_pct = ((act - est) / abs(est)) * 100.0 if abs(est) > 1e-6 else None
                if expected_pct is not None and abs(surp * 100.0 - expected_pct) < abs(surp - expected_pct):
                    surp = surp * 100.0
            elif surp is None and est and act is not None and abs(est) > 1e-6:
                surp = ((act - est) / abs(est)) * 100.0
            beat = (act >= est) if (act is not None and est is not None) else None
            if period:
                quarters.append(
                    EarningsQuarterRow(
                        period_ending=period,
                        report_date=rep_d,
                        eps_estimated=round(est, 2) if est is not None else None,
                        eps_actual=round(act, 2) if act is not None else None,
                        surprise_pct=round(surp, 2) if surp is not None else None,
                        beat=beat,
                    )
                )
        quarters.sort(key=lambda q: q.period_ending)

        for r in pt_rows[:8]:
            firm = str(r.get("analyst_firm") or r.get("analyst_name") or "").strip()
            if not firm:
                continue
            revisions.append(
                AnalystRevisionRow(
                    published_date=str(r.get("published_date") or "")[:10] or None,
                    analyst_firm=firm,
                    action=str(r.get("action") or "") or None,
                    rating_current=str(r.get("rating_current") or "") or None,
                    price_target=_to_float(r.get("price_target") or r.get("adj_price_target")),
                    price_target_previous=_to_float(r.get("price_target_previous") or r.get("previous_adj_price_target")),
                )
            )

        beats = [q.beat for q in quarters if q.beat is not None]
        surps = [q.surprise_pct for q in quarters if q.surprise_pct is not None]
        beat_rate = round((sum(1 for b in beats if b) / len(beats)) * 100.0, 1) if beats else None
        avg_surp = round(sum(surps) / len(surps), 2) if surps else None

        out = EarningsAnalysisOut(
            symbol=sym,
            currency=currency,
            provider="nasdaq",
            mode=status.mode,
            data_origin="live",
            beat_rate_pct=beat_rate,
            avg_surprise_pct=avg_surp,
            next_earnings_date=None,
            quarters=quarters,
            revisions=revisions,
        )
        _cache_set(cache_key, out)
        return out

    out = EarningsAnalysisOut(
        symbol=sym,
        currency=currency,
        provider=f"{prv} (unavailable)",
        mode="fallback",
        data_origin="unavailable",
        note=(
            f"Histórico de surpresas de LPA indisponível para {sym}. "
            "Conecte o OpenBB v5 (`openbb-api --port 6900`) para consultar resultados reais via Nasdaq."
        ),
    )
    _cache_set(cache_key, out)
    return out


# ============================================================
# OWN — Institutional Holders, Insiders, Short Interest & Segments (F10)
# OpenBB v5:
#   - obb.nasdaq.equity.ownership.institutional
#   - obb.nasdaq.equity.ownership.insider_trading / obb.sec.insider_trading
#   - obb.nasdaq.equity.ownership.short_interest / obb.finra.equity.shorts.short_interest
#   - obb.sec.segment_revenue
# ============================================================
@single_flight
def fetch_ownership_analysis(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
) -> OwnershipAnalysisOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("ownership", sym, prv, url)
    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    cat = _find_catalog_entry(sym)
    currency = cat["currency"] if cat else infer_currency_from_symbol(sym)

    inst_raw: list[dict] = []
    ins_raw: list[dict] = []
    short_raw: list[dict] = []
    seg_raw: list[dict] = []

    if status.mode == "sdk":
        obb, _ = _load_obb_sdk()
        if obb is not None:
            for attr, params, target in [
                ("nasdaq.equity.ownership.institutional", {"symbol": sym, "limit": 10}, "inst"),
                ("nasdaq.equity.ownership.insider_trading", {"symbol": sym, "limit": 10}, "ins"),
                ("nasdaq.equity.ownership.short_interest", {"symbol": sym}, "short"),
                ("sec.segment_revenue", {"symbol": sym}, "seg"),
            ]:
                fn = _resolve_attr_path(obb, attr)
                if callable(fn):
                    try:
                        recs = _extract_records_list(fn(**params))
                        if target == "inst":
                            inst_raw = recs
                        elif target == "ins":
                            ins_raw = recs
                        elif target == "short":
                            short_raw = recs
                        elif target == "seg":
                            seg_raw = recs
                    except Exception:
                        pass
            if not ins_raw:
                fn_sec_ins = _resolve_attr_path(obb, "sec.insider_trading")
                if callable(fn_sec_ins):
                    try:
                        ins_raw = _extract_records_list(fn_sec_ins(symbol=sym, limit=10))
                    except Exception:
                        pass
            if not short_raw:
                fn_finra = _resolve_attr_path(obb, "finra.equity.shorts.short_interest")
                if callable(fn_finra):
                    try:
                        short_raw = _extract_records_list(fn_finra(symbol=sym))
                    except Exception:
                        pass
    elif status.mode == "rest_api":
        inst_raw, ins_raw, short_raw, seg_raw = fetch_rest_batch(_fetch_rest_results, url, [
            ("/api/v1/nasdaq/equity/ownership/institutional", {"symbol": sym, "limit": 10}),
            ("/api/v1/nasdaq/equity/ownership/insider_trading", {"symbol": sym, "limit": 10}),
            ("/api/v1/nasdaq/equity/ownership/short_interest", {"symbol": sym}),
            ("/api/v1/sec/segment_revenue", {"symbol": sym}),
        ])
        sec_insiders = ("/api/v1/sec/insider_trading", {"symbol": sym, "limit": 10})
        finra_short = ("/api/v1/finra/equity/shorts/short_interest", {"symbol": sym})
        missing = [r for r, rows in ((sec_insiders, ins_raw), (finra_short, short_raw)) if not rows]
        for route, rows in zip(missing, fetch_rest_batch(_fetch_rest_results, url, missing) if missing else []):
            if route is sec_insiders:
                ins_raw = rows
            else:
                short_raw = rows

    holders: list[InstitutionalHolderRow] = []
    for r in inst_raw[:10]:
        name = str(r.get("owner_name") or "").strip()
        if not name:
            continue
        chg_pct = _to_float(r.get("shares_change_percent"))
        if chg_pct is not None and abs(chg_pct) <= 2.0:
            chg_pct = round(chg_pct * 100.0, 2)
        holders.append(
            InstitutionalHolderRow(
                owner_name=name,
                shares_held=_to_float(r.get("shares_held")),
                shares_change_pct=round(chg_pct, 2) if chg_pct is not None else None,
                market_value=_to_float(r.get("market_value")),
                date=str(r.get("date") or "")[:10] or None,
            )
        )

    insiders: list[InsiderTradeRow] = []
    buy_vol = 0.0
    sell_vol = 0.0
    for r in ins_raw[:10]:
        name = str(r.get("owner_name") or "").strip()
        if not name:
            continue
        a_or_d = str(r.get("acquisition_or_disposition") or r.get("transaction_type") or "").upper()
        if a_or_d.startswith("A") or "BUY" in a_or_d or "PURCH" in a_or_d:
            side = "compra"
        elif a_or_d.startswith("D") or "SELL" in a_or_d or "SALE" in a_or_d:
            side = "venda"
        else:
            side = "outro"
        sh = _to_float(r.get("securities_transacted"))
        px = _to_float(r.get("transaction_price"))
        val = round(abs(sh) * px, 2) if (sh is not None and px is not None and px > 0) else None
        if side == "compra":
            buy_vol += val or abs(sh or 0.0)
        elif side == "venda":
            sell_vol += val or abs(sh or 0.0)
        insiders.append(
            InsiderTradeRow(
                transaction_date=str(r.get("transaction_date") or r.get("filing_date") or "")[:10] or None,
                owner_name=name,
                owner_title=str(r.get("owner_title") or "") or None,
                side=side,  # type: ignore[arg-type]
                shares=abs(sh) if sh is not None else None,
                price=round(px, 2) if px is not None else None,
                value=val,
            )
        )

    short_interest: list[ShortInterestPoint] = []
    for r in short_raw[:12]:
        d = str(r.get("settlement_date") or "")[:10]
        pos = _to_float(r.get("current_short_position"))
        if not d or pos is None:
            continue
        chg = _to_float(r.get("change_pct"))
        if chg is not None and abs(chg) <= 2.0:
            chg = round(chg * 100.0, 2)
        short_interest.append(
            ShortInterestPoint(
                settlement_date=d,
                short_position=pos,
                change_pct=round(chg, 2) if chg is not None else None,
                days_to_cover=_to_float(r.get("days_to_cover")),
                avg_daily_volume=_to_float(r.get("avg_daily_volume")),
            )
        )
    short_interest.sort(key=lambda s: s.settlement_date)

    segments: list[SegmentExcerptRow] = []
    for r in seg_raw[:6]:
        name = str(r.get("name") or "Segmento SEC 10-K").strip()
        txt = str(r.get("text") or "").strip()
        if txt:
            segments.append(SegmentExcerptRow(name=name[:100], text=txt[:700]))

    if buy_vol > sell_vol * 1.15 and buy_vol > 0:
        sentiment = "comprador"
    elif sell_vol > buy_vol * 1.15 and sell_vol > 0:
        sentiment = "vendedor"
    else:
        sentiment = "neutro"

    has_live = bool(holders or insiders or short_interest or segments)
    out = OwnershipAnalysisOut(
        symbol=sym,
        currency=currency,
        provider="nasdaq + sec + finra" if has_live else f"{prv} (unavailable)",
        mode=status.mode if has_live else "fallback",
        data_origin="live" if has_live else "unavailable",
        holders=holders,
        insiders=insiders,
        short_interest=short_interest,
        segments=segments,
        insider_net_sentiment=sentiment,  # type: ignore[arg-type]
        note=(
            None
            if has_live
            else (
                "Dados institucionais (13F), compras/vendas de insiders, Short Interest (FINRA) e Receita por Segmento (SEC 10-K) "
                "exigem conexão ativa com o OpenBB v5 (`openbb-api --port 6900`) e cobertura de emissores listados nos EUA/SEC (ex.: AAPL, MSFT, NVDA, BA). "
                "Não fabricamos dados societários ou de insiders offline."
            )
        ),
    )
    _cache_set(cache_key, out)
    return out


# ============================================================
# OMON — Options Monitor, IV30/HV30, Put/Call Ratio, Max Pain & Vol Smile
# OpenBB v5 (keyless Cboe):
#   - obb.cboe.equity.quote(symbol=...)        (/api/v1/cboe/equity/quote -> iv30, hv30)
#   - obb.cboe.options.chains(symbol=...)      (/api/v1/cboe/options/chains)
# ============================================================
def _compute_max_pain(contracts: list[dict]) -> float | None:
    strikes = sorted({float(c["strike"]) for c in contracts if _to_float(c.get("strike")) is not None})
    if not strikes:
        return None
    best_strike = None
    best_pain = float("inf")
    for s_test in strikes:
        pain = 0.0
        for c in contracts:
            k = _to_float(c.get("strike"))
            oi = _to_float(c.get("open_interest")) or 0.0
            opt_type = str(c.get("option_type") or "").lower()
            if k is None or oi <= 0:
                continue
            if opt_type.startswith("c") and s_test > k:
                pain += (s_test - k) * oi
            elif opt_type.startswith("p") and s_test < k:
                pain += (k - s_test) * oi
        if pain < best_pain:
            best_pain = pain
            best_strike = s_test
    return round(best_strike, 2) if best_strike is not None else None


@single_flight
def fetch_options_monitor(
    symbol: str,
    expiration: str | None = None,
    provider: str = "cboe",
    api_url: str | None = None,
) -> OptionsMonitorOut:
    sym = resolve_ticker_alias(symbol)
    url = validate_openbb_api_url(api_url)
    cache_key = ("options", sym, expiration or "", url)
    cached = _cache_get(cache_key, 120.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    cat = _find_catalog_entry(sym)
    currency = cat["currency"] if cat else infer_currency_from_symbol(sym)
    status = status_for_symbol(get_openbb_status(url), sym)
    q = fetch_openbb_quote(sym, provider=provider, api_url=url)
    spot = q.price

    # Cboe covers US-listed equity/ETF options only
    is_us = not sym.endswith(".SA") and not sym.endswith("-USD") and "." not in sym
    cboe_quote: dict = {}
    chain_raw: list[dict] = []

    if is_us and status.mode in ("sdk", "rest_api"):
        c_sym = _format_symbol_for_v5(sym, "cboe")
        if status.mode == "sdk":
            obb, _ = _load_obb_sdk()
            if obb is not None:
                fn_q = _resolve_attr_path(obb, "cboe.equity.quote")
                if callable(fn_q):
                    try:
                        cboe_quote = _extract_first_record(fn_q(symbol=c_sym)) or {}
                    except Exception:
                        cboe_quote = {}
                fn_c = _resolve_attr_path(obb, "cboe.options.chains")
                if callable(fn_c):
                    try:
                        chain_raw = _extract_records_list(fn_c(symbol=c_sym))
                    except Exception:
                        chain_raw = []
        else:
            rows_q, chain_raw = fetch_rest_batch(_fetch_rest_results, url, [
                ("/api/v1/cboe/equity/quote", {"symbol": c_sym}),
                ("/api/v1/cboe/options/chains", {"symbol": c_sym}),
            ])
            cboe_quote = rows_q[0] if rows_q else {}

    iv30 = _normalize_pct(cboe_quote.get("iv30"), from_decimal=True)
    hv30 = _normalize_pct(cboe_quote.get("hv30"), from_decimal=True)
    if spot is None:
        spot = _to_float(cboe_quote.get("last_price") or cboe_quote.get("close"))

    if not chain_raw:
        out = OptionsMonitorOut(
            symbol=sym,
            currency=currency,
            underlying_price=spot,
            provider="cboe (v5)" if is_us else "cboe (US only)",
            mode=status.mode if (iv30 is not None or hv30 is not None) else "fallback",
            data_origin="live" if (iv30 is not None or hv30 is not None) else "unavailable",
            iv30_pct=iv30,
            hv30_pct=hv30,
            iv_hv_spread_pct=round(iv30 - hv30, 2) if (iv30 is not None and hv30 is not None) else None,
            note=(
                "Cadeia de opções Cboe disponível apenas para ações e ETFs listados nos EUA (ex.: AAPL, MSFT, NVDA, SPY, VOO) "
                "com o servidor OpenBB v5 ativo (`openbb-api --port 6900`). Não fabricamos cadeias ou gregas sintéticas."
            ),
        )
        _cache_set(cache_key, out)
        return out

    expirations = sorted({str(r.get("expiration") or "")[:10] for r in chain_raw if r.get("expiration")})
    sel_exp = expiration if (expiration and expiration in expirations) else (expirations[0] if expirations else None)
    exp_contracts = [r for r in chain_raw if str(r.get("expiration") or "")[:10] == sel_exp]

    call_vol = 0
    put_vol = 0
    call_oi = 0
    put_oi = 0
    by_strike: dict[float, dict[str, dict]] = {}

    for c in exp_contracts:
        k = _to_float(c.get("strike"))
        if k is None:
            continue
        opt_t = str(c.get("option_type") or "").lower()
        side = "call" if opt_t.startswith("c") else ("put" if opt_t.startswith("p") else "")
        if not side:
            continue
        vol = int(_to_float(c.get("volume")) or 0)
        oi = int(_to_float(c.get("open_interest")) or 0)
        if side == "call":
            call_vol += vol
            call_oi += oi
        else:
            put_vol += vol
            put_oi += oi
        by_strike.setdefault(round(k, 2), {})[side] = c

    # Select up to 17 strikes centered around underlying spot price
    all_strikes = sorted(by_strike.keys())
    if spot is not None and len(all_strikes) > 17:
        closest_idx = min(range(len(all_strikes)), key=lambda i: abs(all_strikes[i] - spot))
        lo = max(0, closest_idx - 8)
        hi = min(len(all_strikes), lo + 17)
        lo = max(0, hi - 17)
        display_strikes = all_strikes[lo:hi]
    else:
        display_strikes = all_strikes[:17]

    chain_rows: list[OptionStrikeRowOut] = []
    smile_points: list[OptionSmilePointOut] = []
    for k in display_strikes:
        c_rec = by_strike[k].get("call", {})
        p_rec = by_strike[k].get("put", {})
        c_iv = _normalize_pct(c_rec.get("implied_volatility"), from_decimal=True)
        p_iv = _normalize_pct(p_rec.get("implied_volatility"), from_decimal=True)
        chain_rows.append(
            OptionStrikeRowOut(
                strike=k,
                call_bid=_to_float(c_rec.get("bid")),
                call_ask=_to_float(c_rec.get("ask")),
                call_iv_pct=c_iv,
                call_volume=int(_to_float(c_rec.get("volume")) or 0) if c_rec else None,
                call_oi=int(_to_float(c_rec.get("open_interest")) or 0) if c_rec else None,
                call_delta=_to_float(c_rec.get("delta")),
                put_bid=_to_float(p_rec.get("bid")),
                put_ask=_to_float(p_rec.get("ask")),
                put_iv_pct=p_iv,
                put_volume=int(_to_float(p_rec.get("volume")) or 0) if p_rec else None,
                put_oi=int(_to_float(p_rec.get("open_interest")) or 0) if p_rec else None,
                put_delta=_to_float(p_rec.get("delta")),
            )
        )
        if c_iv is not None or p_iv is not None:
            smile_points.append(OptionSmilePointOut(strike=k, call_iv_pct=c_iv, put_iv_pct=p_iv))

    out = OptionsMonitorOut(
        symbol=sym,
        currency=currency,
        underlying_price=round(spot, 2) if spot is not None else None,
        provider="cboe (v5)",
        mode=status.mode,
        data_origin="live",
        iv30_pct=iv30,
        hv30_pct=hv30,
        iv_hv_spread_pct=round(iv30 - hv30, 2) if (iv30 is not None and hv30 is not None) else None,
        put_call_volume_ratio=round(put_vol / call_vol, 2) if call_vol > 0 else None,
        put_call_oi_ratio=round(put_oi / call_oi, 2) if call_oi > 0 else None,
        max_pain_strike=_compute_max_pain(exp_contracts),
        selected_expiration=sel_exp,
        available_expirations=expirations[:12],
        smile_points=smile_points,
        chain_rows=chain_rows,
        note=None,
    )
    _cache_set(cache_key, out)
    return out
