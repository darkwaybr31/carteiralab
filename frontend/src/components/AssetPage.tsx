import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, LineChart, Pencil, Plus } from 'lucide-react';
import { api } from '../api/client';
import type {
  AssetCreatePayload,
  MarketRow,
  AlertRuleEvaluated,
  Announcement,
  AssetClass,
  AssetDividendItem,
  DecisionLog,
  FixedIncomeItem,
  HoldingPosition,
  NewsArticleItem,
  OpenBBFundamentals,
  QuarterResult,
  ScreenerItem,
  StudyChecklistItem,
  TransactionItem,
} from '../types';
import { CLASS_META, formatBRL, formatCompact, formatDateBR, formatDecimal, formatNative, formatPct, formatQty, safeExternalHref, signedBRL } from '../utils/format';
import { rateLabel } from '../utils/fixedIncome';
import { assetFromScreener } from '../utils/assets';
import { Change, FollowButton, priceText } from './MarketBits';
import { LISTED_FUND_NOTE, assetFromListed, describeListed } from '../utils/listed';
import { marketSymbol, pageHref, terminalHref } from '../utils/navigation';
import { resolveTerminalSymbol } from '../utils/terminalCommands';
import { AnnouncementLink, CATEGORY_LABELS } from './AnnouncementsPage';
import { AssetPriceChart } from './AssetPriceChart';
import { TransactionsTable } from './TransactionsTable';

interface AssetPageProps {
  ticker: string;
  /** Null when the asset is not in the portfolio. */
  holding: HoldingPosition | null;
  transactions: TransactionItem[];
  portfolioVersion: number;
  onNewTransaction: (assetId: number) => void;
  onEditAsset: (holding: HoldingPosition) => void;
  onEditTransaction: (tx: TransactionItem) => void;
  onDeleteTransaction: (txId: number) => Promise<void>;
  onAddToPortfolio: (asset: AssetCreatePayload) => Promise<void>;
  onNotify: (msg: string) => void;
}

/** undefined while loading, null when the request failed. */
interface Details {
  screener?: ScreenerItem | null;
  checklist?: StudyChecklistItem | null;
  income?: AssetDividendItem | null;
  alerts?: AlertRuleEvaluated[] | null;
  journal?: DecisionLog[] | null;
  news?: NewsArticleItem[] | null;
  fixedIncome?: FixedIncomeItem | null;
  quarter?: QuarterResult | null;
  announcements?: Announcement[] | null;
}

const BUTTON =
  'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer';
const ACTION_LABELS: Record<DecisionLog['action'], string> = { compra: 'Compra', venda: 'Venda', manter: 'Manter', revisao: 'Revisão' };

function Card({ title, link, children }: { title: string; link?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {link && (
          <a href={link.href} className="shrink-0 text-xs font-semibold text-blue-700 underline-offset-2 hover:underline">
            {link.label}
          </a>
        )}
      </div>
      <div className="text-xs text-slate-700">{children}</div>
    </section>
  );
}

function Kpi({ label, text, detail, tone = 'text-slate-900' }: { label: string; text: string; detail: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{text}</div>
      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">{detail}</div>
    </div>
  );
}

/** R$ billions, or millions when small. */
const billions = (v: number) => (Math.abs(v) >= 1 ? `${formatDecimal(v, 2)} bi` : `${formatDecimal(v * 1000, 0)} mi`);

