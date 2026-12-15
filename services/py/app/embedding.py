"""Deterministic hashing embedder (mock provider). Must stay byte-identical with apps/api/src/ai/embed.ts.
Version string is stored with every chunk so a change forces re-indexing."""
import math
import re

EMBEDDING_VERSION = "hash-256-v1"
DIM = 256
_TOKEN = re.compile(r"[a-z0-9]+")
STOP = set("a an the is are was my me i you your do does how what which to of and or in on for with it this that be can about tell please".split(" "))


def fnv1a(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def tokens(text: str) -> list[str]:
    return _TOKEN.findall(text.lower())


def embed(text: str) -> list[float]:
    v = [0.0] * DIM
    for t in (w for w in tokens(text) if w not in STOP):
        h = fnv1a(t)
        v[h % DIM] += -1.0 if (h >> 31) & 1 else 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [round(x / n, 6) for x in v]


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))
