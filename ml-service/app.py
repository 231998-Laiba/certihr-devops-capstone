"""CertiHR ML service: serves the trained scikit-learn attrition model over HTTP.

This service is INTERNAL: only the PHP backend calls it, over the Docker network
(http://ml-service:5000). The browser never talks to it directly.

Endpoints
    GET  /health    is the model loaded? which version?
    GET  /metadata  input schema, typical values, risk bands, drift reference (used by PHP for validation)
    GET  /report    full training report (model comparison, quality gates, budget-planner validation)
    GET  /registry  model registry (versions trained by the MLOps pipeline)
    POST /predict   {"employees": [ {30 fields}, ... ], "explain": true} -> probability, risk level, drivers

Run locally:   python app.py            (development server)
In Docker:     gunicorn app:app         (production server, see Dockerfile)
"""
from __future__ import annotations

import json  # read the JSON reports written by training
import os  # read settings from environment variables
from pathlib import Path  # build file paths

import joblib  # load the saved scikit-learn pipeline
import pandas as pd  # the pipeline expects a pandas table
from flask import Flask, jsonify, request  # small web framework

from certihr_ml.features import BANDS  # same risk bands as training

MODEL_DIR = Path(os.environ.get("MODEL_DIR", Path(__file__).parent / "models"))  # where training saved the files
MAX_EMPLOYEES = 2000  # refuse very large requests (protects memory)

app = Flask(__name__)  # the web application object


def load_json(name: str):
    """Read one JSON file from the model folder."""
    return json.loads((MODEL_DIR / name).read_text(encoding="utf-8"))


# ---- Load everything once, when the service starts (not on every request) ----
PIPELINE = joblib.load(MODEL_DIR / "model.joblib")  # feature engineering + scaling + one-hot + classifier
BUNDLE = load_json("model.json")  # metadata exported by training
RAW_INPUTS = BUNDLE["raw_inputs"]  # the 30 input columns, in training order
DEFAULTS = BUNDLE["defaults"]  # typical value of every input (median / most common)
THRESHOLD = float(BUNDLE["threshold"])  # probability at which we say "will leave"


def band(p: float) -> str:
    """Turn a probability into Low / Medium / High."""
    return "Low" if p < BANDS["low"] else ("Medium" if p < BANDS["high"] else "High")


def to_frame(records: list[dict]) -> pd.DataFrame:
    """Build the table the pipeline expects; numbers stay numbers, text stays text."""
    return pd.DataFrame([{c: r[c] for c in RAW_INPUTS} for r in records], columns=RAW_INPUTS)


def drivers(record: dict, base: float, k: int = 5) -> list[dict]:
    """Explain one prediction: replace each input with its typical value and see how much the risk drops.

    A positive effect means "this value pushes the risk UP compared with a typical employee".
    All variants are scored in one call, so this is fast.
    """
    changed = [c for c in RAW_INPUTS if str(record[c]) != str(DEFAULTS[c])]  # only inputs that differ from typical
    if not changed:
        return []
    variants = [dict(record, **{c: DEFAULTS[c]}) for c in changed]  # one copy per input, that input set to typical
    probs = PIPELINE.predict_proba(to_frame(variants))[:, 1]  # risk of each copy
    out = [{"feature": c, "value": record[c], "typical": DEFAULTS[c], "effect": round(float(base - p), 4)}
           for c, p in zip(changed, probs) if base - p > 0.005]  # keep effects larger than half a point
    return sorted(out, key=lambda d: d["effect"], reverse=True)[:k]  # strongest first


@app.get("/health")
def health():
    """Health check used by Docker Compose, the PHP backend and CI."""
    return jsonify(status="ok", service="certihr-ml-service", model_version=BUNDLE["version"],
                   champion=BUNDLE["champion"], inputs=len(RAW_INPUTS))


@app.get("/metadata")
def metadata():
    """Everything PHP needs to validate input, without the model weights."""
    keys = ["version", "champion", "threshold", "bands", "raw_inputs", "schema", "defaults", "drift_reference", "budget"]
    return jsonify({k: BUNDLE[k] for k in keys})


@app.get("/report")
def report():
    """Training report: real metrics written by training/train.py."""
    return jsonify(load_json("report.json"))


@app.get("/registry")
def registry():
    """Model versions (production / archived / rejected)."""
    path = MODEL_DIR / "registry.json"
    return jsonify(versions=load_json("registry.json") if path.exists() else [])


@app.post("/predict")
def predict():
    """Score one or more employees. PHP validates the fields first; we still check the basics."""
    body = request.get_json(silent=True)  # None if the body is not JSON
    if not isinstance(body, dict) or not isinstance(body.get("employees"), list):
        return jsonify(error='Send {"employees": [ {...}, ... ]}'), 400
    employees = body["employees"]
    if not 1 <= len(employees) <= MAX_EMPLOYEES:
        return jsonify(error=f"Send between 1 and {MAX_EMPLOYEES} employees"), 400
    for i, rec in enumerate(employees):  # every record needs every input column
        missing = [c for c in RAW_INPUTS if not isinstance(rec, dict) or c not in rec]
        if missing:
            return jsonify(error=f"Employee {i + 1} is missing: {', '.join(missing[:5])}"), 400
    try:
        probs = PIPELINE.predict_proba(to_frame(employees))[:, 1]  # the real model prediction
    except (ValueError, TypeError) as exc:  # e.g. text in a number column
        return jsonify(error=f"Could not score the records: {exc}"), 400
    explain = bool(body.get("explain", False))  # drivers are slower, so only when asked
    results = []
    for rec, p in zip(employees, probs):
        item = {"probability": float(p), "risk_level": band(float(p)), "will_leave": bool(p >= THRESHOLD)}
        if explain:
            item["drivers"] = drivers(rec, float(p))
        results.append(item)
    return jsonify(model_version=BUNDLE["version"], champion=BUNDLE["champion"], results=results)


if __name__ == "__main__":  # development server only; Docker uses gunicorn
    app.run(host="0.0.0.0", port=int(os.environ.get("ML_PORT", "5000")))
