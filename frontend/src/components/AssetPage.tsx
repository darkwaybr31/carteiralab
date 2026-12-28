import { useEffect, useState } from 'react';
import { ChevronLeft, Plus } from 'lucide-react';
import { api } from '../api/client';
import type {
  AlertRuleEvaluated,
  Announcement,
  AssetClass,
  AssetCreatePayload,
  AssetDividendItem,
  AssetStudy,
  DecisionLog,
  FixedIncomeItem,
  HoldingPosition,
  MarketRow,
  NewsArticleItem,
  OpenBBFundamentals,
  ScreenerItem,
  StudyChecklistItem,
  TransactionItem,
} from '../types';
import { CLASS_META, formatBRL, formatCompact, formatDateBR, formatDecimal, formatNative, formatPct, formatQty, safeExternalHref, signedBRL, toneOf } from '../utils/format';
import { assetFromScreener } from '../utils/assets';
import { rateLabel } from '../utils/fixedIncome';
import { LISTED_FUND_NOTE, assetFromListed, describeListed } from '../utils/listed';
import { ASSET_TABS, assetHref, marketSymbol, pageHref, terminalHref, type AssetTab } from '../utils/navigation';
import { resolveTerminalSymbol } from '../utils/terminalCommands';
import { AnnouncementLink, CATEGORY_LABELS } from './AnnouncementsPage';
import { AssetIndicators, peerGroup } from './AssetIndicators';
import { AssetPriceChart } from './AssetPriceChart';
import { AssetNotes, AssetThesis, draftOf, payloadOf, type ThesisDraft } from './AssetThesis';
import { AssetValue } from './AssetValue';
import { IndicatorBar } from './IndicatorBar';
import { Change, FollowButton, priceText } from './MarketBits';
import { TransactionsTable } from './TransactionsTable';
import { RowMenu, Section, WeightBar } from './Ui';

interface AssetPageProps {
  ticker: string;
  tab: AssetTab;
  /** Null when the asset is not in the portfolio. */
  holding: HoldingPosition | null;
  transactions: TransactionItem[];
  portfolioVersion: number;
  onNewTransaction: (assetId: number) => void;
  onEditAsset: (holding: HoldingPosition) => void;
  onEditTransaction: (tx: TransactionItem) => void;
  onDeleteTransaction: (txId: number) => Promise<void>;
  onAddToPortfolio: (asset: AssetCreatePayload) => Promise<void>;
  onThesisSaved: () => void;
  onNotify: (msg: string) => void;
}

/** undefined while loading, null when the request failed. */
interface Details {
  study?: AssetStudy | null;
  screener?: ScreenerItem | null;
  checklist?: StudyChecklistItem | null;
  income?: AssetDividendItem | null;
  alerts?: AlertRuleEvaluated[] | null;
  journal?: DecisionLog[] | null;
  news?: NewsArticleItem[] | null;
  fixedIncome?: FixedIncomeItem | null;
  announcements?: Announcement[] | null;
}

const KEY_FIGURES = ['pe_ratio', 'pb_ratio', 'dividend_yield_pct', 'roe_pct'];
const Status = ({ value }: { value: null | undefined }) => <p className="text-body text-muted">{value === null ? 'Não foi possível carregar.' : 'Carregando...'}</p>;

