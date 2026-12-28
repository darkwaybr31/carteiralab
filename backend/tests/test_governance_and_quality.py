"""Governance edge cases, database integrity, parallel refresh and CVM based screener figures."""

from datetime import date
import io
import re
import sqlite3
import threading
import time
import zipfile

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, engine as app_engine, get_db
from app.main import app
from app.migrations import prepare_database
from app.models import (
    AlertRule,
    Asset,
    CvmStatementCache,
    InvestmentDecisionLog,
    PolicyStatement,
    SplitEvent,
    StudyChecklist,
    Transaction,
)
from app.services import cvm_data, market_data
from app.services.governance import build_tearsheet_html, evaluate_alert_rules, evaluate_ips_with_compliance, list_decision_logs
from app.services.screener import list_screener_items
from app.services.seed import seed_sample_portfolio


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, price, *txs, cls="acoes_br", currency="BRL", score=8.0):
    asset = Asset(
        ticker=ticker, name=ticker, asset_class=cls, currency=currency, last_price=price, target_score=score,
        yahoo_symbol=f"{ticker}.SA" if currency == "BRL" else ticker,
    )
    db.add(asset)
    db.flush()
    for kind, day, qty, unit in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=unit))
    db.commit()
    return asset


BUY = ("buy", date(2025, 1, 6), 100, 10.0)


# --- Empty portfolio, orphan alerts, journal -----------------------------------------------------------------


