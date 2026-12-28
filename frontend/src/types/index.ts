export type AssetClass = 'acoes_br' | 'fiis' | 'renda_fixa' | 'internacional' | 'cripto';
export type Currency = 'BRL' | 'USD';
export type RfIndexer = 'PRE' | 'CDI' | 'IPCA';
export type RfTax = 'regressivo' | 'letra' | 'isento';
export type TxType = 'buy' | 'sell' | 'dividend' | 'jcp' | 'split' | 'bonus';

export interface MarketIndicators {
  usd_brl: number;
  cdi_annual: number;
  ipca_annual: number;
  sources: Record<string, string>;
  updated_at: string | null;
}

export interface ClassBreakdownItem {
  asset_class: AssetClass;
  label: string;
  color: string;
  current_value_brl: number;
  cost_basis_brl: number;
  pnl_brl: number;
  pnl_pct: number;
  dividends_brl: number;
  realized_brl: number;
  result_brl: number;
  result_pct: number;
  current_weight_pct: number;
  target_pct: number;
  diff_pct: number;
  asset_count: number;
}

export interface HoldingPosition {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  currency: Currency;
  sector: string;
  target_score: number;
  thesis_notes: string | null;
  rf_indexer: RfIndexer | null;
  rf_rate: number | null;
  rf_maturity_date: string | null;
  rf_tax: RfTax | null;
  is_closed: boolean;
  quantity: number;
  avg_price_native: number;
  current_price_native: number;
  price_source: string;
  price_updated_at: string | null;
  cost_basis_brl: number;
  current_value_brl: number;
  pnl_brl: number;
  pnl_pct: number;
  dividends_brl: number;
  /** Result of what was already sold. */
  realized_brl: number;
  /** Everything ever put in. */
  invested_brl: number;
  /** What is held, what was sold and the income, together. */
  result_brl: number;
  result_pct: number;
  current_weight_pct: number;
  target_weight_pct: number;
  weight_diff_pct: number;
}

export interface PortfolioSummary {
  total_value_brl: number;
  total_cost_brl: number;
  total_pnl_brl: number;
  total_pnl_pct: number;
  total_dividends_brl: number;
  total_realized_brl: number;
  total_invested_brl: number;
  /** What is held, what was sold and the income, together. */
  total_result_brl: number;
  /** Over total_invested_brl. */
  total_result_pct: number;
  usd_exposure_pct: number;
  brl_exposure_pct: number;
  asset_count: number;
  indicators: MarketIndicators;
  by_class: ClassBreakdownItem[];
  holdings: HoldingPosition[];
}

export interface AllocationTargetItem {
  asset_class: AssetClass;
  label: string;
  target_pct: number;
  color: string;
}

export interface TransactionItem {
  id: number;
  asset_id: number;
  ticker: string;
  asset_name: string;
  asset_class: AssetClass;
  currency: Currency;
  tx_type: TxType;
  trade_date: string;
  quantity: number;
  unit_price: number;
  fees: number;
  fx_rate: number;
  total_native: number;
  total_brl: number;
  notes: string | null;
  broker: string | null;
  price_warning: string | null;
}

export interface RebalanceRequest {
  contribution_brl: number;
  max_assets: number | null;
  min_order_brl: number;
  only_underweight: boolean;
}

export interface RebalanceSuggestion {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  currency: Currency;
  current_value_brl: number;
  current_weight_pct: number;
  target_weight_pct: number;
  deficit_brl: number;
  suggested_amount_brl: number;
  estimated_units: number;
  unit_price_brl: number;
  post_value_brl: number;
  post_weight_pct: number;
  remaining_gap_pct: number;
  price_missing?: boolean;
}

export interface RebalanceClassProjection {
  asset_class: AssetClass;
  label: string;
  color: string;
  current_weight_pct: number;
  post_weight_pct: number;
  target_pct: number;
  suggested_amount_brl: number;
}

export interface RebalanceResponse {
  contribution_brl: number;
  allocated_brl: number;
  unallocated_brl: number;
  current_total_brl: number;
  projected_total_brl: number;
  suggestions: RebalanceSuggestion[];
  class_projections: RebalanceClassProjection[];
}

export interface AssetCreatePayload {
  ticker: string;
  yahoo_symbol?: string | null;
  name: string;
  asset_class: AssetClass;
  currency: Currency;
  sector: string;
  target_score: number;
  thesis_notes?: string | null;
  rf_indexer?: RfIndexer | null;
  rf_rate?: number | null;
  rf_maturity_date?: string | null;
  rf_tax?: RfTax | null;
  last_price?: number | null;
}

export interface AssetUpdatePayload {
  name?: string;
  sector?: string;
  target_score?: number;
  thesis_notes?: string | null;
  rf_indexer?: RfIndexer | null;
  rf_rate?: number | null;
  rf_maturity_date?: string | null;
  rf_tax?: RfTax | null;
  last_price?: number | null;
}

export type B3ReconciliationStatus = 'ok' | 'em_liquidacao' | 'quantidade' | 'so_b3' | 'so_app' | 'valor' | 'corretora';

export interface B3ReconciliationRow {
  ticker: string;
  name: string;
  asset_id: number | null;
  is_bond: boolean;
  institutions: string[];
  by_broker: Array<{ broker: string | null; b3_quantity: number; app_quantity: number }>;
  b3_quantity: number;
  app_quantity: number;
  difference: number;
  b3_value_brl: number | null;
  app_value_brl: number | null;
  status: B3ReconciliationStatus;
  note: string;
  suggested_type: 'buy' | 'sell' | 'split' | 'bonus' | null;
  suggested_quantity: number | null;
  suggested_date: string | null;
}

export interface B3Reconciliation {
  reference_date: string;
  matched: number;
  differences: number;
  rows: B3ReconciliationRow[];
  outside_b3: string[];
  warnings: string[];
}

export interface MissingCorporateEvent {
  id: number;
  asset_id: number;
  ticker: string;
  event_date: string;
  factor: number;
  quantity_before: number;
  suggested_type: 'split' | 'bonus';
  suggested_quantity: number;
}

export interface TransactionCreatePayload extends TransactionUpdatePayload {
  asset_id: number;
}

