"""Versioned SQLite schema migrations, tracked in ``PRAGMA user_version``.

To change an existing table: update the model and append a ``Migration`` with the next version.
New tables need no migration (``create_all`` adds them). Each migration runs in one transaction;
use ``conn.execute`` only, since ``executescript`` would commit midway.
"""

from collections.abc import Callable, Sequence
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
import sqlite3

from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from app import models  # noqa: F401 — registers every table on Base.metadata
from app.database import Base


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    apply: Callable[[sqlite3.Connection], None] | None = None


def _add_cvm_per_share_columns(conn: sqlite3.Connection) -> None:
    for column in ("shares", "net_income_parent", "equity_parent"):
        conn.execute(f"ALTER TABLE cvm_statement_cache ADD COLUMN {column} FLOAT")


def _add_fixed_income_tax(conn: sqlite3.Connection) -> None:
    conn.execute("ALTER TABLE assets ADD COLUMN rf_tax VARCHAR(16)")


def _add_transaction_broker(conn: sqlite3.Connection) -> None:
    conn.execute("ALTER TABLE transactions ADD COLUMN broker VARCHAR(60)")


MIGRATIONS: tuple[Migration, ...] = (
    Migration(1, "baseline"),  # schema of the first public release
    Migration(2, "cvm per-share figures", _add_cvm_per_share_columns),
    Migration(3, "fixed income taxation", _add_fixed_income_tax),
    Migration(4, "broker of each transaction", _add_transaction_broker),
)


class SchemaTooNewError(RuntimeError):
    """The database was written by a newer version of the app."""


def _create_missing_tables(path: Path) -> None:
    engine = create_engine(f"sqlite:///{path.as_posix()}", poolclass=NullPool)
    try:
        Base.metadata.create_all(bind=engine)
    finally:
        engine.dispose()


def prepare_database(
    path: Path,
    before_upgrade: Callable[[sqlite3.Connection], object] | None = None,
    migrations: Sequence[Migration] = MIGRATIONS,
) -> int:
    """Create or upgrade the database at ``path`` and return its schema version.

    ``before_upgrade`` runs once, before the first migration that changes existing data.
    """
    latest = migrations[-1].version
    with closing(sqlite3.connect(path, isolation_level=None, timeout=15.0)) as conn:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > latest:
            raise SchemaTooNewError(
                f"O banco está na versão {version}, mas este app só conhece até a {latest}. Atualize o CarteiraLab."
            )
        is_new = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assets'").fetchone() is None
        if is_new:
            _create_missing_tables(path)
            conn.execute(f"PRAGMA user_version = {latest}")
            return latest

        pending = [m for m in migrations if m.version > version]
        if before_upgrade is not None and any(m.apply for m in pending):
            before_upgrade(conn)
        for migration in pending:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if migration.apply is not None:
                    migration.apply(conn)
                conn.execute(f"PRAGMA user_version = {migration.version}")
                conn.execute("COMMIT")
            except BaseException:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise
    _create_missing_tables(path)
    return latest