def test_empty_portfolio_endpoints(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        client = TestClient(app)
        ips = client.get("/api/governance/ips").json()
        assert (ips["adherence_score_pct"], ips["checks"]) == (None, [])
        for path in ("alerts", "journal", "tearsheet"):
            assert client.get(f"/api/governance/{path}").status_code == 200, path
        for path in ("summary", "taxes", "quant-lab", "dividends", "performance", "risk"):
            assert client.get(f"/api/portfolio/{path}").status_code == 200, path
        assert "N/D" in client.get("/api/governance/tearsheet").text
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_ips_is_scored_as_soon_as_there_is_a_position(db):
    add(db, "WEGE3", 10.0, BUY)
    ips = evaluate_ips_with_compliance(db)
    assert ips.adherence_score_pct is not None and len(ips.checks) == 5


def test_orphan_weight_alert(db):
    add(db, "WEGE3", 10.0, BUY)  # 100% of the portfolio
    db.add_all([
        AlertRule(ticker="SUMIU3", rule_type="weight_above", threshold=15.0, label="x"),
        AlertRule(ticker=None, rule_type="weight_above", threshold=15.0, label="y"),
        AlertRule(ticker="WEGE3", rule_type="weight_above", threshold=15.0, label="z"),
    ])
    db.commit()
    alerts = {a.ticker: a for a in evaluate_alert_rules(db)}
    assert alerts["SUMIU3"].triggered is False and "não encontrado" in alerts["SUMIU3"].message
    assert alerts[None].triggered is True and alerts["WEGE3"].triggered is True


def log(db, action, price, day=date(2025, 1, 6), ticker="WEGE3"):
    db.add(InvestmentDecisionLog(
        ticker=ticker, action=action, decision_date=day, price_at_decision=price, thesis_rationale="tese", premortem_risks="risco",
    ))
    db.commit()
    return list_decision_logs(db)[0].return_since_decision_pct


def test_journal_sell_sign(db):
    add(db, "WEGE3", 80.0)
    assert log(db, "venda", 100.0) == 20.0  # sold before the fall
    assert log(db, "venda", 50.0, date(2025, 1, 7)) == -60.0
    assert log(db, "compra", 100.0, date(2025, 1, 8)) == -20.0


def test_journal_return_considers_later_splits(db):
    add(db, "WEGE3", 25.0)
    db.add(SplitEvent(symbol="WEGE3.SA", event_date=date(2025, 6, 2), factor=2.0))
    db.commit()
    assert log(db, "compra", 50.0) == 0.0
    assert log(db, "compra", 25.0, date(2025, 7, 1)) == 0.0


# --- pt-BR text and tear-sheet -------------------------------------------------------------------------------


def test_ptbr_formatting(db):
    add(db, "WEGE3", 12.5, BUY)
    texts = [a.message + a.current_value_label for a in evaluate_alert_rules(db)]
    texts += [c.current_value + c.limit_value + c.detail for c in evaluate_ips_with_compliance(db).checks]
    texts.append(re.sub(r"<style>.*?</style>|<[^>]+>", " ", build_tearsheet_html(db), flags=re.S))
    for value in texts:
        assert not re.search(r"\d\.\d{1,2}(?!\d)", value), value


def test_tearsheet_xss(db):
    payload = "<script>alert(1)</script>"
    asset = add(db, "WEGE3", 12.5, BUY)
    asset.name = asset.sector = payload
    db.add(InvestmentDecisionLog(
        ticker=payload[:20], action="compra", decision_date=date(2025, 1, 6), thesis_rationale=payload, premortem_risks=payload,
    ))
    db.commit()
    assert "<script>alert" not in build_tearsheet_html(db)


# --- Database ------------------------------------------------------------------------------------------------


def test_foreign_keys_are_enforced_by_the_app_engine():
    with app_engine.connect() as conn:
        assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_sample_portfolio_clears_records_about_the_previous_assets(db):
    asset = add(db, "ANTIGO3", 10.0, BUY)
    db.add_all([
        StudyChecklist(asset_id=asset.id), AlertRule(ticker="ANTIGO3", rule_type="price_below", threshold=5, label="x"),
        PolicyStatement(id=1, max_single_asset_pct=33.0),
    ])
    db.commit()
    log(db, "compra", 10.0, ticker="ANTIGO3")
    seed_sample_portfolio(db, force=True)
    assert [db.query(m).count() for m in (StudyChecklist, AlertRule, InvestmentDecisionLog)] == [0, 0, 0]
    assert db.get(PolicyStatement, 1).max_single_asset_pct == 33.0


def test_version_1_database_gains_the_cvm_columns(tmp_path):
    path = tmp_path / "v1.db"
    prepare_database(path)
    with sqlite3.connect(path) as conn:
        for column in ("shares", "net_income_parent", "equity_parent"):
            conn.execute(f"ALTER TABLE cvm_statement_cache DROP COLUMN {column}")
        conn.execute(
            "INSERT INTO cvm_statement_cache (ticker, cnpj, company_name, fiscal_year, revenue, net_income, source, updated_at)"
            " VALUES ('WEGE3', '1', 'WEG', 2024, 38, 6.3, 'cvm_dfp', '2026-01-01')"
        )
        conn.execute("ALTER TABLE assets DROP COLUMN rf_tax")  # version 3
        conn.execute("ALTER TABLE transactions DROP COLUMN broker")  # version 4
        conn.execute("PRAGMA user_version = 1")
    conn.close()
    backups = []
    assert prepare_database(path, before_upgrade=lambda c: backups.append(1)) >= 2
    conn = sqlite3.connect(path)
    assert conn.execute("SELECT ticker, revenue, shares FROM cvm_statement_cache").fetchall() == [("WEGE3", 38.0, None)]
    conn.close()
    assert backups == [1]


# --- Parallel refresh ----------------------------------------------------------------------------------------


def test_refresh_downloads_in_parallel_and_keeps_failures_apart(db, monkeypatch):
    for i in range(12):
        add(db, f"AAA{chr(65 + i)}3", 1.0)
    running, peak, lock = [0], [0], threading.Lock()

    def history(client, symbol, start):
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        time.sleep(0.03)
        with lock:
            running[0] -= 1
        if symbol in ("AAAB3.SA", "AAAC3.SA"):
            return market_data.YahooHistory([], [])
        return market_data.YahooHistory([(date(2026, 1, 5), 20.0)], [(date(2025, 5, 5), 2.0)])

    monkeypatch.setattr(market_data, "catalog_symbols", lambda: [])
    monkeypatch.setattr(market_data, "_fetch_yahoo_history", history)
    monkeypatch.setattr(market_data, "_fetch_yahoo_price", lambda c, s: 7.0 if s == "AAAC3.SA" else None)
    monkeypatch.setattr(market_data, "_fetch_bcb_series_last", lambda *a: [])
    monkeypatch.setattr(market_data, "_fetch_bcb_series_dated", lambda *a: [])
    updated, failed, _ = market_data.refresh_market_data(db)
    assert (updated, failed) == (11, ["AAAB3"]) and 1 < peak[0] <= market_data.PARALLEL_DOWNLOADS
    prices = {a.ticker: a.last_price for a in db.query(Asset).all()}
    assert (prices["AAAA3"], prices["AAAB3"], prices["AAAC3"]) == (20.0, 1.0, 7.0)
    assert db.query(SplitEvent).count() == 10


# --- CVM figures in the screener -----------------------------------------------------------------------------


def test_share_count_unit_is_inferred():
    def shares(issued, treasury="0"):
        return cvm_data.real_shares(cvm_data._shares_outstanding({"QT_ACAO_TOTAL_CAP_INTEGR": issued, "QT_ACAO_TOTAL_TESOURO": treasury}), None)

    assert shares("4197317998", "1622025") == 4_195_695_973  # WEG, in units
    assert shares("11026869", "345") == 11_026_524_000  # Itaú, in thousands
    assert shares("0") is None


def test_dfp_reads_controlling_shareholders_and_shares():
    head = "CNPJ_CIA;DENOM_CIA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA"
    row = "00.000.000/0001-91;WEG;MIL;ÚLTIMO;2025-12-31;"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        def write(name, *lines):
            zf.writestr(name, "\n".join(lines).encode("latin-1"))
        write(
            "dfp_cia_aberta_DRE_con_2025.csv", head, row + "3.01;Receita;40804000",
            row + "3.11;Lucro/Prejuízo Consolidado do Período;6776000",
            row + "3.11.01;Atribuído a Sócios da Empresa Controladora;6376219",
            row + "3.11.02;Atribuído a Sócios Não Controladores;399739",
        )
        write(
            "dfp_cia_aberta_BPP_con_2025.csv", head, row + "2.03;Patrimônio Líquido Consolidado;18553000",
            row + "2.03.09;Participação dos Acionistas Não Controladores;1136179",
        )
        write(
            "dfp_cia_aberta_composicao_capital_2025.csv",
            "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;QT_ACAO_TOTAL_CAP_INTEGR;QT_ACAO_TOTAL_TESOURO",
            "00.000.000/0001-91;2025-12-31;1;WEG;4197317998;1622025",
        )
    (parsed,) = cvm_data.parse_cvm_dfp_zip_bytes(buffer.getvalue(), {"00000000000191": ["WEGE3"]})
    assert (parsed["net_income_parent"], parsed["equity_parent"], parsed["shares"]) == (6.376, 17.417, 4_195_695_973)


def test_zip_that_expands_too_much_is_refused(monkeypatch):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("x.csv", b"0" * 5000)
    monkeypatch.setattr(cvm_data, "MAX_UNCOMPRESSED_BYTES", 1000)
    with pytest.raises(ValueError):
        cvm_data.parse_cvm_dfp_zip_bytes(buffer.getvalue(), {"1": ["X"]})


def statement(db, ticker, **values):
    defaults = dict(
        cnpj="1", company_name=ticker, fiscal_year=2025, revenue=40.0, ebitda=10.0, net_income=8.0, net_income_parent=7.5,
        equity_parent=25.0, net_debt=5.0, dividends_paid=3.0, shares=5e9,
    )
    db.add(CvmStatementCache(ticker=ticker, **{**defaults, **values}))
    db.commit()


def item(db, ticker):
    return next(i for i in list_screener_items(db) if i.ticker == ticker)


def test_screener_uses_the_annual_report(db):
    statement(db, "WEGE3", fiscal_year=2024, shares=1e9)
    statement(db, "WEGE3")
    add(db, "WEGE3", 30.0)
    weg = item(db, "WEGE3")
    assert weg.fundamentals_source == "CVM 2025"
    assert (weg.lpa, weg.vpa, weg.dpa_12m) == (1.5, 5.0, 0.6)
    assert (weg.pe_ratio, weg.pb_ratio, weg.dividend_yield_pct, weg.payout_pct) == (20.0, 6.0, 2.0, 40.0)
    assert (weg.roe_pct, weg.net_margin_pct, weg.debt_ebitda, weg.ev_ebitda) == (30.0, 20.0, 0.5, 15.5)
    assert item(db, "VALE3").fundamentals_source == "Catálogo"


def test_screener_annual_report_with_units_bonus_and_losses(db):
    statement(db, "TAEE11", shares=1.2e9, net_income_parent=1.6, equity_parent=8.0)  # one unit = three shares
    add(db, "TAEE11", 40.0)
    assert (item(db, "TAEE11").lpa, item(db, "TAEE11").pe_ratio) == (4.0, 10.0)

    statement(db, "EGIE3", shares=1e9, net_income_parent=-2.0, ebitda=None, net_debt=None)
    db.add(SplitEvent(symbol="EGIE3.SA", event_date=date(2026, 3, 2), factor=2.0))  # after the report
    db.add(SplitEvent(symbol="EGIE3.SA", event_date=date(2025, 11, 27), factor=1.4))  # already in its share count
    db.commit()
    add(db, "EGIE3", 30.0)
    engie = item(db, "EGIE3")
    assert (engie.lpa, engie.vpa, engie.pe_ratio, engie.payout_pct) == (-1.0, 12.5, -30.0, None)
    assert engie.ev_ebitda is None and engie.debt_ebitda is None
