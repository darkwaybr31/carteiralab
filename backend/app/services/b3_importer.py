"""B3 Área do Investidor (CEI / Investidor B3) CSV & XLSX importer with deduplication & corporate actions.

Zero third-party dependencies (pure Python stdlib csv + zipfile + xml.etree.ElementTree):
- Supports both B3 official exports:
  1. Relatório de Negociação (Data do Negócio, Tipo de Movimentação, Código de Negociação, Quantidade, Preço, Valor)
  2. Relatório de Movimentação (Entrada/Saída, Data, Movimentação, Produto, Quantidade, Preço unitário, Valor da Operação)
- Recognizes: Compra, Venda, Dividendo, JCP, Rendimento, Desdobramento/Desdobro (`split`), Grupamento (`split`), Bonificação (`bonus`).
- Desdobro/Grupamento: the statement brings share counts, so the factor is derived from the position on that date.
- The same trade appears in Negociação (trade date) and Movimentação (settlement, D+2); the second one is a duplicate.
- Normalizes fractional tickers (`WEGE3F` -> `WEGE3`), legacy aliases (`EMBR3` -> `EMBJ3`), Brazilian numbers and dates.
"""

from __future__ import annotations

import base64
from collections import Counter, defaultdict
import csv
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import io
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
import zlib

from sqlalchemy.orm import Session, joinedload

from app.market_db import b3_asset_class
from app.models import Asset, Transaction
from app.schemas import (
    B3ImportCommitRequest,
    B3ImportCommitResponse,
    B3ImportPreviewResponse,
    B3ImportRowOut,
)
from app.services.brokers import broker_names, known_broker
from app.services.balance import apply_to_quantity, exceeds_balance, replay_key, validate_balance_sequence
from app.services.fiscal import (
    B3_BOND_ETFS,
    B3_EQUITY_ETFS,
    B3_UNITS,
    is_option_ticker,
    jcp_withholding_rate,
)
from app.services.fixed_income import count_business_days
from app.services.market_data import infer_yahoo_symbol
from app.services.market_universe import find_market_entry, resolve_ticker_alias

MAX_XLSX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024  # 15 MB safety ceiling against zip bombs
MAX_XLSX_COLUMNS = 16_384  # Excel's own limit

SETTLEMENT_NOTE = "Transferência/Liquidação B3"
SETTLEMENT_LAGS = (2, 1, 3)  # business days between trade and settlement; D+2 is tried first

Cell = str | float  # XLSX numeric cells stay numeric, so "1.125" is never read as 1125
TxKey = tuple[str, str, str, float, float]

PRIVATE_BONDS = {"CDB", "RDB", "LCI", "LCA", "LCD", "LIG", "CRI", "CRA", "DEB", "LC", "LF"}


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _norm_header(text: str) -> str:
    return re.sub(r"\s+", " ", _strip_accents(text).strip().lower())


def _parse_br_number(raw: str | float | int | None, dot_is_thousands: bool = True) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    s = str(raw).strip()
    if not s or s in ("-", "--", "N/A", "nan"):
        return None
    s = re.sub(r"[R$US€\s]", "", s)
    # Brazilian format: "1.234,56" vs US format: "1,234.56" or "1234.56"
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")
    elif dot_is_thousands and re.fullmatch(r"-?[1-9]\d{0,2}(?:\.\d{3})+", s):
        s = s.replace(".", "")
    try:
        return float(s)
    except ValueError:
        return None


def _parse_br_date(raw: str | float | int | None) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        # Excel serial date (1900 epoch with Lotus leap bug)
        if 20000 <= raw <= 80000:
            return date(1899, 12, 30) + timedelta(days=int(raw))
        return None
    s = str(raw).strip()
    if not s:
        return None
    # Strip optional timestamp suffix
    s_date = s.split(" ")[0].split("T")[0]
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(s_date, fmt).date()
        except ValueError:
            continue
    return None


def _fixed_income_ticker(product: str) -> str | None:
    """Unique ticker for a bond, so that two CDBs or two Treasury issues never merge into one asset."""
    text = _strip_accents(product or "").strip().upper()
    if text.startswith("TESOURO"):
        text = text.replace("COM JUROS SEMESTRAIS", "JS")
        return re.sub(r"[^A-Z0-9]", "", text)[:32]
    parts = [p.strip() for p in text.split(" - ")]
    if len(parts) > 1 and parts[0] in PRIVATE_BONDS:
        return f"{parts[0]}-{re.sub(r'[^A-Z0-9]', '', parts[1])}"[:32]
    return None


