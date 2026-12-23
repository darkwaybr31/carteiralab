from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
import html
import re
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
import xml.etree.ElementTree as ET
import httpx
from sqlalchemy.orm import Session

from app.models import Asset, NewsArticle
from app.schemas import NewsArticleOut, NewsHubResponse, NewsRefreshResponse
from app.services.market_data import HEADERS, infer_yahoo_symbol


RSS_FEEDS: list[dict] = [
    {
        "name": "InfoMoney Mercados",
        "url": "https://www.infomoney.com.br/mercados/feed/",
        "default_category": "acoes_br",
    },
    {
        "name": "InfoMoney Economia",
        "url": "https://www.infomoney.com.br/economia/feed/",
        "default_category": "macro",
    },
    {
        "name": "Money Times",
        "url": "https://www.moneytimes.com.br/feed/",
        "default_category": "acoes_br",
    },
    {
        "name": "Google News FIIs & Tesouro",
        "url": "https://news.google.com/rss/search?q=fundos+imobiliarios+OR+FIIs+OR+Tesouro+Direto+OR+Selic&hl=pt-BR&gl=BR&ceid=BR:pt-419",
        "default_category": "fiis",
    },
    {
        "name": "Google News Mercado Global",
        "url": "https://news.google.com/rss/search?q=S%26P+500+OR+Federal+Reserve+OR+dolar+hoje+OR+Wall+Street&hl=pt-BR&gl=BR&ceid=BR:pt-419",
        "default_category": "internacional",
    },
    {
        "name": "Google News Cripto",
        "url": "https://news.google.com/rss/search?q=Bitcoin+OR+Ethereum+mercado+cripto&hl=pt-BR&gl=BR&ceid=BR:pt-419",
        "default_category": "cripto",
    },
]

POSITIVE_KEYWORDS = [
    "alta",
    "sobe",
    "avança",
    "recorde",
    "lucro",
    "dividendo",
    "dividendos",
    "jcp",
    "aprova",
    "supera",
    "crescimento",
    "valorização",
    "rally",
    "beat",
    "surge",
    "gains",
    "upgrade",
    "otimismo",
]

WARNING_KEYWORDS = [
    "queda",
    "cai",
    "recua",
    "tombo",
    "prejuízo",
    "risco",
    "alerta",
    "crise",
    "inflação sobe",
    "pressão",
    "rebaixa",
    "déficit",
    "volatilidade",
    "drop",
    "falls",
    "slump",
    "warning",
    "downgrade",
    "inadimplência",
    "vacância",
]

CATEGORY_KEYWORDS = {
    "fiis": ["fii", "fiis", "fundo imobiliário", "fundos imobiliários", "ifix", "cri", "galpão", "galpões", "hglg", "kncr", "xpml", "mxrf"],
    "cripto": ["bitcoin", "btc", "ethereum", "eth", "cripto", "crypto", "blockchain", "etf de bitcoin"],
    "internacional": ["s&p 500", "nasdaq", "fed", "federal reserve", "wall street", "eua", "estados unidos", "treasury", "voo", "schd", "nyse"],
    "macro": ["selic", "copom", "ipca", "inflação", "banco central", "tesouro direto", "tesouro selic", "tesouro ipca", "pib", "cdi", "juros", "fiscal", "dólar", "câmbio"],
    "acoes_br": ["ibovespa", "b3", "ações", "ação", "bolsa", "balanço", "dividendos", "jcp", "petrobras", "vale", "itaú", "weg", "engie"],
}

_TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid", "oc"}


def sanitize_http_url(raw: str | None) -> str | None:
    """Allow strictly http/https URLs with a valid host, blocking javascript:/data: XSS schemes."""
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    try:
        parsed = urlparse(cleaned)
    except Exception:
        return None
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return None
    return cleaned


