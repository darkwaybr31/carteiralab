from contextlib import closing
import sqlite3

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import get_db
from app.main import app
from app.migrations import MIGRATIONS, Migration, SchemaTooNewError, prepare_database
from app.services import backup as backup_service


@pytest.fixture()
def env(tmp_path, monkeypatch):
    """API client on its own SQLite file, with an isolated backup folder."""
    monkeypatch.setattr(backup_service, "BACKUP_DIR", tmp_path / "backups")
    db_path = tmp_path / "carteira.db"
    prepare_database(db_path)
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", connect_args={"check_same_thread": False})
    Session = sessionmaker(bind=engine, autoflush=False)

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    try:
        yield TestClient(app), db_path
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()


def _add_position(client, ticker="MEUA3"):
    asset = client.post(
        "/api/assets", json={"ticker": ticker, "name": "Meu ativo", "asset_class": "acoes_br", "last_price": 10}
    ).json()
    res = client.post(
        "/api/transactions",
        json={"asset_id": asset["id"], "tx_type": "buy", "trade_date": "2025-01-10", "quantity": 7, "unit_price": 10},
    )
    assert res.status_code == 201


def _tickers(client):
    return {a["ticker"] for a in client.get("/api/assets").json()}


def _dump(client):
    return client.get("/api/assets").json(), client.get("/api/transactions").json()


@pytest.mark.parametrize(
    "headers",
    [
        {"Origin": "https://evil.example"},
        {"Origin": "null"},
        {"Origin": "http://localhost.evil.example"},
        {"Origin": "http://localhost@evil.example"},
        {"Sec-Fetch-Site": "cross-site"},
    ],
)
def test_cross_origin_write_blocked(env, headers):
    client, _ = env
    _add_position(client)
    assert client.post("/api/portfolio/seed?force=true", headers=headers).status_code == 403
    assert _tickers(client) == {"MEUA3"}
    assert backup_service.list_backups() == []


@pytest.mark.parametrize(
    "origin", ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://[::1]:5173"]
)
def test_local_origins_can_write(env, origin):
    client, _ = env
    assert client.post("/api/portfolio/seed", headers={"Origin": origin}).status_code == 200


def test_unknown_host_blocked_even_for_reads(env):
    client, _ = env
    assert client.get("/api/health", headers={"Host": "evil.example"}).status_code == 403
    for host in ("127.0.0.1:8000", "localhost:8000", "[::1]:8000"):
        assert client.get("/api/health", headers={"Host": host}).status_code == 200


def test_seed_force_saves_backup_that_can_be_restored(env):
    client, _ = env
    _add_position(client)
    before = _dump(client)
    name = client.post("/api/portfolio/seed?force=true").json()["backup"]
    assert "MEUA3" not in _tickers(client)

    res = client.post(f"/api/backup/restore/{name}")
    assert res.status_code == 200
    assert _dump(client) == before
    assert res.json()["safety_backup"] in {b["name"] for b in client.get("/api/backup").json()}


def test_seed_force_keeps_portfolio_when_backup_fails(env, monkeypatch):
    client, _ = env
    _add_position(client)

    def fail(*_args):
        raise OSError("disco cheio")

    monkeypatch.setattr("app.routers.portfolio.create_session_backup", fail)
    assert client.post("/api/portfolio/seed?force=true").status_code == 503
    assert _tickers(client) == {"MEUA3"}


def test_backup_restore_roundtrip_by_download(env):
    client, _ = env
    _add_position(client)
    before = _dump(client)
    download = client.get("/api/backup/download")
    assert download.content.startswith(b"SQLite format 3")
    assert "carteiralab-" in download.headers["content-disposition"]

    _add_position(client, "OUTR3")
    assert client.post("/api/backup/restore", content=download.content).status_code == 200
    assert _dump(client) == before
    assert not list(backup_service.BACKUP_DIR.glob("*.partial"))


