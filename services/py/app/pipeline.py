"""AI knowledge pipeline (A05-AI): products + policies -> validated, normalized, deduped chunks with embeddings.
Resumable: a checkpoint file records the content hash of every document already indexed, so re-runs skip
unchanged docs, re-index changed ones and retry only failures. Idempotent writes (UPSERT on source)."""
import argparse
import hashlib
import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Callable, Literal

from pydantic import BaseModel, Field, ValidationError

from .embedding import EMBEDDING_VERSION, embed

log = logging.getLogger("pipeline")
logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","msg":"%(message)s"}')


class SourceDoc(BaseModel):
    source_type: Literal["product", "policy"]
    source_id: str = Field(min_length=1, max_length=120)
    title: str = Field(min_length=1, max_length=200)
    body: str
    seller_id: str | None = None
    access_scope: Literal["public", "seller", "staff"] = "public"


class Throttled(Exception):
    pass


def normalize(text: str) -> str:
    text = re.sub(r"<[^>]+>", " ", text)  # strip HTML
    return re.sub(r"\s+", " ", text).strip()


def chunk(text: str, size: int = 400, overlap: int = 60) -> list[str]:
    sentences = re.split(r"(?<=[.!?])\s+", text)
    out, cur = [], ""
    for s in sentences:
        if len(cur) + len(s) + 1 > size and cur:
            out.append(cur.strip())
            cur = cur[-overlap:] + " " + s
        else:
            cur = f"{cur} {s}"
    if cur.strip():
        out.append(cur.strip())
    return out


def load(data_dir: Path) -> tuple[list[SourceDoc], list[dict]]:
    docs, errors = [], []
    for f in sorted(data_dir.glob("*.jsonl")):
        for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), start=1):
            if not line.strip():
                continue
            try:
                docs.append(SourceDoc.model_validate_json(line))
            except (ValidationError, ValueError) as e:
                errors.append({"file": f.name, "line": n, "error": str(e).splitlines()[0][:160]})
    for f in sorted(data_dir.glob("*.md")):
        for sec in re.split(r"\n(?=## )", f.read_text(encoding="utf-8")):
            m = re.match(r"##\s+(.+)\n", sec)
            if m:
                docs.append(SourceDoc(source_type="policy", source_id=f"{f.stem}:{m.group(1).strip().lower().replace(' ', '-')}", title=m.group(1).strip(), body=sec[m.end():], access_scope="public"))
    return docs, errors


def run(data_dir: Path, checkpoint: Path, sink: Callable[[SourceDoc, str, list[tuple[str, list[float]]]], None],
        embedder: Callable[[str], list[float]] = embed, max_retries: int = 3) -> dict:
    t0 = time.time()
    state = json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
    docs, errors = load(data_dir)
    stats = {"loaded": len(docs), "invalid": len(errors), "skipped_unchanged": 0, "indexed": 0, "empty": 0, "failed": 0, "duplicates": 0, "chunks": 0}
    seen_hashes: set[str] = set()
    for d in docs:
        body = normalize(d.body)
        if not body:
            stats["empty"] += 1
            continue
        h = hashlib.sha256(f"{EMBEDDING_VERSION}|{d.title}|{body}|{d.access_scope}|{d.seller_id}".encode()).hexdigest()
        key = f"{d.source_type}:{d.source_id}"
        if h in seen_hashes:
            stats["duplicates"] += 1
            continue
        seen_hashes.add(h)
        if state.get(key) == h:
            stats["skipped_unchanged"] += 1
            continue
        pieces = chunk(f"{d.title}. {body}")
        for attempt in range(1, max_retries + 1):
            try:
                vectors = [(c, embedder(c)) for c in pieces]
                sink(d, h, vectors)
                state[key] = h
                checkpoint.write_text(json.dumps(state, indent=0, sort_keys=True))  # checkpoint after every doc -> resumable
                stats["indexed"] += 1
                stats["chunks"] += len(pieces)
                break
            except Throttled:
                time.sleep(min(0.05 * 2 ** attempt, 1.0))  # bounded exponential backoff
        else:
            stats["failed"] += 1
            errors.append({"doc": key, "error": "embedding provider throttled after retries"})
    stats["ms"] = int((time.time() - t0) * 1000)
    log.info(json.dumps(stats))
    return {"stats": stats, "errors": errors}


def pg_sink(dsn: str):
    import psycopg

    conn = psycopg.connect(dsn.replace("?sslmode=require", ""), sslmode="require" if "sslmode=require" in dsn else "prefer", autocommit=False)

    def sink(d: SourceDoc, h: str, vectors):
        with conn.transaction():
            # seller_id in the dataset is a seller slug; resolve to the tenant uuid (unknown slug -> fail closed)
            seller = None
            if d.seller_id:
                r = conn.execute("SELECT id FROM sellers WHERE slug = %s", (d.seller_id,)).fetchone()
                if not r:
                    raise ValueError(f"unknown seller {d.seller_id}")
                seller = r[0]
            row = conn.execute(
                """INSERT INTO ai_documents(source_type, source_id, seller_id, access_scope, title, content_hash, embedding_version, deleted_at, updated_at)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,NULL,now())
                   ON CONFLICT (source_type, source_id) DO UPDATE SET content_hash=EXCLUDED.content_hash, title=EXCLUDED.title, access_scope=EXCLUDED.access_scope,
                     seller_id=EXCLUDED.seller_id, embedding_version=EXCLUDED.embedding_version, updated_at=now() RETURNING id""",
                (d.source_type, d.source_id, seller, d.access_scope, d.title, h, EMBEDDING_VERSION)).fetchone()
            conn.execute("DELETE FROM ai_chunks WHERE document_id = %s", (row[0],))
            for i, (text, vec) in enumerate(vectors):
                conn.execute("INSERT INTO ai_chunks(document_id, idx, text, embedding) VALUES (%s,%s,%s,%s)", (row[0], i, text, vec))
    return sink


def jsonl_sink(out: Path):
    out.parent.mkdir(parents=True, exist_ok=True)

    def sink(d: SourceDoc, h: str, vectors):
        with out.open("a", encoding="utf-8") as f:
            for i, (text, vec) in enumerate(vectors):
                f.write(json.dumps({"source": f"{d.source_type}:{d.source_id}", "hash": h, "idx": i, "text": text, "dim": len(vec)}) + "\n")
    return sink


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/v1")
    ap.add_argument("--checkpoint", default="out/checkpoint.json")
    ap.add_argument("--db", action="store_true", help="write to Postgres (DATABASE_URL)")
    a = ap.parse_args()
    Path(a.checkpoint).parent.mkdir(parents=True, exist_ok=True)
    sink = pg_sink(os.environ["DATABASE_URL"]) if a.db else jsonl_sink(Path("out/chunks.jsonl"))
    print(json.dumps(run(Path(a.data), Path(a.checkpoint), sink), indent=2))
