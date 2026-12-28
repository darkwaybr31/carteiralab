from datetime import date, datetime
from datetime import date as DateType  # for fields called "date"
from typing import Annotated, Literal
from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, model_validator


AssetClassLiteral = Literal["acoes_br", "fiis", "renda_fixa", "internacional", "cripto"]
CurrencyLiteral = Literal["BRL", "USD"]
RfIndexerLiteral = Literal["PRE", "CDI", "IPCA"]
# "letra": LCI, LCA, CRI, CRA and LIG, which pay income tax when issued from 2027 on
RfTaxLiteral = Literal["regressivo", "letra", "isento"]
# For "jcp", quantity x unit_price is the gross amount and fees is the income tax withheld at source.
TxTypeLiteral = Literal["buy", "sell", "dividend", "jcp", "split", "bonus"]


def _clean_text(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


def _iso_date_or_none(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    try:
        return date.fromisoformat(value.strip()).isoformat()
    except ValueError:
        raise ValueError("Data de vencimento inválida. Use o formato AAAA-MM-DD.") from None


def _broker_name(value: object) -> object:
    return (" ".join(value.split()) or None) if isinstance(value, str) else value


BrokerName = Annotated[Annotated[str, Field(max_length=60)] | None, BeforeValidator(_broker_name)]
RequiredText = Annotated[str, BeforeValidator(_clean_text), Field(min_length=1)]
MaturityDate = Annotated[str | None, AfterValidator(_iso_date_or_none)]


class AssetCreate(BaseModel):
    ticker: RequiredText = Field(..., max_length=32)
    yahoo_symbol: str | None = Field(default=None, max_length=40)
    name: RequiredText = Field(..., max_length=120)
    asset_class: AssetClassLiteral
    currency: CurrencyLiteral = "BRL"
    sector: str = Field(default="Geral", max_length=64)
    target_score: float = Field(default=5.0, ge=0.0, le=10.0)
    thesis_notes: str | None = None
    rf_indexer: RfIndexerLiteral | None = None
    rf_rate: float | None = Field(default=None, ge=0.0, le=500.0)
    rf_maturity_date: MaturityDate = None
    rf_tax: RfTaxLiteral | None = None
    last_price: float | None = Field(default=None, gt=0.0)


class AssetUpdate(BaseModel):
    """Omitted fields keep their value; only the nullable ones accept an explicit null."""

    yahoo_symbol: str | None = Field(default=None, max_length=40)
    name: RequiredText = Field(default="", max_length=120)
    asset_class: AssetClassLiteral = "acoes_br"
    currency: CurrencyLiteral = "BRL"
    sector: str = Field(default="Geral", max_length=64)
    target_score: float = Field(default=5.0, ge=0.0, le=10.0)
    thesis_notes: str | None = None
    rf_indexer: RfIndexerLiteral | None = None
    rf_rate: float | None = Field(default=None, ge=0.0, le=500.0)
    rf_maturity_date: MaturityDate = None
    rf_tax: RfTaxLiteral | None = None
    last_price: float | None = Field(default=None, gt=0.0)


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    ticker: str
    yahoo_symbol: str | None
    name: str
    asset_class: str
    currency: str
    sector: str
    target_score: float
    thesis_notes: str | None
    rf_indexer: str | None
    rf_rate: float | None
    rf_maturity_date: str | None
    rf_tax: str | None = None
    last_price: float | None
    price_updated_at: datetime | None
    price_source: str


class TransactionUpdate(BaseModel):
    tx_type: TxTypeLiteral
    trade_date: date
    quantity: float = Field(..., gt=0.0)
    unit_price: float = Field(..., ge=0.0)
    fees: float = Field(default=0.0, ge=0.0)
    fx_rate: float = Field(default=1.0, gt=0.0)
    notes: str | None = Field(default=None, max_length=255)
    broker: BrokerName = None


class TransactionCreate(TransactionUpdate):
    asset_id: int


class TransactionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    asset_id: int
    ticker: str
    asset_name: str
    asset_class: str
    currency: str
    tx_type: str
    trade_date: date
    quantity: float
    unit_price: float
    fees: float
    fx_rate: float
    total_native: float
    total_brl: float
    notes: str | None
    broker: str | None = None
    price_warning: str | None = None


class AllocationTargetItem(BaseModel):
    asset_class: AssetClassLiteral
    label: str
    target_pct: float = Field(..., ge=0.0, le=100.0)
    color: str


class AllocationTargetsUpdate(BaseModel):
    targets: list[AllocationTargetItem]


class MarketIndicatorsOut(BaseModel):
    usd_brl: float
    cdi_annual: float
    ipca_annual: float
    sources: dict[str, str]
    updated_at: datetime | None


class HoldingPosition(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    asset_class_label: str
    currency: str
    sector: str
    target_score: float
    thesis_notes: str | None
    rf_indexer: str | None
    rf_rate: float | None
    rf_maturity_date: str | None
    rf_tax: str | None = None
    is_closed: bool = False  # bought and fully sold
    quantity: float
    avg_price_native: float
    current_price_native: float
    price_source: str
    price_updated_at: datetime | None
    cost_basis_brl: float
    current_value_brl: float
    pnl_brl: float
    pnl_pct: float
    dividends_brl: float
    realized_brl: float = 0.0  # result of what was already sold
    invested_brl: float = 0.0  # everything ever put in
    result_brl: float = 0.0  # pnl + realized + income
    result_pct: float = 0.0  # over invested_brl
    current_weight_pct: float
    target_weight_pct: float
    weight_diff_pct: float


class ClassBreakdownItem(BaseModel):
    asset_class: str
    label: str
    color: str
    current_value_brl: float
    cost_basis_brl: float
    pnl_brl: float
    pnl_pct: float
    dividends_brl: float = 0.0
    realized_brl: float = 0.0
    result_brl: float = 0.0
    result_pct: float = 0.0
    current_weight_pct: float
    target_pct: float
    diff_pct: float
    asset_count: int


class PortfolioSummaryOut(BaseModel):
    total_value_brl: float
    total_cost_brl: float
    total_pnl_brl: float
    total_pnl_pct: float
    total_dividends_brl: float
    total_realized_brl: float = 0.0
    total_invested_brl: float = 0.0
    total_result_brl: float = 0.0  # pnl + realized + income
    total_result_pct: float = 0.0  # over total_invested_brl
    usd_exposure_pct: float
    brl_exposure_pct: float
    asset_count: int
    indicators: MarketIndicatorsOut
    by_class: list[ClassBreakdownItem]
    holdings: list[HoldingPosition]


class RebalanceRequest(BaseModel):
    contribution_brl: float = Field(..., gt=0.0)
    max_assets: int | None = Field(default=None, ge=1, le=50)
    min_order_brl: float = Field(default=50.0, ge=0.0)
    only_underweight: bool = True


class RebalanceSuggestion(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    asset_class_label: str
    currency: str
    current_value_brl: float
    current_weight_pct: float
    target_weight_pct: float
    deficit_brl: float
    suggested_amount_brl: float
    estimated_units: float
    unit_price_brl: float
    post_value_brl: float
    post_weight_pct: float
    remaining_gap_pct: float
    price_missing: bool = False


class RebalanceClassProjection(BaseModel):
    asset_class: str
    label: str
    color: str
    current_weight_pct: float
    post_weight_pct: float
    target_pct: float
    suggested_amount_brl: float


class RebalanceResponse(BaseModel):
    contribution_brl: float
    allocated_brl: float
    unallocated_brl: float
    current_total_brl: float
    projected_total_brl: float
    suggestions: list[RebalanceSuggestion]
    class_projections: list[RebalanceClassProjection]


class QuoteRefreshResponse(BaseModel):
    updated_assets: int
    failed_assets: list[str]
    failed_sources: list[str] = []  # indicators that kept an older value
    history_points_saved: int = 0
    indicators: MarketIndicatorsOut


class MissingCorporateEventOut(BaseModel):
    id: int
    asset_id: int
    ticker: str
    event_date: date
    factor: float
    quantity_before: float
    suggested_type: Literal["split", "bonus"]
    suggested_quantity: float  # factor for a split, new shares for a bonus


class PerformancePoint(BaseModel):
    date: str
    portfolio_value_brl: float
    invested_brl: float
    profit_brl: float
    portfolio_pct: float
    cdi_pct: float
    ibov_pct: float
    ipca_pct: float
    sp500_brl_pct: float


class MonthlyReturnItem(BaseModel):
    month: str  # YYYY-MM
    return_pct: float
    cdi_pct: float
    ibov_pct: float


class AttributionRowOut(BaseModel):
    key: str
    label: str
    color: str
    price_return_brl: float
    dividends_brl: float
    fx_effect_brl: float
    realized_brl: float = 0.0
    total_pnl_brl: float
    contribution_pct: float


class PerformanceAttributionOut(BaseModel):
    total_price_return_brl: float
    total_dividends_brl: float
    total_fx_effect_brl: float
    total_realized_brl: float = 0.0
    total_pnl_brl: float
    by_class: list[AttributionRowOut] = []
    top_contributors: list[AttributionRowOut] = []
    top_detractors: list[AttributionRowOut] = []


class PerformanceMetrics(BaseModel):
    period: str
    start_date: str | None
    end_date: str | None
    portfolio_return_pct: float
    cdi_return_pct: float
    pct_of_cdi: float | None
    ibov_return_pct: float
    alpha_vs_ibov_pct: float
    ipca_return_pct: float
    real_return_pct: float
    sp500_brl_return_pct: float
    xirr_annual_pct: float | None = None
    twr_annual_pct: float | None = None
    behavior_gap_pct: float | None = None
    best_month: MonthlyReturnItem | None
    worst_month: MonthlyReturnItem | None
    data_mode: str  # "live" | "mixed" | "estimated"


class PerformanceResponse(BaseModel):
    metrics: PerformanceMetrics
    series: list[PerformancePoint]
    monthly_returns: list[MonthlyReturnItem]
    attribution: PerformanceAttributionOut | None = None


class AssetPulseOut(BaseModel):
    asset_id: int
    ticker: str
    day: date  # last close known
    change_pct: float  # against the close before
    line: list[float]  # last 90 days, at most 30 closes
    line_change_pct: float


class PulseOut(BaseModel):
    day: date | None = None
    effect_brl: float | None = None  # what the last session added to the portfolio, without fixed income
    effect_pct: float | None = None
    assets: list[AssetPulseOut] = []


class MonthlyDividendItem(BaseModel):
    month: str  # YYYY-MM
    total_brl: float
    acoes_br: float
    fiis: float
    internacional: float
    renda_fixa: float
    cripto: float


class AssetDividendItem(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    asset_class_label: str
    total_brl: float
    last_12m_brl: float
    payment_count: int
    yield_on_cost_pct: float
    current_yield_pct: float
    share_of_total_pct: float
    last_payment_date: str | None


class ProjectedDividendMonth(BaseModel):
    month: str  # YYYY-MM
    total_brl: float
    acoes_br: float
    fiis: float
    internacional: float
    cumulative_brl: float


class UpcomingDividendEvent(BaseModel):
    ticker: str
    name: str
    asset_class: str
    estimated_ex_date: str
    estimated_pay_date: str
    estimated_amount_brl: float
    basis: Literal["historico", "catalogo"]


class DividendsSummaryResponse(BaseModel):
    total_received_brl: float
    last_12m_brl: float
    monthly_avg_12m_brl: float
    portfolio_yoc_pct: float
    portfolio_dy_pct: float
    payment_count: int
    top_payer_ticker: str | None
    top_payer_brl: float
    by_month: list[MonthlyDividendItem]
    by_asset: list[AssetDividendItem]
    projected_12m_brl: float = 0.0
    projected_monthly_avg_brl: float = 0.0
    projected_by_month: list[ProjectedDividendMonth] = []
    upcoming_events: list[UpcomingDividendEvent] = []


class MonthlyTaxRowOut(BaseModel):
    month: str  # YYYY-MM
    regime: Literal["acoes_br", "etf_bdr", "day_trade", "fiis", "cripto_br"]
    darf_code: str
    gross_sales_brl: float
    realized_pnl_brl: float
    loss_offset_brl: float
    taxable_gain_brl: float
    tax_rate_pct: float
    tax_due_brl: float
    exempt: bool
    note: str


YEAR_MONTH_PATTERN = r"^20\d{2}-(0[1-9]|1[0-2])$"
TaxAmount = Annotated[float, Field(ge=0.0, le=1e12)]


class TaxWithholdingUpdate(BaseModel):
    common_brl: TaxAmount = 0.0
    day_trade_brl: TaxAmount = 0.0


class TaxPaymentCreate(BaseModel):
    month: str = Field(..., pattern=YEAR_MONTH_PATTERN)
    darf_code: Literal["6015", "4600"]
    paid_on: date
    principal_brl: float = Field(..., gt=0.0, le=1e12)
    fine_brl: TaxAmount = 0.0
    interest_brl: TaxAmount = 0.0


class TaxPaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    month: str
    darf_code: str
    paid_on: date
    principal_brl: float
    fine_brl: float
    interest_brl: float


class LateChargesOut(BaseModel):
    days_late: int
    fine_brl: float
    interest_brl: float
    total_brl: float


class WithheldMonthOut(BaseModel):
    month: str
    informed: bool  # the estimate is only a suggestion and is never deducted by itself
    common_brl: float
    day_trade_brl: float
    estimated_common_brl: float
    estimated_day_trade_brl: float
    used_brl: float
    balance_brl: float


class DarfMonthOut(BaseModel):
    month: str  # YYYY-MM
    darf_code: str
    tax_brl: float
    withheld_used_brl: float
    carried_in_brl: float
    payable_brl: float  # 0 while the accumulated amount is under R$ 10
    due_date: date
    status: Literal["em_apuracao", "a_pagar", "vencido", "pago", "pago_a_maior", "acumulado", "compensado"]
    paid_brl: float
    open_brl: float
    late_charges: LateChargesOut | None = None  # estimate for a payment made today
    payments: list[TaxPaymentOut] = []


class AnnualExteriorTaxRowOut(BaseModel):
    year: int
    realized_pnl_brl: float
    dividends_brl: float
    gross_result_brl: float
    loss_offset_brl: float
    taxable_base_brl: float
    tax_rate_pct: float = 15.0
    tax_due_brl: float
    note: str


class TaxLossHarvestCandidateOut(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    regime_label: str
    unrealized_loss_brl: float
    potential_tax_saving_brl: float
    applicable_rate_pct: float
    note: str


class IrpfPositionRowOut(BaseModel):
    ticker: str
    name: str
    asset_class: str
    rfb_group: str
    rfb_code: str
    quantity: float
    avg_cost_brl: float
    previous_cost_brl: float  # on December 31st of the previous year
    total_cost_brl: float
    current_value_brl: float | None  # only when the position date is today
    discrimination: str


class TaxReportResponse(BaseModel):
    reference_year: int
    crypto_custody: Literal["nacional", "exterior"]
    current_month: str
    position_date: date
    acoes_month_sales_brl: float
    acoes_exemption_limit_brl: float = 20000.0
    acoes_remaining_exempt_brl: float
    acoes_exemption_used_pct: float
    cripto_month_sales_brl: float
    cripto_exemption_limit_brl: float = 35000.0
    cripto_remaining_exempt_brl: float
    loss_carryforward_acoes_brl: float
    loss_carryforward_day_trade_brl: float
    loss_carryforward_fiis_brl: float
    loss_carryforward_exterior_brl: float
    total_darf_due_year_brl: float
    exterior_tax_due_year_brl: float
    exempt_dividends_year_brl: float
    exempt_fii_income_year_brl: float
    exterior_dividends_year_brl: float
    bdr_dividends_year_brl: float
    jcp_gross_year_brl: float
    jcp_withheld_year_brl: float
    monthly_apurations: list[MonthlyTaxRowOut] = []
    darf_schedule: list[DarfMonthOut] = []
    withheld_months: list[WithheldMonthOut] = []
    withheld_used_year_brl: float = 0.0
    withheld_left_year_brl: float = 0.0
    darf_paid_year_brl: float = 0.0
    darf_open_brl: float = 0.0  # includes previous years
    darf_overdue_brl: float = 0.0
    darf_overdue_count: int = 0
    exterior_annual: list[AnnualExteriorTaxRowOut] = []
    harvest_opportunities: list[TaxLossHarvestCandidateOut] = []
    irpf_positions: list[IrpfPositionRowOut] = []
    warnings: list[str] = []
    disclaimer: str


class DrawdownPoint(BaseModel):
    date: str
    drawdown_pct: float
    ibov_drawdown_pct: float


class CorrelationPair(BaseModel):
    ticker_a: str
    ticker_b: str
    correlation: float


class CorrelationMatrix(BaseModel):
    tickers: list[str]
    matrix: list[list[float]]
    average_correlation: float
    highest_pair: CorrelationPair | None
    lowest_pair: CorrelationPair | None


class ExposureSlice(BaseModel):
    name: str
    value_brl: float
    weight_pct: float
    asset_count: int
    color: str


class AssetRiskItem(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    asset_class_label: str
    weight_pct: float
    annualized_vol_pct: float
    max_drawdown_pct: float
    beta_vs_ibov: float


class RiskAlert(BaseModel):
    level: Literal["good", "warning", "info"]
    title: str
    detail: str


class RiskMetrics(BaseModel):
    period: str
    annualized_return_pct: float
    annualized_vol_pct: float
    sharpe_ratio: float
    sortino_ratio: float
    max_drawdown_pct: float
    max_drawdown_peak_date: str | None
    max_drawdown_trough_date: str | None
    beta_vs_ibov: float
    var_95_daily_pct: float
    var_95_daily_brl: float
    effective_asset_count: float
    hhi_index: float
    top3_concentration_pct: float
    data_mode: str


class RiskAnalysisResponse(BaseModel):
    metrics: RiskMetrics
    drawdown_series: list[DrawdownPoint]
    correlation: CorrelationMatrix
    by_sector: list[ExposureSlice]
    by_risk_factor: list[ExposureSlice]
    asset_risks: list[AssetRiskItem]
    alerts: list[RiskAlert]


class FundamentalPillars(BaseModel):
    valuation: int  # 0-25
    profitability: int  # 0-25
    solvency: int  # 0-25
    growth_income: int  # 0-25


class ScreenerItem(BaseModel):
    ticker: str
    name: str
    asset_class: AssetClassLiteral
    asset_class_label: str
    currency: CurrencyLiteral
    sector: str
    price: float
    price_from_catalog: bool = False
    fundamentals_source: str = "Catálogo"  # or "CVM 2025"
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    ev_ebitda: float | None = None
    lpa: float | None = None
    vpa: float | None = None
    dpa_12m: float | None = None
    dividend_yield_pct: float | None = None
    payout_pct: float | None = None
    roe_pct: float | None = None
    roic_pct: float | None = None
    net_margin_pct: float | None = None
    ebitda_margin_pct: float | None = None
    debt_ebitda: float | None = None
    current_liquidity: float | None = None
    revenue_cagr_5y_pct: float | None = None
    earnings_cagr_5y_pct: float | None = None
    # FII specifics
    vacancy_pct: float | None = None
    admin_fee_pct: float | None = None
    properties_count: int | None = None
    # Computed fundamental valuation models
    earnings_yield_pct: float | None = None
    graham_fair_price: float | None = None
    graham_upside_pct: float | None = None
    bazin_fair_price: float | None = None
    bazin_upside_pct: float | None = None
    valuation_status: Literal["atrativo", "justo", "esticado", "n/a"] = "n/a"
    pillars: FundamentalPillars
    quality_score: int
    strengths: list[str] = []
    risks: list[str] = []
    summary: str
    in_portfolio: bool
    cvm_fii_info: "CvmFiiOfficialOut | None" = None


class CvmFiiOfficialOut(BaseModel):
    ticker: str
    cnpj: str
    fund_name: str
    reference_date: str
    patrimonio_liquido: float | None = None
    cotas_emitidas: float | None = None
    vpa: float | None = None
    caixa_pct: float | None = None
    alavancagem_pct: float | None = None
    vacancia_fisica_pct: float | None = None
    abl_m2: float | None = None
    cotistas: int | None = None
    dividend_yield_mensal_pct: float | None = None
    source: str = "cvm_inf_mensal"
    updated_at: datetime | None = None


class QuarterResultOut(BaseModel):
    """Last quarterly report, in R$ billions."""

    ticker: str
    reference_date: date
    quarter_revenue: float | None
    quarter_revenue_before: float | None
    quarter_net_income: float | None
    quarter_net_income_before: float | None
    revenue_12m: float
    net_income_12m: float


AnnouncementCategoryLiteral = Literal["fato_relevante", "comunicado", "aviso", "proventos", "calendario"]


class AnnouncementOut(BaseModel):
    id: int
    tickers: list[str]
    company: str
    category: AnnouncementCategoryLiteral
    subject: str
    delivered_on: date
    url: str


class AnnouncementsOut(BaseModel):
    items: list[AnnouncementOut]
    total: int
    latest_on: date | None  # last document of any company; None: never downloaded


class ListedAssetOut(BaseModel):
    symbol: str
    ticker: str
    name: str
    kind: Literal["acao", "unit", "fii", "fiagro", "etf", "fundo", "bdr", "outro"]
    exchange: str
    currency: CurrencyLiteral
    asset_class: AssetClassLiteral


class CatalogStatusOut(BaseModel):
    b3: int
    us: int
    updating: bool
    updated_at: datetime | None = None
    price_date: date | None = None  # last session of B3
    failed: str | None = None


class MarketRowOut(ListedAssetOut):
    price: float | None = None
    change_pct: float | None = None  # last session against the one before
    price_date: date | None = None
    ex_rights: bool = False  # a dividend or right left the price on this session
    liquidity: float | None = None  # R$ per session; B3 only
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    ev_ebitda: float | None = None
    dividend_yield_pct: float | None = None
    roe_pct: float | None = None
    net_margin_pct: float | None = None
    debt_ebitda: float | None = None
    fundamentals_source: str | None = None
    weight_pct: float | None = None  # in the portfolio; None when it is not there
    followed: bool = False
    search: str = Field(default="", exclude=True)


class MarketPageOut(BaseModel):
    rows: list[MarketRowOut]
    total: int
    page: int
    size: int
    with_indicators: int


class MarketMoversSummary(BaseModel):
    price_date: date | None = None
    up: int
    down: int
    gainers: list[MarketRowOut]
    losers: list[MarketRowOut]
    most_traded: list[MarketRowOut]
    held: list[MarketRowOut]
    followed: list[MarketRowOut]


class CvmSyncStatusOut(BaseModel):
    dfp_companies_cached: int
    dfp_rows_cached: int
    fii_funds_cached: int
    cached_tickers: list[str] = []
    cached_fiis: list[str] = []
    last_updated_at: datetime | None = None


class CvmSyncRequest(BaseModel):
    tickers: list[str] | None = None
    years: list[int] | None = None
    include_dfp: bool = True
    include_fiis: bool = True


class CvmSyncResponse(BaseModel):
    dfp_rows_saved: int
    fii_rows_saved: int
    quarterly_saved: int = 0
    synced_tickers: list[str] = []
    synced_fiis: list[str] = []
    warnings: list[str] = []
    status: CvmSyncStatusOut


class B3ImportPreviewRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    # 20 MB file, with base64 overhead
    content_base64: str | None = Field(default=None, max_length=28_000_000)
    content_text: str | None = Field(default=None, max_length=20_000_000)


class B3ReconciliationRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=180)
    content_base64: str = Field(..., min_length=1, max_length=28_000_000)
    reference_date: date | None = None  # default: the date in the file name


class B3BrokerQuantityOut(BaseModel):
    broker: str | None  # None: transactions of the app without a broker
    b3_quantity: float
    app_quantity: float


class B3ReconciliationRowOut(BaseModel):
    ticker: str
    name: str
    asset_id: int | None
    is_bond: bool
    institutions: list[str] = []
    by_broker: list[B3BrokerQuantityOut] = []  # only when it differs
    b3_quantity: float
    app_quantity: float
    difference: float  # B3 minus app
    b3_value_brl: float | None = None
    app_value_brl: float | None = None  # bonds only
    status: Literal["ok", "em_liquidacao", "quantidade", "so_b3", "so_app", "valor", "corretora"]
    note: str = ""
    suggested_type: Literal["buy", "sell", "split", "bonus"] | None = None
    suggested_quantity: float | None = None
    suggested_date: date | None = None


class B3ReconciliationOut(BaseModel):
    reference_date: date
    matched: int
    differences: int
    rows: list[B3ReconciliationRowOut]
    outside_b3: list[str] = []  # assets abroad and crypto, never in the statement
    warnings: list[str] = []


class B3ImportRowOut(BaseModel):
    row_index: int
    trade_date: date
    ticker: str
    name: str
    asset_class: AssetClassLiteral
    currency: CurrencyLiteral = "BRL"
    tx_type: TxTypeLiteral
    quantity: float = Field(..., gt=0.0)
    unit_price: float = Field(..., ge=0.0)
    fees: float = Field(default=0.0, ge=0.0)
    total_brl: float
    notes: str | None = None
    raw_movement: str | None = None
    broker: BrokerName = None
    is_duplicate: bool = False
    asset_exists: bool = False
    warning: str | None = None
    # The row is ambiguous and must be confirmed by the user before it is imported.
    needs_review: bool = False
    # Identical transactions already stored at preview time; lets commit detect a repeated submit.
    known_matches: int = Field(default=0, ge=0)


class B3ImportPreviewResponse(BaseModel):
    filename: str
    detected_format: Literal["negociacao_b3", "movimentacao_b3", "generico_b3"]
    total_rows_parsed: int
    valid_rows: int
    duplicate_rows: int
    new_assets_to_create: list[str] = []
    warnings: list[str] = []
    rows: list[B3ImportRowOut] = []


class B3ImportCommitRequest(BaseModel):
    rows: list[B3ImportRowOut] = Field(..., max_length=50_000)
    skip_duplicates: bool = True
    create_missing_assets: bool = True


class B3ImportCommitResponse(BaseModel):
    assets_created: list[str] = []
    transactions_created: int
    duplicates_skipped: int
    warnings: list[str] = []


class BrokerPositionOut(BaseModel):
    asset_id: int
    ticker: str
    asset_class: AssetClassLiteral
    quantity: float
    value_brl: float


class BrokerOut(BaseModel):
    broker: str | None  # None: not informed
    value_brl: float
    weight_pct: float
    positions: list[BrokerPositionOut]


class MissingBrokerOut(BaseModel):
    asset_id: int
    ticker: str
    name: str
    transactions: int


class BrokerReportOut(BaseModel):
    brokers: list[BrokerOut]
    names: list[str]
    missing: list[MissingBrokerOut]


class BrokerFillRequest(BaseModel):
    broker: RequiredText = Field(..., max_length=60)
    asset_ids: list[int] = Field(..., min_length=1, max_length=5000)


class BrokerRenameRequest(BaseModel):
    old: str = Field(..., min_length=1, max_length=60)
    new: RequiredText = Field(..., max_length=60)


class ValuationRequest(BaseModel):
    ticker: str | None = None
    current_price: float = Field(..., gt=0.0)
    lpa: float = Field(default=0.0)
    vpa: float = Field(default=0.0)
    dpa: float = Field(default=0.0, ge=0.0)
    graham_multiplier: float = Field(default=22.5, ge=5.0, le=35.0)
    bazin_target_yield_pct: float = Field(default=6.0, ge=2.0, le=18.0)
    discount_rate_pct: float = Field(default=12.5, ge=4.0, le=30.0)
    growth_5y_pct: float = Field(default=8.0, ge=-10.0, le=30.0)
    terminal_growth_pct: float = Field(default=4.5, ge=0.0, le=10.0)
    projection_years: int = Field(default=5, ge=3, le=10)
    fcf_conversion_pct: float = Field(default=100.0, ge=10.0, le=150.0)
    asset_class: AssetClassLiteral | None = None


class ValuationModelResult(BaseModel):
    model: str
    label: str
    fair_price: float | None
    margin_of_safety_pct: float | None
    formula: str
    note: str


class ReverseDcfOut(BaseModel):
    implied_growth_5y_pct: float | None = None
    discount_rate_pct: float
    terminal_growth_pct: float
    verdict: str


class SensitivityCellOut(BaseModel):
    discount_rate_pct: float
    terminal_growth_pct: float
    fair_price: float | None = None
    upside_pct: float | None = None


class ValuationResponse(BaseModel):
    current_price: float
    earnings_yield_pct: float | None
    implied_pe: float | None
    implied_pb: float | None
    implied_dy_pct: float | None
    consensus_fair_price: float | None
    consensus_mos_pct: float | None
    verdict: Literal["subavaliado", "preco_justo", "esticado", "insuficiente"]
    models: list[ValuationModelResult]
    reverse_dcf: ReverseDcfOut | None = None
    sensitivity_matrix: list[SensitivityCellOut] = []


class TickerLookupRequest(BaseModel):
    ticker: str = Field(..., min_length=1, max_length=24)
    asset_class: AssetClassLiteral = "acoes_br"


class TickerLookupResponse(BaseModel):
    ticker: str
    yahoo_symbol: str
    name: str
    asset_class: AssetClassLiteral
    currency: CurrencyLiteral
    price: float | None
    fifty_two_week_high: float | None
    fifty_two_week_low: float | None
    source: str
    found: bool


class StudyChecklistUpdate(BaseModel):
    moat_ok: bool = True
    debt_ok: bool = True
    valuation_ok: bool = False
    governance_ok: bool = True
    fit_ok: bool = True
    fair_price: float | None = Field(default=None, gt=0.0)
    thesis_notes: str | None = None
    risks_notes: str | None = None


class StudyChecklistItemOut(BaseModel):
    asset_id: int
    ticker: str
    name: str
    asset_class: str
    asset_class_label: str
    currency: str
    current_price_native: float
    target_score: float
    moat_ok: bool
    debt_ok: bool
    valuation_ok: bool
    governance_ok: bool
    fit_ok: bool
    checklist_score: int
    reviewed: bool = True  # False: the user never answered it
    fair_price: float | None
    margin_of_safety_pct: float | None
    thesis_notes: str | None
    risks_notes: str | None


class OfficialQuarterRow(BaseModel):
    """One quarter alone, in R$ billions, as filed at CVM."""

    reference_date: date
    revenue: float | None = None
    net_income: float | None = None
    net_margin_pct: float | None = None
    revenue_growth_pct: float | None = None
    net_income_growth_pct: float | None = None


class StudyPeersOut(BaseModel):
    """The same figure in the other assets of the exchange with enough trading."""

    count: int
    low: float  # 10% are below
    first_quarter: float
    median: float
    third_quarter: float
    high: float  # 10% are above
    better_than_pct: int


class StudyIndicatorOut(BaseModel):
    key: str
    label: str
    unit: str
    value: float
    better: Literal["low", "high"] | None
    from_catalog: bool  # fixed text of the app, from January 2025
    peers: StudyPeersOut | None = None


class AssetStudyOut(BaseModel):
    ticker: str
    asset_class: str | None = None
    currency: str = "BRL"
    price: float | None = None
    price_from_catalog: bool = False
    source: str | None = None
    from_catalog: bool = False
    indicators: list[StudyIndicatorOut] = []
    earnings_per_share: float | None = None
    book_per_share: float | None = None
    dividends_per_share: float | None = None
    growth_hint_pct: float | None = None
    quarters: list[OfficialQuarterRow] = []
    fund_report: CvmFiiOfficialOut | None = None
    summary: str | None = None
    strengths: list[str] = []
    risks: list[str] = []


class SimulationRequest(BaseModel):
    initial_patrimony_brl: float = Field(..., ge=0.0)
    monthly_contribution_brl: float = Field(..., ge=0.0)
    annual_contribution_growth_pct: float = Field(default=5.0, ge=0.0, le=30.0)
    years: int = Field(default=15, ge=1, le=45)
    expected_annual_return_pct: float = Field(default=12.5, ge=0.0, le=40.0)
    annual_inflation_pct: float = Field(default=4.65, ge=0.0, le=20.0)
    annual_volatility_pct: float = Field(default=11.0, ge=0.0, le=60.0)
    target_monthly_income_brl: float = Field(default=8000.0, ge=0.0)
    safe_withdrawal_rate_pct: float = Field(default=4.5, ge=1.0, le=12.0)
    simulations: int = Field(default=500, ge=100, le=2000)


class SimulationYearPoint(BaseModel):
    year: int
    calendar_year: int
    invested_nominal_brl: float
    invested_real_brl: float
    deterministic_nominal_brl: float
    deterministic_real_brl: float
    p10_real_brl: float
    p50_real_brl: float
    p90_real_brl: float
    p10_nominal_brl: float
    p50_nominal_brl: float
    p90_nominal_brl: float


class SimulationSummary(BaseModel):
    target_patrimony_real_brl: float
    final_invested_nominal_brl: float
    final_invested_real_brl: float
    final_p10_real_brl: float
    final_p50_real_brl: float
    final_p90_real_brl: float
    final_p50_nominal_brl: float
    compound_interest_real_brl: float
    estimated_monthly_income_p50_real_brl: float
    estimated_monthly_income_p10_real_brl: float
    success_probability_pct: float
    fire_reached_year_p50: int | None
    expected_real_return_pct: float


class SimulationResponse(BaseModel):
    summary: SimulationSummary
    points: list[SimulationYearPoint]


NewsCategoryLiteral = Literal["macro", "acoes_br", "fiis", "internacional", "cripto"]
NewsSentimentLiteral = Literal["positive", "neutral", "warning"]


class NewsArticleOut(BaseModel):
    id: int
    title: str
    summary: str | None
    url: str
    source: str
    category: NewsCategoryLiteral
    sentiment: NewsSentimentLiteral
    related_tickers: list[str]
    published_at: datetime
    is_bookmarked: bool
    is_live: bool


class NewsHubResponse(BaseModel):
    total_count: int
    portfolio_related_count: int
    bookmarked_count: int
    live_count: int
    last_updated_at: datetime | None
    category_counts: dict[str, int]
    ticker_counts: dict[str, int]
    articles: list[NewsArticleOut]


class NewsRefreshResponse(BaseModel):
    fetched_count: int
    new_articles: int
    sources_ok: list[str]
    sources_failed: list[str]


OpenBBModeLiteral = Literal["sdk", "rest_api", "fallback"]
DataOriginLiteral = Literal["live", "cached", "reference", "synthetic", "unavailable"]


class OpenBBStatusOut(BaseModel):
    connected: bool
    mode: OpenBBModeLiteral
    sdk_installed: bool
    sdk_version: str | None = None
    api_version: str = "v5"
    available_providers: list[str] = []
    openbb_routers_installed: bool = False
    api_url: str
    api_reachable: bool
    paused_providers: list[str] = []  # failed several times in a row
    message: str


class OpenBBQuoteOut(BaseModel):
    symbol: str
    provider: str
    mode: OpenBBModeLiteral
    name: str | None = None
    currency: str | None = None
    price: float | None = None
    change_pct: float | None = None
    day_high: float | None = None
    day_low: float | None = None
    volume: float | None = None
    year_high: float | None = None
    year_low: float | None = None
    raw: dict = {}


class OpenBBFundamentalsOut(BaseModel):
    symbol: str
    provider: str
    mode: OpenBBModeLiteral
    market_cap: float | None = None
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    ev_ebitda: float | None = None
    dividend_yield_pct: float | None = None
    roe_pct: float | None = None
    roic_pct: float | None = None
    eps: float | None = None
    book_value_per_share: float | None = None
    debt_to_equity: float | None = None
    debt_ebitda: float | None = None
    raw: dict = {}


class OpenBBHistoryPoint(BaseModel):
    date: str
    open: float | None = None
    high: float | None = None
    low: float | None = None
    close: float
    volume: float | None = None


class OpenBBHistoryOut(BaseModel):
    symbol: str
    provider: str
    mode: OpenBBModeLiteral
    points: list[OpenBBHistoryPoint]


class OpenBBNewsItem(BaseModel):
    title: str
    url: str
    source: str
    published_at: str | None = None


class OpenBBNewsOut(BaseModel):
    symbol: str
    provider: str
    mode: OpenBBModeLiteral
    items: list[OpenBBNewsItem]


class TerminalTechnicalPoint(BaseModel):
    date: str
    sma20: float | None = None
    sma50: float | None = None
    ema200: float | None = None
    bb_upper: float | None = None
    bb_lower: float | None = None
    vwap: float | None = None
    rsi14: float | None = None
    atr14: float | None = None
    macd: float | None = None
    macd_signal: float | None = None
    macd_hist: float | None = None


class TechnicalSummaryOut(BaseModel):
    signal: Literal["compra_forte", "compra", "neutro", "venda", "venda_forte"]
    trend: str
    rsi14: float | None = None
    atr14: float | None = None
    atr_pct: float | None = None
    pivot: float | None = None
    support1: float | None = None
    resistance1: float | None = None
    distance_sma50_pct: float | None = None
    distance_ema200_pct: float | None = None


class TerminalTradeMarker(BaseModel):
    date: str
    tx_type: Literal["buy", "sell"]
    quantity: float
    unit_price: float
    label: str


class TerminalPortfolioOverlay(BaseModel):
    in_portfolio: bool
    asset_id: int | None = None
    ticker: str | None = None
    asset_class: str | None = None
    quantity: float = 0.0
    avg_price_native: float | None = None
    current_value_brl: float = 0.0
    pnl_brl: float = 0.0
    pnl_pct: float = 0.0
    weight_pct: float = 0.0
    target_weight_pct: float = 0.0
    fair_price: float | None = None
    thesis_notes: str | None = None
    markers: list[TerminalTradeMarker] = []


class TerminalSnapshotOut(BaseModel):
    symbol: str
    provider: str
    status: OpenBBStatusOut
    quote: OpenBBQuoteOut
    fundamentals: OpenBBFundamentalsOut | None  # None: asked for only the chart
    history: OpenBBHistoryOut
    technicals: list[TerminalTechnicalPoint]
    technical_summary: TechnicalSummaryOut | None = None
    news: OpenBBNewsOut | None
    portfolio_overlay: TerminalPortfolioOverlay
    graham_fair_price: float | None = None
    bazin_fair_price: float | None = None
    strengths: list[str] = []
    risks: list[str] = []
    found: bool = True
    data_origin: DataOriginLiteral = "reference"
    asset_class: str | None = None


class TerminalDetailsOut(BaseModel):
    """What the chart does not need to be drawn."""

    symbol: str
    fundamentals: OpenBBFundamentalsOut
    graham_fair_price: float | None = None
    bazin_fair_price: float | None = None
    news: OpenBBNewsOut


class ComparePoint(BaseModel):
    date: str
    return_pct: float


class CompareSeriesItem(BaseModel):
    symbol: str
    label: str
    color: str
    total_return_pct: float
    points: list[ComparePoint]


class CompareResponse(BaseModel):
    days: int
    series: list[CompareSeriesItem]


class MacroTapeItem(BaseModel):
    symbol: str
    label: str
    price: float | None = None
    change_pct: float | None = None
    unit: str = ""
    category: Literal["index", "fx", "crypto", "rate"]


class MacroTapeResponse(BaseModel):
    items: list[MacroTapeItem]


class FinancialYearRow(BaseModel):
    year: str
    revenue: float
    ebitda: float | None = None
    net_income: float
    ebitda_margin_pct: float | None = None
    net_margin_pct: float | None = None
    total_assets: float | None = None
    cash_and_equiv: float | None = None
    total_debt: float | None = None
    net_debt: float | None = None
    equity: float | None = None
    operating_cash_flow: float | None = None
    capex: float | None = None
    free_cash_flow: float | None = None
    dividends_paid: float | None = None


class DuPontBreakdownOut(BaseModel):
    net_margin_pct: float | None = None
    asset_turnover: float | None = None
    equity_multiplier: float | None = None
    dupont_roe_pct: float | None = None
    primary_driver: str


class WaccEvaOut(BaseModel):
    cost_of_equity_pct: float
    cost_of_debt_after_tax_pct: float
    wacc_pct: float
    roic_pct: float | None = None
    eva_spread_pct: float | None = None
    creates_value: bool | None = None


class PiotroskiCriterionOut(BaseModel):
    code: str
    label: str
    passed: bool | None  # None: no data to evaluate
    detail: str


class PiotroskiScoreOut(BaseModel):
    score: int
    max_score: int = 9
    grade: Literal["forte", "moderado", "fraco"]
    criteria: list[PiotroskiCriterionOut] = []


class AltmanZScoreOut(BaseModel):
    z_score: float | None = None
    zone: Literal["segura", "cinza", "alerta", "nao_aplicavel"]
    note: str


class FundamentalProOut(BaseModel):
    dupont: DuPontBreakdownOut | None = None
    wacc_eva: WaccEvaOut | None = None
    piotroski: PiotroskiScoreOut | None = None
    altman: AltmanZScoreOut | None = None
    reverse_dcf: ReverseDcfOut | None = None


class FinancialStatementsOut(BaseModel):
    symbol: str
    currency: str
    unit_label: str  # e.g. "R$ bilhões", "US$ bilhões", "€ bilhões"
    provider: str
    mode: OpenBBModeLiteral
    data_origin: DataOriginLiteral = "reference"
    note: str | None = None
    rows: list[FinancialYearRow]
    quality_diagnostics: FundamentalProOut | None = None


class AnalystConsensusOut(BaseModel):
    rating: Literal["Compra Forte", "Compra", "Manter", "Venda"]
    buy_count: int
    hold_count: int
    sell_count: int
    target_low: float
    target_mean: float
    target_high: float
    upside_pct: float | None = None


class DividendHistoryRow(BaseModel):
    ex_date: str
    amount: float
    label: str = "Dividendo / JCP"


class SecurityDescriptionOut(BaseModel):
    symbol: str
    name: str
    exchange: str
    country: str
    sector: str
    industry: str
    currency: str
    market_cap_label: str
    beta: float | None = None
    employees: int | None = None
    website: str | None = None
    description: str
    provider: str
    mode: OpenBBModeLiteral
    found: bool = True
    data_origin: DataOriginLiteral = "reference"
    consensus_origin: DataOriginLiteral = "reference"
    dividends_origin: DataOriginLiteral = "reference"
    consensus: AnalystConsensusOut | None = None
    dividends: list[DividendHistoryRow] = []


class PeerComparisonRow(BaseModel):
    symbol: str
    ticker: str
    name: str
    is_target: bool
    price: float
    currency: str
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    ev_ebitda: float | None = None
    dividend_yield_pct: float | None = None
    roe_pct: float | None = None
    roic_pct: float | None = None
    net_margin_pct: float | None = None
    debt_ebitda: float | None = None
    quality_score: int
    price_from_catalog: bool = False
    fundamentals_source: str = ""


class PeerComparisonOut(BaseModel):
    symbol: str
    sector: str
    provider: str
    mode: OpenBBModeLiteral
    peers_available: bool = True
    mixed_currencies: bool = False
    note: str | None = None
    peers: list[PeerComparisonRow]
    sector_avg_pe: float | None = None
    sector_avg_pb: float | None = None
    sector_avg_ev_ebitda: float | None = None
    sector_avg_dy: float | None = None
    sector_avg_roe: float | None = None
    sector_avg_debt_ebitda: float | None = None
    sector_median_pe: float | None = None
    sector_median_pb: float | None = None
    sector_median_ev_ebitda: float | None = None
    sector_median_dy: float | None = None
    sector_median_roe: float | None = None
    sector_median_debt_ebitda: float | None = None


class YieldCurvePoint(BaseModel):
    maturity: str
    years: float
    br_rate_pct: float | None = None
    us_rate_pct: float | None = None
    eu_rate_pct: float | None = None
    br_real_rate_pct: float | None = None
    br_breakeven_pct: float | None = None


class MacroNowcastCardOut(BaseModel):
    key: str
    label: str
    region: Literal["US", "EU", "GLOBAL", "BR"]
    value: str
    unit: str | None = None
    signal: Literal["positivo", "neutro", "alerta"] = "neutro"
    source: str
    origin: DataOriginLiteral = "reference"
    detail: str


class FocusExpectationRow(BaseModel):
    year: int
    ipca_pct: float | None = None
    selic_pct: float | None = None
    pib_pct: float | None = None
    cambio_brl: float | None = None


class MacroStatItem(BaseModel):
    country: Literal["BR", "US"]
    label: str
    value: str
    detail: str


class EconomicEventItem(BaseModel):
    date: str
    country: str
    event: str
    impact: Literal["alto", "medio", "baixo"]
    consensus: str


class YieldCurveMacroOut(BaseModel):
    provider: str
    mode: OpenBBModeLiteral
    br_curve_origin: DataOriginLiteral = "reference"
    us_curve_origin: DataOriginLiteral = "reference"
    eu_curve_origin: DataOriginLiteral = "reference"
    macro_origin: DataOriginLiteral = "reference"
    calendar_origin: DataOriginLiteral = "reference"
    focus_origin: DataOriginLiteral = "reference"
    br_curve_note: str | None = None
    br_spread_10y_2y_bps: int | None = None
    us_spread_10y_2y_bps: int | None = None
    us_inverted: bool
    br_real_rate_pct: float
    curve: list[YieldCurvePoint]
    macro_stats: list[MacroStatItem]
    calendar: list[EconomicEventItem]
    focus_expectations: list[FocusExpectationRow] = []
    nowcast_indicators: list[MacroNowcastCardOut] = []
    pending: list[str] = []  # sources still being read: ask again in a moment


class MarketMoverItem(BaseModel):
    symbol: str
    ticker: str
    name: str
    market: Literal["B3", "EUA", "GLOBAL", "CRIPTO"]
    sector: str
    price: float
    currency: str
    change_pct: float
    volume_label: str


class MarketMoversOut(BaseModel):
    provider: str
    mode: OpenBBModeLiteral
    data_origin: DataOriginLiteral = "reference"
    gainers: list[MarketMoverItem]
    losers: list[MarketMoverItem]
    most_active: list[MarketMoverItem]
    heatmap: list[MarketMoverItem]


class EarningsQuarterRow(BaseModel):
    period_ending: str
    report_date: str | None = None
    eps_estimated: float | None = None
    eps_actual: float | None = None
    surprise_pct: float | None = None
    beat: bool | None = None


class AnalystRevisionRow(BaseModel):
    published_date: str | None = None
    analyst_firm: str
    action: str | None = None
    rating_current: str | None = None
    price_target: float | None = None
    price_target_previous: float | None = None


class EarningsAnalysisOut(BaseModel):
    symbol: str
    currency: str
    provider: str
    mode: OpenBBModeLiteral
    data_origin: DataOriginLiteral = "reference"
    beat_rate_pct: float | None = None
    avg_surprise_pct: float | None = None
    next_earnings_date: str | None = None
    quarters: list[EarningsQuarterRow] = []
    revisions: list[AnalystRevisionRow] = []
    official_quarters: list[OfficialQuarterRow] = []
    needs_cvm_sync: bool = False
    note: str | None = None


class InstitutionalHolderRow(BaseModel):
    owner_name: str
    shares_held: float | None = None
    shares_change_pct: float | None = None
    market_value: float | None = None
    date: str | None = None


class InsiderTradeRow(BaseModel):
    transaction_date: str | None = None
    owner_name: str
    owner_title: str | None = None
    side: Literal["compra", "venda", "outro"]
    shares: float | None = None
    price: float | None = None
    value: float | None = None


class ShortInterestPoint(BaseModel):
    settlement_date: str
    short_position: float
    change_pct: float | None = None
    days_to_cover: float | None = None
    avg_daily_volume: float | None = None


class SegmentExcerptRow(BaseModel):
    name: str
    text: str


class OwnershipAnalysisOut(BaseModel):
    symbol: str
    currency: str
    provider: str
    mode: OpenBBModeLiteral
    data_origin: DataOriginLiteral = "reference"
    holders: list[InstitutionalHolderRow] = []
    insiders: list[InsiderTradeRow] = []
    short_interest: list[ShortInterestPoint] = []
    segments: list[SegmentExcerptRow] = []
    insider_net_sentiment: Literal["comprador", "vendedor", "neutro"] = "neutro"
    note: str | None = None


class OptionStrikeRowOut(BaseModel):
    strike: float
    call_bid: float | None = None
    call_ask: float | None = None
    call_iv_pct: float | None = None
    call_volume: int | None = None
    call_oi: int | None = None
    call_delta: float | None = None
    put_bid: float | None = None
    put_ask: float | None = None
    put_iv_pct: float | None = None
    put_volume: int | None = None
    put_oi: int | None = None
    put_delta: float | None = None


class OptionSmilePointOut(BaseModel):
    strike: float
    call_iv_pct: float | None = None
    put_iv_pct: float | None = None


class OptionsMonitorOut(BaseModel):
    symbol: str
    currency: str
    underlying_price: float | None = None
    provider: str
    mode: OpenBBModeLiteral
    data_origin: DataOriginLiteral = "unavailable"
    iv30_pct: float | None = None
    hv30_pct: float | None = None
    iv_hv_spread_pct: float | None = None
    put_call_volume_ratio: float | None = None
    put_call_oi_ratio: float | None = None
    max_pain_strike: float | None = None
    selected_expiration: str | None = None
    available_expirations: list[str] = []
    smile_points: list[OptionSmilePointOut] = []
    chain_rows: list[OptionStrikeRowOut] = []
    note: str | None = None


class StressScenarioImpactOut(BaseModel):
    asset_class: str
    label: str
    impact_brl: float
    impact_pct: float


class StressScenarioOut(BaseModel):
    scenario_id: str
    name: str
    category: Literal["crise_historica", "choque_macro"]
    description: str
    portfolio_impact_pct: float
    portfolio_impact_brl: float
    post_shock_value_brl: float
    by_class: list[StressScenarioImpactOut] = []


class FrontierPointOut(BaseModel):
    vol_pct: float
    return_pct: float
    sharpe: float
    label: str | None = None


class FrontierPortfolioOut(BaseModel):
    key: Literal["current", "min_variance", "max_sharpe", "risk_parity"]
    label: str
    expected_return_pct: float
    volatility_pct: float
    sharpe_ratio: float
    weights: dict[str, float]


class FamaFrenchFactorBetaOut(BaseModel):
    factor: str
    label: str
    beta: float
    interpretation: str


class FamaFrenchReportOut(BaseModel):
    data_origin: DataOriginLiteral
    provider: str
    observations: int
    alpha_annualized_pct: float | None = None
    r_squared: float | None = None
    factors: list[FamaFrenchFactorBetaOut] = []
    note: str


class QuantLabResponse(BaseModel):
    portfolio_value_brl: float
    risk_free_rate_pct: float
    stress_tests: list[StressScenarioOut] = []
    frontier_cloud: list[FrontierPointOut] = []
    frontier_strategies: list[FrontierPortfolioOut] = []
    fama_french: FamaFrenchReportOut


class TerminalWatchlistItemCreate(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    label: str | None = Field(default=None, max_length=64)
    group_name: str = Field(default="Principal", max_length=48)
    notes: str | None = Field(default=None, max_length=200)


class TerminalWatchlistItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    group_name: str
    symbol: str
    label: str
    notes: str | None = None
    created_at: datetime | None = None


class PolicyStatementUpdate(BaseModel):
    investor_profile: Literal["conservador", "moderado", "arrojado"] = "moderado"
    horizon_years: int = Field(default=15, ge=1, le=60)
    monthly_contribution_goal_brl: float = Field(default=3000.0, ge=0.0)
    emergency_fund_months: int = Field(default=6, ge=0, le=36)
    max_single_asset_pct: float = Field(default=15.0, ge=1.0, le=100.0)
    max_sector_pct: float = Field(default=30.0, ge=5.0, le=100.0)
    min_usd_exposure_pct: float = Field(default=15.0, ge=0.0, le=100.0)
    min_quality_score: float = Field(default=5.0, ge=0.0, le=10.0)
    rebalance_band_pp: float = Field(default=5.0, ge=1.0, le=25.0)
    sell_criteria: str = Field(..., min_length=5, max_length=2000)
    mission_statement: str = Field(..., min_length=5, max_length=2000)


class IpsCheckItemOut(BaseModel):
    rule_key: str
    label: str
    status: Literal["ok", "warning", "breach"]
    current_value: str
    limit_value: str
    detail: str


class PolicyStatementOut(PolicyStatementUpdate):
    id: int = 1
    updated_at: datetime | None = None
    adherence_score_pct: int | None = None  # None while the portfolio is empty
    checks: list[IpsCheckItemOut] = []


class DecisionLogCreate(BaseModel):
    ticker: str = Field(..., min_length=1, max_length=32)
    action: Literal["compra", "venda", "manter", "revisao"] = "compra"
    decision_date: date
    price_at_decision: float | None = Field(default=None, gt=0.0)
    conviction: int = Field(default=4, ge=1, le=5)
    thesis_rationale: str = Field(..., min_length=5, max_length=3000)
    premortem_risks: str = Field(..., min_length=5, max_length=3000)
    expected_catalyst: str | None = Field(default=None, max_length=1000)
    review_date: date | None = None


class DecisionLogUpdate(BaseModel):
    postmortem_outcome: Literal["em_andamento", "acerto", "erro"] | None = None
    postmortem_notes: str | None = Field(default=None, max_length=3000)
    review_date: date | None = None
    conviction: int | None = Field(default=None, ge=1, le=5)


class DecisionLogOut(BaseModel):
    id: int
    ticker: str
    action: Literal["compra", "venda", "manter", "revisao"]
    decision_date: date
    price_at_decision: float | None = None
    current_price: float | None = None
    return_since_decision_pct: float | None = None
    conviction: int
    thesis_rationale: str
    premortem_risks: str
    expected_catalyst: str | None = None
    review_date: date | None = None
    review_due: bool = False
    postmortem_outcome: Literal["em_andamento", "acerto", "erro"]
    postmortem_notes: str | None = None
    created_at: datetime | None = None


AlertRuleTypeLiteral = Literal[
    "price_below",
    "price_above",
    "mos_above",
    "weight_above",
    "tax_acoes_near_limit",
]


class AlertRuleCreate(BaseModel):
    ticker: str | None = Field(default=None, max_length=32)
    rule_type: AlertRuleTypeLiteral
    threshold: float = Field(..., ge=0.0)
    label: str = Field(..., min_length=2, max_length=140)


class AlertRuleEvaluatedOut(BaseModel):
    id: int
    ticker: str | None = None
    rule_type: AlertRuleTypeLiteral
    threshold: float
    label: str
    is_active: bool
    triggered: bool
    severity: Literal["warning", "good", "info"]
    current_value_label: str
    message: str
    created_at: datetime | None = None


class RedemptionOut(BaseModel):
    date: DateType
    gross_brl: float
    iof_brl: float
    tax_brl: float
    net_brl: float


class FixedIncomeItemOut(BaseModel):
    asset_id: int
    ticker: str
    name: str
    rf_indexer: str
    rf_rate: float
    rf_maturity_date: date | None
    tax_kind: RfTaxLiteral
    tax_informed: bool  # False: deduced from the name
    cost_brl: float
    today: RedemptionOut
    tax_rate_pct: float  # average of the lots, on the gain
    next_rate_on: date | None
    next_rate_pct: float | None
    at_maturity: RedemptionOut | None  # with today's CDI and IPCA


class FixedIncomeReportOut(BaseModel):
    items: list[FixedIncomeItemOut]
    gross_brl: float
    taxes_brl: float
    net_brl: float
    cdi_annual_pct: float
    ipca_annual_pct: float


class FixedIncomeOffer(BaseModel):
    rf_indexer: RfIndexerLiteral
    rf_rate: float = Field(..., ge=0.0, le=500.0)
    tax_kind: RfTaxLiteral


class FixedIncomeCompareRequest(BaseModel):
    amount_brl: float = Field(..., gt=0.0, le=1e9)
    start_date: date = Field(default_factory=date.today)
    end_date: date
    offers: list[FixedIncomeOffer] = Field(..., min_length=2, max_length=4)

    @model_validator(mode="after")
    def _check_term(self):
        days = (self.end_date - self.start_date).days
        if not 1 <= days <= 366 * 40:
            raise ValueError("O vencimento deve ser depois da compra, em até 40 anos.")
        return self


class FixedIncomeOfferOut(FixedIncomeOffer):
    gross_brl: float
    iof_brl: float
    tax_brl: float
    net_brl: float
    tax_rate_pct: float
    net_annual_pct: float
    equivalent_cdb_pct: float | None  # % of CDI of a CDB with the same net result


class FixedIncomeCompareResponse(BaseModel):
    days: int
    offers: list[FixedIncomeOfferOut]
    best_index: int | None  # None: same result
    cdi_annual_pct: float
    ipca_annual_pct: float


class GoalIn(BaseModel):
    name: RequiredText = Field(..., max_length=80)
    target_brl: float = Field(..., gt=0.0, le=1e10)
    target_date: date
    real_return_pct: float = Field(default=0.0, ge=0.0, le=20.0)
    outside_brl: float = Field(default=0.0, ge=0.0, le=1e10)
    asset_ids: list[int] = Field(default=[], max_length=1000)


class GoalAssetOut(BaseModel):
    asset_id: int
    ticker: str
    value_brl: float


class GoalOut(BaseModel):
    id: int
    name: str
    target_brl: float
    target_date: date
    real_return_pct: float
    outside_brl: float
    assets: list[GoalAssetOut]
    saved_brl: float
    progress_pct: float
    months_left: int
    monthly_needed_brl: float
    monthly_pace_brl: float  # new money of the last months; negative when more came out than in
    expected_on: date | None  # month of the target at the current pace
    status: Literal["alcancada", "no_ritmo", "abaixo", "vencida"]


class GoalsOut(BaseModel):
    goals: list[GoalOut]
    monthly_needed_brl: float  # all goals together


class HomeTaskOut(BaseModel):
    kind: Literal["darf", "evento", "alerta", "revisao", "vencimento", "cotacao", "custo", "meta"]
    severity: Literal["urgente", "atencao", "info"]
    title: str
    detail: str
    date: DateType | None = None
    amount_brl: float | None = None
    ticker: str | None = None


class HomeEventOut(BaseModel):
    kind: Literal["darf", "provento", "vencimento", "revisao"]
    date: DateType
    title: str
    amount_brl: float | None = None
    estimated: bool = False
    ticker: str | None = None


class HomeOut(BaseModel):
    tasks: list[HomeTaskOut]
    events: list[HomeEventOut]
    calendar_days: int
    goals: list[GoalOut] = []


class BackupInfoOut(BaseModel):
    name: str
    created_at: datetime
    reason: str
    reason_label: str
    size_bytes: int


class BackupRestoreOut(BaseModel):
    restored: bool
    safety_backup: str