def _canonicalize_url(url: str) -> str:
    try:
        parsed = urlparse(url.strip())
        kept_qs = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=False)
            if k.lower() not in _TRACKING_PARAMS
        ]
        return urlunparse(
            (
                parsed.scheme.lower(),
                parsed.netloc.lower(),
                parsed.path.rstrip("/"),
                "",
                urlencode(kept_qs),
                "",
            )
        )
    except Exception:
        return url.strip().lower()


def _strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:360]


def _url_hash(url: str, title: str) -> str:
    canonical = _canonicalize_url(url) if url else ""
    key = (canonical or title.strip().lower()).encode("utf-8")
    return hashlib.sha256(key).hexdigest()


def _title_dedup_key(title: str) -> str:
    norm = re.sub(r"[^a-z0-9à-ÿ]+", " ", title.lower()).strip()
    return norm[:120]


def _word_match(keyword: str, text_lower: str) -> bool:
    return re.search(rf"(?<![a-z0-9à-ÿ]){re.escape(keyword)}(?![a-z0-9à-ÿ])", text_lower) is not None


def _parse_pub_date(raw: str | None) -> datetime:
    if not raw:
        return datetime.now(timezone.utc)
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _classify_sentiment(text: str) -> str:
    low = text.lower()
    pos = sum(1 for kw in POSITIVE_KEYWORDS if _word_match(kw, low))
    warn = sum(1 for kw in WARNING_KEYWORDS if _word_match(kw, low))
    if warn > pos:
        return "warning"
    if pos > warn:
        return "positive"
    return "neutral"


def _classify_category(text: str, default_cat: str) -> str:
    low = text.lower()
    scores: dict[str, int] = {}
    for cat, kws in CATEGORY_KEYWORDS.items():
        scores[cat] = sum(1 for kw in kws if _word_match(kw, low))
    best_cat, best_score = max(scores.items(), key=lambda kv: kv[1])
    if best_score > 0:
        return best_cat
    return default_cat


_COMMON_SHORT_WORDS = {
    "A", "O", "E", "C", "F", "T", "V", "X", "BA", "GO", "IT", "NO", "ON", "OR",
    "SOL", "RIO", "LINK", "ALL", "ARE", "CAN", "FOR", "HAS", "NEW", "NOW", "ONE", "OUT", "SEE", "TWO", "WAY",
}
_B3_TICKER_RE = re.compile(r"^[A-Z]{4}\d{1,2}$")


def _match_portfolio_tickers(text: str, portfolio_assets: list[Asset]) -> list[str]:
    low = text.lower()
    matched: list[str] = []
    for asset in portfolio_assets:
        ticker = asset.ticker.upper()
        # 1) Unambiguous B3 alphanumeric tickers (e.g. WEGE3, HGLG11) -> safe case-insensitive match
        if _B3_TICKER_RE.match(ticker):
            if re.search(rf"(?<![a-z0-9]){re.escape(ticker.lower())}(?![a-z0-9])", low):
                matched.append(ticker)
                continue
        # 2) Ambiguous / very short tickers (len <= 2 or common words like O, BA, SOL, RIO, LINK) -> require explicit $TICKER / (TICKER) / exchange tag
        elif len(ticker) <= 2 or ticker in _COMMON_SHORT_WORDS:
            if re.search(rf"(?:\$|[\(\[]|\b(?:NYSE|NASDAQ|B3|BVMF):\s*){re.escape(ticker)}(?![A-Z0-9])", text):
                matched.append(ticker)
                continue
        # 3) Distinct 3+ char non-B3 tickers (e.g. BTC, ETH, VOO, AAPL, MSFT, SCHD) -> require exact ALL-CAPS boundary in original text
        else:
            if re.search(rf"(?<![A-Za-z0-9]){re.escape(ticker)}(?![A-Za-z0-9])", text):
                matched.append(ticker)
                continue

        # 4) Fallback to distinctive company name token (or full 2-word prefix for short names like Rio Tinto)
        words = [w for w in re.split(r"[\s/\-()]+", asset.name) if w]
        name_token = words[0].lower() if words else ""
        if len(name_token) >= 4 and name_token not in (
            "banco", "fundo", "tesouro", "vanguard", "schwab", "kinea", "pátria", "realty", "invesco", "ishares",
        ):
            if _word_match(name_token, low):
                matched.append(ticker)
                continue
        elif len(words) >= 2:
            two_words = f"{words[0]} {words[1]}".lower()
            if len(two_words) >= 7 and _word_match(two_words, low):
                matched.append(ticker)
                continue

        if asset.asset_class == "renda_fixa":
            if "tesouro selic" in low and "SELIC" in ticker:
                matched.append(ticker)
            elif "tesouro ipca" in low and "IPCA" in ticker:
                matched.append(ticker)
    return sorted(set(matched))


