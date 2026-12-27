from datetime import datetime
from pathlib import Path
import shutil

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from app.database import get_db
from app.schemas import BackupInfoOut, BackupRestoreOut
from app.services import backup as service

router = APIRouter(prefix="/api/backup", tags=["Backup"])


def _to_out(path: Path, created_at: datetime, reason: str) -> BackupInfoOut:
    return BackupInfoOut(
        name=path.name,
        created_at=created_at,
        reason=reason,
        reason_label=service.REASON_LABELS[reason],
        size_bytes=path.stat().st_size,
    )


def _restore(db: Session, write_source) -> BackupRestoreOut:
    try:
        safety = service.restore_backup(db, write_source)
    except service.BackupError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return BackupRestoreOut(restored=True, safety_backup=safety.name)


@router.get("", response_model=list[BackupInfoOut])
def list_backups():
    return [_to_out(*item) for item in service.list_backups()]


@router.post("", response_model=BackupInfoOut, status_code=status.HTTP_201_CREATED)
def create_backup(db: Session = Depends(get_db)):
    try:
        created = service.create_session_backup(db, "manual")
    except service.BackupError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    return next(_to_out(*item) for item in service.list_backups() if item[0] == created)


@router.get("/download", response_class=FileResponse)
def download_backup(db: Session = Depends(get_db)):
    try:
        snapshot = service.snapshot_session(db)
    except service.BackupError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    return FileResponse(
        snapshot,
        media_type="application/vnd.sqlite3",
        filename=f"carteiralab-{datetime.now():%Y%m%d-%H%M}.db",
        background=BackgroundTask(snapshot.unlink, missing_ok=True),
    )


@router.post("/restore", response_model=BackupRestoreOut)
async def restore_uploaded_backup(request: Request, db: Session = Depends(get_db)):
    """Restore from the raw bytes of a downloaded backup file."""
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > service.MAX_RESTORE_BYTES:
            raise HTTPException(status_code=413, detail="Arquivo de backup acima de 200 MB.")
    return await run_in_threadpool(_restore, db, lambda staged: staged.write_bytes(content))


@router.post("/restore/{name}", response_model=BackupRestoreOut)
def restore_saved_backup(name: str, db: Session = Depends(get_db)):
    path = next((p for p, _, _ in service.list_backups() if p.name == name), None)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup não encontrado.")
    return _restore(db, lambda staged: shutil.copyfile(path, staged))
