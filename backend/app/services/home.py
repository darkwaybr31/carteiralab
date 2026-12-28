"""What needs the user's attention now, and what is coming in the next 30 days.

Nothing is calculated here: each item comes from the service that owns the rule, so the numbers match its own screen.
"""

from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models import Asset, Transaction
from app.schemas import DarfMonthOut, GoalOut, HomeEventOut, HomeOut, HomeTaskOut, PortfolioSummaryOut
from app.services.corporate_events import list_missing_events
from app.services.dividends import build_dividends_summary
from app.services.fixed_income_tax import build_fixed_income_report
from app.services.goals import list_goals
from app.services.governance import evaluate_alert_rules, list_decision_logs
from app.services.portfolio import build_portfolio_summary
from app.services.taxes_br import build_tax_report

CALENDAR_DAYS = 30
STALE_AFTER = timedelta(days=3)  # a weekend does not make the quotes old
DUE_SOON_DAYS = 5
SEVERITY_ORDER = {"urgente": 0, "atencao": 1, "info": 2}


def _br(day: date) -> str:
    return day.strftime("%d/%m/%Y")


def _month(ym: str) -> str:
    return f"{ym[5:]}/{ym[:4]}"


def _days_left(days: int) -> str:
    return "Vence hoje." if days == 0 else "Vence amanhã." if days == 1 else f"Faltam {days} dias."


def build_home(db: Session) -> HomeOut:
    today = date.today()
    summary = build_portfolio_summary(db)
    tasks: list[HomeTaskOut] = []
    events: list[HomeEventOut] = []

    _add_darfs(db, today, tasks, events)
    _add_fixed_income(db, today, tasks, events)
    _add_reviews(db, today, tasks, events)
    _add_dividends(db, events)
    _add_portfolio_checks(db, summary, tasks)
    goals = list_goals(db, summary, today).goals
    _add_goals(goals, tasks)

    tasks.sort(key=lambda t: (SEVERITY_ORDER[t.severity], t.date or date.max, t.title))
    last_day = today + timedelta(days=CALENDAR_DAYS)
    events = sorted((e for e in events if today <= e.date <= last_day), key=lambda e: (e.date, e.title))
    return HomeOut(tasks=tasks, events=events, calendar_days=CALENDAR_DAYS, goals=goals)


def _add_goals(goals: list[GoalOut], tasks: list[HomeTaskOut]) -> None:
    for goal in goals:
        if goal.status == "vencida":
            tasks.append(HomeTaskOut(
                kind="meta", severity="atencao", title=f"O prazo da meta {goal.name} passou", date=goal.target_date,
                detail=f"O prazo era {_br(goal.target_date)}. Escolha uma nova data ou ajuste o valor.",
            ))
        elif goal.status == "abaixo":
            tasks.append(HomeTaskOut(
                kind="meta", severity="info", title=f"Meta {goal.name} abaixo do ritmo", amount_brl=goal.monthly_needed_brl,
                detail="O valor ao lado é o aporte mensal necessário para chegar no prazo.",
            ))


def _add_darfs(db: Session, today: date, tasks: list[HomeTaskOut], events: list[HomeEventOut]) -> None:
    # In January, the DARF of December still belongs to the previous year
    current = build_tax_report(db, year=today.year)
    darfs: list[DarfMonthOut] = [*build_tax_report(db, year=today.year - 1).darf_schedule, *current.darf_schedule]
    for darf in darfs:
        name = f"DARF {darf.darf_code} de {_month(darf.month)}"
        if darf.status == "vencido":
            total = darf.late_charges.total_brl if darf.late_charges else darf.open_brl
            tasks.append(HomeTaskOut(
                kind="darf", severity="urgente", title=f"{name} está vencido", date=darf.due_date, amount_brl=total,
                detail=f"Venceu em {_br(darf.due_date)}. O valor inclui multa e juros estimados até hoje.",
            ))
        elif darf.status == "a_pagar":
            days = (darf.due_date - today).days
            tasks.append(HomeTaskOut(
                kind="darf", severity="urgente" if days <= DUE_SOON_DAYS else "atencao", title=f"Pagar {name}",
                date=darf.due_date, amount_brl=darf.open_brl, detail=f"Vencimento em {_br(darf.due_date)}. {_days_left(days)}",
            ))
        if darf.status in ("a_pagar", "em_apuracao") and darf.open_brl > 0:
            events.append(HomeEventOut(
                kind="darf", date=darf.due_date, title=f"Vencimento do {name}", amount_brl=darf.open_brl,
                estimated=darf.status == "em_apuracao",  # the month is not over
            ))

    listed = [d for d in darfs if d.status == "vencido"]
    older = current.darf_overdue_count - len(listed)
    if older > 0:
        tasks.append(HomeTaskOut(
            kind="darf", severity="urgente", title="DARFs vencidos de anos anteriores",
            amount_brl=round(current.darf_overdue_brl - sum(d.open_brl for d in listed), 2),
            detail=f"{older} em aberto, sem contar multa e juros. Escolha o ano na tela de impostos.",
        ))