def _extract_b3_ticker_and_name(raw_code: str, raw_product: str = "") -> tuple[str, str]:
    """Extract clean B3 ticker from either 'WEGE3F' or 'WEGE3 - WEG S.A.'."""
    cand = (raw_code or "").strip()
    name = ""
    if not cand and raw_product:
        parts = [p.strip() for p in raw_product.split(" - ", 1)]
        cand = parts[0]
        if len(parts) > 1:
            name = parts[1]
    elif " - " in cand:
        parts = [p.strip() for p in cand.split(" - ", 1)]
        cand = parts[0]
        name = parts[1]

    fixed_income = _fixed_income_ticker(raw_product or raw_code)
    if fixed_income:
        return fixed_income, (raw_product or raw_code).strip()

    tk = re.sub(r"[^A-Za-z0-9]", "", cand).upper()
    # Fractional lot suffix (e.g. WEGE3F -> WEGE3, TAEE11F -> TAEE11)
    if re.match(r"^[A-Z]{4}(?:3|4|5|6|11)F$", tk):
        tk = tk[:-1]
    # Subscription rights / receipts cleanups left intact unless exact match
    alias = resolve_ticker_alias(tk)
    if alias.endswith(".SA"):
        alias = alias[:-3]
    tk = alias.upper()

    if not name:
        entry = find_market_entry(tk)
        name = entry["name"] if entry else tk
    return tk, name


def _infer_b3_asset_class(ticker: str, product_text: str = "") -> str:
    tk = ticker.upper()
    prod_l = _strip_accents(product_text).lower()
    entry = find_market_entry(tk)
    if entry and entry.get("asset_class") in ("acoes_br", "fiis", "renda_fixa", "internacional", "cripto"):
        return entry["asset_class"]
    if "tesouro" in prod_l or "cdb" in prod_l or "lci" in prod_l or "lca" in prod_l or "debenture" in prod_l or _fixed_income_ticker(product_text):
        return "renda_fixa"
    registered = b3_asset_class(tk)
    if registered:
        return registered
    if tk in B3_UNITS | B3_EQUITY_ETFS | B3_BOND_ETFS:
        return "acoes_br"
    if re.match(r"^[A-Z]{4}11$", tk):
        if "fii" in prod_l or "imob" in prod_l or "fundo" in prod_l or not prod_l:
            return "fiis"
    if re.match(r"^[A-Z]{4}(?:34|35|39)$", tk):
        return "internacional"
    return "acoes_br"


def _fixed_income_terms(ticker: str, asset_class: str) -> dict:
    """Indexer implied by a Treasury name. The contracted spread is unknown, so it starts at zero."""
    if asset_class != "renda_fixa" or not ticker.startswith("TESOURO"):
        return {}
    if "PREFIXADO" in ticker:
        return {"rf_indexer": "PRE", "rf_rate": 0.0}
    if any(word in ticker for word in ("IPCA", "RENDA", "EDUCA")):
        return {"rf_indexer": "IPCA", "rf_rate": 0.0}
    return {"rf_indexer": "CDI", "rf_rate": 100.0} if "SELIC" in ticker else {}


def _split_jcp(
    qty: float | None, price: float | None, net: float | None, paid_on: date
) -> tuple[float, float, float, str | None] | None:
    """Return (quantity, gross unit price, tax withheld, warning). B3 reports the unit price gross and the total net."""
    rate = jcp_withholding_rate(paid_on)
    if qty and qty > 0 and price and price > 0:
        gross = qty * price
        if net is not None and gross * 0.7 <= net < gross - 0.005:
            return qty, price, round(gross - net, 2), None
        return qty, price, round(gross * rate, 2), "IR do JCP estimado: o extrato não mostra o valor retido."
    if net is not None and net > 0:
        qty = qty if qty and qty > 0 else 1.0
        gross = net / (1.0 - rate)
        return qty, round(gross / qty, 6), round(gross - net, 2), "Valor bruto e IR do JCP estimados a partir do líquido."
    return None


def _col_letters_to_idx(col_ref: str) -> int:
    idx = 0
    for ch in col_ref:
        if ch.isalpha():
            idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, idx - 1)


