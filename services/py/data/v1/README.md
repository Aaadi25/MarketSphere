# Sample AI dataset v1 (synthetic)
Provenance: hand-written synthetic records for MarketSphere; no real customers, sellers or products.
- `products.jsonl` – 6 product knowledge docs (public + one seller-scoped private note).
- `policies.md` – marketplace policies (shipping, returns, payments). One section contains a prompt-injection attempt on purpose (security test fixture).
- `malformed.jsonl` – invalid/empty rows to exercise validation.
Transformations: HTML strip -> whitespace normalize -> sha256 dedupe -> sentence chunking (400 chars, 60 overlap) -> hash-256-v1 embedding.
Limitations: tiny, English-only; hashing embeddings capture word overlap, not semantics.