def _seed_fallback_news(db: Session, portfolio_assets: list[Asset]) -> None:
    """Insert curated reference headlines when the news table is empty (offline-ready)."""
    if db.query(NewsArticle).count() > 0:
        return

    now = datetime.now(timezone.utc)
    samples = [
        {
            "title": "Copom mantém foco na ancoragem da inflação e mercado recalibra projeções para Selic e CDI",
            "summary": "Boletim Focus e curvas de juros futuros refletem expectativa de juros reais elevados, mantendo títulos pós-fixados e Tesouro IPCA+ atrativos para proteção patrimonial.",
            "url": "https://www.bcb.gov.br/controleinflacao/historicotaxasjuros",
            "source": "Resumo Macro (Referência)",
            "category": "macro",
            "hours_ago": 2,
            "tickers": ["TESOURO-SELIC", "TESOURO-IPCA-2035"],
        },
        {
            "title": "WEGE3 amplia receita internacional e reforça tese de crescimento com caixa líquido",
            "summary": "Demanda global por equipamentos industriais e transição energética sustenta margens operacionais e retorno sobre capital investido acima da média da B3.",
            "url": "https://ri.weg.net/",
            "source": "Radar Ações BR (Referência)",
            "category": "acoes_br",
            "hours_ago": 5,
            "tickers": ["WEGE3"],
        },
        {
            "title": "Bancos líderes mantêm ROE acima de 20% e reforçam distribuição de dividendos e JCP",
            "summary": "Qualidade da carteira de crédito e controle de inadimplência mantêm ITUB4 como destaque defensivo no setor financeiro brasileiro.",
            "url": "https://www.itau.com.br/relacoes-com-investidores/",
            "source": "Radar Ações BR (Referência)",
            "category": "acoes_br",
            "hours_ago": 8,
            "tickers": ["ITUB4"],
        },
        {
            "title": "FIIs de logística e papel CDI sustentam rendimentos consistentes diante de juros altos",
            "summary": "Baixa vacância em galpões AAA favorece fundos como HGLG11, enquanto carteiras high grade atreladas ao CDI como KNCR11 seguem entregando fluxo mensal previsível.",
            "url": "https://www.b3.com.br/pt_br/produtos-e-servicos/negociacao/renda-variavel/fundos-de-investimentos/fii/",
            "source": "Radar FIIs (Referência)",
            "category": "fiis",
            "hours_ago": 11,
            "tickers": ["HGLG11", "KNCR11"],
        },
        {
            "title": "S&P 500 e ETFs de dividendos nos EUA seguem como pilar de dolarização para investidores globais",
            "summary": "Exposição combinada a índices amplos como VOO e estratégias de qualidade como SCHD ajuda a reduzir risco local e diversificar moedas.",
            "url": "https://investor.vanguard.com/",
            "source": "Radar Global (Referência)",
            "category": "internacional",
            "hours_ago": 15,
            "tickers": ["VOO", "SCHD"],
        },
        {
            "title": "Setor elétrico brasileiro segue no radar por previsibilidade e proteção contra inflação",
            "summary": "Empresas de geração e transmissão como EGIE3 mantêm contratos de longo prazo reajustados pelo IPCA e disciplina na alocação de capital.",
            "url": "https://www.engie.com.br/investidores/",
            "source": "Radar Ações BR (Referência)",
            "category": "acoes_br",
            "hours_ago": 20,
            "tickers": ["EGIE3"],
        },
        {
            "title": "Bitcoin consolida participação em carteiras institucionais, mas volatilidade exige gestão de risco",
            "summary": "Fluxo de ETFs globais sustenta liquidez do BTC, reforçando a importância de rebalanceamento disciplinado e peso controlado na carteira.",
            "url": "https://finance.yahoo.com/quote/BTC-USD/",
            "source": "Radar Cripto (Referência)",
            "category": "cripto",
            "hours_ago": 24,
            "tickers": ["BTC"],
        },
    ]

    owned_set = {a.ticker.upper() for a in portfolio_assets}
    for s in samples:
        matched = [t for t in s["tickers"] if t in owned_set]
        sentiment = _classify_sentiment(f"{s['title']} {s['summary']}")
        db.add(
            NewsArticle(
                url_hash=_url_hash(s["url"], s["title"]),
                title=s["title"],
                summary=s["summary"],
                url=s["url"],
                source=s["source"],
                category=s["category"],
                sentiment=sentiment,
                related_tickers=",".join(matched),
                published_at=now - timedelta(hours=s["hours_ago"]),
                is_bookmarked=False,
                is_live=False,
            )
        )
    db.commit()


