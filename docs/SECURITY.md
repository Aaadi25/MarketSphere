# Security & threat model (summary)
| Threat | Control | Proof |
|---|---|---|
| Seller reads/edits another seller's data | `seller_id` in every seller SQL; 404 on mismatch | auth-catalog.test.ts, commerce.test.ts |
| Customer reads another customer's order | ownership check, 404 | commerce.test.ts "order privacy" |
| Privilege escalation | `requireRole` on every route; JWT HS256 pinned; tampered token → 401 | auth-catalog.test.ts |
| Token theft/replay | 15-min access token, rotating refresh (hash stored, reuse → 401), logout revokes | auth-catalog.test.ts |
| Brute force / abuse | rate limits: global 300/min, login 10/min, checkout 20/min, AI 15/min/user | config in code |
| Price/discount tampering | prices and totals computed server-side; one code/order; per-user + global limits under row lock | commerce.test.ts |
| Forged/replayed webhooks | HMAC-SHA256 + timing-safe compare + 5-min tolerance + event dedupe | capstone.test.ts |
| Malicious uploads | 2 MB limit, magic-byte check, random storage key, client filename ignored | commerce.test.ts upload test |
| Prompt injection (direct + in retrieved docs) | detector, context sanitising, v2 prompt fencing, refusal | ai.test.ts, eval inj-01/inj-02 |
| Data exfiltration via AI | retrieval filters in SQL by tenant/role/deletion; PII redaction in/out | ai.test.ts, eval leak-*/staff-*/pii-01 |
| Insecure output rendering | HTML stripped server-side, UI renders plain text | guard test |
| Secrets in code | `.env.example` placeholders only; Render generates secrets | repo |
| Stack trace leakage | central error handler returns `{code,message,requestId}` only | tests assert no `stack` |
