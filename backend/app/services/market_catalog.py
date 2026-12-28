"""Downloads and searches the catalogue of listed assets.

B3: trading file of the last month plus the last session, which bring the type of each paper. Names come from CVM.
US: symbol directory of Nasdaq Trader, which covers Nasdaq, NYSE, NYSE American, NYSE Arca, Cboe and IEX.
"""

from collections.abc import Iterable
import csv
from datetime import date, datetime, timedelta, timezone
import io
import re
import threading
import unicodedata
import zipfile

import httpx
from sqlalchemy import case, func, or_
from sqlalchemy.dialects.sqlite import insert

from app.market_db import KIND_CLASS, CatalogInfo, ListedAsset, MarketSession, forget_registry
from app.schemas import CatalogStatusOut, ListedAssetOut
from app.services.cvm_data import B3_CVM_COMPANY_MAP, _clean_cnpj, _open_zip
from app.services.fiscal import B3_BOND_ETFS
from app.services.http import http_session
from app.services.market_data import HEADERS
from app.services.market_universe import resolve_ticker_alias

B3_MONTH_URL = "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_M{day:%m%Y}.ZIP"
B3_DAY_URL = "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_D{day:%d%m%Y}.ZIP"
CVM_COMPANIES_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/FCA/DADOS/fca_cia_aberta_{year}.zip"
CVM_FUNDS_URL = "https://dados.cvm.gov.br/dados/FII/DOC/INF_MENSAL/DADOS/inf_mensal_fii_{year}.zip"
NASDAQ_URL = "https://www.nasdaqtrader.com/dynamic/symdir/nasdaqlisted.txt"
OTHER_URL = "https://www.nasdaqtrader.com/dynamic/symdir/otherlisted.txt"

FILE_HEADERS = {"User-Agent": "Mozilla/5.0", "Accept": "*/*"}  # these sites refuse who only accepts JSON
MAX_AGE = timedelta(days=7)
PRICE_RETRY = timedelta(hours=3)  # B3 publishes the file of the day at night
QUOTE_AGE = timedelta(minutes=30)
QUOTES_PER_REQUEST = 20  # limit of Yahoo
YAHOO_BATCH_URL = "https://query1.finance.yahoo.com/v7/finance/spark"
# Their registration at CVM has no ticker, or has the old one
WITHOUT_CODE = {
    "CSNA": ("CIA SIDERURGICA NACIONAL", "33042730000104"), "CMIN": ("CSN MINERAÇÃO S.A.", "08902291000115"),
    "MBRF": ("MBRF GLOBAL FOODS (EX-MARFRIG)", "03853896000140"),
}
SMALLEST_LIST = 3000  # a US list shorter than this is an error page or a cut download
US_EXCHANGES = {"N": "NYSE", "A": "NYSE American", "P": "NYSE Arca", "Z": "Cboe", "V": "IEX", "F": "Outras EUA"}


LINKING_WORDS = {"de", "do", "da", "dos", "das", "e"}


def plain(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text)
    return " ".join("".join(c for c in decomposed if not unicodedata.combining(c)).lower().split())


# ---- B3 ----

# Papers of code 14 are ETFs, but also infrastructure, private equity and receivables funds, taxed in another way.
# Only the short name tells them apart.
_FIAGRO = re.compile(r"^FI ?AGRO|^FII\b")
_OTHER_FUND = re.compile(r"^(?:FIP|FIC|FIDC|FIRF|FI|FINAM|FINOR|FISET|ISENTO|SPARTA)\b|INFR")
_ETF_BRAND = re.compile(r"^TREND\b|\bETF\b")


def b3_paper_kind(code: str, spec: str, name: str) -> str:
    """``code`` is the BDI code, and ``spec`` the first word of the specification of the paper."""
    if spec.startswith("DR"):
        return "bdr"
    if spec == "UNT" or spec.startswith("UNT/"):
        return "unit"
    if re.fullmatch(r"ON|PN[A-H]?", spec):
        return "acao"
    if spec != "CI":
        return "outro"  # rights, warrants, certificates
    if code == "13" or _FIAGRO.search(name) and code != "12" or "FIAGRO" in name:
        return "fiagro"
    if code == "12":
        return "fii"
    return "fundo" if _OTHER_FUND.search(name) and not _ETF_BRAND.search(name) else "etf"