def _parse_rss_xml(xml_text: str, source_name: str, default_category: str, max_items: int = 12) -> list[dict]:
    items: list[dict] = []
    # Reject huge XML payloads or DTD/entity declarations (XXE / Billion Laughs hardening)
    if not xml_text or len(xml_text) > 2_000_000 or re.search(r"<!(?:DOCTYPE|ENTITY)", xml_text, re.IGNORECASE):
        return items
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return items

    # 1. RSS 2.0 (<item>)
    rss_items = root.findall(".//item")
    if rss_items:
        for node in rss_items[:max_items]:
            title = _strip_html(node.findtext("title"))
            link = sanitize_http_url(node.findtext("link"))
            desc = _strip_html(node.findtext("description"))
            pub = _parse_pub_date(node.findtext("pubDate"))
            src_node = node.find("source")
            src_label = src_node.text.strip() if src_node is not None and src_node.text else source_name
            if title and link:
                items.append(
                    {
                        "title": title,
                        "summary": desc if desc and desc.lower() != title.lower() else None,
                        "url": link,
                        "source": src_label[:80],
                        "default_category": default_category,
                        "published_at": pub,
                    }
                )
        return items

    # 2. Atom 1.0 (<entry>) with or without namespace
    atom_ns = "{http://www.w3.org/2005/Atom}"
    entries = root.findall(f".//{atom_ns}entry") or root.findall(".//entry")
    for node in entries[:max_items]:
        title = _strip_html(node.findtext(f"{atom_ns}title") or node.findtext("title"))
        link_el = node.find(f"{atom_ns}link")
        if link_el is None:
            link_el = node.find("link")
        raw_link = (link_el.attrib.get("href") if link_el is not None else None) or (
            link_el.text if link_el is not None else None
        )
        link = sanitize_http_url(raw_link)
        desc = _strip_html(
            node.findtext(f"{atom_ns}summary")
            or node.findtext("summary")
            or node.findtext(f"{atom_ns}content")
            or node.findtext("content")
        )
        pub = _parse_pub_date(
            node.findtext(f"{atom_ns}updated")
            or node.findtext("updated")
            or node.findtext(f"{atom_ns}published")
            or node.findtext("published")
        )
        if title and link:
            items.append(
                {
                    "title": title,
                    "summary": desc if desc and desc.lower() != title.lower() else None,
                    "url": link,
                    "source": source_name[:80],
                    "default_category": default_category,
                    "published_at": pub,
                }
            )
    return items


