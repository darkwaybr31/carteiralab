"""Compares B3's position statement (Área do Investidor > Posição) with the portfolio. Nothing is saved.

The file has one sheet per kind of asset, one line per broker, and no date inside: it comes from the file name
(posicao-aaaa-mm-dd-...). B3 does not document the layout, so columns are found by name.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
import re

from sqlalchemy.orm import Session, selectinload

from app.models import Asset, Transaction
from app.schemas import B3BrokerQuantityOut, B3ReconciliationOut, B3ReconciliationRowOut, MissingCorporateEventOut
from app.services.b3_importer import (
    Cell,
    _extract_b3_ticker_and_name,
    _norm_header,
    _parse_br_date,
    _parse_br_number,
    read_xlsx_sheets,
)
from app.services.balance import apply_to_quantity, replay_key
from app.services.brokers import SETTLEMENT_DAYS, broker_names, known_broker, quantity_by_broker
from app.services.corporate_events import list_missing_events
from app.services.fiscal import fmt_quantity
from app.services.fixed_income import calculate_fixed_income_position, count_business_days
from app.services.market_data import get_indicators_dict
from app.services.rate_history import load_rate_history

VALUE_TOLERANCE = 0.02  # accrued bonds: the curve of the app is an estimate
HEADER_SEARCH_ROWS = 12
_FILE_DATE = re.compile(r"posi[cç][aã]o[-_ ]?(\d{4})[-_]?(\d{2})[-_]?(\d{2})", re.IGNORECASE)
_TICKER = re.compile(r"^[A-Z][A-Z0-9]{3}\d{1,3}[A-Z]?$")
_SUBSCRIPTION = re.compile(r"^[A-Z]{4}(?:1|2|9|10|12|13|14|15)$")
_SPLIT_RATIOS = (2, 3, 4, 5, 6, 8, 10, 20, 50, 100)


@dataclass
class _B3Position:
    ticker: str
    name: str
    is_bond: bool
    quantity: float = 0.0
    value_brl: float | None = None
    maturity: date | None = None
    institutions: dict[str, float] = field(default_factory=dict)


@dataclass
class _Statement:
    positions: dict[str, _B3Position] = field(default_factory=dict)
    lent: dict[str, float] = field(default_factory=dict)
    ignored_sheets: list[str] = field(default_factory=list)


def statement_date(filename: str) -> date | None:
    match = _FILE_DATE.search(filename)
    try:
        return date(*map(int, match.groups())) if match else None
    except ValueError:
        return None


def _bond_ticker(product: str, code: str) -> str:
    """Same identity the importer gives: TESOUROIPCA2035 or CDB-<code>."""
    kind = _norm_header(product.split(" - ")[0]).upper()
    if kind.startswith("TESOURO") or not code:
        return _extract_b3_ticker_and_name("", product)[0]
    return f"{kind}-{re.sub(r'[^A-Z0-9]', '', code.upper())}"[:32]


def _read_statement(raw: bytes) -> _Statement:
    out = _Statement()
    for sheet, rows in read_xlsx_sheets(raw):
        header = next(
            (
                i for i, row in enumerate(rows[:HEADER_SEARCH_ROWS])
                if {"produto", "quantidade"} <= {_norm_header(str(c)) for c in row}
            ),
            None,
        )
        if header is None:
            out.ignored_sheets.append(sheet)
            continue
        names = [_norm_header(str(c)) for c in rows[header]]

        def column(*candidates: str) -> int | None:
            return next((names.index(c) for c in candidates if c in names), None)

        columns = {
            "product": column("produto"),
            "code": column("codigo de negociacao", "codigo"),
            "quantity": column("quantidade"),
            "institution": column("instituicao"),
            "maturity": column("vencimento", "data de vencimento"),
            "value": column("valor bruto", "valor atualizado curva", "valor atualizado mtm", "valor atualizado"),
        }
        kind = _norm_header(sheet)
        is_loan = "emprest" in kind
        is_bond = "renda fixa" in kind or "tesouro" in kind

        for row in rows[header + 1 :]:
            def cell(key: str) -> Cell:
                index = columns[key]
                return row[index] if index is not None and index < len(row) else ""

            product = str(cell("product")).strip()
            quantity = _parse_br_number(cell("quantity"))
            if not product or _norm_header(product).startswith("total") or not quantity or quantity <= 0:
                continue
            code = str(cell("code")).strip()
            ticker = _bond_ticker(product, code) if is_bond else _extract_b3_ticker_and_name(code, product)[0]
            if not is_bond and not _TICKER.match(ticker):
                continue
            if is_loan:
                out.lent[ticker] = out.lent.get(ticker, 0.0) + quantity
                continue
            position = out.positions.setdefault(ticker, _B3Position(ticker, product, is_bond))
            position.quantity += quantity
            value = _parse_br_number(cell("value"))
            if value is not None:
                position.value_brl = (position.value_brl or 0.0) + value
            position.maturity = position.maturity or _parse_br_date(cell("maturity"))
            if cell("institution"):
                name = " ".join(str(cell("institution")).split())
                position.institutions[name] = position.institutions.get(name, 0.0) + quantity
    if not out.positions and not out.lent:
        raise ValueError(
            "Nenhuma posição encontrada. Use o arquivo Excel de Posição da Área do Investidor da B3 "
            "(o de Negociação ou Movimentação entra em Importar B3)."
        )
    return out


def _replay(transactions: Iterable[Transaction], until: date, settled_only: bool = False) -> float:
    quantity = 0.0
    for tx in sorted(transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        if tx.trade_date > until:
            break
        is_trade = tx.tx_type in ("buy", "sell")
        if settled_only and is_trade and count_business_days(tx.trade_date, until) < SETTLEMENT_DAYS:
            continue
        quantity = apply_to_quantity(quantity, tx.tx_type, tx.quantity)
    return quantity


def _broker_differences(position: _B3Position, transactions: Iterable[Transaction], day: date) -> list[B3BrokerQuantityOut]:
    """Quantity at each broker, when the split differs. Without every broker informed there is nothing to compare."""
    app = quantity_by_broker(transactions, day)
    if None in app or not app or not position.institutions:
        return []
    rows: dict[str, B3BrokerQuantityOut] = {
        name: B3BrokerQuantityOut(broker=name, b3_quantity=0.0, app_quantity=round(quantity, 6)) for name, quantity in app.items()
    }
    for institution, quantity in position.institutions.items():
        row = rows.setdefault(institution, B3BrokerQuantityOut(broker=institution, b3_quantity=0.0, app_quantity=0.0))
        row.b3_quantity = round(row.b3_quantity + quantity, 6)
    # Fractions of a share stay in the app and never reach B3
    return list(rows.values()) if any(abs(r.b3_quantity - r.app_quantity) >= 1.0 for r in rows.values()) else []


def _plain(text: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", _norm_header(text).upper())


def _find_bond(position: _B3Position, bonds: list[Asset]) -> Asset | None:
    wanted = {_plain(position.ticker), _plain(position.name)}
    for asset in bonds:
        if _plain(asset.ticker) in wanted or _plain(asset.name) in wanted:
            return asset
    # "Tesouro Selic" registered without the year: the maturity settles it when only one bond has it
    if position.maturity and position.ticker.startswith("TESOURO"):
        same = [
            a for a in bonds
            if a.rf_maturity_date == position.maturity.isoformat() and _plain(a.ticker + a.name).startswith("TESOURO")
        ]
        return same[0] if len(same) == 1 else None
    return None


def _explain_quantity(
    b3: float, app: float, settled: float, lent: float, events: list[MissingCorporateEventOut]
) -> tuple[str, str, MissingCorporateEventOut | None]:
    """Return (status, explanation, event that closes the gap)."""
    difference = b3 - app
    if abs(difference) < 1e-6:
        return "ok", "", None
    if abs(settled - b3) < 1e-6:
        return "em_liquidacao", "Operação dos últimos 2 dias úteis: a B3 só mostra depois da liquidação.", None
    if abs(difference) < 1.0:
        return "ok", "A diferença é só uma fração de ação, que a B3 paga em dinheiro.", None
    if lent and abs(b3 + lent - app) < 1e-6:
        return "ok", f"{fmt_quantity(lent)} estão emprestadas (aluguel de ações).", None
    for event in events:
        after = app + event.suggested_quantity if event.suggested_type == "bonus" else app * event.factor
        if abs(after - b3) < 1.0:
            label = "a bonificação" if event.suggested_type == "bonus" else "o desdobramento ou grupamento"
            return "quantidade", f"Falta lançar {label} de {event.event_date:%d/%m/%Y}.", event
    if app > 1e-6:
        ratio = b3 / app
        if any(abs(ratio - r) < 1e-6 or abs(ratio - 1 / r) < 1e-6 for r in _SPLIT_RATIOS):
            return "quantidade", "A proporção sugere um desdobramento ou grupamento não lançado. Confira antes de ajustar.", None
    if difference > 0:
        return "quantidade", "A B3 tem mais: pode faltar uma compra, bonificação ou transferência.", None
    return "quantidade", "O app tem mais: pode faltar uma venda, ou há uma compra lançada em dobro.", None


def reconcile_b3_position(db: Session, filename: str, raw: bytes, reference: date | None = None) -> B3ReconciliationOut:
    if raw[:2] != b"PK":
        raise ValueError("Envie o arquivo Excel (.xlsx) de Posição da B3. O PDF não é aceito.")
    day = reference or statement_date(filename)
    warnings: list[str] = []
    if day is None:
        day = date.today()
        warnings.append("O nome do arquivo não traz a data. A comparação usa hoje: ajuste a data se o extrato for antigo.")
    if day > date.today():
        raise ValueError("A data do extrato não pode ser futura.")

    statement = _read_statement(raw)
    names = broker_names(db)
    for position in statement.positions.values():
        # B3 prints the full name of the company; show the one the user already gave it
        short: dict[str, float] = {}
        for institution, quantity in position.institutions.items():
            name = known_broker(institution, names, loose=True) or institution
            short[name] = short.get(name, 0.0) + quantity
        position.institutions = short
    assets = db.query(Asset).options(selectinload(Asset.transactions)).order_by(Asset.ticker).all()
    events: dict[int, list[MissingCorporateEventOut]] = {}
    for event in list_missing_events(db):
        if event.event_date <= day:
            events.setdefault(event.asset_id, []).append(event)

    rows: list[B3ReconciliationRowOut] = []
    outside: list[str] = []
    at_b3 = [a for a in assets if a.asset_class != "renda_fixa" and a.asset_class != "cripto" and a.currency == "BRL"]
    bonds = [a for a in assets if a.asset_class == "renda_fixa"]
    for asset in assets:
        if asset not in at_b3 and asset not in bonds and _replay(asset.transactions, day) > 1e-6:
            outside.append(asset.ticker)

    pending = dict(statement.positions)
    for asset in at_b3:
        ticker = _extract_b3_ticker_and_name(asset.ticker.removesuffix(".SA"))[0]
        position = pending.pop(ticker, None)
        app = _replay(asset.transactions, day)
        if position is None and app <= 1e-6:
            continue
        b3 = position.quantity if position else 0.0
        status, note, event = _explain_quantity(
            b3, app, _replay(asset.transactions, day, settled_only=True), statement.lent.get(ticker, 0.0), events.get(asset.id, [])
        )
        if status == "quantidade" and position is None:
            status, note = "so_app", "Não está no extrato da B3: pode faltar uma venda, ou o ativo está fora da B3."
        row = _row(asset, position, asset.ticker, b3, app, status, note, event)
        if status == "ok" and position is not None and ticker not in statement.lent:
            row.by_broker = _broker_differences(position, asset.transactions, day)
            if row.by_broker:
                row.status = "corretora"
                row.note = "O total confere, mas a divisão entre corretoras é diferente. Ajuste a corretora dos lançamentos."
        rows.append(row)

    indicators, _, _ = get_indicators_dict(db)
    cdi, ipca = indicators["CDI_ANNUAL"], indicators["IPCA_ANNUAL"]
    rates = load_rate_history(db, cdi, ipca)
    for position in [p for p in pending.values() if p.is_bond]:
        asset = _find_bond(position, bonds)
        if asset is None:
            continue
        del pending[position.ticker]
        bonds.remove(asset)
        rows.append(_bond_row(asset, position, day, cdi, ipca, rates))
    for asset in bonds:
        row = _bond_row(asset, None, day, cdi, ipca, rates)
        if (row.app_value_brl or 0.0) > 0.05:
            rows.append(row)

    for position in pending.values():
        note = "Não está cadastrado no app. Importe o extrato de Negociação ou Movimentação, ou cadastre o ativo."
        if _SUBSCRIPTION.match(position.ticker):
            note = "Parece direito ou recibo de subscrição: vira ação ou cota depois, ou expira."
        rows.append(_row(None, position, position.ticker, position.quantity, 0.0, "so_b3", note, None))

    order = {"quantidade": 0, "so_b3": 1, "so_app": 2, "valor": 3, "corretora": 4, "em_liquidacao": 5, "ok": 6}
    rows.sort(key=lambda r: (order[r.status], r.ticker))
    if statement.ignored_sheets:
        warnings.append(f"Abas ignoradas, sem tabela de posições: {', '.join(statement.ignored_sheets)}.")
    return B3ReconciliationOut(
        reference_date=day,
        matched=sum(r.status in ("ok", "em_liquidacao") for r in rows),
        differences=sum(r.status not in ("ok", "em_liquidacao") for r in rows),
        rows=rows,
        outside_b3=outside,
        warnings=warnings,
    )


def _row(
    asset: Asset | None, position: _B3Position | None, ticker: str, b3: float, app: float,
    status: str, note: str, event: MissingCorporateEventOut | None,
) -> B3ReconciliationRowOut:
    difference = round(b3 - app, 6)
    suggested = None
    if asset is not None and status in ("quantidade", "so_app"):
        suggested = ("buy" if difference > 0 else "sell", abs(difference))
        if event is not None:
            suggested = (event.suggested_type, event.suggested_quantity)
    return B3ReconciliationRowOut(
        ticker=ticker,
        name=asset.name if asset else position.name if position else ticker,
        asset_id=asset.id if asset else None,
        is_bond=position.is_bond if position else False,
        institutions=sorted(position.institutions) if position else [],
        b3_quantity=round(b3, 6),
        app_quantity=round(app, 6),
        difference=difference,
        b3_value_brl=round(position.value_brl, 2) if position and position.value_brl is not None else None,
        status=status,  # type: ignore[arg-type]
        note=note,
        suggested_type=suggested[0] if suggested else None,  # type: ignore[arg-type]
        suggested_quantity=round(suggested[1], 6) if suggested else None,
        suggested_date=event.event_date if event else None,
    )


def _bond_row(asset: Asset, position: _B3Position | None, day: date, cdi: float, ipca: float, rates) -> B3ReconciliationRowOut:
    """Bonds are compared by value: the app may hold them as units or as the amount invested."""
    _, _, value = calculate_fixed_income_position(asset, asset.transactions, cdi, ipca, as_of=day, rates=rates)
    row = _row(asset, position, asset.ticker, position.quantity if position else 0.0, 0.0, "ok", "", None)
    row.is_bond = True
    row.app_quantity = row.difference = 0.0
    row.app_value_brl = round(value, 2)
    if position is None:
        row.status, row.note = "so_app", "Não está no extrato: pode ter vencido, sido resgatado, ou o banco não registra na B3."
    elif position.value_brl is None:
        row.note = "O extrato não traz o valor: só a existência foi conferida."
    elif abs(value - position.value_brl) > max(1.0, VALUE_TOLERANCE * position.value_brl):
        row.status, row.note = "valor", "Valores diferentes em mais de 2%: confira aplicações, resgates, indexador e taxa do título."
    return row