def parse_cotahist(content: bytes) -> dict[str, dict]:
    """Papers of the cash market, with their last close and the money traded in the file. Fixed-width lines."""
    out: dict[str, dict] = {}
    with _open_zip(content) as zf, zf.open(zf.namelist()[0]) as lines:
        for line in lines:
            if line[:2] != b"01" or line[24:27] != b"010" or line[10:12] == b"96":  # 96: same papers, in odd lots
                continue
            text = line.decode("latin-1")
            ticker, name, spec = text[12:24].strip(), text[27:39].strip(), text[39:49].split()
            row = out.setdefault(ticker, {"volume": 0.0, "sessions": 0})
            row["volume"] += int(text[170:188]) / 100
            row["sessions"] += 1
            row.update(
                price=int(text[108:121]) / 100,
                marks={word for word in spec[1:] if re.fullmatch(r"E[A-Z]{1,3}", word)},  # ED, EJ, EB... stay for days
                name=name, isin=text[230:242].strip(), kind=b3_paper_kind(text[10:12], spec[0] if spec else "", name),
                last_seen=date(int(text[2:6]), int(text[6:8]), int(text[8:10])),
            )
    return out


def _csv_of(content: bytes, part: str) -> list[dict]:
    with _open_zip(content) as zf:
        name = next(n for n in zf.namelist() if part in n)
        return list(csv.DictReader(io.StringIO(zf.read(name).decode("latin-1")), delimiter=";"))


def parse_companies(content: bytes) -> dict[str, tuple[str, str]]:
    """First four letters of the ticker -> (name, CNPJ). They are the same for every share class of a company."""
    out: dict[str, tuple[str, str]] = {}
    for row in _csv_of(content, "valor_mobiliario"):
        for code in re.findall(r"\b[A-Z][A-Z0-9]{3}(?=\d{1,2}\b)", (row.get("Codigo_Negociacao") or "").upper()):
            out[code] = (row["Nome_Empresarial"].strip(), _clean_cnpj(row["CNPJ_Companhia"]))
    return out


def parse_funds(content: bytes) -> dict[str, tuple[str, str]]:
    """ISIN -> (name, CNPJ)."""
    return {
        row["Codigo_ISIN"].strip(): (row["Nome_Fundo_Classe"].strip(), _clean_cnpj(row["CNPJ_Fundo_Classe"]))
        for row in _csv_of(content, "geral")
        if (row.get("Codigo_ISIN") or "").strip()
    }


def b3_rows(papers: dict[str, dict], companies: dict[str, tuple[str, str]], funds: dict[str, tuple[str, str]]) -> list[dict]:
    known = {ticker[:4]: (meta["name"], meta["cnpj"]) for ticker, meta in B3_CVM_COMPANY_MAP.items()} | WITHOUT_CODE
    rows = []
    sessions = max((p["sessions"] for p in papers.values()), default=1)
    for ticker, paper in papers.items():
        official = funds.get(paper["isin"])
        if official is None and paper["kind"] in ("acao", "unit"):
            official = companies.get(ticker[:4]) or known.get(ticker[:4])
        name = official[0] if official else paper["name"]
        words = plain(f"{ticker} {paper['name']} {name}")
        words += "".join(f" {full}" for short, full in (("bco", "banco"), ("cia", "companhia")) if f" {short} " in f"{words} ")
        rows.append(dict(
            symbol=f"{ticker}.SA", ticker=ticker, name=name[:200], search=words[:320],
            kind=paper["kind"], exchange="B3", currency="BRL", hidden=paper["kind"] == "outro",
            liquidity=round(paper["volume"] / sessions, 2), price=paper["price"], change_pct=paper.get("change_pct"), ex_rights=paper.get("ex_rights", False),
            price_date=paper["last_seen"], quoted_at=None,
            isin=paper["isin"] or None, cnpj=official[1] if official else None, last_seen=paper["last_seen"],
        ))
    return rows


# ---- United States ----

_US_HIDDEN = re.compile(
    r"\bwarrants?\b|\brights?\b(?! of)|\bnotes?\b|\bdebentures?\b|\b(?:preferred|preference) (?:stock|shares?|units?|securit)"
    r"|\bpreferred$|\bperpetual\b|\d%|(?<!american )\bdepositary shares?,? each representing (?:an? )?1/"
    r"|^(?!.*common units).*\bunits?\b.*(?:each|consist|warrant|acquisition)|\bunits?\.?$(?<!common units)|\bbonds?\b due", re.IGNORECASE
)
_US_SUFFIX = re.compile(
    r"\s+-?\s*(?:new\s+)?(?:common (?:stock|shares?|units?)|ordinary shares?|american depositary|depositary (?:shares?|receipts?)"
    r"|capital stock|shares of beneficial|registered shares?|subordinate voting).*$", re.IGNORECASE
)


