from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Goal
from app.schemas import GoalIn, GoalsOut
from app.services.goals import GoalError, list_goals, save_goal

router = APIRouter(prefix="/api/goals", tags=["Goals"])


def _find(db: Session, goal_id: int) -> Goal:
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada.")
    return goal


def _save(db: Session, payload: GoalIn, goal: Goal | None = None) -> GoalsOut:
    try:
        save_goal(db, payload, goal)
    except GoalError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    return list_goals(db)


@router.get("", response_model=GoalsOut)
def get_goals(db: Session = Depends(get_db)):
    return list_goals(db)


@router.post("", response_model=GoalsOut, status_code=status.HTTP_201_CREATED)
def post_goal(payload: GoalIn, db: Session = Depends(get_db)):
    return _save(db, payload)


@router.put("/{goal_id}", response_model=GoalsOut)
def put_goal(goal_id: int, payload: GoalIn, db: Session = Depends(get_db)):
    return _save(db, payload, _find(db, goal_id))


@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_goal(goal_id: int, db: Session = Depends(get_db)):
    db.delete(_find(db, goal_id))
    db.commit()
