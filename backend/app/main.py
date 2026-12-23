from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, SessionLocal, engine
from app.routers import assets, governance, news, openbb, portfolio, study, transactions
from app.services.seed import seed_sample_portfolio


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_sample_portfolio(db, force=False)
    finally:
        db.close()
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

app.include_router(assets.router)
app.include_router(transactions.router)
app.include_router(portfolio.router)
app.include_router(study.router)
app.include_router(news.router)
app.include_router(openbb.router)
app.include_router(governance.router)


@app.get("/api/health", tags=["Health"])
def health_check():
    return {"status": "ok", "phase": 4}