def _parse_safe_xml(xml_bytes: bytes) -> ET.Element:
    """Parse XML, refusing DTDs and entities anywhere in the file (also in UTF-16)."""
    probe = xml_bytes.replace(b"\x00", b"").upper()
    if b"<!DOCTYPE" in probe or b"<!ENTITY" in probe:
        raise ValueError("Arquivo XLSX contém declaração DOCTYPE não permitida.")
    return ET.fromstring(xml_bytes)


def _read_xlsx_rows(raw_bytes: bytes) -> list[list[Cell]]:
    return read_xlsx_sheets(raw_bytes, first_only=True)[0][1]


def read_xlsx_sheets(raw_bytes: bytes, first_only: bool = False) -> list[tuple[str, list[list[Cell]]]]:
    """(sheet name, rows) in the order of the workbook."""
    try:
        return _parse_xlsx(raw_bytes, first_only)
    except (zipfile.BadZipFile, zlib.error, ET.ParseError, KeyError, EOFError, NotImplementedError, RuntimeError) as exc:
        raise ValueError("Arquivo XLSX inválido, corrompido ou protegido por senha.") from exc


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _sheet_files(zf: zipfile.ZipFile) -> list[tuple[str, str]]:
    """(sheet name, path inside the ZIP), falling back to the file names when the workbook index is missing."""
    files = [n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")]
    files.sort(key=lambda n: (len(n), n))  # sheet2 before sheet10
    if not {"xl/workbook.xml", "xl/_rels/workbook.xml.rels"} <= set(zf.namelist()):
        return [(n, n) for n in files]
    targets = {
        el.attrib.get("Id"): "xl/" + el.attrib.get("Target", "").removeprefix("/xl/")
        for el in _parse_safe_xml(zf.read("xl/_rels/workbook.xml.rels")).iter()
        if _local_name(el.tag) == "Relationship"
    }
    out: list[tuple[str, str]] = []
    for el in _parse_safe_xml(zf.read("xl/workbook.xml")).iter():
        if _local_name(el.tag) == "sheet":
            rel_id = next((v for k, v in el.attrib.items() if _local_name(k) == "id"), None)
            if targets.get(rel_id) in files:
                out.append((el.attrib.get("name", ""), targets[rel_id]))
    return out or [(n, n) for n in files]


def _parse_xlsx(raw_bytes: bytes, first_only: bool) -> list[tuple[str, list[list[Cell]]]]:
    """Minimal safe stdlib XLSX reader (sharedStrings + sheet XML)."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_XLSX_UNCOMPRESSED_BYTES:
            raise ValueError("Arquivo XLSX excede o limite de segurança de 15 MB.")

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = _parse_safe_xml(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared_strings.append("".join(parts))

        sheets = _sheet_files(zf)
        if not sheets:
            raise ValueError("Nenhuma planilha encontrada dentro do arquivo XLSX.")
        if first_only:
            sheets = sheets[:1]
        return [(name, _parse_sheet(_parse_safe_xml(zf.read(path)), shared_strings)) for name, path in sheets]


def _parse_sheet(sroot: ET.Element, shared_strings: list[str]) -> list[list[Cell]]:
    rows: list[list[Cell]] = []
    for row_el in sroot.iter():
        if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
            continue
        cells: dict[int, Cell] = {}
        max_col = -1
        for c_el in row_el:
            if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                continue
            ref = c_el.attrib.get("r", "")
            c_idx = _col_letters_to_idx(ref) if ref else (max_col + 1)
            if c_idx >= MAX_XLSX_COLUMNS:
                raise ValueError("Arquivo XLSX com colunas inválidas.")
            c_type = c_el.attrib.get("t", "")
            val: Cell = ""
            if c_type == "inlineStr":
                val = "".join(t.text or "" for t in c_el.iter() if t.tag.endswith("}t") or t.tag == "t")
            else:
                v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                if v_el is not None and v_el.text is not None:
                    if c_type == "s":
                        si_idx = int(v_el.text)
                        val = shared_strings[si_idx] if 0 <= si_idx < len(shared_strings) else ""
                    elif c_type in ("", "n"):
                        val = float(v_el.text)
                    else:
                        val = v_el.text
            cells[c_idx] = val.strip() if isinstance(val, str) else val
            if c_idx > max_col:
                max_col = c_idx
        if max_col >= 0:
            row_list = [cells.get(i, "") for i in range(max_col + 1)]
            if any(cell != "" for cell in row_list):
                rows.append(row_list)
    return rows


def _read_csv_rows(raw_bytes: bytes) -> tuple[list[list[Cell]], bool]:
    """Return the rows and whether a lone dot is a thousands separator (Brazilian files)."""
    text = ""
    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    sample = "\n".join(text.splitlines()[:5])
    delimiter = ";" if sample.count(";") >= sample.count(",") else ","
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows: list[list[Cell]] = [[c.strip() for c in r] for r in reader if any(c.strip() for c in r)]
    # Comma-delimited files use a decimal dot, unless some quoted cell shows a decimal comma.
    dot_is_thousands = delimiter == ";" or any(re.search(r"\d,\d", str(c)) for r in rows for c in r)
    return rows, dot_is_thousands


def _map_b3_movement_to_tx_type(raw_mov: str, raw_direction: str = "") -> tuple[str | None, str | None]:
    """Return (tx_type, note_hint) or (None, skip_reason)."""
    m = _strip_accents(raw_mov).strip().lower()
    d = _strip_accents(raw_direction).strip().lower()
    is_credit = "credito" in d or d in ("entrada", "c")
    is_debit = "debito" in d or d in ("saida", "d")
    is_trade = "compra" in m or "venda" in m or "liquidacao" in m

    # Debits outside trades are reversals or the outgoing leg of an event, never income or new shares.
    if is_debit and not is_trade:
        return None, f"Movimentação de débito ignorada: '{raw_mov}'"
    if "desdobro" in m or "desdobramento" in m:
        return "split", "Desdobramento importado da B3"
    if "grupamento" in m or "inplit" in m:
        return "split", "Grupamento importado da B3"
    if "bonificacao" in m:
        return "bonus", "Bonificação em ativos (B3)"
    if "dividendo" in m:
        return "dividend", "Dividendo (B3)"
    if "juros sobre capital" in m or "jcp" in m:
        return "jcp", "JCP (B3)"
    if "rendimento" in m:
        return "dividend", "Rendimento FII/Ativo (B3)"
    if "compra" in m and "venda" not in m:
        return "buy", "Compra B3"
    if "venda" in m and "compra" not in m:
        return "sell", "Venda B3"
    if is_trade:
        # "Compra / Venda" and "Transferência - Liquidação" only tell the side by the direction column.
        suffix = SETTLEMENT_NOTE if "liquidacao" in m else "B3"
        if is_credit:
            return "buy", f"Compra — {suffix}"
        if is_debit:
            return "sell", f"Venda — {suffix}"
        return None, f"Movimentação sem indicação de entrada ou saída: '{raw_mov}'"
    return None, f"Movimentação ignorada: '{raw_mov}'"


def _tx_key(ticker: str, tx_type: str, trade_date: date, quantity: float, unit_price: float) -> TxKey:
    if tx_type == "split":  # one event per day, whatever factor was recorded
        return ticker, tx_type, trade_date.isoformat(), 0.0, 0.0
    if tx_type == "jcp":  # older imports stored JCP as a dividend
        tx_type = "dividend"
    return ticker, tx_type, trade_date.isoformat(), round(float(quantity), 4), round(float(unit_price), 4)


def _existing_tx_key(tx: Transaction) -> TxKey:
    return _tx_key(tx.asset.ticker.upper(), tx.tx_type, tx.trade_date, tx.quantity, tx.unit_price)


@dataclass
class _TradeGroup:
    """Trades of one ticker and side on one day, from a single kind of statement."""

    trade_date: date
    items: list
    matched: bool = False

    @property
    def quantity(self) -> float:
        return sum(i.quantity for i in self.items)

    @property
    def average_price(self) -> float:
        return sum(i.quantity * i.unit_price for i in self.items) / self.quantity


def _group_trades(items: list[tuple[str, object]]) -> dict[tuple[str, str], list[_TradeGroup]]:
    by_day: dict[tuple[str, str, date], list] = defaultdict(list)
    for ticker, item in items:
        by_day[(ticker, item.tx_type, item.trade_date)].append(item)
    grouped: dict[tuple[str, str], list[_TradeGroup]] = defaultdict(list)
    for (ticker, side, day), members in sorted(by_day.items(), key=lambda kv: kv[0]):
        grouped[(ticker, side)].append(_TradeGroup(day, members))
    return grouped


def _mark_cross_statement_duplicates(rows: list[B3ImportRowOut], existing_txs: list[Transaction]) -> None:
    """Flag trades already stored from the other B3 statement (trade date vs. settlement date)."""

    def is_settlement(item) -> bool:
        return SETTLEMENT_NOTE in (item.notes or "")

    for rows_are_settlement in (True, False):
        new = _group_trades(
            [
                (r.ticker, r)
                for r in rows
                if r.tx_type in ("buy", "sell") and not r.is_duplicate and is_settlement(r) is rows_are_settlement
            ]
        )
        stored = _group_trades(
            [
                (tx.asset.ticker.upper(), tx)
                for tx in existing_txs
                if tx.tx_type in ("buy", "sell") and is_settlement(tx) is not rows_are_settlement
            ]
        )

        def lag(new_group: _TradeGroup, stored_group: _TradeGroup) -> int:
            first, last = stored_group.trade_date, new_group.trade_date
            return count_business_days(first, last) if rows_are_settlement else count_business_days(last, first)

        for expected_lag in SETTLEMENT_LAGS:
            for key, groups in new.items():
                for group in groups:
                    for other in stored.get(key, []):
                        if (
                            not group.matched
                            and not other.matched
                            and lag(group, other) == expected_lag
                            and abs(group.quantity - other.quantity) < 1e-6
                            and abs(group.average_price - other.average_price) <= 0.01 * other.average_price
                        ):
                            group.matched = other.matched = True
                            for row in group.items:
                                row.is_duplicate = True
                                row.warning = f"Já registrada pelo outro extrato da B3 em {other.trade_date:%d/%m/%Y}."

        # Same asset around the same dates but different totals (netting, partial files): let the user decide.
        for (ticker, side), groups in new.items():
            nearby = [g for s in ("buy", "sell") for g in stored.get((ticker, s), []) if not g.matched]
            for group in groups:
                other = next((o for o in nearby if lag(group, o) in SETTLEMENT_LAGS), None)
                if group.matched or other is None:
                    continue
                for row in group.items:
                    row.needs_review = True
                    row.warning = (
                        f"Pode repetir uma negociação de {other.trade_date:%d/%m/%Y} já registrada. Confira antes de importar."
                    )


def _resolve_split_factor(row: B3ImportRowOut, held: float) -> None:
    """Turn the share count of a Desdobro/Grupamento into the factor the portfolio uses."""
    shares = row.quantity
    is_reverse = "Grupamento" in (row.notes or "")
    if held <= 1e-9 or (is_reverse and shares >= held):
        row.quantity = 1.0
        row.needs_review = True
        row.warning = (
            f"O extrato traz {shares:g} ações, mas a posição registrada nesta data é {held:g}. "
            "Informe o fator (ex.: 2 para 1:2, 0,1 para 10:1)."
        )
        return

    after = shares if is_reverse else held + shares
    factor = after / held
    row.quantity = round(factor, 12)
    row.notes = f"{row.notes} ({held:g} → {after:g} ações)"
    if is_reverse:
        group_size = round(1.0 / factor)
        is_usual = held // group_size == shares  # leftovers go to the fractions auction
    else:
        is_usual = abs(factor - round(factor)) < 0.01
    if not is_usual:
        row.needs_review = True
        row.warning = (
            f"Fator incomum ({factor:.4g}×), calculado de {held:g} → {after:g} ações. "
            "Confira se faltam negociações antes desta data."
        )


def _replay_and_check(
    rows: list[B3ImportRowOut], existing_txs: list[Transaction], splits_bring_shares: bool
) -> None:
    """Walk each ticker chronologically to resolve split factors and flag uncovered sales."""
    timeline: dict[str, list] = defaultdict(list)
    for tx in existing_txs:
        timeline[tx.asset.ticker.upper()].append(tx)
    for row in rows:
        if not row.is_duplicate:
            timeline[row.ticker].append(row)
        elif row.tx_type == "split" and splits_bring_shares:
            row.quantity = 1.0  # never let the raw share count pass as a factor
            row.warning = "Já existe um desdobramento ou grupamento deste ativo nesta data."

    for items in timeline.values():
        held = 0.0
        for item in sorted(items, key=replay_key):
            if isinstance(item, B3ImportRowOut):
                if item.tx_type == "split":
                    if splits_bring_shares:
                        _resolve_split_factor(item, held)
                    elif item.quantity > 20:
                        item.needs_review = True
                        item.warning = "Fator muito alto. Confira se o valor é o fator (ex.: 2 para 1:2), e não ações."
                elif item.tx_type == "sell" and item.asset_class != "renda_fixa" and exceeds_balance(item.quantity, held):
                    item.needs_review = True
                    item.warning = (
                        f"Venda maior que a posição registrada ({held:g}). "
                        "Lance ou importe antes as compras que faltam."
                    )
                if item.needs_review:
                    continue
            held = apply_to_quantity(held, item.tx_type, item.quantity)


def preview_b3_import(
    db: Session,
    filename: str,
    raw_bytes: bytes,
) -> B3ImportPreviewResponse:
    """Parse a B3 Negociação or Movimentação CSV/XLSX and return deduplicated preview rows."""
    lower_name = filename.lower()
    if lower_name.endswith(".xlsx") or raw_bytes[:2] == b"PK":
        table, dot_is_thousands = _read_xlsx_rows(raw_bytes), True
    else:
        table, dot_is_thousands = _read_csv_rows(raw_bytes)

    if len(table) < 2:
        raise ValueError("Arquivo vazio ou sem linhas de dados após o cabeçalho.")

    # Locate header row (B3 sometimes includes 1-2 metadata lines before the actual header)
    header_idx = 0
    for i, row in enumerate(table[:5]):
        joined = " ".join(_norm_header(str(c)) for c in row)
        if ("data" in joined) and ("quantidade" in joined or "codigo" in joined or "produto" in joined or "movimentacao" in joined):
            header_idx = i
            break

    headers = [_norm_header(str(c)) for c in table[header_idx]]
    data_rows = table[header_idx + 1 :]

    def _find_col(*candidates: str) -> int | None:
        for cand in candidates:
            for idx, h in enumerate(headers):
                if h == cand or cand in h:
                    return idx
        return None

    col_date = _find_col("data do negocio", "data", "trade_date")
    col_mov = _find_col("tipo de movimentacao", "movimentacao", "operacao", "tx_type", "tipo")
    col_dir = _find_col("entrada/saida", "direcao", "sentido")
    col_code = _find_col("codigo de negociacao", "codigo", "ticker", "ativo")
    col_prod = _find_col("produto", "especificacao", "nome")
    col_qty = _find_col("quantidade", "qtd", "quantity")
    col_price = _find_col("preco unitario", "preco", "unit_price")
    col_val = _find_col("valor da operacao", "valor", "total")
    col_broker = _find_col("instituicao", "corretora")
    col_fees = _find_col("taxas", "corretagem", "fees")

    if col_date is None or col_qty is None:
        raise ValueError(
            "Cabeçalho não reconhecido como extrato da B3. Esperadas colunas como 'Data' / 'Data do Negócio' e 'Quantidade'."
        )

    if any("data do negocio" in h or "codigo de negociacao" in h for h in headers):
        detected_format = "negociacao_b3"
    elif any("entrada/saida" in h or "produto" in h for h in headers):
        detected_format = "movimentacao_b3"
    else:
        detected_format = "generico_b3"

    existing_assets = {a.ticker.upper(): a for a in db.query(Asset).all()}
    existing_txs = db.query(Transaction).options(joinedload(Transaction.asset)).all()

    parsed_rows: list[B3ImportRowOut] = []
    warnings: list[str] = []
    today = date.today()
    brokers = broker_names(db)

    for idx, row in enumerate(data_rows, start=header_idx + 2):
        def _cell(c_idx: int | None) -> Cell:
            return "" if c_idx is None or c_idx >= len(row) else row[c_idx]

        def _number(c_idx: int | None) -> float | None:
            return _parse_br_number(_cell(c_idx), dot_is_thousands)

        dt = _parse_br_date(_cell(col_date))
        if dt is None:
            if _cell(col_date) != "":
                warnings.append(f"Linha {idx}: data não reconhecida ('{_cell(col_date)}').")
            continue
        if dt > today:
            warnings.append(f"Linha {idx}: data futura ignorada ({dt:%d/%m/%Y}).")
            continue

        raw_mov = str(_cell(col_mov))
        raw_dir = str(_cell(col_dir))
        tx_type, note_hint = _map_b3_movement_to_tx_type(raw_mov, raw_dir)
        if tx_type is None:
            if raw_mov:
                warnings.append(f"Linha {idx}: {note_hint}")
            continue

        raw_code = str(_cell(col_code))
        raw_prod = str(_cell(col_prod))
        ticker, name = _extract_b3_ticker_and_name(raw_code, raw_prod)
        if not ticker:
            warnings.append(f"Linha {idx}: ticker vazio ignorado.")
            continue

        qty = _number(col_qty)
        price = _number(col_price)
        val = _number(col_val)
        fees = _number(col_fees) or 0.0
        row_warning: str | None = None

        if tx_type == "split":
            # Kept as reported here; _replay_and_check turns share counts into a factor
            if qty is None or qty <= 0:
                warnings.append(f"Linha {idx}: fator/quantidade inválido para desdobramento de {ticker}.")
                continue
            price = 0.0
            total_brl = 0.0
        elif tx_type == "bonus":
            if qty is None or qty <= 0:
                continue
            if price is None:
                price = (val / qty) if (val is not None and val >= 0 and qty > 0) else 0.0
            total_brl = round(qty * price, 2)
        elif tx_type == "jcp":
            income = _split_jcp(qty, price, val, dt)
            if income is None:
                continue
            qty, price, fees, row_warning = income
            total_brl = round(qty * price - fees, 2)
        elif tx_type == "dividend":
            if qty is not None and qty > 0 and price is not None and price > 0:
                total_brl = round(qty * price, 2)
            elif val is not None and val > 0:
                if qty and qty > 0:
                    price = round(val / qty, 6)
                else:
                    qty = 1.0
                    price = round(val, 6)
                total_brl = round(val, 2)
            else:
                continue
        else:
            # buy / sell
            if qty is None or qty <= 0:
                continue
            if (price is None or price <= 0) and val is not None and val > 0:
                price = val / qty
            if price is None or price < 0:
                warnings.append(f"Linha {idx}: preço inválido para {ticker}.")
                continue
            total_brl = round(qty * price + (fees if tx_type == "buy" else -fees), 2)

        asset_cls = _infer_b3_asset_class(ticker, raw_prod or raw_code)
        if asset_cls == "acoes_br" and is_option_ticker(ticker):
            row_warning = "Opção: o app não acompanha exercício nem vencimento. Lance o encerramento manualmente."
        elif asset_cls == "renda_fixa" and tx_type == "buy" and ticker not in existing_assets:
            row_warning = "Renda fixa: depois de importar, informe indexador, taxa e vencimento do ativo."
        parsed_rows.append(
            B3ImportRowOut(
                row_index=idx,
                trade_date=dt,
                ticker=ticker,
                name=name,
                asset_class=asset_cls,  # type: ignore[arg-type]
                currency="BRL",
                tx_type=tx_type,  # type: ignore[arg-type]
                quantity=round(float(qty), 6),
                unit_price=round(float(price or 0.0), 6),
                fees=round(float(fees), 4),
                total_brl=total_brl,
                notes=note_hint,
                raw_movement=raw_mov or None,
                broker=known_broker(" ".join(str(_cell(col_broker)).split()) or None, brokers, loose=True),
                warning=row_warning,
                asset_exists=ticker in existing_assets,
            )
        )

    if any(SETTLEMENT_NOTE in (r.notes or "") for r in parsed_rows):
        warnings.insert(
            0,
            "Este extrato traz a data de liquidação (D+2), não a do negócio. "
            "Para apurar impostos no mês certo, prefira importar o extrato de Negociação.",
        )

    # Two identical orders on one day are legitimate: only as many rows as are already stored are duplicates.
    stored_counts = Counter(_existing_tx_key(tx) for tx in existing_txs)
    remaining = stored_counts.copy()
    for r in parsed_rows:
        key = _tx_key(r.ticker, r.tx_type, r.trade_date, r.quantity, r.unit_price)
        r.known_matches = stored_counts[key]
        if remaining[key] > 0:
            remaining[key] -= 1
            r.is_duplicate = True

    _mark_cross_statement_duplicates(parsed_rows, existing_txs)
    _replay_and_check(parsed_rows, existing_txs, splits_bring_shares=detected_format == "movimentacao_b3")
    parsed_rows.sort(key=lambda r: (*replay_key(r), r.row_index))

    return B3ImportPreviewResponse(
        filename=filename,
        detected_format=detected_format,  # type: ignore[arg-type]
        total_rows_parsed=len(data_rows),
        valid_rows=len(parsed_rows),
        duplicate_rows=sum(r.is_duplicate for r in parsed_rows),
        new_assets_to_create=sorted({r.ticker for r in parsed_rows if not r.asset_exists}),
        warnings=warnings[:20],
        rows=parsed_rows,
    )


def decode_b3_preview_payload(filename: str, content_base64: str | None, content_text: str | None) -> bytes:
    if content_base64:
        # Handle optional data URL prefix ("data:...;base64,...")
        b64 = content_base64.split(",", 1)[-1].strip()
        return base64.b64decode(b64)
    if content_text is not None:
        return content_text.encode("utf-8")
    raise ValueError(f"Envie o conteúdo do arquivo '{filename}' via content_base64 ou content_text.")


def commit_b3_import(db: Session, payload: B3ImportCommitRequest) -> B3ImportCommitResponse:
    existing_assets = {a.ticker.upper(): a for a in db.query(Asset).all()}
    existing_txs = db.query(Transaction).options(joinedload(Transaction.asset)).all()
    stored_counts = Counter(_existing_tx_key(tx) for tx in existing_txs)
    ordered = sorted(payload.rows, key=lambda r: (*replay_key(r), r.row_index))

    for row in ordered:
        if payload.skip_duplicates and row.is_duplicate:
            continue
        where = f"{row.ticker} em {row.trade_date:%d/%m/%Y}"
        if row.needs_review:
            raise ValueError(f"Confirme a linha de {where} antes de importar.")
        if row.trade_date > date.today():
            raise ValueError(f"A data da transação de {where} não pode ser futura.")
        if row.tx_type == "split" and abs(row.quantity - 1.0) < 1e-9:
            raise ValueError(f"Informe o fator do desdobramento ou grupamento de {where}.")

    assets_created: list[str] = []
    txs_created = 0
    dups_skipped = 0
    warnings: list[str] = []
    assets_to_check: dict[int, Asset] = {}
    now = datetime.now(timezone.utc)

    for row in ordered:
        tk = row.ticker.upper().strip()
        if payload.skip_duplicates:
            key = _tx_key(tk, row.tx_type, row.trade_date, row.quantity, row.unit_price)
            # More matches than the preview saw means this same import was already saved (e.g. a retry).
            already_saved = stored_counts[key] > row.known_matches
            if already_saved:
                stored_counts[key] -= 1
            if row.is_duplicate or already_saved:
                dups_skipped += 1
                continue

        asset = existing_assets.get(tk)
        if asset is None:
            if not payload.create_missing_assets:
                warnings.append(f"Ativo {tk} não existe na carteira e criação automática está desativada.")
                continue
            entry = find_market_entry(tk)
            asset = Asset(
                ticker=tk,
                yahoo_symbol=infer_yahoo_symbol(tk, row.asset_class, row.currency),
                name=(entry["name"] if entry else row.name)[:120],
                asset_class=row.asset_class,
                currency=row.currency,
                sector=(entry["sector"] if entry else "Geral")[:64],
                target_score=6.0,
                **_fixed_income_terms(tk, row.asset_class),
                last_price=row.unit_price if row.unit_price > 0 and row.tx_type in ("buy", "sell") else (entry.get("price") if entry else None),
                price_source="b3_import",
                price_updated_at=now,
            )
            db.add(asset)
            db.flush()
            existing_assets[tk] = asset
            assets_created.append(tk)

        tx = Transaction(
            asset_id=asset.id,
            tx_type=row.tx_type,
            trade_date=row.trade_date,
            quantity=row.quantity,
            unit_price=row.unit_price,
            fees=row.fees,
            fx_rate=1.0,
            notes=(row.notes or f"Importado B3 ({row.raw_movement or row.tx_type})")[:255],
            broker=row.broker,
        )
        db.add(tx)
        txs_created += 1
        if row.tx_type in ("sell", "split"):
            assets_to_check[asset.id] = asset

        if row.tx_type == "buy" and row.unit_price > 0 and asset.asset_class != "renda_fixa" and (asset.last_price is None or asset.last_price <= 0):
            asset.last_price = row.unit_price
            asset.price_source = "b3_import"
            asset.price_updated_at = now

    db.flush()
    for asset in assets_to_check.values():
        # Fixed income is skipped: its balance is an estimated curve, which real redemptions may exceed.
        if asset.asset_class != "renda_fixa":
            transactions = db.query(Transaction).filter(Transaction.asset_id == asset.id).all()
            validate_balance_sequence(db, asset, transactions)

    db.commit()
    return B3ImportCommitResponse(
        assets_created=assets_created,
        transactions_created=txs_created,
        duplicates_skipped=dups_skipped,
        warnings=warnings,
    )
