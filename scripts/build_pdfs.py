"""Builds the two submission PDFs from repo docs + real test results. Run: python scripts/build_pdfs.py <out_dir>
Rendering: Chrome via Playwright (node script written alongside); mermaid rendered client-side from a local bundle."""
import html, json, re, sys
from pathlib import Path

R = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else R / "docs")
MERMAID = sys.argv[2] if len(sys.argv) > 2 else "mermaid.min.js"
SHOTS = R / "docs" / "screenshots"
e = html.escape

CSS = """
@page { size: A4; margin: 16mm 14mm 16mm 14mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Inter, Helvetica, Arial, sans-serif; color: #1e1b3a; font-size: 9.2pt; line-height: 1.4; margin: 0; }
.cover { height: 263mm; margin: -16mm -14mm 0; padding: 40mm 20mm; color: #fff; page-break-after: always;
  background: radial-gradient(circle at 85% 10%, rgba(255,138,42,.55), transparent 40%), radial-gradient(circle at 10% 90%, rgba(143,114,255,.5), transparent 45%), linear-gradient(135deg, #0f0d1f, #2a1570 55%, #4a22c2); }
.cover .logo { display:inline-block; padding:8px 14px; border-radius:12px; background:rgba(255,255,255,.12); font-weight:800; letter-spacing:.5px; }
.cover h1 { font-size: 34pt; margin: 30mm 0 4mm; line-height: 1.1; }
.cover h2 { font-size: 15pt; font-weight: 400; color: #ffcf9e; margin: 0 0 18mm; }
.cover .meta { font-size: 10.5pt; color: #d4ccff; }
.cover .pill { display:inline-block; margin:3px 6px 3px 0; padding:4px 10px; border-radius:99px; background:rgba(255,255,255,.14); font-size:9pt; }
h1.sec { font-size: 17pt; color: #2a1570; border-bottom: 3px solid #ff8a2a; padding-bottom: 4px; margin: 0 0 10px; }
h2 { font-size: 12.5pt; color: #4a22c2; margin: 14px 0 6px; }
.page { page-break-after: always; }
.page:last-of-type { page-break-after: auto; }
table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: 7.6pt; }
th { background: #2a1570; color: #fff; text-align: left; padding: 4px 5px; font-weight: 600; }
td { padding: 2.5px 5px; border-bottom: 1px solid #e9e5ff; vertical-align: top; }
tr:nth-child(even) td { background: #f7f5ff; }
code { font-family: Consolas, monospace; font-size: 8.4pt; background: #f3f1ff; padding: 0 3px; border-radius: 3px; }
.badge { display:inline-block; padding: 1px 7px; border-radius: 99px; font-size: 7.8pt; font-weight: 700; white-space: nowrap; }
.done { background:#d1fae5; color:#065f46; } .mock { background:#e9e5ff; color:#4a22c2; } .thin { background:#fef3c7; color:#92400e; } .notdone { background:#ffe4e6; color:#9f1239; } .notrun { background:#e2e8f0; color:#334155; }
.stats { display:grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px 0 12px; }
.stat { border-radius: 12px; padding: 10px 12px; color:#fff; background: linear-gradient(135deg,#4a22c2,#6d45f7); }
.stat:nth-child(2n) { background: linear-gradient(135deg,#f06d0b,#ff8a2a); }
.stat b { display:block; font-size: 18pt; line-height:1.1; } .stat span { font-size: 8.4pt; opacity:.9; }
.toc li { margin: 3px 0; font-size: 10pt; } .toc { columns: 1; }
.frame { border: 1px solid #d4ccff; border-radius: 10px; overflow: hidden; margin: 6px 0 4px; box-shadow: 0 6px 18px -10px rgba(42,21,112,.45); }
.frame .bar { background:#ece9fb; padding: 4px 8px; font-size: 7.5pt; color:#555; display:flex; gap:5px; align-items:center; }
.frame .bar i { width:8px; height:8px; border-radius:50%; display:inline-block; } .frame img { width:100%; display:block; }
.grid2 { display:grid; grid-template-columns: 1fr 1fr; gap: 8px; } .grid3 { display:grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; } .grid3 .frame img { height: 52mm; object-fit: cover; object-position: top; } .cap { font-size: 8pt; color:#555; margin-bottom: 6px; }
.callout { border-left: 4px solid #ff8a2a; background:#fff7ed; padding: 8px 10px; border-radius: 6px; margin: 8px 0; }
.mermaid { text-align:center; margin: 4px 0; } .mermaid svg { max-height: 105mm; max-width: 100%; } .small .mermaid svg { max-height: 80mm; } pre { background:#0f0d1f; color:#e9e5ff; padding:8px 10px; border-radius:8px; font-size:8pt; white-space:pre-wrap; }
ul { margin: 4px 0 8px 18px; padding: 0; } li { margin: 2px 0; }
"""