def us_symbol(ticker: str) -> str:
    """BRK.B -> BRK-B and JPM$C -> JPM-PC, as Yahoo writes them."""
    return re.sub(r"\$([A-Z]?)", r"-P\1", ticker).replace(".", "-")


def parse_us_listing(text: str, today: date) -> list[dict]:
    rows = []
    for item in csv.DictReader(io.StringIO(text), delimiter="|"):
        ticker, full = (item.get("ACT Symbol") or item.get("Symbol") or "").strip(), (item.get("Security Name") or "").strip()
        if not full or item.get("Test Issue") != "N":
            continue
        is_etf = item.get("ETF") == "Y"
        hidden = not is_etf and bool("$" in ticker or _US_HIDDEN.search(full))
        name = full if is_etf or hidden else (_US_SUFFIX.sub("", full).rstrip(" ,-") or full)
        symbol = us_symbol(ticker)
        codes = ticker if symbol == ticker else f"{ticker} {symbol}"
        rows.append(dict(
            symbol=symbol, ticker=ticker, name=name[:200], search=plain(f"{codes} {full}")[:320],
            kind="etf" if is_etf else "outro" if hidden else "acao",
            exchange=US_EXCHANGES.get(item["Exchange"], "Outras EUA") if "Exchange" in item else "NASDAQ",
            currency="USD", hidden=hidden, liquidity=0.0, isin=None, cnpj=None, last_seen=today,
        ))
    return rows


# ---- storage ----


def _upsert(db, rows: Iterable[dict]) -> None:
    rows = list(rows)
    for start in range(0, len(rows), 500):
        statement = insert(ListedAsset).values(rows[start:start + 500])
        new = {name: statement.excluded[name] for name in rows[0] if name != "symbol"}  # what is not given stays
        db.execute(statement.on_conflict_do_update(index_elements=["symbol"], set_=new))


def save_b3(rows: list[dict]) -> int:
    with MarketSession() as db:
        _upsert(db, rows)
        # The trading file leaves out the bond ETFs, which trade in the fixed income segment
        have = {t for t, in db.query(ListedAsset.ticker).filter(ListedAsset.exchange == "B3")}
        _upsert(db, [
            dict(symbol=f"{t}.SA", ticker=t, name=f"{t} (ETF de renda fixa)", search=plain(f"{t} etf renda fixa"), kind="etf",
                 exchange="B3", currency="BRL", hidden=False, liquidity=0.0, isin=None, cnpj=None, last_seen=date.today())
            for t in B3_BOND_ETFS - have
        ])
        db.commit()
    forget_registry()
    return len(rows)


def save_us(rows: list[dict]) -> int:
    """The lists are complete, so what is no longer in them was delisted."""
    with MarketSession() as db:
        _upsert(db, rows)
        listed = {r["symbol"] for r in rows}
        gone = [s for s, in db.query(ListedAsset.symbol).filter(ListedAsset.exchange != "B3") if s not in listed]
        for start in range(0, len(gone), 500):
            db.query(ListedAsset).filter(ListedAsset.symbol.in_(gone[start:start + 500])).delete()
        db.commit()
    return len(rows)


def _set_info(**values: str) -> None:
    with MarketSession() as db:
        for key, value in values.items():
            db.merge(CatalogInfo(key=key, value=value[:400]))
        db.commit()


# ---- download ----


def _first_answer(client, urls: Iterable[str]) -> bytes:
    """The most recent file that exists: there is none on holidays, nor in the first days of a month or year."""
    for url in urls:
        resp = client.get(url)
        if resp.status_code != 404:
            resp.raise_for_status()
            return resp.content
    raise FileNotFoundError("nenhum arquivo publicado")


def _last_session(client, today: date) -> dict[str, dict]:
    """Papers of the last session published, with the change from the one before."""
    sessions = []
    for day in (today - timedelta(days=n) for n in range(12)):
        if day.weekday() >= 5:
            continue
        resp = client.get(B3_DAY_URL.format(day=day))
        if resp.status_code == 404:
            continue
        resp.raise_for_status()
        sessions.append(parse_cotahist(resp.content))
        if len(sessions) == 2:
            break
    if not sessions:
        raise FileNotFoundError("nenhum pregão publicado")
    last, before = sessions[0], sessions[1] if len(sessions) == 2 else {}
    for ticker, paper in last.items():
        previous = before.get(ticker)
        if not previous or previous["price"] <= 0:
            continue
        new_marks = "".join(paper["marks"] - previous["marks"])
        paper["ex_rights"] = bool(new_marks)
        if not re.search(r"[BCG]", new_marks):  # bonus shares or a split: the change would not be a real one
            paper["change_pct"] = round((paper["price"] / previous["price"] - 1.0) * 100.0, 2)
    return last


