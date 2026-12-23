from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AlertRule, InvestmentDecisionLog
from app.schemas import (
    AlertRuleCreate,
    AlertRuleEvaluatedOut,
    DecisionLogCreate,
    DecisionLogOut,
    DecisionLogUpdate,
    PolicyStatementOut,
    PolicyStatementUpdate,
)
from app.services.governance import (
    build_tearsheet_html,
    create_alert_rule,
    create_decision_log,
    evaluate_alert_rules,
    evaluate_ips_with_compliance,
    list_decision_logs,
    update_decision_log,
    update_ips,
)

router = APIRouter(prefix="/api/governance", tags=["Governance, IPS, Journal & Tear-Sheet"])


@router.get("/ips", response_model=PolicyStatementOut)
def get_ips(db: Session = Depends(get_db)):
    return evaluate_ips_with_compliance(db)


@router.put("/ips", response_model=PolicyStatementOut)
def put_ips(payload: PolicyStatementUpdate, db: Session = Depends(get_db)):
    return update_ips(db, payload)


@router.get("/journal", response_model=list[DecisionLogOut])
def get_journal(db: Session = Depends(get_db)):
    return list_decision_logs(db)


@router.post("/journal", response_model=DecisionLogOut, status_code=status.HTTP_201_CREATED)
def post_journal(payload: DecisionLogCreate, db: Session = Depends(get_db)):
    return create_decision_log(db, payload)


@router.patch("/journal/{log_id}", response_model=DecisionLogOut)
def patch_journal(log_id: int, payload: DecisionLogUpdate, db: Session = Depends(get_db)):
    updated = update_decision_log(db, log_id, payload)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registro do diário não encontrado.")
    return updated


@router.delete("/journal/{log_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_journal(log_id: int, db: Session = Depends(get_db)):
    row = db.get(InvestmentDecisionLog, log_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registro do diário não encontrado.")
    db.delete(row)
    db.commit()


@router.get("/alerts", response_model=list[AlertRuleEvaluatedOut])
def get_alerts(db: Session = Depends(get_db)):
    return evaluate_alert_rules(db)


@router.post("/alerts", response_model=AlertRuleEvaluatedOut, status_code=status.HTTP_201_CREATED)
def post_alert(payload: AlertRuleCreate, db: Session = Depends(get_db)):
    return create_alert_rule(db, payload)


@router.patch("/alerts/{rule_id}/toggle", response_model=AlertRuleEvaluatedOut)
def toggle_alert(rule_id: int, db: Session = Depends(get_db)):
    rule = db.get(AlertRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Regra de alerta não encontrada.")
    rule.is_active = not rule.is_active
    db.commit()
    return next(a for a in evaluate_alert_rules(db) if a.id == rule_id)


@router.delete("/alerts/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_alert(rule_id: int, db: Session = Depends(get_db)):
    rule = db.get(AlertRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Regra de alerta não encontrada.")
    db.delete(rule)
    db.commit()


@router.get("/tearsheet", response_class=HTMLResponse)
def get_tearsheet(db: Session = Depends(get_db)):
    html_doc = build_tearsheet_html(db)
    return HTMLResponse(
        content=html_doc,
        headers={"Content-Disposition": 'inline; filename="carteiralab_tearsheet.html"'},
    )