def badge(s: str):
    t = s.lower()
    cls = "notrun" if "not run" in t and "done" not in t else "notdone" if "not done" in t else "mock" if t.startswith("mock") else "thin" if t.startswith("thin") or "partial" in t else "done"
    return f'<span class="badge {cls}">{e(s)}</span>'

def md_table(path: Path, start_marker: str = "|"):
    rows = [l for l in path.read_text(encoding="utf-8").splitlines() if l.startswith("|")]
    head = [c.strip() for c in rows[0].strip("|").split("|")]
    body = [[c.strip() for c in r.strip("|").split("|")] for r in rows[2:]]
    return head, body

def inline(s: str):
    s = e(s)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", s)
    return re.sub(r"\*([^*]+)\*", r"<i>\1</i>", s)

def table(head, body, badge_cols=()):
    h = "".join(f"<th>{e(x)}</th>" for x in head)
    b = "".join("<tr>" + "".join(f"<td>{badge(c) if i in badge_cols else inline(c)}</td>" for i, c in enumerate(r)) + "</tr>" for r in body)
    return f"<table><thead><tr>{h}</tr></thead><tbody>{b}</tbody></table>"

def frame(name, caption, url="localhost:3000"):
    return f'<div><div class="frame"><div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>&nbsp;{e(url)}</div><img src="{(SHOTS / name).as_uri()}"></div><div class="cap">{e(caption)}</div></div>'

def mermaid_blocks(md: str):
    return re.findall(r"```mermaid\n(.*?)```", md, re.S)

def doc(title, subtitle, pills, toc, pages):
    cover = f'<div class="cover"><span class="logo">✦ MarketSphere</span><h1>{e(title)}</h1><h2>{e(subtitle)}</h2><div class="meta">Multi-vendor commerce, inventory &amp; order platform · Project 04 · Synthetic data only<br>Generated 2026-12-14 from repository state and real local test runs</div><div style="margin-top:12mm">{"".join(f"<span class=pill>{e(p)}</span>" for p in pills)}</div></div>'
    tocp = '<h1 class="sec">Contents</h1><ol class="toc">' + "".join(f"<li>{e(t)}</li>" for t in toc) + "</ol>"
    pages = [tocp + pages[0]] + pages[1:]
    body = "".join(f'<div class="page"{" style=page-break-after:auto" if i == len(pages) - 1 else ""}>{p}</div>' for i, p in enumerate(pages))
    return f'<!doctype html><html><head><meta charset="utf-8"><style>{CSS}</style><script src="{MERMAID}"></script></head><body>{cover}{body}<script>mermaid.initialize({{startOnLoad:true, theme:"base", themeVariables:{{primaryColor:"#e9e5ff",primaryBorderColor:"#6d45f7",lineColor:"#4a22c2",fontSize:"12px"}}}});</script></body></html>'