export interface TransactionUpdatePayload {
  tx_type: TxType;
  trade_date: string;
  quantity: number;
  unit_price: number;
  fees: number;
  fx_rate: number;
  notes?: string | null;
  broker?: string | null;
}

export type PerformancePeriod = '3m' | '6m' | '1y' | 'ytd' | 'all';

export interface PerformancePoint {
  date: string;
  portfolio_value_brl: number;
  invested_brl: number;
  profit_brl: number;
  portfolio_pct: number;
  cdi_pct: number;
  ibov_pct: number;
  ipca_pct: number;
  sp500_brl_pct: number;
}

export interface AssetPulse {
  asset_id: number;
  ticker: string;
  day: string;
  change_pct: number;
  /** Closes of the last 90 days. */
  line: number[];
  line_change_pct: number;
}

/** How the portfolio moved lately, without fixed income. */
export interface Pulse {
  day: string | null;
  effect_brl: number | null;
  effect_pct: number | null;
  assets: AssetPulse[];
}

export interface MonthlyReturnItem {
  month: string;
  return_pct: number;
  cdi_pct: number;
  ibov_pct: number;
}

export interface AttributionRow {
  key: string;
  label: string;
  color: string;
  price_return_brl: number;
  dividends_brl: number;
  fx_effect_brl: number;
  realized_brl: number;
  total_pnl_brl: number;
  contribution_pct: number;
}

export interface PerformanceAttribution {
  total_price_return_brl: number;
  total_dividends_brl: number;
  total_fx_effect_brl: number;
  total_realized_brl: number;
  total_pnl_brl: number;
  by_class: AttributionRow[];
  top_contributors: AttributionRow[];
  top_detractors: AttributionRow[];
}

export interface PerformanceMetrics {
  period: string;
  start_date: string | null;
  end_date: string | null;
  portfolio_return_pct: number;
  cdi_return_pct: number;
  pct_of_cdi: number | null;
  ibov_return_pct: number;
  alpha_vs_ibov_pct: number;
  ipca_return_pct: number;
  real_return_pct: number;
  sp500_brl_return_pct: number;
  xirr_annual_pct?: number | null;
  twr_annual_pct?: number | null;
  behavior_gap_pct?: number | null;
  best_month: MonthlyReturnItem | null;
  worst_month: MonthlyReturnItem | null;
  data_mode: 'live' | 'mixed' | 'estimated';
}

export interface PerformanceResponse {
  metrics: PerformanceMetrics;
  series: PerformancePoint[];
  monthly_returns: MonthlyReturnItem[];
  attribution?: PerformanceAttribution | null;
}

export interface MonthlyDividendItem {
  month: string;
  total_brl: number;
  acoes_br: number;
  fiis: number;
  internacional: number;
  renda_fixa: number;
  cripto: number;
}

export interface AssetDividendItem {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  total_brl: number;
  last_12m_brl: number;
  payment_count: number;
  yield_on_cost_pct: number;
  current_yield_pct: number;
  share_of_total_pct: number;
  last_payment_date: string | null;
}

export interface ProjectedDividendMonth {
  month: string;
  total_brl: number;
  acoes_br: number;
  fiis: number;
  internacional: number;
  cumulative_brl: number;
}

export interface UpcomingDividendEvent {
  ticker: string;
  name: string;
  asset_class: AssetClass;
  estimated_ex_date: string;
  estimated_pay_date: string;
  estimated_amount_brl: number;
  basis: 'historico' | 'catalogo';
}

export interface DividendsSummaryResponse {
  total_received_brl: number;
  last_12m_brl: number;
  monthly_avg_12m_brl: number;
  portfolio_yoc_pct: number;
  portfolio_dy_pct: number;
  payment_count: number;
  top_payer_ticker: string | null;
  top_payer_brl: number;
  by_month: MonthlyDividendItem[];
  by_asset: AssetDividendItem[];
  projected_12m_brl?: number;
  projected_monthly_avg_brl?: number;
  projected_by_month?: ProjectedDividendMonth[];
  upcoming_events?: UpcomingDividendEvent[];
}

export interface MonthlyTaxRow {
  month: string;
  regime: 'acoes_br' | 'etf_bdr' | 'day_trade' | 'fiis' | 'cripto_br';
  darf_code: string;
  gross_sales_brl: number;
  realized_pnl_brl: number;
  loss_offset_brl: number;
  taxable_gain_brl: number;
  tax_rate_pct: number;
  tax_due_brl: number;
  exempt: boolean;
  note: string;
}

export type DarfStatus =
  | 'em_apuracao'
  | 'a_pagar'
  | 'vencido'
  | 'pago'
  | 'pago_a_maior'
  | 'acumulado'
  | 'compensado';

export interface LateCharges {
  days_late: number;
  fine_brl: number;
  interest_brl: number;
  total_brl: number;
}

export interface TaxPaymentPayload {
  month: string;
  darf_code: string;
  paid_on: string;
  principal_brl: number;
  fine_brl: number;
  interest_brl: number;
}

export interface TaxPayment extends TaxPaymentPayload {
  id: number;
}

export interface WithheldMonth {
  month: string;
  informed: boolean;
  common_brl: number;
  day_trade_brl: number;
  estimated_common_brl: number;
  estimated_day_trade_brl: number;
  used_brl: number;
  balance_brl: number;
}

export interface DarfMonth {
  month: string;
  darf_code: string;
  tax_brl: number;
  withheld_used_brl: number;
  carried_in_brl: number;
  payable_brl: number;
  due_date: string;
  status: DarfStatus;
  paid_brl: number;
  open_brl: number;
  late_charges: LateCharges | null;
  payments: TaxPayment[];
}

export interface AnnualExteriorTaxRow {
  year: number;
  realized_pnl_brl: number;
  dividends_brl: number;
  gross_result_brl: number;
  loss_offset_brl: number;
  taxable_base_brl: number;
  tax_rate_pct: number;
  tax_due_brl: number;
  note: string;
}

export interface TaxLossHarvestCandidate {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  regime_label: string;
  unrealized_loss_brl: number;
  potential_tax_saving_brl: number;
  applicable_rate_pct: number;
  note: string;
}

