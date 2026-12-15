# Loom script (English, about 4:45)

**0:00 – Intro (20s)**
"Hi, this is MarketSphere, a multi-vendor marketplace built with Next.js, Express, PostgreSQL, FastAPI, Redis/BullMQ, Docker and GitHub Actions. All data is synthetic. Payments, shipping, email, storage and the AI model are clearly labelled sandbox mocks."

**0:20 – Storefront (45s)** *(log in as customer1)*
"Here is the storefront: search, category filters, price filter and sorting. Recommendations come from the FastAPI service, and each one has a reason. A customer with no history gets an explained top-rated fallback. On a product page I pick a variant and see live stock, then add it to the cart drawer. Prices are always computed by the server."

**1:05 – Checkout and tracking (40s)**
"Checkout validates the address and accepts a discount code like WELCOME10. Placing the order reserves stock in one database transaction, protected by an idempotency key. I pay with the MockPay sandbox, which sends a signed webhook. The order timeline moves to Paid."

**1:45 – Capstone proof (50s)** *(terminal: `cd apps/api; npm test`)*
"This is the capstone. In this test two customers check out the last lamp at the same time, and exactly one gets 201 while the other gets 409. Another test fires 20 parallel reservations at one unit and only one succeeds. Then the same payment event is delivered five times: it is captured once and committed once. Three concurrent return approvals produce one refund. 56 API tests pass."

**2:35 – Seller and operations (45s)** *(seller1, then warehouse)*
"Sellers only see their own catalogue and line items. Another seller's product returns 404. A seller ships their items, which gives partial fulfilment for a multi-seller order. The ops console shows stock and the webhook log, and it has incident tools: expire reservations, replay failed carrier callbacks and reconcile reserved stock."

**3:20 – AI (55s)**
"The assistant streams answers grounded in marketplace records, with citations and feedback, and I can stop it mid-answer. Retrieval filters by tenant, role and deletion in SQL, so a seller's private note never leaks to other users. Prompt injection hidden in a policy document is stripped. The restock agent plans a restock but waits for my approval, and large plans escalate to an admin. In admin, the kill switch turns AI off while search and checkout keep working."

**4:15 – Delivery (30s)**
"CI runs typecheck, migrations, all tests, the AI eval gate, dependency audit and Docker builds, with staging and an approval-gated production step. The two PDFs cover status, architecture, runbooks, backup and restore evidence, and the incident RCA. Known limitations are documented. Thanks!"
