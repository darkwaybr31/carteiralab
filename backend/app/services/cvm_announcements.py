"""Documents that listed companies file at CVM (IPE): material facts, notices, dividend reports and calendars."""

import csv
from datetime import date
import io

import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import Asset, CvmAnnouncement, TerminalWatchlistItem
from app.schemas import AnnouncementOut, AnnouncementsOut
from app.services.cvm_data import B3_CVM_COMPANY_MAP, company_map, CVM_HEADERS, _clean_b3_ticker, _clean_cnpj, _open_zip

CVM_IPE_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/IPE/DADOS/ipe_cia_aberta_{year}.zip"
DOCUMENT_HOST = "https://www.rad.cvm.gov.br/"
CATEGORIES = {  # name at CVM -> (code, title when the company leaves the subject empty)
    "Fato Relevante": ("fato_relevante", "Fato relevante"),
    "Comunicado ao Mercado": ("comunicado", "Comunicado ao mercado"),
    "Aviso aos Acionistas": ("aviso", "Aviso aos acionistas"),
    "Relatório Proventos": ("proventos", "Relatório de proventos"),
    "Calendário de Eventos Corporativos": ("calendario", "Calendário de eventos corporativos"),
}


def parse_ipe_zip_bytes(zip_bytes: bytes, cnpjs: set[str]) -> list[dict]:
    """Documents of the given companies. A refiled document replaces the previous version."""
    latest: dict[tuple, tuple[int, list[dict]]] = {}
    with _open_zip(zip_bytes) as zf:
        for name in [n for n in zf.namelist() if n.lower().endswith(".csv")]:
            with zf.open(name) as fobj:
                for row in csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";"):
                    category = CATEGORIES.get((row.get("Categoria") or "").strip())
                    cnpj = _clean_cnpj(row.get("CNPJ_Companhia"))
                    url = (row.get("Link_Download") or "").strip()
                    if category is None or cnpj not in cnpjs or not url.startswith(DOCUMENT_HOST):
                        continue
                    try:
                        delivered_on = date.fromisoformat((row.get("Data_Entrega") or "").strip()[:10])
                        version = int(row.get("Versao") or 1)
                    except ValueError:
                        continue
                    code, default = category
                    subject = " ".join((row.get("Assunto") or "").split()) or default
                    item = {"cnpj": cnpj, "category": code, "subject": subject[:400], "delivered_on": delivered_on, "url": url[:400]}
                    key = (cnpj, code, row.get("Data_Referencia"), row.get("Tipo"), subject)
                    seen = latest.get(key)
                    if seen is None or version > seen[0]:
                        latest[key] = (version, [item])
                    elif version == seen[0]:
                        seen[1].append(item)  # two documents of the same day and kind
    return [item for _, items in latest.values() for item in items]


def save_announcements(db: Session, items: list[dict], year: int) -> int:
    """Replace the documents of the year: the file is complete, and refiled versions must go. Returns how many are new."""
    first, last = date(year, 1, 1), date(year, 12, 31)
    stored = {a.url: a for a in db.query(CvmAnnouncement).filter(CvmAnnouncement.delivered_on.between(first, last)).all()}
    fresh = {i["url"]: i for i in items}
    for url, row in stored.items():
        if url not in fresh:
            db.delete(row)
    known = {url for url, in db.query(CvmAnnouncement.url).filter(CvmAnnouncement.url.in_(fresh)).all()} if fresh else set()
    new = [CvmAnnouncement(**item) for url, item in fresh.items() if url not in known]
    db.add_all(new)
    db.commit()
    return len(new)


def followed_tickers(db: Session) -> set[str]:
    return {_clean_b3_ticker(symbol) for symbol, in db.query(TerminalWatchlistItem.symbol)}


def sync_announcements(db: Session, today: date | None = None) -> int:
    """Download the documents of the year, plus the previous one in the first months. Raises when CVM does not answer."""
    today = today or date.today()
    companies = company_map()
    # Everything that B3 companies file would be thousands of documents: keep the main ones and the ones the user follows
    wanted = set(B3_CVM_COMPANY_MAP) | {_clean_b3_ticker(a.ticker) for a in db.query(Asset).all()} | followed_tickers(db)
    cnpjs = {companies[t]["cnpj"] for t in wanted if t in companies}
    new = 0
    with httpx.Client(timeout=25.0, headers=CVM_HEADERS, follow_redirects=True) as client:
        for year in [today.year - 1, today.year] if today.month <= 3 else [today.year]:
            resp = client.get(CVM_IPE_URL.format(year=year))
            if resp.status_code == 404 and year == today.year:
                continue  # first days of January
            resp.raise_for_status()
            items = parse_ipe_zip_bytes(resp.content, cnpjs)
            if items:
                new += save_announcements(db, items, year)
    return new


def list_announcements(
    db: Session, ticker: str | None = None, category: str | None = None, only_portfolio: bool = False, limit: int = 50
) -> AnnouncementsOut:
    tickers: dict[str, list[str]] = {}
    companies = company_map()
    for tk, meta in companies.items():
        tickers.setdefault(meta["cnpj"], []).append(tk)
    query = db.query(CvmAnnouncement)
    if ticker:
        meta = companies.get(_clean_b3_ticker(ticker))
        query = query.filter(CvmAnnouncement.cnpj == (meta["cnpj"] if meta else ""))
    owned = {_clean_b3_ticker(a.ticker) for a in db.query(Asset).filter(Asset.asset_class == "acoes_br").all()}
    if only_portfolio:
        query = query.filter(CvmAnnouncement.cnpj.in_([c for c, tks in tickers.items() if owned & set(tks)]))
    if category:
        query = query.filter(CvmAnnouncement.category == category)
    rows = query.order_by(CvmAnnouncement.delivered_on.desc(), CvmAnnouncement.id.desc()).limit(limit).all()
    return AnnouncementsOut(
        items=[
            AnnouncementOut(
                id=r.id, category=r.category, subject=r.subject, delivered_on=r.delivered_on, url=r.url,  # type: ignore[arg-type]
                # With several share classes, the ones in the portfolio are enough
                tickers=[t for t in tickers.get(r.cnpj, []) if t in owned] or tickers.get(r.cnpj, []),
                company=next((companies[t]["name"] for t in tickers.get(r.cnpj, [])), ""),
            )
            for r in rows
        ],
        total=query.count(),
        latest_on=db.query(func.max(CvmAnnouncement.delivered_on)).scalar(),
    )