export interface IrpfPositionRow {
  ticker: string;
  name: string;
  asset_class: AssetClass;
  rfb_group: string;
  rfb_code: string;
  quantity: number;
  avg_cost_brl: number;
  previous_cost_brl: number;
  total_cost_brl: number;
  current_value_brl: number | null;
  discrimination: string;
}

export interface TaxReportResponse {
  reference_year: number;
  crypto_custody: 'nacional' | 'exterior';
  current_month: string;
  position_date: string;
  acoes_month_sales_brl: number;
  acoes_exemption_limit_brl: number;
  acoes_remaining_exempt_brl: number;
  acoes_exemption_used_pct: number;
  cripto_month_sales_brl: number;
  cripto_exemption_limit_brl: number;
  cripto_remaining_exempt_brl: number;
  loss_carryforward_acoes_brl: number;
  loss_carryforward_day_trade_brl: number;
  loss_carryforward_fiis_brl: number;
  loss_carryforward_exterior_brl: number;
  total_darf_due_year_brl: number;
  exterior_tax_due_year_brl: number;
  exempt_dividends_year_brl: number;
  exempt_fii_income_year_brl: number;
  exterior_dividends_year_brl: number;
  bdr_dividends_year_brl: number;
  jcp_gross_year_brl: number;
  jcp_withheld_year_brl: number;
  monthly_apurations: MonthlyTaxRow[];
  darf_schedule: DarfMonth[];
  withheld_months: WithheldMonth[];
  withheld_used_year_brl: number;
  withheld_left_year_brl: number;
  darf_paid_year_brl: number;
  darf_open_brl: number;
  darf_overdue_brl: number;
  darf_overdue_count: number;
  exterior_annual: AnnualExteriorTaxRow[];
  harvest_opportunities: TaxLossHarvestCandidate[];
  irpf_positions: IrpfPositionRow[];
  warnings: string[];
  disclaimer: string;
}

export type RiskPeriod = '6m' | '1y' | 'all';

export interface DrawdownPoint {
  date: string;
  drawdown_pct: number;
  ibov_drawdown_pct: number;
}

export interface CorrelationPair {
  ticker_a: string;
  ticker_b: string;
  correlation: number;
}

export interface CorrelationMatrix {
  tickers: string[];
  matrix: number[][];
  average_correlation: number;
  highest_pair: CorrelationPair | null;
  lowest_pair: CorrelationPair | null;
}

export interface ExposureSlice {
  name: string;
  value_brl: number;
  weight_pct: number;
  asset_count: number;
  color: string;
}

export interface AssetRiskItem {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  weight_pct: number;
  annualized_vol_pct: number;
  max_drawdown_pct: number;
  beta_vs_ibov: number;
}

