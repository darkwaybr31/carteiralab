from contextlib import asynccontextmanager
import threading

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import DB_PATH, SessionLocal
from app.migrations import prepare_database
from app.routers import assets, backup, brokers, cvm, fixed_income, goals, governance, market, news, openbb, portfolio, study, taxes, transactions
from app.security import LocalRequestGuard
from app.services.backup import create_backup
from app.services.br_official_data import restore_tesouro_curve
from app.services.http import shared_client
from app.services.market_catalog import start_sync
from app.services.seed import seed_sample_portfolio


@asynccontextmanager
async def lifespan(_app: FastAPI):
    prepare_database(DB_PATH, before_upgrade=lambda conn: create_backup(conn, "antes-migracao"))
    db = SessionLocal()
    try:
        seed_sample_portfolio(db, force=False)
        restore_tesouro_curve(db)
    finally:
        db.close()
    # Loading the certificates takes a while: do it before the first quote is asked for
    threading.Thread(target=shared_client, daemon=True).start()
    start_sync(only_if_old=True)
    yield


app = FastAPI(
    title="CarteiraLab API",
    description="API de estudo, gestão multiativo e rebalanceamento de carteira.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Added last so it runs first, before CORS and routing.
app.add_middleware(LocalRequestGuard)

app.include_router(assets.router)
app.include_router(transactions.router)
app.include_router(brokers.router)
app.include_router(portfolio.router)
app.include_router(fixed_income.router)
app.include_router(taxes.router)
app.include_router(study.router)
app.include_router(cvm.router)
app.include_router(news.router)
app.include_router(openbb.router)
app.include_router(governance.router)
app.include_router(goals.router)
app.include_router(market.router)
app.include_router(backup.router)


@app.get("/api/health", tags=["Health"])
def health_check():
    return {"status": "ok", "phase": 4}
