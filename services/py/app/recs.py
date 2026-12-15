"""Recommendation engine over synthetic browse/purchase events.
Strategy 1 (history): category + brand affinity weighted by event kind and recency, blended with rating.
Strategy 2 (fallback, no history): top-rated products, one per category first (diversity). Always explains why."""
from collections import Counter
from dataclasses import dataclass
from typing import Protocol

KIND_WEIGHT = {"view": 1.0, "cart": 2.0, "purchase": 3.0}


@dataclass(frozen=True)
class Product:
    id: str
    slug: str
    title: str
    category: str
    brand: str
    rating: float
    rating_count: int
    price_cents: int
    hue: int = 260


@dataclass(frozen=True)
class Event:
    product_id: str
    kind: str
    age_days: float


class Repo(Protocol):
    def products(self) -> list[Product]: ...
    def events(self, user_id: str) -> list[Event]: ...


def popularity(p: Product) -> float:
    # Bayesian-ish: rating shrunk toward 3.5 by review count
    return (p.rating * p.rating_count + 3.5 * 10) / (p.rating_count + 10)


def recommend(products: list[Product], events: list[Event], limit: int = 6) -> dict:
    by_id = {p.id: p for p in products}
    hist = [e for e in events if e.product_id in by_id]
    if not hist:
        ranked = sorted(products, key=lambda p: (-popularity(p), p.slug))
        seen, first, rest = set(), [], []
        for p in ranked:
            (rest if p.category in seen else first).append(p)
            seen.add(p.category)
        picks = (first + rest)[:limit]
        return {
            "strategy": "fallback_popular",
            "explanation": "No browsing history yet, so these are the highest-rated products across categories.",
            "items": [{"productId": p.id, "slug": p.slug, "title": p.title, "score": round(popularity(p), 3),
                       "reason": f"Top rated in {p.category} ({p.rating:.1f}★ from {p.rating_count} reviews)"} for p in picks],
        }
    cat, brand = Counter(), Counter()
    for e in hist:
        w = KIND_WEIGHT.get(e.kind, 1.0) / (1.0 + e.age_days / 7.0)
        p = by_id[e.product_id]
        cat[p.category] += w
        brand[p.brand] += w
    interacted = {e.product_id for e in hist}
    purchased = {e.product_id for e in hist if e.kind == "purchase"}
    total = sum(cat.values()) or 1.0
    scored = []
    for p in products:
        if p.id in purchased:
            continue
        s = 0.6 * cat[p.category] / total + 0.2 * brand[p.brand] / total + 0.2 * popularity(p) / 5.0
        if p.id in interacted:
            s *= 0.5  # prefer discovery over items already viewed
        if s > 0:
            top = "category" if cat[p.category] >= brand[p.brand] else "brand"
            reason = f"Because you viewed {p.category} items" if top == "category" and cat[p.category] else f"More from {p.brand}" if brand[p.brand] else f"Popular ({p.rating:.1f}★)"
            scored.append((s, p, reason))
    scored.sort(key=lambda t: (-t[0], t[1].slug))
    return {
        "strategy": "history_affinity",
        "explanation": f"Based on {len(hist)} recent interactions, weighted by recency and action (purchase > cart > view).",
        "items": [{"productId": p.id, "slug": p.slug, "title": p.title, "score": round(s, 4), "reason": r} for s, p, r in scored[:limit]],
    }
