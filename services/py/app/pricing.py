"""Pricing & feed engine: promotion rules, commission, price imports, catalog normalization, bulk feeds.
All money is integer cents; rounding is ROUND_HALF_EVEN via Decimal, so results are deterministic."""
import csv
import io
import re
from decimal import Decimal, ROUND_HALF_EVEN
from typing import Literal

from pydantic import BaseModel, Field, field_validator


def bps_of(amount_cents: int, bps: int) -> int:
    return int((Decimal(amount_cents) * Decimal(bps) / Decimal(10000)).quantize(Decimal(1), rounding=ROUND_HALF_EVEN))


class Line(BaseModel):
    sku: str
    category: str
    unit_price_cents: int = Field(gt=0)
    qty: int = Field(gt=0, le=1000)


class Promotion(BaseModel):
    code: str
    kind: Literal["percent", "fixed", "bogo"]
    value: int = Field(ge=0)
    category: str | None = None
    min_qty: int = 1
    priority: int = 0
    stackable: bool = False

    @field_validator("value")
    @classmethod
    def cap(cls, v, info):
        if info.data.get("kind") == "percent" and v > 90:
            raise ValueError("percent promotions are capped at 90")
        return v


def apply_promotions(lines: list[Line], promos: list[Promotion]) -> dict:
    """Best non-stackable promo + all stackable ones, applied in priority order; never below zero."""
    subtotal = sum(l.unit_price_cents * l.qty for l in lines)

    def discount(p: Promotion) -> int:
        eligible = [l for l in lines if p.category in (None, l.category)]
        qty = sum(l.qty for l in eligible)
        base = sum(l.unit_price_cents * l.qty for l in eligible)
        if qty < p.min_qty or base == 0:
            return 0
        if p.kind == "percent":
            return bps_of(base, p.value * 100)
        if p.kind == "fixed":
            return min(p.value, base)
        units = sorted(u for l in eligible for u in [l.unit_price_cents] * l.qty)  # bogo: cheapest of each pair free
        return sum(units[: qty // 2])

    exclusive = sorted((p for p in promos if not p.stackable), key=lambda p: (-discount(p), -p.priority, p.code))
    chosen = exclusive[:1] + sorted((p for p in promos if p.stackable), key=lambda p: (-p.priority, p.code))
    applied, remaining = [], subtotal
    for p in chosen:
        d = min(discount(p), remaining)
        if d > 0:
            applied.append({"code": p.code, "discount_cents": d})
            remaining -= d
    return {"subtotal_cents": subtotal, "discount_cents": subtotal - remaining, "total_cents": remaining, "applied": applied}


def commission(gross_cents: int, bps: int, refunds_cents: int = 0) -> dict:
    if gross_cents < 0 or refunds_cents < 0 or not 0 <= bps <= 5000:
        raise ValueError("invalid commission input")
    c = bps_of(gross_cents, bps)
    return {"gross_cents": gross_cents, "commission_cents": c, "refunds_cents": refunds_cents, "net_cents": gross_cents - c - refunds_cents}


CATEGORY_MAP = {"electronic": "Electronics", "electronics": "Electronics", "tech": "Electronics", "fashion": "Fashion", "apparel": "Fashion",
                "clothing": "Fashion", "home": "Home", "kitchen": "Home", "beauty": "Beauty", "cosmetics": "Beauty", "sport": "Sports", "sports": "Sports"}
_PRICE = re.compile(r"^\s*\$?\s*([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]{1,2}))?\s*$")


def parse_price(s: str) -> int:
    m = _PRICE.match(s or "")
    if not m:
        raise ValueError(f"unparseable price {s!r}")
    return int(m.group(1).replace(",", "")) * 100 + int((m.group(2) or "0").ljust(2, "0"))


class FeedRow(BaseModel):
    sku: str
    title: str
    category: str
    price_cents: int = Field(gt=0, le=10_000_000)
    stock: int = Field(ge=0, le=1_000_000)


def normalize_row(raw: dict) -> FeedRow:
    sku = re.sub(r"[^A-Z0-9-]", "", (raw.get("sku") or "").upper())
    if not 3 <= len(sku) <= 40:
        raise ValueError("sku must be 3-40 chars [A-Z0-9-]")
    title = re.sub(r"\s+", " ", (raw.get("title") or "")).strip()
    if len(title) < 2:
        raise ValueError("title required")
    cat_key = (raw.get("category") or "").strip().lower()
    if cat_key not in CATEGORY_MAP:
        raise ValueError(f"unknown category {raw.get('category')!r}")
    stock_s = (raw.get("stock") or "0").strip()
    if not stock_s.isdigit():
        raise ValueError("stock must be a non-negative integer")
    return FeedRow(sku=sku, title=title[:200], category=CATEGORY_MAP[cat_key], price_cents=parse_price(raw.get("price", "")), stock=int(stock_s))


def process_feed(csv_text: str, max_rows: int = 50_000) -> dict:
    """Bulk feed: validate + normalize every row, dedupe by SKU (last wins), report rejects with row numbers."""
    reader = csv.DictReader(io.StringIO(csv_text))
    required = {"sku", "title", "category", "price", "stock"}
    if not reader.fieldnames or not required.issubset({f.strip().lower() for f in reader.fieldnames}):
        raise ValueError(f"header must contain {sorted(required)}")
    accepted: dict[str, FeedRow] = {}
    rejected, dupes = [], 0
    for i, raw in enumerate(reader, start=2):
        if i - 1 > max_rows:
            raise ValueError(f"feed exceeds {max_rows} rows")
        raw = {(k or "").strip().lower(): (v or "") for k, v in raw.items()}
        try:
            row = normalize_row(raw)
            if row.sku in accepted:
                dupes += 1
            accepted[row.sku] = row
        except ValueError as e:
            rejected.append({"row": i, "error": str(e).splitlines()[0][:200]})
    rows = sorted(accepted.values(), key=lambda r: r.sku)
    return {"accepted": len(rows), "rejected": len(rejected), "duplicates": dupes, "rows": [r.model_dump() for r in rows], "errors": rejected}