def _fetch_yahoo_ticker_news(client: httpx.Client, symbol: str, ticker: str, asset_class: str) -> list[dict]:
    url = "https://query1.finance.yahoo.com/v1/finance/search"
    try:
        resp = client.get(url, params={"q": symbol, "quotesCount": 0, "newsCount": 4}, timeout=6.0)
        if resp.status_code != 200:
            return []
        news_list = resp.json().get("news") or []
        out: list[dict] = []
        for n in news_list:
            title = _strip_html(n.get("title"))
            link = sanitize_http_url(n.get("link"))
            publisher = (n.get("publisher") or "Yahoo Finance").strip()
            ts = n.get("providerPublishTime")
            pub_dt = datetime.fromtimestamp(ts, tz=timezone.utc) if ts else datetime.now(timezone.utc)
            if title and link:
                out.append(
                    {
                        "title": title,
                        "summary": None,
                        "url": link,
                        "source": f"{publisher} (Yahoo)"[:80],
                        "default_category": asset_class if asset_class != "renda_fixa" else "macro",
                        "published_at": pub_dt,
                        "forced_ticker": ticker,
                    }
                )
        return out
    except Exception:
        return []


def refresh_market_news(db: Session) -> NewsRefreshResponse:
    portfolio_assets = db.query(Asset).all()
    sources_ok: list[str] = []
    sources_failed: list[str] = []
    collected: list[dict] = []

    with httpx.Client(headers=HEADERS, follow_redirects=True) as client:
        # 1. Fetch curated RSS feeds
        for feed in RSS_FEEDS:
            try:
                resp = client.get(feed["url"], timeout=7.0)
                if resp.status_code == 200 and resp.text:
                    parsed = _parse_rss_xml(
                        resp.text,
                        source_name=feed["name"],
                        default_category=feed["default_category"],
                        max_items=10,
                    )
                    if parsed:
                        collected.extend(parsed)
                        sources_ok.append(feed["name"])
                    else:
                        sources_failed.append(feed["name"])
                else:
                    sources_failed.append(feed["name"])
            except Exception:
                sources_failed.append(feed["name"])

        # 2. Fetch ticker-specific news from Yahoo Finance for up to 6 market assets in portfolio
        market_assets = [a for a in portfolio_assets if a.asset_class != "renda_fixa"][:6]
        yahoo_hits = 0
        for asset in market_assets:
            sym = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class)
            if not sym:
                continue
            y_items = _fetch_yahoo_ticker_news(client, sym, asset.ticker.upper(), asset.asset_class)
            if y_items:
                collected.extend(y_items)
                yahoo_hits += len(y_items)
        if yahoo_hits > 0:
            sources_ok.append("Yahoo Finance (Ativos)")

    if not collected:
        _seed_fallback_news(db, portfolio_assets)
        return NewsRefreshResponse(
            fetched_count=0,
            new_articles=0,
            sources_ok=sources_ok,
            sources_failed=sources_failed,
        )

    # Clear non-bookmarked offline placeholder items once real live articles arrive
    db.query(NewsArticle).filter(
        NewsArticle.is_live.is_(False),
        NewsArticle.is_bookmarked.is_(False),
    ).delete()

    existing_rows = db.query(NewsArticle.url_hash, NewsArticle.title).all()
    existing_hashes = {row[0] for row in existing_rows}
    existing_titles = {_title_dedup_key(row[1]) for row in existing_rows if row[1]}
    new_articles = 0

    for item in collected:
        safe_url = sanitize_http_url(item.get("url"))
        if not safe_url:
            continue
        h = _url_hash(safe_url, item["title"])
        t_key = _title_dedup_key(item["title"])
        if h in existing_hashes or (t_key and t_key in existing_titles):
            continue
        existing_hashes.add(h)
        if t_key:
            existing_titles.add(t_key)

        combined_text = f"{item['title']} {item.get('summary') or ''}"
        matched = _match_portfolio_tickers(combined_text, portfolio_assets)
        if item.get("forced_ticker") and item["forced_ticker"] not in matched:
            matched.append(item["forced_ticker"])
            matched.sort()

        category = _classify_category(combined_text, item["default_category"])
        sentiment = _classify_sentiment(combined_text)

        db.add(
            NewsArticle(
                url_hash=h,
                title=item["title"][:300],
                summary=item.get("summary"),
                url=safe_url[:600],
                source=item["source"][:80],
                category=category,
                sentiment=sentiment,
                related_tickers=",".join(matched)[:200],
                published_at=item["published_at"],
                is_bookmarked=False,
                is_live=True,
            )
        )
        new_articles += 1

    db.commit()
    return NewsRefreshResponse(
        fetched_count=len(collected),
        new_articles=new_articles,
        sources_ok=sources_ok,
        sources_failed=sources_failed,
    )