def _add_fixed_income(db: Session, today: date, tasks: list[HomeTaskOut], events: list[HomeEventOut]) -> None:
    for h in build_fixed_income_report(db, today).items:
        maturity = h.rf_maturity_date
        if maturity is None or h.today.gross_brl <= 1.0:
            continue
        if maturity <= today:
            tasks.append(HomeTaskOut(
                kind="vencimento", severity="atencao", title=f"{h.ticker} venceu", date=maturity, ticker=h.ticker,
                amount_brl=h.today.net_brl, detail=f"Vencimento em {_br(maturity)}. Lance o resgate pelo valor bruto; aqui está o líquido de imposto.",
            ))
        else:
            events.append(HomeEventOut(
                kind="vencimento", date=maturity, title=f"Vencimento de {h.ticker}", amount_brl=(h.at_maturity or h.today).net_brl,
                ticker=h.ticker, estimated=True,
            ))


def _add_reviews(db: Session, today: date, tasks: list[HomeTaskOut], events: list[HomeEventOut]) -> None:
    for log in list_decision_logs(db):
        if log.review_date is None:
            continue
        if log.review_due:
            tasks.append(HomeTaskOut(
                kind="revisao", severity="atencao", title=f"Revisar a decisão sobre {log.ticker}", date=log.review_date,
                ticker=log.ticker, detail=f"Decisão de {_br(log.decision_date)}, com revisão marcada para {_br(log.review_date)}.",
            ))
        elif log.postmortem_outcome == "em_andamento" and log.review_date >= today:
            events.append(HomeEventOut(
                kind="revisao", date=log.review_date, title=f"Revisão da decisão sobre {log.ticker}", ticker=log.ticker,
            ))


def _add_dividends(db: Session, events: list[HomeEventOut]) -> None:
    for e in build_dividends_summary(db).upcoming_events:
        events.append(HomeEventOut(
            kind="provento", date=date.fromisoformat(e.estimated_pay_date), title=f"Provento de {e.ticker}",
            amount_brl=e.estimated_amount_brl, ticker=e.ticker, estimated=True,
        ))


def _add_portfolio_checks(db: Session, summary: PortfolioSummaryOut, tasks: list[HomeTaskOut]) -> None:
    for event in list_missing_events(db):
        name = "Bonificação" if event.suggested_type == "bonus" else "Desdobramento" if event.factor > 1 else "Grupamento"
        tasks.append(HomeTaskOut(
            kind="evento", severity="atencao", title=f"{name} de {event.ticker} não lançado" if name != "Bonificação"
            else f"Bonificação de {event.ticker} não lançada", date=event.event_date, ticker=event.ticker,
            detail=f"Evento de {_br(event.event_date)}. Sem ele, o resultado do ativo sai errado.",
        ))

    for alert in evaluate_alert_rules(db):
        if alert.triggered:
            tasks.append(HomeTaskOut(
                kind="alerta", severity="info" if alert.severity == "good" else "atencao", title=alert.label,
                ticker=alert.ticker, detail=alert.message,
            ))

    now = datetime.now(timezone.utc)
    stale = [
        h.ticker for h in summary.holdings
        if h.asset_class != "renda_fixa" and not h.is_closed and h.quantity > 0
        and (h.price_updated_at is None or now - _utc(h.price_updated_at) > STALE_AFTER)
    ]
    if stale:
        names = ", ".join(stale[:4]) + (f" e mais {len(stale) - 4}" if len(stale) > 4 else "")
        tasks.append(HomeTaskOut(
            kind="cotacao", severity="atencao", title="Cotações desatualizadas", detail=f"Sem atualização há mais de 3 dias: {names}.",
        ))

    without_cost = (
        db.query(Asset.ticker).join(Transaction)
        .filter(Transaction.tx_type == "bonus", Transaction.unit_price <= 0, Asset.asset_class == "acoes_br")
        .distinct().order_by(Asset.ticker)
    )
    for (ticker,) in without_cost:
        tasks.append(HomeTaskOut(
            kind="custo", severity="info", title=f"Bonificação de {ticker} sem custo", ticker=ticker,
            detail="Informe o custo por ação divulgado pela empresa: ele aumenta seu preço médio no IRPF.",
        ))


def _utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)  # SQLite drops the zone