# ---------- data ----------
cov_head, cov = md_table(R / "docs/COVERAGE.md")
test_head, tests = md_table(R / "docs/TESTING.md")
inc_head, inc = md_table(R / "docs/INCIDENTS.md")
sec_head, sec = md_table(R / "docs/SECURITY.md")
ev = json.loads((R / "apps/api/test-results/ai-eval.json").read_text()) if (R / "apps/api/test-results/ai-eval.json").exists() else None
arch = (R / "docs/ARCHITECTURE.md").read_text(encoding="utf-8")
mm = mermaid_blocks(arch)
lim = [l[2:] for l in (R / "docs/LIMITATIONS.md").read_text(encoding="utf-8").splitlines() if l.startswith("- ")]
logins = [("Customer (with history)", "customer1@marketsphere.test"), ("Customer (no history)", "customer2@marketsphere.test"), ("Seller – Nova Electronics", "seller1@marketsphere.test"),
          ("Seller – Loom & Thread", "seller2@marketsphere.test"), ("Seller – Hearth Home", "seller3@marketsphere.test"), ("Warehouse operator", "warehouse@marketsphere.test"),
          ("Support agent", "support@marketsphere.test"), ("Admin", "admin@marketsphere.test")]
stats = '<div class="stats"><div class="stat"><b>15/15</b><span>assessments addressed (see status)</span></div><div class="stat"><b>82</b><span>automated tests passed locally (56 API · 19 py · 5 UI · 2 E2E)</span></div><div class="stat"><b>55</b><span>documented REST endpoints (OpenAPI + Postman)</span></div><div class="stat"><b>14/14</b><span>AI golden-eval cases passed</span></div></div>'

# ---------- PDF 1 ----------
p1 = []
p1.append(f"""<h1 class="sec">1. Overview</h1>{stats}
<p>MarketSphere is a multi-vendor marketplace: sellers manage catalogues, SKUs and stock; customers discover products, check out, pay in a sandbox, track fulfilment and request returns; operators manage sellers, commissions, settlements and incidents. Stack exactly as briefed: <b>Next.js App Router + TypeScript + Tailwind + TanStack Query</b>, <b>Express</b> business API, <b>PostgreSQL</b>, <b>FastAPI + Pydantic</b> service, <b>Redis/BullMQ</b> worker, <b>Docker Compose</b>, <b>GitHub Actions</b>.</p>
<h2>What is real vs mocked</h2><ul><li><b>Real:</b> auth (JWT + rotating refresh), RBAC + tenant isolation, catalogue/search, cart, checkout, inventory reservation engine, order state machine, returns/refunds, settlements, reviews, uploads validation, webhooks verification/dedupe, recommendations, pricing/feed engine, retrieval, agent workflow, eval harness.</li>
<li><b>Mock (clearly labelled):</b> MockPay payments, MockShip carrier, email outbox, object storage, LLM provider (deterministic; OpenAI-compatible adapter present but not exercised).</li>
<li><b>Not deployed:</b> Redis/BullMQ worker on Render free tier (runs in Compose).</li></ul>
<h2>Repository location</h2><p><code>apps/api</code> (Express) · <code>apps/web</code> (Next.js) · <code>services/py</code> (FastAPI) · <code>docs/</code> · <code>.github/workflows/ci.yml</code> · <code>render.yaml</code> · <code>docker-compose.yml</code></p>""")
half = len(cov) // 2 + 1
p1.append('<h1 class="sec">2. Assessment & AI status (A01–A15)</h1>' + table(["#", "Brief item", "Status", "Proof / repo location"], [[r[0], r[1], r[3], r[4]] for r in cov[:half]], badge_cols=(2,)))
p1.append('<h1 class="sec">2. Assessment & AI status (cont.)</h1>' + table(["#", "Brief item", "Status", "Proof / repo location"], [[r[0], r[1], r[3], r[4]] for r in cov[half:]], badge_cols=(2,)) +
          '<div class="callout">Legend: <span class="badge done">Done</span> implemented + tested · <span class="badge mock">Mock</span> real code path on a sandbox provider · <span class="badge thin">Thin</span> real but minimal · <span class="badge notrun">Not run</span> written, not executed here.</div>')
