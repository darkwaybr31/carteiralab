"""Consistent SQLite backups and validated restore, using SQLite's online backup API."""

from collections.abc import Callable
from contextlib import closing
from datetime import datetime
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time

from sqlalchemy.orm import Session

from app.database import BACKUP_DIR, Base
from app.migrations import SchemaTooNewError, prepare_database

MAX_RESTORE_BYTES = 200 * 1024 * 1024
KEEP_AUTOMATIC = 10
LOCK_TIMEOUT_SECONDS = 15.0

REASON_LABELS = {
    "manual": "Manual",
    "antes-exemplo": "Antes de restaurar o exemplo",
    "antes-restauracao": "Antes de restaurar um backup",
    "antes-migracao": "Antes de atualizar o banco",
}
_NAME_RE = re.compile(rf"^carteira-(\d{{8}}-\d{{6}}-\d{{6}})-({'|'.join(REASON_LABELS)})\.db$")


class BackupError(RuntimeError):
    """A backup could not be created, or a file is not a valid CarteiraLab backup."""


def _raw_connection(db: Session) -> sqlite3.Connection:
    return db.connection().connection.driver_connection  # type: ignore[return-value]


def _copy_database(source: sqlite3.Connection, target: sqlite3.Connection) -> None:
    """Copy every page in one step. SQLite retries forever on a lock, so enforce a deadline."""
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS

    def check_deadline(status: int, _remaining: int, _total: int) -> None:
        if status in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) and time.monotonic() > deadline:
            raise BackupError("O banco está em uso por outra operação. Tente novamente em instantes.")

    source.backup(target, pages=-1, progress=check_deadline, sleep=0.1)


def _temp_db_path() -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix="tmp-", suffix=".partial", dir=BACKUP_DIR)
    os.close(fd)
    return Path(name)


def write_snapshot(source: sqlite3.Connection) -> Path:
    """Write a consistent copy to a temporary file; the caller moves or deletes it."""
    path = _temp_db_path()
    try:
        with closing(sqlite3.connect(path)) as target:
            _copy_database(source, target)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


def snapshot_session(db: Session) -> Path:
    return write_snapshot(_raw_connection(db))


def create_backup(source: sqlite3.Connection, reason: str) -> Path:
    tmp = write_snapshot(source)
    target = BACKUP_DIR / f"carteira-{datetime.now():%Y%m%d-%H%M%S-%f}-{reason}.db"
    os.replace(tmp, target)
    _prune_automatic()
    return target


def create_session_backup(db: Session, reason: str) -> Path:
    return create_backup(_raw_connection(db), reason)


def list_backups() -> list[tuple[Path, datetime, str]]:
    """Return (path, created_at, reason), newest first."""
    if not BACKUP_DIR.is_dir():
        return []
    found = []
    for path in BACKUP_DIR.iterdir():
        match = _NAME_RE.match(path.name)
        if match:
            found.append((path, datetime.strptime(match[1], "%Y%m%d-%H%M%S-%f"), match[2]))
    return sorted(found, key=lambda item: item[1], reverse=True)


def _prune_automatic() -> None:
    """Keep the newest automatic backups; manual ones are never deleted."""
    automatic = [path for path, _, reason in list_backups() if reason != "manual"]
    for path in automatic[KEEP_AUTOMATIC:]:
        path.unlink(missing_ok=True)


def _validate_and_upgrade(path: Path) -> None:
    """Check a staged copy and bring it to the current schema before it touches live data."""
    try:
        with closing(sqlite3.connect(path)) as conn:
            if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BackupError("O arquivo de backup está corrompido.")
            objects = conn.execute("SELECT type, name FROM sqlite_master").fetchall()
        names = {name for kind, name in objects if kind == "table"}
        if not {"assets", "transactions"} <= names:
            raise BackupError("O arquivo não é um backup do CarteiraLab.")
        if any(kind in ("trigger", "view") for kind, _ in objects):
            raise BackupError("O arquivo contém estruturas que o CarteiraLab não usa.")

        prepare_database(path)

        with closing(sqlite3.connect(path)) as conn:
            for table in Base.metadata.sorted_tables:
                columns = {row[1] for row in conn.execute(f'PRAGMA table_info("{table.name}")')}
                if not {c.name for c in table.columns} <= columns:
                    raise BackupError(f"O backup está incompleto (tabela {table.name}).")
    except SchemaTooNewError as exc:
        raise BackupError(str(exc)) from exc
    except sqlite3.DatabaseError as exc:
        raise BackupError("O arquivo não é um banco SQLite válido.") from exc


def restore_backup(db: Session, write_source: Callable[[Path], object]) -> Path:
    """Replace the live data and return the safety backup of what was there before.

    ``write_source`` writes the chosen backup into the staging path it receives.
    """
    staged = _temp_db_path()
    try:
        write_source(staged)
        _validate_and_upgrade(staged)
        db.rollback()  # release this session's locks before overwriting the database
        live = _raw_connection(db)
        safety = create_backup(live, "antes-restauracao")
        with closing(sqlite3.connect(staged)) as source:
            _copy_database(source, live)
        db.rollback()
        db.expire_all()
        return safety
    finally:
        staged.unlink(missing_ok=True)
