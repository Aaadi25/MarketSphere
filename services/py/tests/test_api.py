from fastapi.testclient import TestClient

from app.main import app, get_repo
from app.recs import Event
from tests.test_engine import P


class FakeRepo:
    def products(self):
        return P

    def events(self, uid):
        return [Event("1", "view", 0)] if uid.endswith("1") else []

    def ping(self):
        pass


app.dependency_overrides[get_repo] = lambda: FakeRepo()
H = {"x-service-token": "test-token"}


def test_health_and_auth():
    with TestClient(app) as c:
        assert c.get("/health").json()["status"] == "ok"
        r = c.post("/v1/recommendations", json={})
        assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"


def test_recs_endpoint_history_and_fallback():
    with TestClient(app) as c:
        a = c.post("/v1/recommendations", json={"userId": "00000000-0000-0000-0000-000000000001", "limit": 3}, headers=H).json()
        b = c.post("/v1/recommendations", json={"userId": "00000000-0000-0000-0000-000000000002"}, headers=H).json()
        assert a["strategy"] == "history_affinity" and b["strategy"] == "fallback_popular"
        assert c.post("/v1/recommendations", json={"userId": "not-a-uuid"}, headers=H).status_code == 422
        assert c.post("/v1/recommendations", json={"limit": 999}, headers=H).status_code == 422


def test_pricing_feed_classify_endpoints():
    with TestClient(app) as c:
        q = c.post("/v1/pricing/quote", json={"lines": [{"sku": "A", "category": "Home", "unit_price_cents": 1000, "qty": 1}], "promotions": [{"code": "P", "kind": "percent", "value": 10}]}, headers=H)
        assert q.json()["total_cents"] == 900
        assert c.post("/v1/pricing/commission", json={"grossCents": 1000, "bps": 9999}, headers=H).status_code == 422
        f = c.post("/v1/feeds/process", content="sku,title,category,price,stock\nAA-1,Mug,home,5,1\n", headers=H)
        assert f.json()["accepted"] == 1
        assert c.post("/v1/feeds/process", content="nope", headers=H).status_code == 422
        k = c.post("/v1/classify", json={"title": "Yoga leggings for running"}, headers=H).json()
        assert k["category"] == "Sports" and "confidence" in k
        assert "classify_tokens_total" in c.get("/metrics").text
