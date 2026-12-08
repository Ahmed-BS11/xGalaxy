"""Browser parity: the Python embedding model vs the ONNX build the browser runs.

The browser embeds search queries with transformers.js and the ONNX export of
jina-embeddings-v2-base-en (`semantic.browser_model_dtype` picks the weights);
the stars were embedded in Python with sentence-transformers. Query and star
vectors are only comparable if both sides agree, so 10 sample texts must reach
cosine >= `semantic.parity_min_cosine`. Needs both models in the local Hugging
Face cache: run with `uv run pytest -m slow` (it never downloads).
"""

from __future__ import annotations

import os

import numpy as np
import pytest

from xgalaxy.config import load_config

pytestmark = pytest.mark.slow

# The ONNX export used by transformers.js; its file names follow the dtype.
ONNX_REPO = "Xenova/jina-embeddings-v2-base-en"
ONNX_FILES = {
    "q8": "onnx/model_quantized.onnx",
    "q4f16": "onnx/model_q4f16.onnx",
    "fp16": "onnx/model_fp16.onnx",
    "fp32": "onnx/model.onnx",
}

SAMPLES = [
    "Messi curls a left-footed shot into the top corner after a solo run.",
    "A towering header from a corner kick to equalise in the final minute.",
    "Penalty converted to open the scoring.",
    "Quick counter-attack finished first time from close range.",
    "Long-range volley from outside the box. Tags: long range, volley.",
    "Luke Shaw scores early in the final after a cross from Kieran Trippier.",
    "A patient 20-pass build-up ends with a cutback and a simple finish.",
    "Free kick bent over the wall, 2-1.",
    "Through ball splits the defence; the striker lobs it in.",
    "Bonucci bundles in the rebound after a corner to make it 1-1.",
]


def _cached(repo: str, filename: str) -> str:
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import LocalEntryNotFoundError

    try:
        return hf_hub_download(repo, filename, local_files_only=True)
    except LocalEntryNotFoundError:
        pytest.skip(f"{repo}/{filename} is not in the local Hugging Face cache")


def _onnx_vectors(dtype: str, texts: list[str]) -> np.ndarray:
    import onnxruntime as ort
    from tokenizers import Tokenizer

    tokenizer = Tokenizer.from_file(_cached(ONNX_REPO, "tokenizer.json"))
    tokenizer.enable_padding()
    encoded = tokenizer.encode_batch(texts)
    ids = np.array([e.ids for e in encoded], dtype=np.int64)
    mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
    session = ort.InferenceSession(_cached(ONNX_REPO, ONNX_FILES[dtype]))
    feed = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in {i.name for i in session.get_inputs()}:
        feed["token_type_ids"] = np.zeros_like(ids)
    hidden = session.run(None, feed)[0].astype(np.float64)
    # Mean pooling over real tokens, then L2: what sentence-transformers does for jina-v2.
    weights = mask[..., None]
    pooled = (hidden * weights).sum(axis=1) / weights.sum(axis=1)
    return pooled / np.linalg.norm(pooled, axis=1, keepdims=True)


def test_python_and_browser_embeddings_agree():
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    cfg = load_config().semantic
    _cached(cfg.embedding_model, "config.json")
    from sentence_transformers import SentenceTransformer

    model = SentenceTransformer(cfg.embedding_model, trust_remote_code=True)
    python = model.encode(SAMPLES, normalize_embeddings=True).astype(np.float64)
    browser = _onnx_vectors(cfg.browser_model_dtype, SAMPLES)
    cosines = (python * browser).sum(axis=1)
    print(f"min cosine ({cfg.browser_model_dtype}): {cosines.min():.6f}")
    assert cosines.min() >= cfg.parity_min_cosine, cosines
