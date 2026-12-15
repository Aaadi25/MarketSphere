"""MarketSphere Python service: recommendations (A06), pricing/feed engine (A05), listing classifier (A06-AI).
Separately deployable. Called by the Express API with a service token; never exposed to browsers directly."""
import asyncio
import hmac
import json
import logging
import os
import time
import uuid
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

from . import pricing
from .classify import classify
from .recs import Event, Product, Repo, recommend

log = logging.getLogger("py")
logging.basicConfig(level=logging.INFO, format="%(message)s")
SERVICE_TOKEN = os.environ.get("SERVICE_TOKEN", "dev-service-token")
TIMEOUT_S = float(os.environ.get("RECS_TIMEOUT_S", "2"))
SEM = asyncio.Semaphore(int(os.environ.get("MAX_CONCURRENCY", "8")))  # bounded concurrency
METRICS: dict[str, float] = defaultdict(float)


class PgRepo:
    def __init__(self, dsn: str):
        import psycopg
        self.dsn = dsn.replace("?sslmode=require", "")
        self.ssl = "require" if "sslmode=require" in dsn else "prefer"
        self.psycopg = psycopg

    def _q(self, sql, args=()):
        with self.psycopg.connect(self.dsn, sslmode=self.ssl, connect_timeout=3) as c:
            return c.execute(sql, args).fetchall()

    def products(self):
        return [Product(*r) for r in self._q("""SELECT p.id::text, p.slug, p.title, p.category, p.brand, p.rating_avg::float, p.rating_count,
            (SELECT min(price_cents) FROM skus WHERE product_id = p.id AND active), p.hue FROM products p JOIN sellers s ON s.id = p.seller_id
            WHERE p.deleted_at IS NULL AND p.status = 'active' AND s.status = 'approved'""")]

    def events(self, user_id):
        return [Event(*r) for r in self._q("""SELECT product_id::text, kind, (extract(epoch FROM now() - created_at) / 86400.0)::float8 FROM browse_events
            WHERE user_id = %s ORDER BY created_at DESC LIMIT 200""", (user_id,))]

    def ping(self):
        self._q("SELECT 1")


def get_repo() -> Repo:
    return app.state.repo


@asynccontextmanager
async def lifespan(a: FastAPI):
    dsn = os.environ.get("DATABASE_URL")
    a.state.repo = PgRepo(dsn) if dsn else None
    yield


app = FastAPI(title="MarketSphere Python service", version="1.0.0", lifespan=lifespan)

# --- simple token-bucket rate limit per caller ---
BUCKETS: dict[str, list[float]] = {}
RATE, BURST = float(os.environ.get("RATE_PER_S", "20")), 40.0


@app.middleware("http")
async def observe(request: Request, call_next):
    rid = request.headers.get("x-request-id", str(uuid.uuid4()))[:64]
    key = request.headers.get("x-service-token", request.client.host if request.client else "anon")[:16]
    tokens, last = BUCKETS.get(key, [BURST, time.monotonic()])
    now = time.monotonic()
    tokens = min(BURST, tokens + (now - last) * RATE)
    if tokens < 1 and request.url.path.startswith("/v1"):
        METRICS["rate_limited_total"] += 1
        return JSONResponse({"error": {"code": "RATE_LIMITED", "message": "Too many requests", "requestId": rid}}, status_code=429)
    BUCKETS[key] = [tokens - 1, now]
    t0 = time.perf_counter()
    try:
        resp = await call_next(request)
    except Exception as e:  # never leak stack traces
        log.error(json.dumps({"level": "error", "requestId": rid, "msg": type(e).__name__}))
        resp = JSONResponse({"error": {"code": "INTERNAL", "message": "Something went wrong", "requestId": rid}}, status_code=500)
    ms = (time.perf_counter() - t0) * 1000
    METRICS[f'http_requests_total{{path="{request.url.path}",status="{resp.status_code}"}}'] += 1
    METRICS["http_latency_ms_sum"] += ms
    resp.headers["x-request-id"] = rid
    log.info(json.dumps({"level": "info", "requestId": rid, "path": request.url.path, "status": resp.status_code, "ms": round(ms, 1)}))
    return resp


