"""Tests for the ML service. Run:  python -m pytest -q   (inside ml-service/)

They prove that the served model gives exactly the probabilities measured during training.
"""
import json
from pathlib import Path

import pytest

from app import app  # the Flask application

FIXTURES = json.loads((Path(__file__).parents[1] / "models" / "test_fixtures.json").read_text())


@pytest.fixture()
def client():
    return app.test_client()  # sends fake HTTP requests without starting a server


def test_health(client):
    res = client.get("/health")
    assert res.status_code == 200 and res.get_json()["status"] == "ok"


def test_predictions_match_training(client):
    """The served model must reproduce the test-set probabilities saved by train.py."""
    res = client.post("/predict", json={"employees": [f["input"] for f in FIXTURES]})
    got = [r["probability"] for r in res.get_json()["results"]]
    assert max(abs(g - f["probability"]) for g, f in zip(got, FIXTURES)) < 1e-6


def test_drivers_are_sorted(client):
    res = client.post("/predict", json={"employees": [FIXTURES[0]["input"]], "explain": True})
    effects = [d["effect"] for d in res.get_json()["results"][0]["drivers"]]
    assert effects == sorted(effects, reverse=True)


def test_bad_requests_are_rejected(client):
    assert client.post("/predict", json={"nope": 1}).status_code == 400
    assert client.post("/predict", json={"employees": [{"Age": 30}]}).status_code == 400


def test_metadata_has_no_weights(client):
    meta = client.get("/metadata").get_json()
    assert "schema" in meta and "model" not in meta