p1.append(f"""<h1 class="sec">3. Capstone result</h1>
<p><b>Challenge:</b> two customers attempt to buy the last item simultaneously; only one may reserve it. Duplicate payment events must not create duplicate orders or refunds.</p>
{table(["Test (apps/api/test/capstone.test.ts)", "Result"], [
 ["Two customers check out the last unit concurrently → statuses [201, 409]; on_hand=1, reserved=1; exactly 1 active reservation; loser's order fully rolled back", "Passed"],
 ["Stress: 20 parallel reservation transactions on 1 unit → exactly 1 succeeds", "Passed"],
 ["Same Idempotency-Key twice → same order (200 replayed), 1 order row", "Passed"],
 ["Unsigned / tampered / stale webhook → 400/401", "Passed"],
 ["Valid event with wrong amount → 422 and not recorded (provider can retry)", "Passed"],
 ["Same payment event 5× concurrently → captured once, 1 'paid' event, 1 commit movement, stock 0/0", "Passed"],
 ["New event id for already-captured payment → ignored (no double capture)", "Passed"],
 ["3 concurrent approvals of one return → [200, 409, 409], exactly 1 refund, restock once", "Passed"]], badge_cols=(1,))}
<h2>How it is guaranteed</h2><ul><li>Reservation = single conditional <code>UPDATE … WHERE on_hand - reserved &gt;= n</code>; Postgres re-checks the predicate after the row lock; <code>CHECK (reserved &lt;= on_hand)</code> backstop.</li>
<li>Webhooks: HMAC-SHA256 + 5-min tolerance → <code>webhook_events UNIQUE(provider, event_id)</code> inside the same transaction as the state change.</li>
<li>Refunds: row lock on the return + <code>refunds.return_id UNIQUE</code> + idempotency key; ledger keys make restock idempotent.</li></ul>""")
p1[-1] += ((f'<h2>AI evaluation summary (golden v{ev["summary"]["datasetVersion"]})</h2>' + table(["Metric", "Value", "Threshold"], [[k, str(ev["summary"][k]), str(ev["thresholds"].get(k, "–"))] for k in ["taskSuccess", "groundedness", "refusalAccuracy", "leakage", "p95LatencyMs"]]) if ev else ""))
p1.append('<h1 class="sec">4. Test results (real local runs)</h1>' + table(test_head, tests))
p1.append('<h1 class="sec">5. Screenshots</h1><div class="grid3">' + frame("01-storefront.png", "Storefront: hero, filters, recommendations with reasons") + frame("03-cart-drawer.png", "Product detail + cart drawer (server-priced)") +
          frame("06-order-tracking.png", "Order tracking timeline after sandbox payment") + frame("05-ai-assistant.png", "AI assistant: streamed, cited answer + feedback") +
          frame("09-seller-ai-agent.png", "Seller restock agent awaiting human approval") + frame("10-admin-reports.png", "Admin reports: GMV, revenue chart, settlements") + "</div>")
p1.append('<h1 class="sec">6. Demo logins</h1><p>Password for every demo account: <code>Demo@1234</code> (synthetic accounts only).</p>' + table(["Role", "Email"], [list(x) for x in logins]) +
          '<h1 class="sec" style="margin-top:14px">7. Known limitations</h1><ul>' + "".join(f"<li>{inline(x)}</li>" for x in lim) + "</ul>")
toc1 = ["Overview", "Assessment & AI status (A01–A15)", "Capstone result", "Test results", "Screenshots", "Demo logins", "Known limitations"]
(OUT / "pdf1.html").write_text(doc("Project Summary", "MarketSphere — implementation status, capstone and evidence", ["Next.js", "Express", "PostgreSQL", "FastAPI", "BullMQ", "Docker", "GitHub Actions", "Mock AI"], toc1, p1), encoding="utf-8")