def sync_b3_prices(client, today: date) -> None:
    """Only the last session: small, and enough between two updates of the whole catalogue."""
    session = _last_session(client, today)
    with MarketSession() as db:
        for row in db.query(ListedAsset).filter(ListedAsset.exchange == "B3"):
            paper = session.get(row.ticker)
            if paper:
                row.price, row.change_pct, row.ex_rights = paper["price"], paper.get("change_pct"), paper.get("ex_rights", False)
                row.price_date = row.last_seen = paper["last_seen"]
            else:
                row.change_pct = None  # did not trade: the change of another day would look like today's
        db.commit()


def _sync_b3(client, today: date) -> None:
    last_month = today.replace(day=1) - timedelta(days=1)
    before = last_month.replace(day=1) - timedelta(days=1)
    papers = parse_cotahist(_first_answer(client, [B3_MONTH_URL.format(day=d) for d in (last_month, before)]))
    for ticker, paper in _last_session(client, today).items():
        papers[ticker] = {**paper, **{k: papers.get(ticker, paper)[k] for k in ("volume", "sessions")}}

    def names(url: str, parse) -> dict:
        try:
            return parse(_first_answer(client, [url.format(year=y) for y in (today.year, today.year - 1)]))
        except (httpx.HTTPError, OSError, ValueError, KeyError, StopIteration, zipfile.BadZipFile):
            return {}  # the short name of B3 is enough

    save_b3(b3_rows(papers, names(CVM_COMPANIES_URL, parse_companies), names(CVM_FUNDS_URL, parse_funds)))


def _sync_us(client, today: date) -> None:
    rows: dict[str, dict] = {}
    for url in (NASDAQ_URL, OTHER_URL):
        resp = client.get(url)
        resp.raise_for_status()
        listed = parse_us_listing(resp.text, today)
        if len(listed) < SMALLEST_LIST:
            raise ValueError("lista incompleta")
        rows.update((r["symbol"], r) for r in listed)
    save_us(list(rows.values()))


_running = threading.Lock()


def sync_catalog(today: date | None = None) -> list[str]:
    """Returns what failed. Each market is saved apart, and a failure keeps what was there."""
    today = today or date.today()
    failed = []
    with http_session(FILE_HEADERS, timeout=60.0, follow_redirects=True) as client:
        for label, sync in (("B3", _sync_b3), ("bolsas dos EUA", _sync_us)):
            try:
                sync(client, today)
            except Exception as exc:
                failed.append(f"{label} ({type(exc).__name__})")
    now = datetime.now(timezone.utc).isoformat()
    _set_info(attempted_at=now, prices_at=now, failed=", ".join(failed), **({} if len(failed) == 2 else {"updated_at": now}))
    return failed


def start_sync(only_if_old: bool = False) -> bool:
    """In the background. False when there is nothing to do or it is already running.

    ``only_if_old`` updates the whole catalogue once a week and, between that, the prices of B3.
    """
    only_prices = only_if_old and _recent()
    if only_prices and not _prices_due(datetime.now(timezone.utc)):
        return False
    if not _running.acquire(blocking=False):
        return False

    def run() -> None:
        try:
            if only_prices:
                with http_session(FILE_HEADERS, timeout=60.0, follow_redirects=True) as client:
                    sync_b3_prices(client, date.today())
                _set_info(prices_at=datetime.now(timezone.utc).isoformat())
            else:
                sync_catalog()
        finally:
            _running.release()

    threading.Thread(target=run, daemon=True).start()
    return True


def _info() -> dict[str, str]:
    with MarketSession() as db:
        return {row.key: row.value for row in db.query(CatalogInfo).all()}


def _recent() -> bool:
    info = _info()
    updated = info.get("updated_at")
    return bool(updated) and not info.get("failed") and datetime.now(timezone.utc) - datetime.fromisoformat(updated) < MAX_AGE


