"""B3 Área do Investidor (CEI / Investidor B3) CSV & XLSX importer with deduplication & corporate actions.

Zero third-party dependencies (pure Python stdlib csv + zipfile + xml.etree.ElementTree):
- Supports both B3 official exports:
  1. Relatório de Negociação (Data do Negócio, Tipo de Movimentação, Código de Negociação, Quantidade, Preço, Valor)
  2. Relatório de Movimentação (Entrada/Saída, Data, Movimentação, Produto, Quantidade, Preço unitário, Valor da Operação)
- Recognizes: Compra, Venda, Dividendo, JCP, Rendimento, Desdobramento/Desdobro (`split`), Grupamento (`split`), Bonificação (`bonus`).
- Normalizes fractional tickers (`WEGE3F` -> `WEGE3`), legacy aliases (`EMBR3` -> `EMBJ3`), Brazilian numbers and dates.
"""

from __future__ import annotations

import base64
import csv
from datetime import date, datetime, timedelta, timezone
import io
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from sqlalchemy.orm import Session, joinedload

from app.models import Asset, Transaction
from app.schemas import (
    B3ImportCommitRequest,
    B3ImportCommitResponse,
    B3ImportPreviewResponse,
    B3ImportRowOut,
)
from app.services.market_data import infer_yahoo_symbol
from app.services.market_universe import find_market_entry, resolve_ticker_alias

MAX_XLSX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024  # 15 MB safety ceiling against zip bombs

KNOWN_B3_UNITS = {
    "TAEE11", "KLBN11", "SANB11", "BPAC11", "SAPR11", "ALUP11", "ENGI11", "IGTI11", "BIDI11",
}
KNOWN_B3_ETFS = {
    "BOVA11", "IVVB11", "SMAL11", "HASH11", "DIVO11", "NASD11", "WRLD11", "IMAB11", "B5P211", "FIXA11",
}


def _strip_accents(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _norm_header(text: str) -> str:
    return re.sub(r"\s+", " ", _strip_accents(text).strip().lower())


def _parse_br_number(raw: str | float | int | None) -> float | None:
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
    if "tesouro" in prod_l or "cdb" in prod_l or "lci" in prod_l or "lca" in prod_l or "debenture" in prod_l:
        return "renda_fixa"
    if tk in KNOWN_B3_UNITS or tk in KNOWN_B3_ETFS:
        return "acoes_br"
    if re.match(r"^[A-Z]{4}11$", tk):
        if "fii" in prod_l or "imob" in prod_l or "fundo" in prod_l or not prod_l:
            return "fiis"
    if re.match(r"^[A-Z]{4}(?:34|35|39)$", tk):
        return "internacional"
    return "acoes_br"


def _col_letters_to_idx(col_ref: str) -> int:
    idx = 0
    for ch in col_ref:
        if ch.isalpha():
            idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, idx - 1)