def auth(x_service_token: Annotated[str | None, Header()] = None):
    if not x_service_token or not hmac.compare_digest(x_service_token, SERVICE_TOKEN):
        raise HTTPException(401, detail={"code": "UNAUTHENTICATED", "message": "Service token required"})


@app.exception_handler(HTTPException)
async def http_err(_r, e: HTTPException):
    d = e.detail if isinstance(e.detail, dict) else {"code": "ERROR", "message": str(e.detail)}
    return JSONResponse({"error": d}, status_code=e.status_code)


@app.get("/health")
def health():
    return {"status": "ok", "service": "py"}


@app.get("/ready")
def ready():
    repo = app.state.repo
    if repo is None:
        return {"status": "ready", "db": "not_configured"}
    try:
        repo.ping()
        return {"status": "ready", "db": "ok"}
    except Exception:
        return JSONResponse({"status": "not_ready", "db": "down"}, status_code=503)


@app.get("/metrics", response_class=PlainTextResponse)
def metrics():
    return "\n".join(f"{k} {v}" for k, v in sorted(METRICS.items())) + "\n"


class RecsIn(BaseModel):
    userId: uuid.UUID | None = None
    limit: int = Field(6, ge=1, le=24)


@app.post("/v1/recommendations", dependencies=[Depends(auth)])
async def recommendations(body: RecsIn, repo: Repo = Depends(get_repo)):
    if repo is None:
        raise HTTPException(503, detail={"code": "NO_DATA_SOURCE", "message": "Database not configured"})
    async with SEM:
        try:
            def work():
                products = repo.products()
                events = repo.events(str(body.userId)) if body.userId else []
                return recommend(products, events, body.limit)
            out = await asyncio.wait_for(asyncio.to_thread(work), TIMEOUT_S)
        except asyncio.TimeoutError:
            METRICS["recs_timeout_total"] += 1
            raise HTTPException(504, detail={"code": "TIMEOUT", "message": "Recommendation timed out"})
    METRICS[f'recs_strategy_total{{strategy="{out["strategy"]}"}}'] += 1
    return out


class QuoteIn(BaseModel):
    lines: list[pricing.Line] = Field(min_length=1, max_length=200)
    promotions: list[pricing.Promotion] = Field(default_factory=list, max_length=20)


@app.post("/v1/pricing/quote", dependencies=[Depends(auth)])
def quote(body: QuoteIn):
    return pricing.apply_promotions(body.lines, body.promotions)


class CommissionIn(BaseModel):
    grossCents: int = Field(ge=0)
    bps: int = Field(ge=0, le=5000)
    refundsCents: int = Field(0, ge=0)


@app.post("/v1/pricing/commission", dependencies=[Depends(auth)])
def commission(body: CommissionIn):
    return pricing.commission(body.grossCents, body.bps, body.refundsCents)


@app.post("/v1/feeds/process", dependencies=[Depends(auth)])
async def feed(request: Request):
    raw = await request.body()
    if len(raw) > 2_000_000:
        raise HTTPException(413, detail={"code": "TOO_LARGE", "message": "Feed must be <= 2 MB"})
    try:
        return pricing.process_feed(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        raise HTTPException(422, detail={"code": "INVALID_FEED", "message": str(e)[:200]})


class ClassifyIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str = Field("", max_length=5000)


@app.post("/v1/classify", dependencies=[Depends(auth)])
async def classify_listing(body: ClassifyIn):
    async with SEM:
        out = classify(body.title, body.description)
    METRICS["classify_tokens_total"] += out["usage"]["tokens"]
    METRICS[f'classify_mode_total{{mode="{out["mode"]}"}}'] += 1
    return out