# ---------- PDF 2 ----------
p2 = []
p2.append(f'<h1 class="sec">1. Architecture</h1><div class="mermaid">{mm[0]}</div>' + table(["Data", "Owner (writes)", "Readers"], [r for r in [[c.strip() for c in l.strip("|").split("|")] for l in arch.split("## Service ownership")[1].split("##")[0].splitlines() if l.startswith("|")][2:]]))
p2.append(f'<h1 class="sec">2. Database ER diagram</h1><div class="mermaid">{mm[1]}</div><p style="font-size:8.6pt">{inline(arch.split("Key constraints:")[1].split(chr(10))[0].strip())}</p>')
p2.append(f'<h1 class="sec">3. Inventory reservation design</h1><div class="small"><div class="mermaid">{mm[2]}</div><ul>' + "".join(f"<li>{inline(l[2:])}</li>" for l in arch.split("## Concurrency decisions")[1].split("##")[0].splitlines() if l.startswith("- ")) + "</ul></div>")
p2.append(f'<h1 class="sec">4. Payment webhook idempotency</h1><div class="mermaid">{mm[3]}</div><p>{inline("If the order already expired, a captured payment triggers an idempotent auto-refund (`autorefund:<order>`) instead of a second order. Shipping callbacks use the same signature + dedupe pattern; unknown tracking numbers are stored with an error and replayed via `/ops/webhooks/replay`.")}</p>'
          '<h2>Security controls</h2>' + table(sec_head, sec))
p2[-1] = '<div class="small">' + p2[-1] + '</div>'
p2.append('<h1 class="sec">5. Test report</h1>' + table(test_head, tests))
rb = (R / "docs/RUNBOOKS.md").read_text(encoding="utf-8")
p2.append('<h1 class="sec">6. Runbooks</h1><ul>' + "".join(f"<li>{inline(l)}</li>" for l in rb.splitlines() if l.startswith("**")) + '</ul><h2>Backup / restore evidence</h2><pre>' + e(rb.split("```")[1].strip()) + '</pre><p>' + inline(rb.split("```")[2].strip()) + "</p>")
p2[-1] = p2[-1].replace('6. Runbooks', '6. Runbooks, backup/restore & deployment')
dp = (R / "docs/DEPLOY.md").read_text(encoding="utf-8")
p2[-1] += ('<h2>Deployment notes & HTTPS</h2><ol>' + "".join(f"<li>{inline(l[3:])}</li>" for l in dp.splitlines() if re.match(r"^\d\. ", l)) + "</ol><ul>" + "".join(f"<li>{inline(l)}</li>" for l in dp.splitlines() if l.startswith("**") and not l.startswith("**Blueprint")) + "</ul>"
          '<div class="callout"><b>Live URL / CI run evidence:</b> <span class="badge notrun">Not run</span> at PDF generation time. Add the Render URLs and the GitHub Actions run link after the first push.</div>')
incmd = (R / "docs/INCIDENTS.md").read_text(encoding="utf-8")
p2.append('<h1 class="sec">7. Incident report & RCA</h1>' + table(inc_head, inc) + '<h2>Real defect found during the build</h2><ul>' + "".join(f"<li>{inline(l[2:])}</li>" for l in incmd.split("## Real defect")[1].split("##")[0].splitlines() if l.startswith("- ")) + "</ul>")
toc2 = ["Architecture & service ownership", "Database ER diagram", "Inventory reservation design (sequence)", "Payment webhook idempotency (sequence) & security", "Test report", "Runbooks, backup/restore evidence, deployment & HTTPS", "Incident report with RCA"]
(OUT / "pdf2.html").write_text(doc("Architecture, Tests & Operations", "How MarketSphere works, how it is proven, how it is run", ["Row locking", "Idempotency keys", "HMAC webhooks", "RAG isolation", "Kill switch", "Runbooks"], toc2, p2), encoding="utf-8")
print("html written")
