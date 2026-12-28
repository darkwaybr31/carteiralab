from datetime import date, datetime, timezone
from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


ASSET_CLASSES = {
    "acoes_br": {"label": "Ações BR (B3)", "default_target": 30.0, "color": "#2563eb"},
    "fiis": {"label": "FIIs", "default_target": 20.0, "color": "#0891b2"},
    "renda_fixa": {"label": "Renda Fixa", "default_target": 25.0, "color": "#10b981"},
    "internacional": {"label": "Internacional", "default_target": 20.0, "color": "#8b5cf6"},
    "cripto": {"label": "Criptomoedas", "default_target": 5.0, "color": "#f59e0b"},
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class AllocationTarget(Base):
    __tablename__ = "allocation_targets"

    asset_class: Mapped[str] = mapped_column(String(32), primary_key=True)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    target_pct: Mapped[float] = mapped_column(Float, nullable=False, default=20.0)
    color: Mapped[str] = mapped_column(String(16), nullable=False, default="#2563eb")


class Asset(Base):
    __tablename__ = "assets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    yahoo_symbol: Mapped[str | None] = mapped_column(String(40), nullable=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    asset_class: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="BRL")
    sector: Mapped[str] = mapped_column(String(64), nullable=False, default="Geral")
    target_score: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    thesis_notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Fixed income specific metadata
    rf_indexer: Mapped[str | None] = mapped_column(String(16), nullable=True)  # PRE, CDI, IPCA
    rf_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    rf_maturity_date: Mapped[str | None] = mapped_column(String(16), nullable=True)
    rf_tax: Mapped[str | None] = mapped_column(String(16), nullable=True)  # regressivo, letra, isento; NULL: by the name

    # Cached price in native currency
    last_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    price_source: Mapped[str] = mapped_column(String(24), nullable=False, default="seed")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    transactions: Mapped[list["Transaction"]] = relationship(
        back_populates="asset",
        cascade="all, delete-orphan",
        order_by="Transaction.trade_date, Transaction.id",
    )


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    asset_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("assets.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    tx_type: Mapped[str] = mapped_column(String(16), nullable=False)  # buy, sell, dividend
    trade_date: Mapped[date] = mapped_column(Date, nullable=False)
    quantity: Mapped[float] = mapped_column(Float, nullable=False)
    unit_price: Mapped[float] = mapped_column(Float, nullable=False)
    fees: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    fx_rate: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    broker: Mapped[str | None] = mapped_column(String(60), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    asset: Mapped["Asset"] = relationship(back_populates="transactions")


class MarketIndicator(Base):
    __tablename__ = "market_indicators"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[float] = mapped_column(Float, nullable=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="fallback")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HistoricalPrice(Base):
    __tablename__ = "historical_prices"
    __table_args__ = (UniqueConstraint("symbol", "price_date", name="uq_symbol_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    price_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    close_price: Mapped[float] = mapped_column(Float, nullable=False)
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="yahoo")


class TaxWithholding(Base):
    """Income tax withheld by the brokers in a month, as shown on the trade notes."""

    __tablename__ = "tax_withholdings"

    month: Mapped[str] = mapped_column(String(7), primary_key=True)  # YYYY-MM
    common_brl: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    day_trade_brl: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)


class TaxPayment(Base):
    """A DARF paid by the user. One month may have more than one, e.g. to complete the amount."""

    __tablename__ = "tax_payments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    month: Mapped[str] = mapped_column(String(7), index=True, nullable=False)  # month of the sales, YYYY-MM
    darf_code: Mapped[str] = mapped_column(String(4), nullable=False)
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    principal_brl: Mapped[float] = mapped_column(Float, nullable=False)
    fine_brl: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    interest_brl: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)


class SplitEvent(Base):
    """Splits and bonus shares published by the quote provider (factor 2.0 = one share became two)."""

    __tablename__ = "split_events"
    __table_args__ = (UniqueConstraint("symbol", "event_date", name="uq_split_symbol_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    event_date: Mapped[date] = mapped_column(Date, nullable=False)
    factor: Mapped[float] = mapped_column(Float, nullable=False)
    dismissed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class StudyChecklist(Base):
    __tablename__ = "study_checklists"

    asset_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("assets.id", ondelete="CASCADE"),
        primary_key=True,
    )
    moat_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    debt_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    valuation_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    governance_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    fit_ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    fair_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    risks_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class NewsArticle(Base):
    __tablename__ = "news_articles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    url_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    url: Mapped[str] = mapped_column(String(600), nullable=False)
    source: Mapped[str] = mapped_column(String(80), nullable=False)
    category: Mapped[str] = mapped_column(String(32), index=True, nullable=False, default="macro")
    sentiment: Mapped[str] = mapped_column(String(16), nullable=False, default="neutral")
    related_tickers: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, default=utcnow)
    is_bookmarked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_live: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class CvmStatementCache(Base):
    """Audited annual financial statements cached from CVM Dados Abertos (DFP)."""

    __tablename__ = "cvm_statement_cache"
    __table_args__ = (UniqueConstraint("ticker", "fiscal_year", name="uq_cvm_stmt_ticker_year"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    cnpj: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    company_name: Mapped[str] = mapped_column(String(160), nullable=False)
    fiscal_year: Mapped[int] = mapped_column(Integer, nullable=False)
    revenue: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    ebitda: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_income: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    total_assets: Mapped[float | None] = mapped_column(Float, nullable=True)
    cash_and_equiv: Mapped[float | None] = mapped_column(Float, nullable=True)
    total_debt: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_debt: Mapped[float | None] = mapped_column(Float, nullable=True)
    equity: Mapped[float | None] = mapped_column(Float, nullable=True)
    operating_cash_flow: Mapped[float | None] = mapped_column(Float, nullable=True)
    capex: Mapped[float | None] = mapped_column(Float, nullable=True)
    free_cash_flow: Mapped[float | None] = mapped_column(Float, nullable=True)
    dividends_paid: Mapped[float | None] = mapped_column(Float, nullable=True)
    shares: Mapped[float | None] = mapped_column(Float, nullable=True)  # outstanding, in units
    net_income_parent: Mapped[float | None] = mapped_column(Float, nullable=True)  # controlling shareholders only
    equity_parent: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="cvm_dfp")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CvmQuarterCache(Base):
    """Last quarterly report (ITR) of each company, in R$ billions, with the last 12 months already added up."""

    __tablename__ = "cvm_quarter_cache"

    ticker: Mapped[str] = mapped_column(String(24), primary_key=True)
    reference_date: Mapped[date] = mapped_column(Date, nullable=False)
    # Quarter alone, and the same quarter of the previous year
    quarter_revenue: Mapped[float | None] = mapped_column(Float, nullable=True)
    quarter_revenue_before: Mapped[float | None] = mapped_column(Float, nullable=True)
    quarter_net_income: Mapped[float | None] = mapped_column(Float, nullable=True)
    quarter_net_income_before: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Last 12 months; same names as CvmStatementCache
    revenue: Mapped[float] = mapped_column(Float, nullable=False)
    ebitda: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_income: Mapped[float] = mapped_column(Float, nullable=False)
    net_income_parent: Mapped[float | None] = mapped_column(Float, nullable=True)
    dividends_paid: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Balance on the reference date
    net_debt: Mapped[float | None] = mapped_column(Float, nullable=True)
    equity_parent: Mapped[float | None] = mapped_column(Float, nullable=True)
    shares: Mapped[float | None] = mapped_column(Float, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CvmQuarterResult(Base):
    """Revenue and profit of each quarter alone, in R$ billions, for the history of results."""

    __tablename__ = "cvm_quarter_results"

    ticker: Mapped[str] = mapped_column(String(24), primary_key=True)
    reference_date: Mapped[date] = mapped_column(Date, primary_key=True)  # last day of the quarter
    revenue: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_income: Mapped[float | None] = mapped_column(Float, nullable=True)


class SourceSnapshot(Base):
    """Last answer of a slow source, so that the next start of the app does not wait for it."""

    __tablename__ = "source_snapshots"

    key: Mapped[str] = mapped_column(String(48), primary_key=True)
    reference_date: Mapped[date] = mapped_column(Date, nullable=False)
    payload: Mapped[str] = mapped_column(Text, nullable=False)  # JSON


class CvmAnnouncement(Base):
    """Material facts, notices and dividend reports filed by companies at CVM (IPE)."""

    __tablename__ = "cvm_announcements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cnpj: Mapped[str] = mapped_column(String(14), index=True, nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    subject: Mapped[str] = mapped_column(String(400), nullable=False)
    delivered_on: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    url: Mapped[str] = mapped_column(String(400), unique=True, nullable=False)


class CvmFiiCache(Base):
    """Official monthly FII indicators cached from CVM Dados Abertos (Informe Mensal)."""

    __tablename__ = "cvm_fii_cache"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(24), unique=True, index=True, nullable=False)
    cnpj: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    fund_name: Mapped[str] = mapped_column(String(180), nullable=False)
    reference_date: Mapped[str] = mapped_column(String(16), nullable=False)
    patrimonio_liquido: Mapped[float | None] = mapped_column(Float, nullable=True)
    cotas_emitidas: Mapped[float | None] = mapped_column(Float, nullable=True)
    vpa: Mapped[float | None] = mapped_column(Float, nullable=True)
    caixa_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    alavancagem_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    vacancia_fisica_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    abl_m2: Mapped[float | None] = mapped_column(Float, nullable=True)
    cotistas: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dividend_yield_mensal_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="cvm_inf_mensal")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TerminalWatchlistItem(Base):
    """Persisted user watchlists for the Bloomberg-style Terminal."""

    __tablename__ = "terminal_watchlist_items"
    __table_args__ = (UniqueConstraint("group_name", "symbol", name="uq_watchlist_group_symbol"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_name: Mapped[str] = mapped_column(String(48), index=True, nullable=False, default="Principal")
    symbol: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PolicyStatement(Base):
    """Investment Policy Statement (IPS) — investor's personal governance constitution."""

    __tablename__ = "policy_statements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    investor_profile: Mapped[str] = mapped_column(String(24), nullable=False, default="moderado")
    horizon_years: Mapped[int] = mapped_column(Integer, nullable=False, default=15)
    monthly_contribution_goal_brl: Mapped[float] = mapped_column(Float, nullable=False, default=3000.0)
    emergency_fund_months: Mapped[int] = mapped_column(Integer, nullable=False, default=6)
    max_single_asset_pct: Mapped[float] = mapped_column(Float, nullable=False, default=15.0)
    max_sector_pct: Mapped[float] = mapped_column(Float, nullable=False, default=30.0)
    min_usd_exposure_pct: Mapped[float] = mapped_column(Float, nullable=False, default=15.0)
    min_quality_score: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    rebalance_band_pp: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    sell_criteria: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="Vender apenas se perder fundamentos (governança/margens/dívida), ultrapassar o limite máximo de risco ou surgir oportunidade com margem de segurança muito superior.",
    )
    mission_statement: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="Construir patrimônio diversificado em ativos produtivos com disciplina de aportes mensais, proteção cambial e foco em renda passiva crescente no longo prazo.",
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class InvestmentDecisionLog(Base):
    """Decision Journal with Pre-Mortem thesis rationale and Post-Mortem review."""

    __tablename__ = "investment_decision_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False, default="compra")  # compra, venda, manter, revisao
    decision_date: Mapped[date] = mapped_column(Date, nullable=False)
    price_at_decision: Mapped[float | None] = mapped_column(Float, nullable=True)
    conviction: Mapped[int] = mapped_column(Integer, nullable=False, default=4)  # 1..5
    thesis_rationale: Mapped[str] = mapped_column(Text, nullable=False)
    premortem_risks: Mapped[str] = mapped_column(Text, nullable=False)
    expected_catalyst: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    postmortem_outcome: Mapped[str] = mapped_column(String(24), nullable=False, default="em_andamento")  # em_andamento, acerto, erro
    postmortem_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AlertRule(Base):
    """Smart price, valuation (MoS), allocation weight & fiscal alert rules."""

    __tablename__ = "alert_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ticker: Mapped[str | None] = mapped_column(String(32), index=True, nullable=True)
    rule_type: Mapped[str] = mapped_column(String(32), nullable=False)
    threshold: Mapped[float] = mapped_column(Float, nullable=False)
    label: Mapped[str] = mapped_column(String(140), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Goal(Base):
    """A savings goal, in today's money."""

    __tablename__ = "goals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    target_brl: Mapped[float] = mapped_column(Float, nullable=False)
    target_date: Mapped[date] = mapped_column(Date, nullable=False)
    real_return_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)  # a year, above inflation
    outside_brl: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)  # saved outside the app
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    links: Mapped[list["GoalAsset"]] = relationship(cascade="all, delete-orphan")


class GoalAsset(Base):
    """An asset belongs to one goal at most, so that the same money is never counted twice."""

    __tablename__ = "goal_assets"

    asset_id: Mapped[int] = mapped_column(Integer, ForeignKey("assets.id", ondelete="CASCADE"), primary_key=True)
    goal_id: Mapped[int] = mapped_column(Integer, ForeignKey("goals.id", ondelete="CASCADE"), index=True, nullable=False)