export interface RiskAlert {
  level: 'good' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface RiskMetrics {
  period: string;
  annualized_return_pct: number;
  annualized_vol_pct: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  max_drawdown_pct: number;
  max_drawdown_peak_date: string | null;
  max_drawdown_trough_date: string | null;
  beta_vs_ibov: number;
  var_95_daily_pct: number;
  var_95_daily_brl: number;
  effective_asset_count: number;
  hhi_index: number;
  top3_concentration_pct: number;
  data_mode: 'live' | 'mixed' | 'estimated';
}

export interface RiskAnalysisResponse {
  metrics: RiskMetrics;
  drawdown_series: DrawdownPoint[];
  correlation: CorrelationMatrix;
  by_sector: ExposureSlice[];
  by_risk_factor: ExposureSlice[];
  asset_risks: AssetRiskItem[];
  alerts: RiskAlert[];
}

export interface FundamentalPillars {
  valuation: number;
  profitability: number;
  solvency: number;
  growth_income: number;
}

export interface ScreenerItem {
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  currency: Currency;
  sector: string;
  price: number;
  price_from_catalog: boolean;
  fundamentals_source: string;
  pe_ratio: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  lpa: number | null;
  vpa: number | null;
  dpa_12m: number | null;
  dividend_yield_pct: number | null;
  payout_pct: number | null;
  roe_pct: number | null;
  roic_pct: number | null;
  net_margin_pct: number | null;
  ebitda_margin_pct: number | null;
  debt_ebitda: number | null;
  current_liquidity: number | null;
  revenue_cagr_5y_pct: number | null;
  earnings_cagr_5y_pct: number | null;
  vacancy_pct: number | null;
  admin_fee_pct: number | null;
  properties_count: number | null;
  earnings_yield_pct: number | null;
  graham_fair_price: number | null;
  graham_upside_pct: number | null;
  bazin_fair_price: number | null;
  bazin_upside_pct: number | null;
  valuation_status: 'atrativo' | 'justo' | 'esticado' | 'n/a';
  pillars: FundamentalPillars;
  quality_score: number;
  strengths: string[];
  risks: string[];
  summary: string;
  in_portfolio: boolean;
  cvm_fii_info?: CvmFiiOfficial | null;
}

export interface CvmFiiOfficial {
  ticker: string;
  cnpj: string;
  fund_name: string;
  reference_date: string;
  patrimonio_liquido: number | null;
  cotas_emitidas: number | null;
  vpa: number | null;
  caixa_pct: number | null;
  alavancagem_pct: number | null;
  vacancia_fisica_pct: number | null;
  abl_m2: number | null;
  cotistas: number | null;
  dividend_yield_mensal_pct: number | null;
  source: string;
  updated_at: string | null;
}

export interface CvmSyncStatus {
  dfp_companies_cached: number;
  dfp_rows_cached: number;
  fii_funds_cached: number;
  cached_tickers: string[];
  cached_fiis: string[];
  last_updated_at: string | null;
}

export interface CvmSyncResponse {
  dfp_rows_saved: number;
  fii_rows_saved: number;
  quarterly_saved: number;
  synced_tickers: string[];
  synced_fiis: string[];
  warnings: string[];
  status: CvmSyncStatus;
}

export interface B3ImportRow {
  row_index: number;
  trade_date: string;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  currency: Currency;
  tx_type: TxType;
  quantity: number;
  unit_price: number;
  fees: number;
  total_brl: number;
  notes: string | null;
  raw_movement: string | null;
  broker: string | null;
  is_duplicate: boolean;
  asset_exists: boolean;
  warning: string | null;
  needs_review: boolean;
  known_matches: number;
}

export interface B3ImportPreviewResponse {
  filename: string;
  detected_format: 'negociacao_b3' | 'movimentacao_b3' | 'generico_b3';
  total_rows_parsed: number;
  valid_rows: number;
  duplicate_rows: number;
  new_assets_to_create: string[];
  warnings: string[];
  rows: B3ImportRow[];
}

export interface BackupInfo {
  name: string;
  created_at: string;
  reason: string;
  reason_label: string;
  size_bytes: number;
}

export interface BackupRestoreResponse {
  restored: boolean;
  safety_backup: string;
}

export interface B3ImportCommitResponse {
  assets_created: string[];
  transactions_created: number;
  duplicates_skipped: number;
  warnings: string[];
}

export interface ValuationRequest {
  ticker?: string | null;
  current_price: number;
  lpa: number;
  vpa: number;
  dpa: number;
  graham_multiplier: number;
  bazin_target_yield_pct: number;
  discount_rate_pct: number;
  growth_5y_pct: number;
  terminal_growth_pct: number;
  projection_years: number;
  fcf_conversion_pct?: number;
  asset_class?: AssetClass;
}

export interface ValuationModelResult {
  model: string;
  label: string;
  fair_price: number | null;
  margin_of_safety_pct: number | null;
  formula: string;
  note: string;
}

export interface ReverseDcf {
  implied_growth_5y_pct: number | null;
  discount_rate_pct: number;
  terminal_growth_pct: number;
  verdict: string;
}

export interface SensitivityCell {
  discount_rate_pct: number;
  terminal_growth_pct: number;
  fair_price: number | null;
  upside_pct: number | null;
}

export interface ValuationResponse {
  current_price: number;
  earnings_yield_pct: number | null;
  implied_pe: number | null;
  implied_pb: number | null;
  implied_dy_pct: number | null;
  consensus_fair_price: number | null;
  consensus_mos_pct: number | null;
  verdict: 'subavaliado' | 'preco_justo' | 'esticado' | 'insuficiente';
  models: ValuationModelResult[];
  reverse_dcf?: ReverseDcf | null;
  sensitivity_matrix?: SensitivityCell[];
}

export interface TickerLookupResponse {
  ticker: string;
  yahoo_symbol: string;
  name: string;
  asset_class: AssetClass;
  currency: Currency;
  price: number | null;
  fifty_two_week_high: number | null;
  fifty_two_week_low: number | null;
  source: string;
  found: boolean;
}

/** The same figure in the other assets of the exchange with enough trading. */
export interface StudyPeers {
  count: number;
  low: number;
  first_quarter: number;
  median: number;
  third_quarter: number;
  high: number;
  better_than_pct: number;
}

export interface StudyIndicator {
  key: string;
  label: string;
  unit: string;
  value: number;
  better: 'low' | 'high' | null;
  from_catalog: boolean;
  peers: StudyPeers | null;
}

export interface AssetStudy {
  ticker: string;
  asset_class: AssetClass | null;
  currency: string;
  price: number | null;
  price_from_catalog: boolean;
  source: string | null;
  from_catalog: boolean;
  indicators: StudyIndicator[];
  earnings_per_share: number | null;
  book_per_share: number | null;
  dividends_per_share: number | null;
  growth_hint_pct: number | null;
  quarters: OfficialQuarterRow[];
  fund_report: CvmFiiOfficial | null;
  summary: string | null;
  strengths: string[];
  risks: string[];
}

export interface StudyChecklistItem {
  asset_id: number;
  ticker: string;
  name: string;
  asset_class: AssetClass;
  asset_class_label: string;
  currency: Currency;
  current_price_native: number;
  target_score: number;
  moat_ok: boolean;
  debt_ok: boolean;
  valuation_ok: boolean;
  governance_ok: boolean;
  fit_ok: boolean;
  checklist_score: number;
  /** False until the user answers it. */
  reviewed: boolean;
  fair_price: number | null;
  margin_of_safety_pct: number | null;
  thesis_notes: string | null;
  risks_notes: string | null;
}

export interface StudyChecklistUpdatePayload {
  moat_ok: boolean;
  debt_ok: boolean;
  valuation_ok: boolean;
  governance_ok: boolean;
  fit_ok: boolean;
  fair_price: number | null;
  thesis_notes: string | null;
  risks_notes: string | null;
}

export interface SimulationRequest {
  initial_patrimony_brl: number;
  monthly_contribution_brl: number;
  annual_contribution_growth_pct: number;
  years: number;
  expected_annual_return_pct: number;
  annual_inflation_pct: number;
  annual_volatility_pct: number;
  target_monthly_income_brl: number;
  safe_withdrawal_rate_pct: number;
  simulations: number;
}

export interface SimulationYearPoint {
  year: number;
  calendar_year: number;
  invested_nominal_brl: number;
  invested_real_brl: number;
  deterministic_nominal_brl: number;
  deterministic_real_brl: number;
  p10_real_brl: number;
  p50_real_brl: number;
  p90_real_brl: number;
  p10_nominal_brl: number;
  p50_nominal_brl: number;
  p90_nominal_brl: number;
}

export interface SimulationSummary {
  target_patrimony_real_brl: number;
  final_invested_nominal_brl: number;
  final_invested_real_brl: number;
  final_p10_real_brl: number;
  final_p50_real_brl: number;
  final_p90_real_brl: number;
  final_p50_nominal_brl: number;
  compound_interest_real_brl: number;
  estimated_monthly_income_p50_real_brl: number;
  estimated_monthly_income_p10_real_brl: number;
  success_probability_pct: number;
  fire_reached_year_p50: number | null;
  expected_real_return_pct: number;
}

export interface SimulationResponse {
  summary: SimulationSummary;
  points: SimulationYearPoint[];
}

export type NewsCategory = 'macro' | 'acoes_br' | 'fiis' | 'internacional' | 'cripto';
export type NewsSentiment = 'positive' | 'neutral' | 'warning';

export interface NewsArticleItem {
  id: number;
  title: string;
  summary: string | null;
  url: string;
  source: string;
  category: NewsCategory;
  sentiment: NewsSentiment;
  related_tickers: string[];
  published_at: string;
  is_bookmarked: boolean;
  is_live: boolean;
}

export interface NewsHubResponse {
  total_count: number;
  portfolio_related_count: number;
  bookmarked_count: number;
  live_count: number;
  last_updated_at: string | null;
  category_counts: Record<string, number>;
  ticker_counts: Record<string, number>;
  articles: NewsArticleItem[];
}

export interface NewsRefreshResponse {
  fetched_count: number;
  new_articles: number;
  sources_ok: string[];
  sources_failed: string[];
}

export type OpenBBMode = 'sdk' | 'rest_api' | 'fallback';
export type ListedKind = 'acao' | 'unit' | 'fii' | 'fiagro' | 'etf' | 'fundo' | 'bdr' | 'outro';

/** Any paper of B3 or of the US exchanges, in the portfolio or not. */
export interface ListedAsset {
  symbol: string;
  ticker: string;
  name: string;
  kind: ListedKind;
  exchange: string;
  currency: Currency;
  asset_class: AssetClass;
}

export interface MarketRow extends ListedAsset {
  price: number | null;
  change_pct: number | null;
  price_date: string | null;
  ex_rights: boolean;
  /** R$ per session; only B3. */
  liquidity: number | null;
  pe_ratio: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  dividend_yield_pct: number | null;
  roe_pct: number | null;
  net_margin_pct: number | null;
  debt_ebitda: number | null;
  fundamentals_source: string | null;
  /** Weight in the portfolio; null when the asset is not there. */
  weight_pct: number | null;
  followed: boolean;
}

export interface MarketPageResult {
  rows: MarketRow[];
  total: number;
  page: number;
  size: number;
  with_indicators: number;
}

export interface MarketOverview {
  price_date: string | null;
  up: number;
  down: number;
  gainers: MarketRow[];
  losers: MarketRow[];
  most_traded: MarketRow[];
  held: MarketRow[];
  followed: MarketRow[];
}

export interface CatalogStatus {
  b3: number;
  us: number;
  updating: boolean;
  updated_at: string | null;
  price_date: string | null;
  failed: string | null;
}

export type OpenBBProvider = 'auto' | 'nasdaq' | 'cboe' | 'sec' | 'tmx';
export type OpenBBMacroProvider = 'federal_reserve' | 'fred' | 'ecb';
export type DataOrigin = 'live' | 'cached' | 'reference' | 'synthetic' | 'unavailable';

export interface OpenBBStatus {
  connected: boolean;
  mode: OpenBBMode;
  sdk_installed: boolean;
  sdk_version: string | null;
  api_version?: string;
  available_providers?: string[];
  openbb_routers_installed?: boolean;
  api_url: string;
  api_reachable: boolean;
  paused_providers: string[];
  message: string;
}

export interface OpenBBQuote {
  symbol: string;
  provider: string;
  mode: OpenBBMode;
  name: string | null;
  currency: string | null;
  price: number | null;
  change_pct: number | null;
  day_high: number | null;
  day_low: number | null;
  volume: number | null;
  year_high: number | null;
  year_low: number | null;
  raw: Record<string, string>;
}

export interface OpenBBFundamentals {
  symbol: string;
  provider: string;
  mode: OpenBBMode;
  market_cap: number | null;
  pe_ratio: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  dividend_yield_pct: number | null;
  roe_pct: number | null;
  roic_pct: number | null;
  eps: number | null;
  book_value_per_share: number | null;
  debt_to_equity: number | null;
  debt_ebitda?: number | null;
  raw: Record<string, string>;
}

export interface OpenBBHistoryPoint {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

export interface OpenBBHistory {
  symbol: string;
  provider: string;
  mode: OpenBBMode;
  points: OpenBBHistoryPoint[];
}

export interface OpenBBNewsItem {
  title: string;
  url: string;
  source: string;
  published_at: string | null;
}

export interface OpenBBNews {
  symbol: string;
  provider: string;
  mode: OpenBBMode;
  items: OpenBBNewsItem[];
}

export interface TerminalTechnicalPoint {
  date: string;
  sma20: number | null;
  sma50: number | null;
  ema200: number | null;
  bb_upper: number | null;
  bb_lower: number | null;
  vwap: number | null;
  rsi14: number | null;
  atr14: number | null;
  macd: number | null;
  macd_signal: number | null;
  macd_hist: number | null;
}

export interface TechnicalSummary {
  signal: 'compra_forte' | 'compra' | 'neutro' | 'venda' | 'venda_forte';
  trend: string;
  rsi14: number | null;
  atr14: number | null;
  atr_pct: number | null;
  pivot: number | null;
  support1: number | null;
  resistance1: number | null;
  distance_sma50_pct: number | null;
  distance_ema200_pct: number | null;
}

export interface TerminalTradeMarker {
  date: string;
  tx_type: 'buy' | 'sell';
  quantity: number;
  unit_price: number;
  label: string;
}

export interface TerminalPortfolioOverlay {
  in_portfolio: boolean;
  asset_id: number | null;
  ticker: string | null;
  asset_class: AssetClass | null;
  quantity: number;
  avg_price_native: number | null;
  current_value_brl: number;
  pnl_brl: number;
  pnl_pct: number;
  weight_pct: number;
  target_weight_pct: number;
  fair_price: number | null;
  thesis_notes: string | null;
  markers: TerminalTradeMarker[];
}

export interface TerminalSnapshot {
  symbol: string;
  provider: string;
  status: OpenBBStatus;
  quote: OpenBBQuote;
  /** Null while only the chart has arrived. */
  fundamentals: OpenBBFundamentals | null;
  history: OpenBBHistory;
  technicals: TerminalTechnicalPoint[];
  technical_summary: TechnicalSummary | null;
  news: OpenBBNews | null;
  portfolio_overlay: TerminalPortfolioOverlay;
  graham_fair_price: number | null;
  bazin_fair_price: number | null;
  strengths: string[];
  risks: string[];
  found?: boolean;
  data_origin?: DataOrigin;
  asset_class?: AssetClass | null;
}

/** Indicators and news, which arrive after the chart. */
export type TerminalDetails = Pick<TerminalSnapshot, 'symbol' | 'graham_fair_price' | 'bazin_fair_price'> & {
  fundamentals: OpenBBFundamentals;
  news: OpenBBNews;
};

export interface ComparePoint {
  date: string;
  return_pct: number;
}

export interface CompareSeriesItem {
  symbol: string;
  label: string;
  color: string;
  total_return_pct: number;
  points: ComparePoint[];
}

export interface CompareResponse {
  days: number;
  series: CompareSeriesItem[];
}

export interface MacroTapeItem {
  symbol: string;
  label: string;
  price: number | null;
  change_pct: number | null;
  unit: string;
  category: 'index' | 'fx' | 'crypto' | 'rate';
}

export interface MacroTapeResponse {
  items: MacroTapeItem[];
}

export interface FinancialYearRow {
  year: string;
  revenue: number;
  ebitda: number | null;
  net_income: number;
  ebitda_margin_pct: number | null;
  net_margin_pct: number | null;
  total_assets: number | null;
  cash_and_equiv: number | null;
  total_debt: number | null;
  net_debt: number | null;
  equity: number | null;
  operating_cash_flow: number | null;
  capex: number | null;
  free_cash_flow: number | null;
  dividends_paid: number | null;
}

export interface DuPontBreakdown {
  net_margin_pct: number | null;
  asset_turnover: number | null;
  equity_multiplier: number | null;
  dupont_roe_pct: number | null;
  primary_driver: string;
}

export interface WaccEva {
  cost_of_equity_pct: number;
  cost_of_debt_after_tax_pct: number;
  wacc_pct: number;
  roic_pct: number | null;
  eva_spread_pct: number | null;
  creates_value: boolean | null;
}

export interface PiotroskiCriterion {
  code: string;
  label: string;
  passed: boolean | null;
  detail: string;
}

export interface PiotroskiScore {
  score: number;
  max_score: number;
  grade: 'forte' | 'moderado' | 'fraco';
  criteria: PiotroskiCriterion[];
}

export interface AltmanZScore {
  z_score: number | null;
  zone: 'segura' | 'cinza' | 'alerta' | 'nao_aplicavel';
  note: string;
}

export interface FundamentalPro {
  dupont: DuPontBreakdown | null;
  wacc_eva: WaccEva | null;
  piotroski: PiotroskiScore | null;
  altman: AltmanZScore | null;
  reverse_dcf: ReverseDcf | null;
}

export interface FinancialStatements {
  symbol: string;
  currency: string;
  unit_label: string;
  provider: string;
  mode: OpenBBMode;
  data_origin?: DataOrigin;
  note?: string | null;
  rows: FinancialYearRow[];
  quality_diagnostics?: FundamentalPro | null;
}

export interface AnalystConsensus {
  rating: 'Compra Forte' | 'Compra' | 'Manter' | 'Venda';
  buy_count: number;
  hold_count: number;
  sell_count: number;
  target_low: number;
  target_mean: number;
  target_high: number;
  upside_pct: number | null;
}

export interface DividendHistoryRow {
  ex_date: string;
  amount: number;
  label: string;
}

export interface SecurityDescription {
  symbol: string;
  name: string;
  exchange: string;
  country: string;
  sector: string;
  industry: string;
  currency: string;
  market_cap_label: string;
  beta: number | null;
  employees: number | null;
  website: string | null;
  description: string;
  provider: string;
  mode: OpenBBMode;
  found?: boolean;
  data_origin?: DataOrigin;
  consensus_origin?: DataOrigin;
  dividends_origin?: DataOrigin;
  consensus: AnalystConsensus | null;
  dividends: DividendHistoryRow[];
}

export interface PeerComparisonRow {
  symbol: string;
  ticker: string;
  name: string;
  is_target: boolean;
  price: number;
  currency: string;
  pe_ratio: number | null;
  pb_ratio: number | null;
  ev_ebitda: number | null;
  dividend_yield_pct: number | null;
  roe_pct: number | null;
  roic_pct: number | null;
  net_margin_pct: number | null;
  debt_ebitda: number | null;
  quality_score: number;
  price_from_catalog: boolean;
  fundamentals_source: string;
}

export interface PeerComparison {
  symbol: string;
  sector: string;
  provider: string;
  mode: OpenBBMode;
  peers_available?: boolean;
  mixed_currencies?: boolean;
  note?: string | null;
  peers: PeerComparisonRow[];
  sector_avg_pe: number | null;
  sector_avg_pb: number | null;
  sector_avg_ev_ebitda?: number | null;
  sector_avg_dy: number | null;
  sector_avg_roe: number | null;
  sector_avg_debt_ebitda?: number | null;
  sector_median_pe: number | null;
  sector_median_pb: number | null;
  sector_median_ev_ebitda?: number | null;
  sector_median_dy: number | null;
  sector_median_roe: number | null;
  sector_median_debt_ebitda?: number | null;
}

export interface YieldCurvePoint {
  maturity: string;
  years: number;
  br_rate_pct: number | null;
  us_rate_pct: number | null;
  eu_rate_pct?: number | null;
  br_real_rate_pct?: number | null;
  br_breakeven_pct?: number | null;
}

export interface MacroNowcastCard {
  key: string;
  label: string;
  region: 'US' | 'EU' | 'GLOBAL' | 'BR';
  value: string;
  unit?: string | null;
  signal: 'positivo' | 'neutro' | 'alerta';
  source: string;
  origin: DataOrigin;
  detail: string;
}

export interface FocusExpectationRow {
  year: number;
  ipca_pct: number | null;
  selic_pct: number | null;
  pib_pct: number | null;
  cambio_brl: number | null;
}

export interface MacroStatItem {
  country: 'BR' | 'US';
  label: string;
  value: string;
  detail: string;
}

export interface EconomicEventItem {
  date: string;
  country: string;
  event: string;
  impact: 'alto' | 'medio' | 'baixo';
  consensus: string;
}

export interface YieldCurveMacro {
  provider: string;
  mode: OpenBBMode;
  br_curve_origin?: DataOrigin;
  us_curve_origin?: DataOrigin;
  eu_curve_origin?: DataOrigin;
  macro_origin?: DataOrigin;
  calendar_origin?: DataOrigin;
  focus_origin?: DataOrigin;
  br_curve_note?: string | null;
  br_spread_10y_2y_bps: number | null;
  us_spread_10y_2y_bps: number | null;
  us_inverted: boolean;
  br_real_rate_pct: number;
  curve: YieldCurvePoint[];
  macro_stats: MacroStatItem[];
  calendar: EconomicEventItem[];
  focus_expectations?: FocusExpectationRow[];
  nowcast_indicators?: MacroNowcastCard[];
  /** Sources still being read: ask again in a moment. */
  pending: string[];
}

export interface MarketMoverItem {
  symbol: string;
  ticker: string;
  name: string;
  market: 'B3' | 'EUA' | 'GLOBAL' | 'CRIPTO';
  sector: string;
  price: number;
  currency: string;
  change_pct: number;
  volume_label: string;
}

export interface MarketMovers {
  provider: string;
  mode: OpenBBMode;
  data_origin?: DataOrigin;
  gainers: MarketMoverItem[];
  losers: MarketMoverItem[];
  most_active: MarketMoverItem[];
  heatmap: MarketMoverItem[];
}

export interface EarningsQuarterRow {
  period_ending: string;
  report_date: string | null;
  eps_estimated: number | null;
  eps_actual: number | null;
  surprise_pct: number | null;
  beat: boolean | null;
}

export interface AnalystRevisionRow {
  published_date: string | null;
  analyst_firm: string;
  action: string | null;
  rating_current: string | null;
  price_target: number | null;
  price_target_previous: number | null;
}

/** One quarter alone, in R$ billions, as filed at CVM. */
export interface OfficialQuarterRow {
  reference_date: string;
  revenue: number | null;
  net_income: number | null;
  net_margin_pct: number | null;
  revenue_growth_pct: number | null;
  net_income_growth_pct: number | null;
}

export interface EarningsAnalysis {
  symbol: string;
  currency: string;
  provider: string;
  mode: OpenBBMode;
  data_origin?: DataOrigin;
  beat_rate_pct: number | null;
  avg_surprise_pct: number | null;
  next_earnings_date: string | null;
  quarters: EarningsQuarterRow[];
  revisions: AnalystRevisionRow[];
  official_quarters: OfficialQuarterRow[];
  needs_cvm_sync: boolean;
  note?: string | null;
}

export interface InstitutionalHolderRow {
  owner_name: string;
  shares_held: number | null;
  shares_change_pct: number | null;
  market_value: number | null;
  date: string | null;
}

export interface InsiderTradeRow {
  transaction_date: string | null;
  owner_name: string;
  owner_title: string | null;
  side: 'compra' | 'venda' | 'outro';
  shares: number | null;
  price: number | null;
  value: number | null;
}

export interface ShortInterestPoint {
  settlement_date: string;
  short_position: number;
  change_pct: number | null;
  days_to_cover: number | null;
  avg_daily_volume: number | null;
}

export interface SegmentExcerptRow {
  name: string;
  text: string;
}

export interface OwnershipAnalysis {
  symbol: string;
  currency: string;
  provider: string;
  mode: OpenBBMode;
  data_origin?: DataOrigin;
  holders: InstitutionalHolderRow[];
  insiders: InsiderTradeRow[];
  short_interest: ShortInterestPoint[];
  segments: SegmentExcerptRow[];
  insider_net_sentiment: 'comprador' | 'vendedor' | 'neutro';
  note?: string | null;
}

export interface OptionStrikeRow {
  strike: number;
  call_bid: number | null;
  call_ask: number | null;
  call_iv_pct: number | null;
  call_volume: number | null;
  call_oi: number | null;
  call_delta: number | null;
  put_bid: number | null;
  put_ask: number | null;
  put_iv_pct: number | null;
  put_volume: number | null;
  put_oi: number | null;
  put_delta: number | null;
}

export interface OptionSmilePoint {
  strike: number;
  call_iv_pct: number | null;
  put_iv_pct: number | null;
}

export interface OptionsMonitor {
  symbol: string;
  currency: string;
  underlying_price: number | null;
  provider: string;
  mode: OpenBBMode;
  data_origin: DataOrigin;
  iv30_pct: number | null;
  hv30_pct: number | null;
  iv_hv_spread_pct: number | null;
  put_call_volume_ratio: number | null;
  put_call_oi_ratio: number | null;
  max_pain_strike: number | null;
  selected_expiration: string | null;
  available_expirations: string[];
  smile_points: OptionSmilePoint[];
  chain_rows: OptionStrikeRow[];
  note?: string | null;
}

export interface StressScenarioImpact {
  asset_class: string;
  label: string;
  impact_brl: number;
  impact_pct: number;
}

export interface StressScenario {
  scenario_id: string;
  name: string;
  category: 'crise_historica' | 'choque_macro';
  description: string;
  portfolio_impact_pct: number;
  portfolio_impact_brl: number;
  post_shock_value_brl: number;
  by_class: StressScenarioImpact[];
}

export interface FrontierPoint {
  vol_pct: number;
  return_pct: number;
  sharpe: number;
  label?: string | null;
}

export interface FrontierPortfolio {
  key: 'current' | 'min_variance' | 'max_sharpe' | 'risk_parity';
  label: string;
  expected_return_pct: number;
  volatility_pct: number;
  sharpe_ratio: number;
  weights: Record<string, number>;
}

export interface FamaFrenchFactorBeta {
  factor: string;
  label: string;
  beta: number;
  interpretation: string;
}

export interface FamaFrenchReport {
  data_origin: DataOrigin;
  provider: string;
  observations: number;
  alpha_annualized_pct: number | null;
  r_squared: number | null;
  factors: FamaFrenchFactorBeta[];
  note: string;
}

export interface QuantLabResponse {
  portfolio_value_brl: number;
  risk_free_rate_pct: number;
  stress_tests: StressScenario[];
  frontier_cloud: FrontierPoint[];
  frontier_strategies: FrontierPortfolio[];
  fama_french: FamaFrenchReport;
}

export interface TerminalWatchlistItem {
  id: number;
  group_name: string;
  symbol: string;
  label: string;
  notes?: string | null;
  created_at?: string | null;
}

export interface IpsCheckItem {
  rule_key: string;
  label: string;
  status: 'ok' | 'warning' | 'breach';
  current_value: string;
  limit_value: string;
  detail: string;
}

export interface PolicyStatementUpdate {
  investor_profile: 'conservador' | 'moderado' | 'arrojado';
  horizon_years: number;
  monthly_contribution_goal_brl: number;
  emergency_fund_months: number;
  max_single_asset_pct: number;
  max_sector_pct: number;
  min_usd_exposure_pct: number;
  min_quality_score: number;
  rebalance_band_pp: number;
  sell_criteria: string;
  mission_statement: string;
}

export interface PolicyStatement extends PolicyStatementUpdate {
  id: number;
  updated_at?: string | null;
  adherence_score_pct: number | null;
  checks: IpsCheckItem[];
}

export interface DecisionLog {
  id: number;
  ticker: string;
  action: 'compra' | 'venda' | 'manter' | 'revisao';
  decision_date: string;
  price_at_decision: number | null;
  current_price: number | null;
  return_since_decision_pct: number | null;
  conviction: number;
  thesis_rationale: string;
  premortem_risks: string;
  expected_catalyst: string | null;
  review_date: string | null;
  review_due: boolean;
  postmortem_outcome: 'em_andamento' | 'acerto' | 'erro';
  postmortem_notes: string | null;
  created_at?: string | null;
}

export interface DecisionLogCreate {
  ticker: string;
  action: 'compra' | 'venda' | 'manter' | 'revisao';
  decision_date: string;
  price_at_decision?: number | null;
  conviction: number;
  thesis_rationale: string;
  premortem_risks: string;
  expected_catalyst?: string | null;
  review_date?: string | null;
}

export type AlertRuleType =
  | 'price_below'
  | 'price_above'
  | 'mos_above'
  | 'weight_above'
  | 'tax_acoes_near_limit';

export interface AlertRuleCreate {
  ticker?: string | null;
  rule_type: AlertRuleType;
  threshold: number;
  label: string;
}

export type AnnouncementCategory = 'fato_relevante' | 'comunicado' | 'aviso' | 'proventos' | 'calendario';

export interface Announcement {
  id: number;
  tickers: string[];
  company: string;
  category: AnnouncementCategory;
  subject: string;
  delivered_on: string;
  url: string;
}

export interface Announcements {
  items: Announcement[];
  total: number;
  latest_on: string | null;
}

/** In R$ billions. */
export interface QuarterResult {
  ticker: string;
  reference_date: string;
  quarter_revenue: number | null;
  quarter_revenue_before: number | null;
  quarter_net_income: number | null;
  quarter_net_income_before: number | null;
  revenue_12m: number;
  net_income_12m: number;
}

export interface BrokerGroup {
  /** Null: not informed. */
  broker: string | null;
  value_brl: number;
  weight_pct: number;
  positions: Array<{ asset_id: number; ticker: string; asset_class: AssetClass; quantity: number; value_brl: number }>;
}

export interface BrokerReport {
  brokers: BrokerGroup[];
  names: string[];
  missing: Array<{ asset_id: number; ticker: string; name: string; transactions: number }>;
}

export interface Redemption {
  date: string;
  gross_brl: number;
  iof_brl: number;
  tax_brl: number;
  net_brl: number;
}

export interface FixedIncomeItem {
  asset_id: number;
  ticker: string;
  name: string;
  rf_indexer: RfIndexer;
  rf_rate: number;
  rf_maturity_date: string | null;
  tax_kind: RfTax;
  tax_informed: boolean;
  cost_brl: number;
  today: Redemption;
  tax_rate_pct: number;
  next_rate_on: string | null;
  next_rate_pct: number | null;
  at_maturity: Redemption | null;
}

export interface FixedIncomeReport {
  items: FixedIncomeItem[];
  gross_brl: number;
  taxes_brl: number;
  net_brl: number;
  cdi_annual_pct: number;
  ipca_annual_pct: number;
}

export interface FixedIncomeOffer {
  rf_indexer: RfIndexer;
  rf_rate: number;
  tax_kind: RfTax;
}

export interface FixedIncomeComparison {
  days: number;
  offers: Array<
    FixedIncomeOffer & {
      gross_brl: number;
      iof_brl: number;
      tax_brl: number;
      net_brl: number;
      tax_rate_pct: number;
      net_annual_pct: number;
      equivalent_cdb_pct: number | null;
    }
  >;
  best_index: number | null;
  cdi_annual_pct: number;
  ipca_annual_pct: number;
}

export interface Goal {
  id: number;
  name: string;
  target_brl: number;
  target_date: string;
  real_return_pct: number;
  outside_brl: number;
  assets: Array<{ asset_id: number; ticker: string; value_brl: number }>;
  saved_brl: number;
  progress_pct: number;
  months_left: number;
  monthly_needed_brl: number;
  monthly_pace_brl: number;
  expected_on: string | null;
  status: 'alcancada' | 'no_ritmo' | 'abaixo' | 'vencida';
}

export interface Goals {
  goals: Goal[];
  monthly_needed_brl: number;
}

export interface GoalPayload {
  name: string;
  target_brl: number;
  target_date: string;
  real_return_pct: number;
  outside_brl: number;
  asset_ids: number[];
}

export interface HomeTask {
  kind: 'darf' | 'evento' | 'alerta' | 'revisao' | 'vencimento' | 'cotacao' | 'custo' | 'meta';
  severity: 'urgente' | 'atencao' | 'info';
  title: string;
  detail: string;
  date: string | null;
  amount_brl: number | null;
  ticker: string | null;
}

export interface HomeEvent {
  kind: 'darf' | 'provento' | 'vencimento' | 'revisao';
  date: string;
  title: string;
  amount_brl: number | null;
  estimated: boolean;
  ticker: string | null;
}

export interface HomeData {
  tasks: HomeTask[];
  events: HomeEvent[];
  calendar_days: number;
  goals: Goal[];
}

export interface AlertRuleEvaluated {
  id: number;
  ticker: string | null;
  rule_type: AlertRuleType;
  threshold: number;
  label: string;
  is_active: boolean;
  triggered: boolean;
  severity: 'warning' | 'good' | 'info';
  current_value_label: string;
  message: string;
  created_at?: string | null;
}