export function AssetPage({
  ticker,
  tab: asked,
  holding,
  transactions,
  portfolioVersion,
  onNewTransaction,
  onEditAsset,
  onEditTransaction,
  onDeleteTransaction,
  onAddToPortfolio,
  onThesisSaved,
  onNotify,
}: AssetPageProps) {
  const [details, setDetails] = useState<Details>({});
  const [fundamentals, setFundamentals] = useState<OpenBBFundamentals | null>(null);
  const [draft, setDraft] = useState<ThesisDraft | null>(null);
  const [adding, setAdding] = useState(false);
  const [marketRow, setListed] = useState<MarketRow | null>(null);
  // BTC is a crypto in the portfolio and an ETF in the US: the same code may be another asset
  const listed = holding && marketRow?.symbol !== marketSymbol(holding) ? null : marketRow;

  useEffect(() => {
    setDetails({});
    setDraft(null);
  }, [ticker]);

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
    void load('study', api.getAssetStudy(ticker));
    void load('screener', api.getScreener().then((rows) => rows.find(mine)));
    void load('checklist', api.getChecklists().then((rows) => rows.find(mine)));
    void load('income', api.getDividends().then((res) => res.by_asset.find(mine)));
    void load('fixedIncome', api.getFixedIncome().then((res) => res.items.find(mine)));
    void load('announcements', api.getAnnouncements({ ticker, limit: 20 }).then((res) => res.items));
    void load('alerts', api.getAlerts().then((rows) => rows.filter(mine)));
    void load('journal', api.getJournal().then((rows) => rows.filter(mine)));
    // The app ships sample articles for offline use: they are not news about the asset
    void load('news', api.getNews({ ticker }).then((res) => res.articles.filter((n) => n.is_live).slice(0, 20)));
    return () => {
      cancelled = true;
    };
  }, [ticker, portfolioVersion]);

  const { study, screener: item, checklist } = details;
  const assetClass: AssetClass | undefined = holding?.asset_class ?? listed?.asset_class ?? item?.asset_class;
  const isFixedIncome = assetClass === 'renda_fixa';
  const hasStudy = !isFixedIncome && assetClass !== 'cripto';
  const known = holding ?? item;
  const symbol = isFixedIncome ? null : holding ? marketSymbol(holding) : (listed?.symbol ?? (item ? marketSymbol(item) : resolveTerminalSymbol(ticker)));
  const currency = known?.currency ?? listed?.currency ?? (symbol?.endsWith('.SA') ? 'BRL' : 'USD');
  const loaded = 'screener' in details && 'study' in details;
  const figures = study?.indicators ?? [];

  // Companies without a report at CVM may still have an external source
  useEffect(() => {
    setFundamentals(null);
    if (!symbol || !loaded || figures.length > 0 || !hasStudy) return;
    const controller = new AbortController();
    api.getOpenBBFundamentals(symbol, 'nasdaq', undefined, controller.signal).then(setFundamentals, () => undefined);
    return () => controller.abort();
  }, [symbol, loaded, figures.length, hasStudy]);

  const price = holding?.current_price_native ?? (listed?.price == null && study && !study.price_from_catalog ? study.price : null);
  const tabs = ASSET_TABS.filter(({ key }) => {
    if (key === 'indicadores' || key === 'preco') return hasStudy;
    if (key === 'extrato') return !!holding;
    if (key === 'noticias') return !isFixedIncome;
    return true;
  });
  const tab = tabs.some((t) => t.key === asked) ? asked : 'resumo';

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

  const saveThesis = async (next: ThesisDraft, done: string) => {
    if (!checklist) return;
    try {
      const saved = await api.updateChecklist(checklist.asset_id, payloadOf(next));
      setDetails((cur) => ({ ...cur, checklist: saved }));
      setDraft(null);
      onNotify(done);
      onThesisSaved();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível salvar a tese.');
    }
  };

  const chart = symbol && (known || loaded) && (
    <AssetPriceChart symbol={symbol} currency={currency} transactions={transactions} avgPrice={holding && holding.quantity > 0 ? holding.avg_price_native : null} />
  );
  const goTo = (next: AssetTab, label: string) => (
    <a href={assetHref(ticker, next)} className="link text-body">
      {label}
    </a>
  );

  return (
    <>
      <header>
        <a href={pageHref(holding ? 'overview' : 'explore')} className="link -ml-1 inline-flex items-center text-body">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {holding ? 'Posições' : 'Explorar'}
        </a>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-head font-semibold text-ink">
              {ticker} <span className="font-normal text-muted">{(known?.name ?? listed?.name ?? '').toUpperCase() !== ticker && (known?.name ?? listed?.name)}</span>
            </h1>
            <p className="text-body text-muted">
              {[
                assetClass && CLASS_META[assetClass].label,
                known && known.sector !== 'Geral' && known.sector,
                listed && describeListed(listed),
                holding ? holding.is_closed && 'encerrado' : listed?.followed ? 'você acompanha' : 'fora da carteira',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {listed && !holding && <FollowButton row={listed} onChanged={setListed} onNotify={onNotify} withLabel />}
            {!holding && (item || listed) && (
              <button type="button" onClick={add} disabled={adding} className="btn btn-primary">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Adicionar à carteira
              </button>
            )}
            {holding && (
              <button type="button" onClick={() => onNewTransaction(holding.asset_id)} className="btn btn-primary">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Lançar em {ticker}
              </button>
            )}
            {symbol && (
              <a href={terminalHref(symbol)} className="btn">
                Ver no Terminal
              </a>
            )}
            {holding && <RowMenu label={`Mais ações para ${ticker}`} actions={[{ label: 'Editar ativo', run: () => onEditAsset(holding) }]} />}
          </div>
        </div>
        <nav aria-label={`Partes de ${ticker}`} className="mt-4 flex gap-1 overflow-x-auto rounded-box bg-panel p-1">
          {tabs.map((t) => (
            <a
              key={t.key}
              href={assetHref(ticker, t.key)}
              aria-current={t.key === tab ? 'page' : undefined}
              className={`rounded-box px-3 py-1 text-body whitespace-nowrap transition-colors ${t.key === tab ? 'bg-action font-medium text-on-action' : 'text-muted hover:bg-line hover:text-ink'}`}
            >
              {t.label}
              {t.key === 'tese' && draft && ' •'}
              {t.key === 'tese' && draft && <span className="sr-only"> (não salva)</span>}
            </a>
          ))}
        </nav>
      </header>

      <div key={tab} className="arrive space-y-(--gap)">
        {tab === 'resumo' && (
          <>
            <section aria-label="Preço e posição" className="grid gap-x-8 gap-y-5 rounded-block bg-hero p-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:p-6">
              <div className="flex flex-col">
                {isFixedIncome ? (
                  <>
                    <p className="text-body text-muted">Valor hoje</p>
                    <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{formatBRL(holding?.current_value_brl ?? 0)}</p>
                  </>
                ) : (
                  <>
                    <p className="text-body text-muted">Preço</p>
                    <p className="text-figure font-semibold tracking-tight text-ink tabular-nums">{price !== null ? formatNative(price, currency) : listed ? priceText(listed) : '–'}</p>
                    {listed && listed.price !== null ? (
                      <p className="text-body text-muted">
                        <Change row={listed} /> no pregão{listed.price_date && ` de ${formatDateBR(listed.price_date)}`}
                      </p>
                    ) : (
                      holding?.price_updated_at && (
                        <p className="text-note text-muted">
                          {holding.price_source === 'manual' ? 'informado' : 'atualizado'} em {new Date(holding.price_updated_at).toLocaleDateString('pt-BR')}
                        </p>
                      )
                    )}
                  </>
                )}
                {holding && <Position holding={holding} income={details.income} />}
                {!holding && listed?.liquidity != null && <p className="mt-3 text-body text-muted">Negocia {formatCompact(listed.liquidity)} de reais por dia.</p>}
                {listed?.kind === 'fundo' && <p className="mt-3 text-note text-muted">{LISTED_FUND_NOTE}</p>}
              </div>
              {isFixedIncome && holding ? <Bond holding={holding} item={details.fixedIncome} /> : chart}
            </section>

            <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
              <div className="min-w-0 space-y-(--gap)">
                {hasStudy &&
                  (figures.length > 0 && study ? (
                    <Section title="Frente ao mercado" action={goTo('indicadores', 'Ver todos os indicadores')}>
                      <ul className="grid gap-x-10 sm:grid-cols-2">
                        {figures
                          .filter((i) => KEY_FIGURES.includes(i.key))
                          .map((i) => (
                            <IndicatorBar key={i.key} item={i} group={peerGroup(study)} />
                          ))}
                      </ul>
                      <p className="mt-2 text-note text-muted">Fonte: {study.source}. A parte escura da faixa reúne a metade do meio do mercado.</p>
                    </Section>
                  ) : (
                    <Section title="Indicadores">
                      {fundamentals ? <External data={fundamentals} /> : loaded ? <p className="text-body text-muted">Sem balanço nem indicadores para este ativo.</p> : <Status value={undefined} />}
                    </Section>
                  ))}
                {!isFixedIncome && (assetClass === 'acoes_br' || !!details.announcements?.length) && (
                  <Section title="Últimos comunicados" action={goTo('noticias', 'Ver mais')}>
                    <Announcements ticker={ticker} items={details.announcements} limit={4} />
                  </Section>
                )}
                {isFixedIncome && transactions.length > 0 && (
                  <Section title="Lançamentos" action={goTo('extrato', 'Abrir extrato')}>
                    <TransactionsTable transactions={transactions.slice(0, 5)} hideAsset emptyText="" onEdit={onEditTransaction} onDelete={onDeleteTransaction} />
                  </Section>
                )}
              </div>
              <div className="min-w-0 space-y-(--gap)">
                <Section title="Sua tese" panel action={checklist && goTo('tese', checklist.thesis_notes ? 'Editar' : 'Escrever')}>
                  {checklist ? (
                    <ThesisPreview item={checklist} />
                  ) : checklist === undefined && 'checklist' in details ? (
                    <p className="text-body text-muted">Adicione o ativo à carteira para escrever a tese. Não é preciso ter comprado.</p>
                  ) : (
                    <Status value={checklist as null | undefined} />
                  )}
                </Section>
                <AssetNotes ticker={ticker} alerts={details.alerts} journal={details.journal} />
              </div>
            </div>
          </>
        )}

        {tab === 'indicadores' && (study ? study.indicators.length > 0 || !fundamentals ? <AssetIndicators study={study} /> : <External data={fundamentals} /> : <Status value={study} />)}

        {tab === 'preco' &&
          (study ? (
            <AssetValue
              key={`${ticker}-${study.source}`}
              study={{ ...study, currency, price: price ?? listed?.price ?? study.price }}
              ceiling={checklist ? checklist.fair_price : undefined}
              onUseAsCeiling={(value) =>
                checklist ? saveThesis({ ...draftOf(checklist), fair_price: String(value) }, `Preço-teto de ${ticker}: ${formatNative(value, currency)}.`) : Promise.resolve()
              }
            />
          ) : (
            <Status value={study} />
          ))}

        {tab === 'tese' && (
          <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-[minmax(0,1fr)_21rem]">
            {checklist ? (
              <AssetThesis
                item={checklist}
                draft={draft ?? draftOf(checklist)}
                study={study ?? null}
                onDraft={(next) => setDraft(JSON.stringify(payloadOf(next)) === JSON.stringify(payloadOf(draftOf(checklist))) && next.fair_price === draftOf(checklist).fair_price ? null : next)}
                onSave={() => saveThesis(draft ?? draftOf(checklist), `Tese de ${ticker} salva.`)}
              />
            ) : 'checklist' in details && checklist === undefined ? (
              <p className="rounded-block bg-panel p-5 text-body text-muted">Adicione o ativo à carteira para escrever a tese. Não é preciso ter comprado: ele fica em estudo.</p>
            ) : (
              <Status value={checklist as null | undefined} />
            )}
            <div className="space-y-(--gap)">
              <AssetNotes ticker={ticker} alerts={details.alerts} journal={details.journal} />
            </div>
          </div>
        )}

        {tab === 'extrato' && (
          <TransactionsTable transactions={transactions} hideAsset emptyText="Nenhuma transação neste ativo." onEdit={onEditTransaction} onDelete={onDeleteTransaction} />
        )}

        {tab === 'noticias' && (
          <div className="grid grid-cols-1 items-start gap-x-10 gap-y-(--gap) lg:grid-cols-2">
            <Section title="Comunicados à CVM" action={<a href={pageHref('announcements', ticker)} className="link text-body">Buscar novos</a>}>
              <Announcements ticker={ticker} items={details.announcements} />
            </Section>
            <Section title="Notícias">
              {!details.news ? (
                <Status value={details.news} />
              ) : details.news.length === 0 ? (
                <p className="text-body text-muted">Nenhuma notícia recente sobre {ticker}.</p>
              ) : (
                <ul className="text-body">
                  {details.news.map((n) => (
                    <li key={n.id} className="border-t border-line py-2.5">
                      <a href={safeExternalHref(n.url)} target="_blank" rel="noopener noreferrer" className="font-medium text-ink underline-offset-2 hover:underline">
                        {n.title}
                      </a>
                      <p className="text-note text-muted">
                        {n.source}, {new Date(n.published_at).toLocaleDateString('pt-BR')}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        )}
      </div>
    </>
  );
}

function Position({ holding: h, income }: { holding: HoldingPosition; income?: AssetDividendItem | null }) {
  const bond = h.asset_class === 'renda_fixa';
  const rows = [
    !bond && h.quantity > 0 && (['Você tem', formatBRL(h.current_value_brl), `${formatQty(h.quantity, h.asset_class)} a ${formatNative(h.avg_price_native, h.currency)}`, ''] as const),
    bond && (['Aplicado', formatBRL(h.cost_basis_brl), '', ''] as const),
    ([
      'Resultado',
      signedBRL(h.result_brl),
      h.realized_brl !== 0 ? `${formatPct(h.result_pct, true)}; vendas: ${signedBRL(h.realized_brl)}` : formatPct(h.result_pct, true),
      toneOf(h.result_brl),
    ] as const),
    h.dividends_brl > 0 && (['Proventos', formatBRL(h.dividends_brl), income ? `${formatBRL(income.last_12m_brl)} em 12 meses` : '', ''] as const),
  ].filter((r) => r !== false);
  return (
    <div className="mt-4 space-y-2 border-t border-line-strong pt-3 text-body tabular-nums">
      <dl className="space-y-2">
        {rows.map(([label, value, note, tone]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted">{label}</dt>
            <dd className={`text-right font-medium ${tone || 'text-ink'}`}>
              {value}
              {note && <span className="block text-note font-normal text-muted">{note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {!h.is_closed && (
        <div>
          <p className="mb-1.5 flex justify-between gap-3">
            <span className="text-muted">Peso</span>
            <span className="text-ink">
              <strong className="font-medium">{formatPct(h.current_weight_pct)}</strong> de {formatPct(h.target_weight_pct)}
            </span>
          </p>
          <WeightBar value={h.current_weight_pct} target={h.target_weight_pct} max={Math.max(h.current_weight_pct, h.target_weight_pct, 1) * 1.15} />
        </div>
      )}
    </div>
  );
}

function Bond({ holding, item }: { holding: HoldingPosition; item?: FixedIncomeItem | null }) {
  const facts = [
    ['Rende', rateLabel(holding.rf_indexer, holding.rf_rate)],
    ['Vence em', holding.rf_maturity_date ? formatDateBR(holding.rf_maturity_date) : 'não informado'],
    ...(item
      ? [
          ['Líquido, se resgatar hoje', formatBRL(item.today.net_brl)],
          ['IR e IOF estimados', formatBRL(item.today.tax_brl + item.today.iof_brl)],
        ]
      : []),
  ];
  return (
    <div>
      <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-note text-muted">{label}</dt>
            <dd className="text-head font-semibold text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <a href={pageHref('fixed_income')} className="link mt-5 inline-block text-body">
        Comparar com outros títulos
      </a>
    </div>
  );
}

function ThesisPreview({ item }: { item: StudyChecklistItem }) {
  const m = item.margin_of_safety_pct;
  return (
    <div className="space-y-2 text-body text-ink">
      {item.asset_class !== 'renda_fixa' && (
      <p>
        {item.fair_price !== null ? (
          <>
            Preço-teto de <strong className="font-semibold tabular-nums">{formatNative(item.fair_price, item.currency)}</strong>
            {m !== null && (
              <span className={`block text-note tabular-nums ${toneOf(m)}`}>
                hoje está {formatDecimal(Math.abs(m), 1)}% {m >= 0 ? 'abaixo do teto' : 'acima do teto'}
              </span>
            )}
          </>
        ) : (
          <a href={assetHref(item.ticker, item.asset_class === 'cripto' ? 'tese' : 'preco')} className="link">
            Definir um preço-teto
          </a>
        )}
      </p>
      )}
      {item.reviewed && <p className="text-muted">Sua avaliação: {item.checklist_score} de 5</p>}
      {item.thesis_notes ? <p className="line-clamp-5 whitespace-pre-line">{item.thesis_notes}</p> : <p className="text-muted">Nenhuma tese escrita.</p>}
    </div>
  );
}

function Announcements({ ticker, items, limit }: { ticker: string; items?: Announcement[] | null; limit?: number }) {
  if (!items) return <Status value={items} />;
  if (items.length === 0) return <p className="text-body text-muted">Nenhum comunicado baixado para {ticker}.</p>;
  return (
    <ul className="text-body">
      {items.slice(0, limit).map((a) => (
        <li key={a.id} className="border-t border-line py-2.5">
          <AnnouncementLink item={a} />
          <p className="text-note text-muted">
            {CATEGORY_LABELS[a.category]}, {formatDateBR(a.delivered_on)}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Live figures of an external source, for who has no report in the app. */
function External({ data }: { data: OpenBBFundamentals }) {
  const rows = (
    [
      ['P/L', data.pe_ratio],
      ['P/VP', data.pb_ratio],
      ['EV/EBITDA', data.ev_ebitda],
      ['Dividend yield', data.dividend_yield_pct, '%'],
      ['ROE', data.roe_pct, '%'],
      ['Dívida / EBITDA', data.debt_ebitda],
    ] as Array<[string, number | null | undefined, string?]>
  ).filter((r) => r[1] != null);
  if (rows.length === 0) return <p className="text-body text-muted">Sem balanço nem indicadores para este ativo.</p>;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
        {rows.map(([label, value, unit = '']) => (
          <div key={label}>
            <dt className="text-note text-muted">{label}</dt>
            <dd className="text-lead font-semibold text-ink tabular-nums">
              {formatDecimal(value as number)}
              {unit}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-note text-muted">Fonte: {data.provider}.</p>
    </>
  );
}