def test_invalid_backups_are_rejected_without_touching_data(env, tmp_path):
    client, _ = env
    _add_position(client)
    good = client.get("/api/backup/download").content

    def variant(sql):
        path = tmp_path / "variant.db"
        path.write_bytes(good)
        with closing(sqlite3.connect(path)) as conn:
            conn.execute(sql)
            conn.commit()
        return path.read_bytes()

    bad_files = [
        b"",
        b"isto nao e um banco",
        good[: len(good) // 2],
        variant("DROP TABLE transactions"),
        variant("ALTER TABLE assets DROP COLUMN sector"),
        variant("CREATE TRIGGER t AFTER INSERT ON assets BEGIN DELETE FROM transactions; END"),
        variant("PRAGMA user_version = 999"),
    ]
    for content in bad_files:
        assert client.post("/api/backup/restore", content=content).status_code == 400
    assert _tickers(client) == {"MEUA3"}
    assert client.post("/api/backup/restore/..%5Ccarteira.db").status_code == 404


def test_restore_rejects_oversized_upload(env, monkeypatch):
    client, _ = env
    monkeypatch.setattr(backup_service, "MAX_RESTORE_BYTES", 10)
    assert client.post("/api/backup/restore", content=b"x" * 11).status_code == 413


def test_prune_keeps_manual_backups(env, monkeypatch):
    client, db_path = env
    monkeypatch.setattr(backup_service, "KEEP_AUTOMATIC", 2)
    assert client.post("/api/backup").status_code == 201
    with closing(sqlite3.connect(db_path)) as conn:
        for _ in range(4):
            backup_service.create_backup(conn, "antes-exemplo")
    reasons = [reason for _, _, reason in backup_service.list_backups()]
    assert reasons == ["antes-exemplo", "antes-exemplo", "manual"]


def test_backup_gives_up_when_database_stays_locked(env, monkeypatch):
    client, db_path = env
    monkeypatch.setattr(backup_service, "LOCK_TIMEOUT_SECONDS", 0.3)
    with closing(sqlite3.connect(db_path, isolation_level=None)) as blocker:
        blocker.execute("BEGIN EXCLUSIVE")
        assert client.post("/api/backup").status_code == 503


def test_schema_migration_upgrades_unversioned_database(tmp_path):
    """Databases from the first release have user_version 0 and must keep their rows."""
    path = tmp_path / "old.db"
    prepare_database(path)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("INSERT INTO allocation_targets VALUES ('fiis', 'FIIs', 20, '#000')")
        conn.execute("DROP TABLE alert_rules")
        conn.execute("PRAGMA user_version = 0")
        conn.commit()

    calls = []
    add_column = Migration(2, "teste", lambda c: c.execute("ALTER TABLE allocation_targets ADD COLUMN extra TEXT"))
    migrations = (*MIGRATIONS[:1], add_column)
    for _ in range(2):  # the second run must be a no-op
        assert prepare_database(path, before_upgrade=lambda _c: calls.append(1), migrations=migrations) == 2
    assert calls == [1]
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("SELECT asset_class, extra FROM allocation_targets").fetchall() == [("fiis", None)]
        assert conn.execute("SELECT count(*) FROM alert_rules").fetchone() == (0,)


def test_failed_migration_rolls_back(tmp_path):
    path = tmp_path / "old.db"
    prepare_database(path)
    base = MIGRATIONS[-1].version

    def broken(conn):
        conn.execute("ALTER TABLE assets ADD COLUMN extra TEXT")
        raise ValueError("falha")

    with pytest.raises(ValueError):
        prepare_database(path, migrations=(*MIGRATIONS, Migration(base + 1, "quebrada", broken)))
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == base
        assert "extra" not in {row[1] for row in conn.execute("PRAGMA table_info(assets)")}


def test_newer_database_is_refused(tmp_path):
    path = tmp_path / "new.db"
    prepare_database(path)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("PRAGMA user_version = 999")
    with pytest.raises(SchemaTooNewError):
        prepare_database(path)


def test_migration_versions_are_sequential():
    assert [m.version for m in MIGRATIONS] == list(range(1, len(MIGRATIONS) + 1))
