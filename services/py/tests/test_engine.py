import json
from pathlib import Path

import pytest

from app import pricing
from app.classify import classify
from app.embedding import cosine, embed, fnv1a
from app.pipeline import Throttled, chunk, normalize, run
from app.recs import Event, Product, recommend

P = [Product("1", "aurora", "Aurora Headphones", "Electronics", "Nova", 4.5, 40, 7999), Product("2", "pulse", "Pulse Watch", "Electronics", "Nova", 4.8, 10, 12999),
     Product("3", "tee", "Cloud Tee", "Fashion", "Loom", 4.9, 50, 1599), Product("4", "mug", "Terra Mug", "Home", "Hearth", 4.0, 5, 2499),
     Product("5", "lamp", "Lumen Lamp", "Electronics", "Nova", 3.9, 3, 2999)]


# ---------- recommendations ----------
def test_fallback_when_no_history_is_explained_and_diverse():
    r = recommend(P, [], 3)
    assert r["strategy"] == "fallback_popular"
    assert "No browsing history" in r["explanation"]
    assert len({next(p.category for p in P if p.id == i["productId"]) for i in r["items"]}) == 3
    assert all(i["reason"].startswith("Top rated in") for i in r["items"])


def test_history_prefers_category_and_excludes_purchased():
    r = recommend(P, [Event("1", "purchase", 1), Event("2", "view", 0)], 3)
    assert r["strategy"] == "history_affinity"
    ids = [i["productId"] for i in r["items"]]
    assert "1" not in ids  # purchased excluded
    assert ids[0] == "5"  # unseen electronics first
    assert "Electronics" in r["items"][0]["reason"]


def test_history_with_unknown_products_falls_back():
    assert recommend(P, [Event("deleted", "view", 0)], 2)["strategy"] == "fallback_popular"


def test_deterministic():
    assert recommend(P, [Event("3", "view", 2)]) == recommend(P, [Event("3", "view", 2)])


# ---------- pricing ----------
L = [pricing.Line(sku="A", category="Fashion", unit_price_cents=1000, qty=2), pricing.Line(sku="B", category="Home", unit_price_cents=3000, qty=1)]


def test_best_exclusive_promo_plus_stackable():
    r = pricing.apply_promotions(L, [pricing.Promotion(code="P10", kind="percent", value=10), pricing.Promotion(code="F5", kind="fixed", value=500),
                                     pricing.Promotion(code="SHIP", kind="fixed", value=100, stackable=True)])
    assert r["subtotal_cents"] == 5000 and [a["code"] for a in r["applied"]] == ["F5", "SHIP"]  # tie 500 vs 500 -> priority, then code and r["total_cents"] == 4400


def test_bogo_category_and_min_qty():
    r = pricing.apply_promotions(L, [pricing.Promotion(code="BOGO", kind="bogo", value=0, category="Fashion", min_qty=2)])
    assert r["discount_cents"] == 1000
    assert pricing.apply_promotions(L, [pricing.Promotion(code="X", kind="fixed", value=100, min_qty=9)])["discount_cents"] == 0


def test_never_negative_and_percent_cap():
    assert pricing.apply_promotions(L, [pricing.Promotion(code="BIG", kind="fixed", value=99999)])["total_cents"] == 0
    with pytest.raises(ValueError):
        pricing.Promotion(code="BAD", kind="percent", value=95)


def test_commission_half_even_rounding():
    assert pricing.commission(12345, 1000) == {"gross_cents": 12345, "commission_cents": 1234, "refunds_cents": 0, "net_cents": 11111}
    assert pricing.commission(25, 2000)["commission_cents"] == 5
    assert pricing.bps_of(5, 1000) == 0  # 0.5 -> 0 (half-even)
    with pytest.raises(ValueError):
        pricing.commission(-1, 100)


def test_feed_normalizes_dedupes_and_reports_rejects():
    csv_text = "SKU,Title,Category,Price,Stock\nab-1,  Blue   Mug ,kitchen,\"$1,299.50\",4\nAB-1,Blue Mug v2,Kitchen,12.5,3\nx,Bad,home,1,1\nZZ-9,Shirt,apparel,abc,1\nQQ-1,Thing,unknowncat,1,1\nKK-1,Neg,home,2,-1\n"
    r = pricing.process_feed(csv_text)
    assert r["accepted"] == 1 and r["duplicates"] == 1 and r["rejected"] == 4
    assert r["rows"][0] == {"sku": "AB-1", "title": "Blue Mug v2", "category": "Home", "price_cents": 1250, "stock": 3}
    assert {e["row"] for e in r["errors"]} == {4, 5, 6, 7}


def test_feed_bad_header():
    with pytest.raises(ValueError):
        pricing.process_feed("a,b\n1,2\n")


def test_parse_price():
    assert pricing.parse_price("$1,299.5") == 129950 and pricing.parse_price("7") == 700
    with pytest.raises(ValueError):
        pricing.parse_price("1.2.3")


# ---------- embeddings / classifier ----------
def test_embedding_parity_fixture():
    # Same fixture is asserted in apps/api/test/ai.test.ts -> TS and Python embedders are identical
    assert fnv1a("headphones") == 495446566
    v = embed("Wireless headphones")
    assert len(v) == 256 and abs(cosine(v, v) - 1) < 1e-5
    assert cosine(embed("wireless headphones battery"), embed("headphones wireless")) > cosine(embed("wireless headphones"), embed("ceramic mug"))


def test_classifier_confident_and_fallback():
    r = classify("Noise cancelling wireless headphones", "bluetooth, 30h battery")
    assert r["category"] == "Electronics" and r["mode"] == "model" and r["evidence"] and r["generated"] is True
    f = classify("Linen shirt", fail=True)
    assert f["mode"] == "fallback_rules" and f["category"] == "Fashion" and f["needsReview"]
    assert classify("zzzz qqqq")["needsReview"] is True


# ---------- AI pipeline ----------
def test_pipeline_validates_dedupes_and_resumes(tmp_path: Path):
    data = Path(__file__).parent.parent / "data" / "v1"
    out: list = []
    r1 = run(data, tmp_path / "cp.json", lambda d, h, v: out.append((d.source_id, len(v))))
    s = r1["stats"]
    assert s["invalid"] == 3 and s["empty"] == 1 and s["duplicates"] == 1 and s["indexed"] == 9 and s["failed"] == 0
    r2 = run(data, tmp_path / "cp.json", lambda d, h, v: out.append(d.source_id))
    assert r2["stats"]["indexed"] == 0 and r2["stats"]["skipped_unchanged"] == 9  # resumable / idempotent


def test_pipeline_throttling_retry_and_partial_failure(tmp_path: Path):
    data = Path(__file__).parent.parent / "data" / "v1"
    calls = {"n": 0}

    def flaky(text):
        calls["n"] += 1
        if calls["n"] % 3 == 1:
            raise Throttled()
        return embed(text)

    r = run(data, tmp_path / "cp.json", lambda d, h, v: None, embedder=flaky)
    assert r["stats"]["indexed"] == 9  # retried through throttling

    def always(text):
        raise Throttled()

    r2 = run(data, tmp_path / "cp2.json", lambda d, h, v: None, embedder=always, max_retries=2)
    assert r2["stats"]["failed"] == 9 and not json.loads((tmp_path / "cp2.json").read_text() if (tmp_path / "cp2.json").exists() else "{}")


def test_normalize_and_chunk():
    assert normalize("<b>Hi</b>\n\n there") == "Hi there"
    parts = chunk("Sentence one. " * 80, size=200, overlap=20)
    assert len(parts) > 3 and all(len(p) <= 240 for p in parts)
