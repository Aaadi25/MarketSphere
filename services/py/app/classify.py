"""Listing category classifier (mock 'model'): nearest prototype by hashing-embedding cosine.
Returns confidence + evidence; low confidence -> 'needs_review' (generated suggestion, not a verified fact).
If the model path fails, a keyword rule fallback is used (graceful degradation)."""
import os

from .embedding import cosine, embed, tokens

PROTOTYPES = {
    "Electronics": "wireless bluetooth battery usb charger headphones speaker smart watch webcam mouse lamp led power bank screen",
    "Fashion": "cotton shirt tee jacket denim linen wool beanie bag dress size fit wear",
    "Sports": "running trail sneakers yoga leggings fitness gym water bottle sport outdoor",
    "Home": "ceramic mug kitchen blanket candle cutting board skillet garden home decor cook",
    "Beauty": "serum cream skin face hand moisturizer glow beauty aloe",
}
_VECS = {k: embed(v) for k, v in PROTOTYPES.items()}
MODEL = os.environ.get("CLASSIFIER_MODEL", "proto-hash-v1")


def _rules(text: str):
    toks = set(tokens(text))
    best = max(PROTOTYPES, key=lambda k: (len(toks & set(PROTOTYPES[k].split())), k))
    return best, sorted(toks & set(PROTOTYPES[best].split()))


def classify(title: str, description: str = "", fail: bool = False) -> dict:
    text = f"{title} {description}"
    n_tokens = len(tokens(text))
    try:
        if fail or os.environ.get("CLASSIFIER_FORCE_FAIL") == "1":
            raise RuntimeError("model unavailable")
        v = embed(text)
        scores = sorted(((cosine(v, pv), k) for k, pv in _VECS.items()), reverse=True)
        (s1, best), (s2, _) = scores[0], scores[1]
        confidence = round(max(0.0, min(1.0, (s1 - s2) * 4 + s1)), 3) if s1 > 0 else 0.0
        evidence = sorted(set(tokens(text)) & set(PROTOTYPES[best].split()))
        return {"category": best, "confidence": confidence, "needsReview": confidence < 0.35 or not evidence, "evidence": evidence,
                "mode": "model", "model": MODEL, "generated": True, "usage": {"tokens": n_tokens},
                "alternatives": [{"category": k, "score": round(s, 3)} for s, k in scores[1:3]]}
    except RuntimeError:
        best, ev = _rules(text)
        return {"category": best, "confidence": 0.3 if ev else 0.0, "needsReview": True, "evidence": ev, "mode": "fallback_rules",
                "model": None, "generated": True, "usage": {"tokens": 0}, "alternatives": []}