def _read_xlsx_rows(raw_bytes: bytes) -> list[list[str]]:
    """Minimal safe stdlib XLSX reader (reads first worksheet using sharedStrings + sheet XML)."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_XLSX_UNCOMPRESSED_BYTES:
            raise ValueError("Arquivo XLSX excede o limite de segurança de 15 MB.")

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            xml_bytes = zf.read("xl/sharedStrings.xml")
            if b"<!DOCTYPE" in xml_bytes[:400].upper():
                raise ValueError("Arquivo XLSX contém declaração DOCTYPE não permitida.")
            root = ET.fromstring(xml_bytes)
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared_strings.append("".join(parts))

        sheet_candidates = sorted(
            [n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")]
        )
        if not sheet_candidates:
            raise ValueError("Nenhuma planilha encontrada dentro do arquivo XLSX.")

        sheet_bytes = zf.read(sheet_candidates[0])
        if b"<!DOCTYPE" in sheet_bytes[:400].upper():
            raise ValueError("Planilha XLSX contém declaração DOCTYPE não permitida.")
        sroot = ET.fromstring(sheet_bytes)

        rows: list[list[str]] = []
        for row_el in sroot.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            cells: dict[int, str] = {}
            max_col = -1
            for c_el in row_el:
                if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                    continue
                ref = c_el.attrib.get("r", "")
                c_idx = _col_letters_to_idx(ref) if ref else (max_col + 1)
                c_type = c_el.attrib.get("t", "")
                val = ""
                if c_type == "inlineStr":
                    val = "".join(t.text or "" for t in c_el.iter() if t.tag.endswith("}t") or t.tag == "t")
                else:
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                    if v_el is not None and v_el.text is not None:
                        if c_type == "s":
                            si_idx = int(v_el.text)
                            val = shared_strings[si_idx] if 0 <= si_idx < len(shared_strings) else ""
                        else:
                            val = v_el.text
                cells[c_idx] = val.strip()
                if c_idx > max_col:
                    max_col = c_idx
            if max_col >= 0:
                row_list = [cells.get(i, "") for i in range(max_col + 1)]
                if any(cell.strip() for cell in row_list):
                    rows.append(row_list)
        return rows


def _read_csv_rows(raw_bytes: bytes) -> list[list[str]]:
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
    return [[c.strip() for c in r] for r in reader if any(c.strip() for c in r)]


def _map_b3_movement_to_tx_type(raw_mov: str, raw_direction: str = "") -> tuple[str | None, str | None]:
    """Return (tx_type, note_hint) or (None, skip_reason)."""
    m = _strip_accents(raw_mov).strip().lower()
    d = _strip_accents(raw_direction).strip().lower()

    if "desdobro" in m or "desdobramento" in m:
        return "split", "Desdobramento importado da B3"
    if "grupamento" in m or "inplit" in m:
        return "split", "Grupamento importado da B3"
    if "bonificacao" in m:
        return "bonus", "Bonificação em ativos (B3)"
    if "dividendo" in m:
        return "dividend", "Dividendo (B3)"
    if "juros sobre capital" in m or "jcp" in m:
        return "dividend", "JCP (B3)"
    if "rendimento" in m:
        return "dividend", "Rendimento FII/Ativo (B3)"
    if m == "compra" or "compra" in m:
        return "buy", "Compra B3"
    if m == "venda" or "venda" in m:
        return "sell", "Venda B3"
    if "transferencia - liquidacao" in m or "liquidacao" in m:
        if "credito" in d or d == "entrada" or d == "c":
            return "buy", "Compra — Transferência/Liquidação B3"
        if "debito" in d or d == "saida" or d == "d":
            return "sell", "Venda — Transferência/Liquidação B3"
    return None, f"Movimentação ignorada: '{raw_mov}'"


def preview_b3_import(
    db: Session,
    filename: str,
    raw_bytes: bytes,
) -> B3ImportPreviewResponse:
    """Parse a B3 Negociação or Movimentação CSV/XLSX and return deduplicated preview rows."""
    lower_name = filename.lower()
    if lower_name.endswith(".xlsx") or raw_bytes[:2] == b"PK":
        table = _read_xlsx_rows(raw_bytes)
    else:
        table = _read_csv_rows(raw_bytes)

    if len(table) < 2:
        raise ValueError("Arquivo vazio ou sem linhas de dados após o cabeçalho.")

    # Locate header row (B3 sometimes includes 1-2 metadata lines before the actual header)
    header_idx = 0
    for i, row in enumerate(table[:5]):
        joined = " ".join(_norm_header(c) for c in row)
        if ("data" in joined) and ("quantidade" in joined or "codigo" in joined or "produto" in joined or "movimentacao" in joined):
            header_idx = i
            break

    headers = [_norm_header(c) for c in table[header_idx]]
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

    # Build lookup of existing assets & transactions for instant deduplication
    existing_assets = {a.ticker.upper(): a for a in db.query(Asset).all()}
    existing_txs = db.query(Transaction).options(joinedload(Transaction.asset)).all()
    dedup_keys: set[tuple[str, str, str, float, float]] = set()
    for tx in existing_txs:
        dedup_keys.add(
            (
                tx.asset.ticker.upper(),
                tx.tx_type,
                tx.trade_date.isoformat(),
                round(float(tx.quantity), 4),
                round(float(tx.unit_price), 4),
            )
        )

    parsed_rows: list[B3ImportRowOut] = []
    warnings: list[str] = []
    new_assets: set[str] = set()
    dup_count = 0

    for idx, row in enumerate(data_rows, start=header_idx + 2):
        def _cell(c_idx: int | None) -> str:
            if c_idx is None or c_idx >= len(row):
                return ""
            return row[c_idx].strip()

        dt = _parse_br_date(_cell(col_date))
        if dt is None:
            continue

        raw_mov = _cell(col_mov)
        raw_dir = _cell(col_dir)
        tx_type, note_hint = _map_b3_movement_to_tx_type(raw_mov, raw_dir)
        if tx_type is None:
            if raw_mov:
                warnings.append(f"Linha {idx}: {note_hint}")
            continue

        raw_code = _cell(col_code)
        raw_prod = _cell(col_prod)
        ticker, name = _extract_b3_ticker_and_name(raw_code, raw_prod)
        if not ticker:
            warnings.append(f"Linha {idx}: ticker vazio ignorado.")
            continue

        qty = _parse_br_number(_cell(col_qty))
        price = _parse_br_number(_cell(col_price))
        val = _parse_br_number(_cell(col_val))
        fees = _parse_br_number(_cell(col_fees)) or 0.0

        row_warn: str | None = None
        if tx_type == "split":
            # B3 reports split as added shares or split ratio; normalize cleanly
            if qty is None or qty <= 0:
                warnings.append(f"Linha {idx}: fator/quantidade inválido para desdobramento de {ticker}.")
                continue
            # If user/file provided integer > 20, warn to confirm factor (e.g. 2.0 for 1:2)
            if qty > 20:
                row_warn = "Verifique se a quantidade é o fator do desdobramento (ex.: 2 para 1:2) antes de confirmar."
            price = 0.0
            total_brl = 0.0
        elif tx_type == "bonus":
            if qty is None or qty <= 0:
                continue
            if price is None:
                price = (val / qty) if (val is not None and val >= 0 and qty > 0) else 0.0
            total_brl = round(qty * price, 2)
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

        asset_cls = _infer_b3_asset_class(ticker, raw_prod)
        exists = ticker in existing_assets
        if not exists:
            new_assets.add(ticker)

        key = (ticker, tx_type, dt.isoformat(), round(float(qty), 4), round(float(price or 0.0), 4))
        is_dup = key in dedup_keys
        if is_dup:
            dup_count += 1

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
                is_duplicate=is_dup,
                asset_exists=exists,
                warning=row_warn,
            )
        )

    parsed_rows.sort(key=lambda r: (r.trade_date, 0 if r.tx_type in ("buy", "bonus", "split") else 1, r.row_index))

    return B3ImportPreviewResponse(
        filename=filename,
        detected_format=detected_format,  # type: ignore[arg-type]
        total_rows_parsed=len(data_rows),
        valid_rows=len(parsed_rows),
        duplicate_rows=dup_count,
        new_assets_to_create=sorted(new_assets),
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
    dedup_keys: set[tuple[str, str, str, float, float]] = {
        (
            tx.asset.ticker.upper(),
            tx.tx_type,
            tx.trade_date.isoformat(),
            round(float(tx.quantity), 4),
            round(float(tx.unit_price), 4),
        )
        for tx in existing_txs
    }

    ordered = sorted(
        payload.rows,
        key=lambda r: (
            r.trade_date,
            0 if r.tx_type == "buy" else 1 if r.tx_type in ("split", "bonus") else 2,
            r.row_index,
        ),
    )

    assets_created: list[str] = []
    txs_created = 0
    dups_skipped = 0
    warnings: list[str] = []
    now = datetime.now(timezone.utc)

    for row in ordered:
        tk = row.ticker.upper().strip()
        key = (tk, row.tx_type, row.trade_date.isoformat(), round(float(row.quantity), 4), round(float(row.unit_price), 4))
        if payload.skip_duplicates and (row.is_duplicate or key in dedup_keys):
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
                yahoo_symbol=infer_yahoo_symbol(tk, row.asset_class),
                name=(entry["name"] if entry else row.name)[:120],
                asset_class=row.asset_class,
                currency=row.currency,
                sector=(entry["sector"] if entry else "Geral")[:64],
                target_score=6.0,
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
        )
        db.add(tx)
        dedup_keys.add(key)
        txs_created += 1

        if row.tx_type == "buy" and row.unit_price > 0 and asset.asset_class != "renda_fixa" and (asset.last_price is None or asset.last_price <= 0):
            asset.last_price = row.unit_price
            asset.price_source = "b3_import"
            asset.price_updated_at = now

    db.commit()
    return B3ImportCommitResponse(
        assets_created=assets_created,
        transactions_created=txs_created,
        duplicates_skipped=dups_skipped,
        warnings=warnings,
    )