function QuarterRow({ label, now, before }: { label: string; now: number | null; before: number | null }) {
  if (now === null) return null;
  // A change measured from a loss, or from zero, has no meaning as a percentage
  const change = before !== null && before > 0 ? (now / before - 1) * 100 : null;
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right tabular-nums">
        <span className="font-semibold text-slate-900">R$ {billions(now)}</span>
        {change !== null ? (
          <span className={`ml-2 ${change >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatPct(change, true)}</span>
        ) : (
          before !== null && before < 0 && <span className="ml-2 text-slate-500">antes: R$ {billions(before)}</span>
        )}
      </dd>
    </div>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <p className="text-slate-500">{children}</p>;
const Status = ({ value }: { value: null | undefined }) => <Muted>{value === null ? 'Não foi possível carregar.' : 'Carregando...'}</Muted>;

export function AssetPage({
  ticker,
  holding,
  transactions,
  portfolioVersion,
  onNewTransaction,
  onEditAsset,
  onEditTransaction,
  onDeleteTransaction,
  onAddToPortfolio,
  onNotify,
}: AssetPageProps) {
  const [details, setDetails] = useState<Details>({});
  const [fundamentals, setFundamentals] = useState<OpenBBFundamentals | null>(null);
  const [adding, setAdding] = useState(false);
  const [marketRow, setListed] = useState<MarketRow | null>(null);
  // BTC is a crypto in the portfolio and an ETF in the US: the same code may be another asset
  const listed = holding && marketRow?.symbol !== marketSymbol(holding) ? null : marketRow;

  useEffect(() => setDetails({}), [ticker]);

  // The catalogue says what the code is, how it moved and whether the user follows it
  useEffect(() => {
    setListed(null);
    let cancelled = false;
    api.getMarketRow(ticker).then(
      (found) => !cancelled && setListed(found),
      () => undefined // not in the catalogue
    );
    return () => {
      cancelled = true;
    };
  }, [ticker, portfolioVersion]);

  // Each block loads by itself: one failure does not empty the page
  useEffect(() => {
    let cancelled = false;
    const load = <K extends keyof Details>(key: K, request: Promise<Details[K]>) =>
      request
        .catch(() => null)
        .then((value) => {
          if (!cancelled) setDetails((cur) => ({ ...cur, [key]: value }));
        });
    const mine = (row: { ticker: string | null }) => row.ticker?.toUpperCase() === ticker;
    void load('screener', api.getScreener().then((rows) => rows.find(mine)));
    void load('checklist', api.getChecklists().then((rows) => rows.find(mine)));
    void load('income', api.getDividends().then((res) => res.by_asset.find(mine)));
    void load('fixedIncome', api.getFixedIncome().then((res) => res.items.find(mine)));
    void load('quarter', api.getQuarter(ticker));
    void load('announcements', api.getAnnouncements({ ticker, limit: 5 }).then((res) => res.items));
    void load('alerts', api.getAlerts().then((rows) => rows.filter(mine)));
    void load('journal', api.getJournal().then((rows) => rows.filter(mine)));
    // The app ships sample articles for offline use: they are not news about the asset
    void load('news', api.getNews({ ticker }).then((res) => res.articles.filter((n) => n.is_live).slice(0, 5)));
    return () => {
      cancelled = true;
    };
  }, [ticker, portfolioVersion]);

  const item = details.screener;
  const assetClass: AssetClass | undefined = holding?.asset_class ?? listed?.asset_class ?? item?.asset_class;
  const isFixedIncome = assetClass === 'renda_fixa';
  const known = holding ?? item;
  const symbol = isFixedIncome ? null : (holding ? marketSymbol(holding) : (listed?.symbol ?? (item ? marketSymbol(item) : resolveTerminalSymbol(ticker))));
  const currency = known?.currency ?? listed?.currency ?? (symbol?.endsWith('.SA') ? 'BRL' : 'USD');
  const screenerLoaded = 'screener' in details;

  // Companies outside the Screener may still have a CVM report or an external source
  useEffect(() => {
    setFundamentals(null);
    if (!symbol || !screenerLoaded || item || assetClass === 'cripto') return;
    const controller = new AbortController();
    api.getOpenBBFundamentals(symbol, 'nasdaq', undefined, controller.signal).then(setFundamentals, () => undefined);
    return () => controller.abort();
  }, [symbol, screenerLoaded, item, assetClass]);

  const price = holding?.current_price_native ?? (item && !item.price_from_catalog ? item.price : null);
  const multiple = (v: number | null | undefined) => (v == null ? null : `${formatDecimal(v, 2)}x`);
  const percent = (v: number | null | undefined) => (v == null ? null : formatPct(v));
  const money = (v: number | null | undefined) => (v == null ? null : formatNative(v, currency));
  const indicators = (
    [
      ['P/L', multiple(item?.pe_ratio ?? fundamentals?.pe_ratio ?? listed?.pe_ratio)],
      ['P/VP', multiple(item?.pb_ratio ?? fundamentals?.pb_ratio ?? listed?.pb_ratio)],
      ['Dividend yield', percent(item?.dividend_yield_pct ?? fundamentals?.dividend_yield_pct ?? listed?.dividend_yield_pct)],
      ['ROE', percent(item?.roe_pct ?? fundamentals?.roe_pct ?? listed?.roe_pct)],
      ['Margem líquida', percent(item?.net_margin_pct ?? listed?.net_margin_pct)],
      ['Dívida / EBITDA', multiple(item?.debt_ebitda ?? fundamentals?.debt_ebitda)],
      ['Vacância', percent(item?.vacancy_pct)],
      ['Preço justo (Graham)', money(item?.graham_fair_price)],
      ['Preço justo (Bazin)', money(item?.bazin_fair_price)],
    ] as Array<[string, string | null]>
  ).filter((row): row is [string, string] => row[1] !== null);
  const source = item?.fundamentals_source ?? fundamentals?.provider ?? listed?.fundamentals_source;
  const checklist = details.checklist;

  const add = async () => {
    const payload = item ? assetFromScreener(item) : listed && assetFromListed(listed);
    if (!payload) return;
    setAdding(true);
    try {
      if (!item && listed) {
        // Without a price, the asset would be worth zero until the next update
        const quote = await api.getOpenBBQuote(listed.symbol, 'auto').catch(() => null);
        payload.last_price = quote?.price ?? null;
      }
      await onAddToPortfolio(payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao cadastrar o ativo.');
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? window.history.back() : window.location.assign(pageHref('overview')))}
            className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-head font-semibold text-ink">{ticker}</h1>
            {assetClass && (
              <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${CLASS_META[assetClass].badge}`}>
                {CLASS_META[assetClass].label}
              </span>
            )}
            {(!holding || holding.is_closed) && (
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                {holding ? 'Encerrado' : listed?.followed ? 'Acompanhando' : 'Fora da carteira'}
              </span>
            )}
          </div>
          {(known || listed) && (
            <p className="mt-0.5 text-xs text-slate-500">
              {known?.name ?? listed?.name}
              {known && ` · ${known.sector}`}
              {listed && ` · ${describeListed(listed)}`}
            </p>
          )}
          {listed && listed.price !== null && (
            <p className="mt-1.5 text-xs text-slate-600">
              {price === null && <strong className="mr-2 text-2xl text-slate-900 tabular-nums">{priceText(listed)}</strong>}
              No pregão{listed.price_date && ` de ${formatDateBR(listed.price_date)}`}: <Change row={listed} />
              {listed.liquidity !== null && <> · negocia {formatCompact(listed.liquidity)} de reais por dia</>}
            </p>
          )}
          {listed?.kind === 'fundo' && <p className="mt-1 max-w-xl text-xs text-slate-600">{LISTED_FUND_NOTE}</p>}
          {price !== null && !isFixedIncome && (
            <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {formatNative(price, currency)}
              {holding?.price_updated_at && (
                <span className="ml-2 text-[11px] font-normal text-slate-500">
                  {holding.price_source === 'manual' ? 'informado' : 'atualizado'} em{' '}
                  {new Date(holding.price_updated_at).toLocaleDateString('pt-BR')}
                </span>
              )}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {symbol && (
            <a href={terminalHref(symbol)} className={BUTTON}>
              <LineChart className="h-3.5 w-3.5" />
              Ver no Terminal
            </a>
          )}
          {listed && !holding && <FollowButton row={listed} onChanged={setListed} onNotify={onNotify} withLabel />}
          {holding && (
            <>
              <button type="button" onClick={() => onEditAsset(holding)} className={BUTTON}>
                <Pencil className="h-3.5 w-3.5" />
                Editar ativo
              </button>
              <button
                type="button"
                onClick={() => onNewTransaction(holding.asset_id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Lançar em {ticker}
              </button>
            </>
          )}
          {!holding && (item || listed) && (
            <button type="button" onClick={add} disabled={adding} className={`${BUTTON} disabled:opacity-50`}>
              <Plus className="h-3.5 w-3.5" />
              Adicionar à carteira
            </button>
          )}
        </div>
      </div>

      {holding && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label="Posição"
            text={formatBRL(holding.current_value_brl)}
            detail={
              isFixedIncome
                ? `Aplicado: ${formatBRL(holding.cost_basis_brl)}`
                : `${formatQty(holding.quantity, holding.asset_class)} a ${formatNative(holding.avg_price_native, currency)} em média`
            }
          />
          <Kpi
            label="Resultado"
            text={signedBRL(holding.result_brl)}
            detail={[
              `${formatPct(holding.result_pct, true)} do que foi investido`,
              holding.quantity > 0 && `posição ${signedBRL(holding.pnl_brl)}`,
              holding.realized_brl !== 0 && `vendas ${signedBRL(holding.realized_brl)}`,
              holding.dividends_brl > 0 && `proventos ${signedBRL(holding.dividends_brl)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
            tone={holding.result_brl >= 0 ? 'text-emerald-600' : 'text-rose-600'}
          />
          <Kpi
            label="Proventos recebidos"
            text={formatBRL(holding.dividends_brl)}
            detail={
              details.income
                ? `12 meses: ${formatBRL(details.income.last_12m_brl)} · ${formatPct(details.income.yield_on_cost_pct)} sobre o custo`
                : 'Nenhum nos últimos 12 meses'
            }
          />
          <Kpi
            label="Peso na carteira"
            text={formatPct(holding.current_weight_pct)}
            detail={holding.is_closed ? 'Sem meta: ativo encerrado' : `Meta: ${formatPct(holding.target_weight_pct)} · nota ${holding.target_score}`}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          {symbol && (known || screenerLoaded) && (
            <AssetPriceChart
              symbol={symbol}
              currency={currency}
              transactions={transactions}
              avgPrice={holding && holding.quantity > 0 ? holding.avg_price_native : null}
            />
          )}
          {isFixedIncome && holding && (
            <Card title="Título" link={{ href: pageHref('fixed_income'), label: 'Ver renda fixa' }}>
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-slate-500">Rentabilidade</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">{rateLabel(holding.rf_indexer, holding.rf_rate)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Vencimento</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {holding.rf_maturity_date ? formatDateBR(holding.rf_maturity_date) : 'Não informado'}
                  </dd>
                </div>
                {details.fixedIncome && (
                  <>
                    <div>
                      <dt className="text-slate-500">Líquido se resgatar hoje</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">{formatBRL(details.fixedIncome.today.net_brl)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">IR e IOF estimados</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                        {formatBRL(details.fixedIncome.today.tax_brl + details.fixedIncome.today.iof_brl)}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </Card>
          )}
          {holding && (
            <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
              <h3 className="border-b border-slate-100 p-5 text-sm font-semibold text-slate-900">Extrato de {ticker}</h3>
              <TransactionsTable
                transactions={transactions}
                hideAsset
                emptyText="Nenhuma transação neste ativo."
                onEdit={onEditTransaction}
                onDelete={onDeleteTransaction}
              />
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-5">
          {!isFixedIncome && assetClass !== 'cripto' && (
            <Card title="Indicadores" link={item ? { href: pageHref('screener'), label: 'Abrir raio-x' } : undefined}>
              {indicators.length > 0 ? (
                <>
                  <dl className="space-y-2">
                    {indicators.map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-3">
                        <dt className="text-slate-500">{label}</dt>
                        <dd className="font-semibold text-slate-900 tabular-nums">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-3 text-[11px] text-slate-500">
                    Fonte: {source}
                    {item?.price_from_catalog && '. Sem cotação atual: valores ao preço de janeiro de 2025'}
                  </p>
                </>
              ) : screenerLoaded ? (
                <Muted>Sem indicadores para este ativo.</Muted>
              ) : (
                <Status value={undefined} />
              )}
            </Card>
          )}

          {details.quarter && (
            <Card title={`Resultado do ${Math.ceil(Number(details.quarter.reference_date.slice(5, 7)) / 3)}º tri de ${details.quarter.reference_date.slice(0, 4)}`}>
              <dl className="space-y-2">
                {/* Banks and insurers may report no sales */}
                {!!details.quarter.quarter_revenue && (
                  <QuarterRow label="Receita" now={details.quarter.quarter_revenue} before={details.quarter.quarter_revenue_before} />
                )}
                <QuarterRow label="Lucro líquido" now={details.quarter.quarter_net_income} before={details.quarter.quarter_net_income_before} />
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">Lucro em 12 meses</dt>
                  <dd className="font-semibold text-slate-900 tabular-nums">R$ {billions(details.quarter.net_income_12m)}</dd>
                </div>
              </dl>
              <p className="mt-3 text-[11px] text-slate-500">Variação sobre o mesmo trimestre do ano anterior. Fonte: CVM (ITR).</p>
            </Card>
          )}

          {(assetClass === 'acoes_br' || !!details.announcements?.length) && (
            <Card title="Comunicados oficiais" link={{ href: pageHref('announcements', ticker), label: 'Ver todos' }}>
              {!details.announcements ? (
                <Status value={details.announcements} />
              ) : details.announcements.length === 0 ? (
                <Muted>Nenhum comunicado baixado para {ticker}.</Muted>
              ) : (
                <ul className="space-y-2.5">
                  {details.announcements.map((a) => (
                    <li key={a.id}>
                      <AnnouncementLink item={a} />
                      <div className="text-[11px] text-slate-500">
                        {CATEGORY_LABELS[a.category]} · {formatDateBR(a.delivered_on)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {holding && (
            <Card title="Tese" link={{ href: pageHref('checklists', ticker), label: 'Editar tese' }}>
              {checklist ? (
                <div className="space-y-2">
                  <p>
                    Preço-teto:{' '}
                    <strong className="text-slate-900">
                      {checklist.fair_price !== null ? formatNative(checklist.fair_price, currency) : 'não definido'}
                    </strong>
                    {checklist.margin_of_safety_pct !== null && ` (margem de ${formatPct(checklist.margin_of_safety_pct, true)})`}
                  </p>
                  <p>
                    Checklist: <strong className="text-slate-900">{checklist.checklist_score}/5</strong>
                  </p>
                  {checklist.thesis_notes ? <p className="whitespace-pre-line">{checklist.thesis_notes}</p> : <Muted>Nenhuma tese escrita.</Muted>}
                  {checklist.risks_notes && (
                    <p className="whitespace-pre-line">
                      <strong className="text-slate-900">Riscos:</strong> {checklist.risks_notes}
                    </p>
                  )}
                </div>
              ) : 'checklist' in details && checklist === undefined ? (
                <Muted>Nenhuma tese escrita.</Muted>
              ) : (
                <Status value={checklist as null | undefined} />
              )}
            </Card>
          )}

          <Card title="Alertas" link={{ href: pageHref('alerts', ticker), label: 'Criar alerta' }}>
            {!details.alerts ? (
              <Status value={details.alerts} />
            ) : details.alerts.length === 0 ? (
              <Muted>Nenhum alerta para {ticker}.</Muted>
            ) : (
              <ul className="space-y-2">
                {details.alerts.map((a) => (
                  <li key={a.id}>
                    <span className="font-semibold text-slate-900">{a.label}</span>
                    <span className={a.triggered ? 'font-semibold text-rose-600' : 'text-slate-500'}>
                      {' '}
                      · {!a.is_active ? 'pausado' : a.triggered ? 'disparado' : 'aguardando'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Diário" link={{ href: pageHref('journal', ticker), label: 'Registrar decisão' }}>
            {!details.journal ? (
              <Status value={details.journal} />
            ) : details.journal.length === 0 ? (
              <Muted>Nenhuma decisão registrada.</Muted>
            ) : (
              <ul className="space-y-2.5">
                {details.journal.slice(0, 3).map((j) => (
                  <li key={j.id}>
                    <span className="font-semibold text-slate-900">
                      {ACTION_LABELS[j.action]} em {formatDateBR(j.decision_date)}
                    </span>
                    {j.review_due && <span className="font-semibold text-amber-700"> · revisar</span>}
                    <p className="line-clamp-2 text-slate-600">{j.thesis_rationale}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Notícias" link={{ href: pageHref('news'), label: 'Ver todas' }}>
            {!details.news ? (
              <Status value={details.news} />
            ) : details.news.length === 0 ? (
              <Muted>Nenhuma notícia recente sobre {ticker}.</Muted>
            ) : (
              <ul className="space-y-2.5">
                {details.news.map((n) => (
                  <li key={n.id}>
                    <a
                      href={safeExternalHref(n.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-slate-900 underline-offset-2 hover:underline"
                    >
                      {n.title}
                    </a>
                    <div className="text-[11px] text-slate-500">
                      {n.source} · {new Date(n.published_at).toLocaleDateString('pt-BR')}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