def list_news_hub(
    db: Session,
    category: str | None = None,
    ticker: str | None = None,
    only_portfolio: bool = False,
    only_bookmarked: bool = False,
    search: str | None = None,
    limit: int = 60,
) -> NewsHubResponse:
    portfolio_assets = db.query(Asset).all()
    _seed_fallback_news(db, portfolio_assets)

    all_rows = (
        db.query(NewsArticle)
        .order_by(NewsArticle.published_at.desc(), NewsArticle.id.desc())
        .all()
    )

    # Recompute ticker tags dynamically so newly added assets match existing news
    category_counts: dict[str, int] = {
        "macro": 0,
        "acoes_br": 0,
        "fiis": 0,
        "internacional": 0,
        "cripto": 0,
    }
    ticker_counts: dict[str, int] = {}
    portfolio_related_count = 0
    bookmarked_count = 0
    live_count = 0

    enriched: list[NewsArticleOut] = []
    for row in all_rows:
        stored_tickers = [t for t in row.related_tickers.split(",") if t]
        dynamic_tickers = _match_portfolio_tickers(f"{row.title} {row.summary or ''}", portfolio_assets)
        tickers = sorted(set(stored_tickers) | set(dynamic_tickers))

        if row.category in category_counts:
            category_counts[row.category] += 1
        if tickers:
            portfolio_related_count += 1
            for t in tickers:
                ticker_counts[t] = ticker_counts.get(t, 0) + 1
        if row.is_bookmarked:
            bookmarked_count += 1
        if row.is_live:
            live_count += 1

        enriched.append(
            NewsArticleOut(
                id=row.id,
                title=row.title,
                summary=row.summary,
                url=row.url,
                source=row.source,
                category=row.category if row.category in category_counts else "macro",
                sentiment=row.sentiment if row.sentiment in ("positive", "neutral", "warning") else "neutral",
                related_tickers=tickers,
                published_at=row.published_at,
                is_bookmarked=row.is_bookmarked,
                is_live=row.is_live,
            )
        )

    # Apply query filters
    filtered = enriched
    if category and category != "all":
        filtered = [a for a in filtered if a.category == category]
    if ticker:
        t_up = ticker.strip().upper()
        filtered = [a for a in filtered if t_up in a.related_tickers]
    if only_portfolio:
        filtered = [a for a in filtered if len(a.related_tickers) > 0]
    if only_bookmarked:
        filtered = [a for a in filtered if a.is_bookmarked]
    if search and search.strip():
        q = search.strip().lower()
        filtered = [
            a
            for a in filtered
            if q in a.title.lower()
            or (a.summary and q in a.summary.lower())
            or q in a.source.lower()
            or any(q in t.lower() for t in a.related_tickers)
        ]

    last_updated = max((a.published_at for a in enriched), default=None)

    return NewsHubResponse(
        total_count=len(enriched),
        portfolio_related_count=portfolio_related_count,
        bookmarked_count=bookmarked_count,
        live_count=live_count,
        last_updated_at=last_updated,
        category_counts=category_counts,
        ticker_counts=dict(sorted(ticker_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        articles=filtered[:limit],
    )


def toggle_bookmark(db: Session, article_id: int) -> NewsArticle | None:
    row = db.get(NewsArticle, article_id)
    if not row:
        return None
    row.is_bookmarked = not row.is_bookmarked
    db.commit()
    db.refresh(row)
    return row
