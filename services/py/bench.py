"""Small correctness + performance benchmark: 10k-row feed and 1k-product recommendation."""
import random
import time

from app.pricing import process_feed
from app.recs import Event, Product, recommend

random.seed(42)
cats = ["home", "fashion", "electronics", "beauty", "sports"]
rows = ["sku,title,category,price,stock"] + [f"SKU-{i % 9000},Item {i},{random.choice(cats)},{random.randint(1, 500)}.{random.randint(0, 99):02d},{random.randint(0, 50)}" for i in range(10_000)]
t = time.perf_counter(); r = process_feed("\n".join(rows)); ft = time.perf_counter() - t
products = [Product(str(i), f"p{i}", f"P{i}", random.choice(cats), f"B{i % 20}", round(random.uniform(3, 5), 1), random.randint(0, 200), 1000) for i in range(1000)]
events = [Event(str(random.randint(0, 999)), random.choice(["view", "cart", "purchase"]), random.uniform(0, 30)) for _ in range(200)]
t = time.perf_counter(); rec = recommend(products, events, 10); rt = time.perf_counter() - t
print(f"feed: 10000 rows -> accepted={r['accepted']} duplicates={r['duplicates']} rejected={r['rejected']} in {ft*1000:.0f} ms")
print(f"recs: 1000 products, 200 events -> {len(rec['items'])} items ({rec['strategy']}) in {rt*1000:.1f} ms")
assert r["accepted"] == 9000 and r["duplicates"] == 1000