def _prices_due(now: datetime) -> bool:
    asked = _info().get("prices_at")
    return asked is None or now - datetime.fromisoformat(asked) > PRICE_RETRY


def catalog_status() -> CatalogStatusOut:
    info = _info()
    with MarketSession() as db:
        visible = db.query(ListedAsset).filter(ListedAsset.hidden.is_(False))
        b3 = visible.filter(ListedAsset.exchange == "B3").count()
        total = visible.count()
        price_date = db.query(func.max(ListedAsset.price_date)).filter(ListedAsset.exchange == "B3").scalar()
    return CatalogStatusOut(
        b3=b3, us=total - b3, price_date=price_date, updating=_running.locked(), updated_at=info.get("updated_at"), failed=info.get("failed") or None,
    )


# ---- search ----


def to_out(row: ListedAsset) -> ListedAssetOut:
    asset_class = KIND_CLASS.get(row.kind, "acoes_br") if row.exchange == "B3" else "internacional"
    return ListedAssetOut(
        symbol=row.symbol, ticker=row.ticker, name=row.name, kind=row.kind, exchange=row.exchange,  # type: ignore[arg-type]
        currency=row.currency, asset_class=asset_class,  # type: ignore[arg-type]
    )


def find_listed(ticker: str) -> ListedAssetOut | None:
    code = resolve_ticker_alias(ticker).removesuffix(".SA")
    with MarketSession() as db:
        row = db.query(ListedAsset).filter(or_(ListedAsset.ticker == code, ListedAsset.symbol == code)).first()
        return to_out(row) if row else None


def search_listed(text: str, limit: int = 12) -> list[ListedAssetOut]:
    """Every word must be found. Papers that few people look for only appear when their code is typed in full."""
    code = resolve_ticker_alias(text).removesuffix(".SA")
    words = [w for w in plain(code if code != text.strip().upper() else text).split() if w not in LINKING_WORDS]
    if not words:
        return []

    def escaped(word: str) -> str:
        return re.sub(r"([\\%_])", r"\\\1", word)

    exact = or_(ListedAsset.ticker == code, ListedAsset.symbol == code)
    first = escaped(words[0])
    rank = case(
        (exact, 0),
        (ListedAsset.search.like(f"{first}%", escape="\\"), 1),
        (ListedAsset.search.like(f"% {first}%", escape="\\"), 2),
        else_=3,
    )
    with MarketSession() as db:
        rows = (
            db.query(ListedAsset)
            .filter(*[ListedAsset.search.like(f"%{escaped(w)}%", escape="\\") for w in words])
            .filter(or_(ListedAsset.hidden.is_(False), exact))
            .order_by(rank, ListedAsset.exchange != "B3", ListedAsset.liquidity.desc(), func.length(ListedAsset.ticker), ListedAsset.ticker)
            .limit(limit)
            .all()
        )
        return [to_out(r) for r in rows]


# ---- US prices ----


def refresh_us_quotes(symbols: list[str]) -> int:
    """Prices of what is on the screen. Asking for the whole market would be hundreds of requests, with the risk of a block."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    with MarketSession() as db:
        rows = {
            r.symbol: r for r in db.query(ListedAsset).filter(ListedAsset.symbol.in_(symbols), ListedAsset.exchange != "B3")
            if r.quoted_at is None or now - r.quoted_at > QUOTE_AGE
        }
        due, updated = list(rows), 0
        with http_session(HEADERS, timeout=10.0, follow_redirects=True) as client:
            for start in range(0, len(due), QUOTES_PER_REQUEST):
                batch = ",".join(due[start:start + QUOTES_PER_REQUEST])
                try:
                    resp = client.get(YAHOO_BATCH_URL, params={"symbols": batch, "range": "1d", "interval": "1d"})
                    resp.raise_for_status()
                    results = resp.json()["spark"]["result"] or []
                except (httpx.HTTPError, ValueError, KeyError, TypeError):
                    continue
                for item in results:
                    meta = ((item.get("response") or [{}])[0] or {}).get("meta") or {}
                    row, price = rows.get(item.get("symbol")), meta.get("regularMarketPrice")
                    if row is None or not price:
                        continue
                    previous, moment = meta.get("chartPreviousClose"), meta.get("regularMarketTime")
                    row.price, row.quoted_at = float(price), now
                    row.change_pct = round((price / previous - 1.0) * 100.0, 2) if previous else None
                    row.price_date = datetime.fromtimestamp(moment, timezone.utc).date() if moment else now.date()
                    updated += 1
        db.commit()
    return updated
