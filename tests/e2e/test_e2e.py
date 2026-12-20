"""CertiHR end-to-end tests: run against the REAL running Docker Compose stack.

Every request goes  test -> Nginx (frontend container) -> PHP API -> Python ML service  and back,
exactly like the browser. Any failed assertion makes the script exit with code 1, which turns the
integration-e2e.yml pipeline red and blocks deployment.

Run (after "docker compose up -d --build"):
    python tests/e2e/test_e2e.py
Optional settings (environment variables):
    BASE_URL      website address, default http://localhost
    API_URL       direct PHP API address, default http://localhost:8080
    CORS_ORIGIN   an origin listed in CORS_ALLOWED_ORIGINS, default http://localhost:4200
"""
from __future__ import annotations

import json  # encode / decode request and answer bodies
import os  # read settings
import sys  # exit code for CI
import time  # unique e-mail per run
import urllib.error  # HTTP errors (4xx / 5xx)
import urllib.request  # send HTTP requests (standard library only, nothing to install)
from pathlib import Path

BASE = os.environ.get("BASE_URL", "http://localhost").rstrip("/")
API = os.environ.get("API_URL", "http://localhost:8080").rstrip("/")
ORIGIN = os.environ.get("CORS_ORIGIN", "http://localhost:4200")
ROOT = Path(__file__).resolve().parents[2]
# Real sklearn results saved by training, used to check that the live stack returns the same numbers
FIXTURES = json.loads((ROOT / "backend-php" / "tests" / "fixtures" / "fixtures.json").read_text())

passed, failed = 0, 0


def request(method: str, url: str, body=None, token: str | None = None, headers: dict | None = None):
    """Sends one HTTP request. Returns (status code, parsed JSON or text, response headers)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            raw, status, head = res.read().decode(), res.status, dict(res.headers)
    except urllib.error.HTTPError as err:  # 4xx/5xx still have a body we want to check
        raw, status, head = err.read().decode(), err.code, dict(err.headers)
    try:
        return status, json.loads(raw), head
    except json.JSONDecodeError:
        return status, raw, head


def check(name: str, condition: bool, detail: str = "") -> None:
    """Records one assertion and prints PASS / FAIL."""
    global passed, failed
    if condition:
        passed += 1
        print(f"  PASS  {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}  {detail}")


def wait_until_ready(seconds: int = 120) -> None:
    """The containers need a few seconds after "up"; poll the health route first."""
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            status, body, _ = request("GET", f"{BASE}/api/health")
            if status == 200 and body.get("status") == "ok":
                return
        except OSError:
            pass
        time.sleep(3)
    sys.exit("Stack did not become healthy in time")


def main() -> None:
    wait_until_ready()
    print(f"Testing {BASE} (website) and {API} (PHP API)\n")

    print("1. Frontend and service health")
    status, html, _ = request("GET", f"{BASE}/")
    check("website serves the Angular app", status == 200 and "<app-root>" in str(html))
    status, h, _ = request("GET", f"{BASE}/api/health")
    check("PHP API healthy through Nginx", status == 200 and h["database"] == "ok")
    check("ML service healthy (called by PHP over the Docker network)", h["ml_service"]["status"] == "ok")

    print("2. CORS between browser origin and PHP API")
    status, _, head = request("OPTIONS", f"{API}/api/employees", headers={"Origin": ORIGIN, "Access-Control-Request-Method": "GET"})
    check("preflight answered with 204", status == 204)
    check("allowed origin is echoed back", head.get("Access-Control-Allow-Origin") == ORIGIN)
    _, _, head = request("GET", f"{API}/api/health", headers={"Origin": "http://evil.example"})
    check("unknown origin is NOT allowed", "Access-Control-Allow-Origin" not in head)

    print("3. User registration and login")
    email = f"e2e.{int(time.time())}@certihr.test"
    password = "e2e-" + os.urandom(6).hex()          # random test password, never stored in the repo
    status, body, _ = request("POST", f"{BASE}/api/auth/register", {"name": "E2E Tester", "email": email, "password": password})
    check("register returns 201 and a token", status == 201 and bool(body.get("token")))
    status, _, _ = request("POST", f"{BASE}/api/auth/register", {"name": "E2E Tester", "email": email, "password": password})
    check("same e-mail twice is refused (409)", status == 409)
    status, _, _ = request("POST", f"{BASE}/api/auth/login", {"email": email, "password": "wrong-password"})
    check("wrong password is refused (401)", status == 401)
    status, session, _ = request("POST", f"{BASE}/api/auth/login", {"email": email, "password": password})
    check("login returns a token", status == 200 and bool(session.get("token")))
    token = session["token"]
    status, me, _ = request("GET", f"{BASE}/api/auth/me", token=token)
    check("token identifies the user", status == 200 and me["user"]["email"] == email)
    status, _, _ = request("GET", f"{BASE}/api/employees")
    check("records are protected without login (401)", status == 401)

    print("4. Employee records: listing, filtering and details")
    status, lst, _ = request("GET", f"{BASE}/api/employees", token=token)
    check("employee list loads", status == 200 and lst["summary"]["total"] >= 294)
    check("every employee has a model risk level", all(e["risk_level"] in ("Low", "Medium", "High") for e in lst["employees"]))
    status, sales, _ = request("GET", f"{BASE}/api/employees?department=Sales&risk=High", token=token)
    check("filters work (only High-risk Sales)", status == 200 and all(e["department"] == "Sales" and e["risk_level"] == "High" for e in sales["employees"]))
    status, prof, _ = request("GET", f"{BASE}/api/employees/E1000", token=token)
    check("employee profile has prediction, drivers and budget advice",
          status == 200 and "drivers" in prof["prediction"] and prof["budget"]["advice"] in ("keep", "reserve"))
    expected = next(e["probability"] for e in FIXTURES["team"] if e["id"] == "E1000")
    check("profile risk equals the training result", abs(prof["prediction"]["probability"] - expected) < 1e-6,
          f"{prof['prediction']['probability']} vs {expected}")

    print("5. Research inference: submit features -> real model prediction")
    fx = FIXTURES["employees"][0]
    status, pred, _ = request("POST", f"{BASE}/api/predict", {"record": fx["input"]}, token=token)
    check("prediction returned", status == 200 and 0 <= pred["probability"] <= 1)
    check("live probability equals sklearn result from training", abs(pred["probability"] - fx["probability"]) < 1e-6,
          f"{pred['probability']} vs {fx['probability']}")
    bad = dict(fx["input"], JobSatisfaction=9, OverTime="Maybe")
    status, err, _ = request("POST", f"{BASE}/api/predict", {"record": bad}, token=token)
    check("invalid features are rejected by PHP validation (422)", status == 422 and len(err["details"]) == 2)

    print("6. Result submission and history")
    status, saved, _ = request("POST", f"{BASE}/api/predict", {"record": fx["input"], "save": True, "label": "E2E review"}, token=token)
    check("assessment saved", status == 200 and isinstance(saved.get("saved_id"), int))
    status, hist, _ = request("GET", f"{BASE}/api/predictions", token=token)
    check("saved assessment appears in history", status == 200 and hist["predictions"][0]["label"] == "E2E review")
    status, created, _ = request("POST", f"{BASE}/api/employees", {"name": "E2E New Hire", "record": fx["input"]}, token=token)
    check("new employee record created", status == 201 and created["id"].startswith("E"))
    status, _, _ = request("DELETE", f"{BASE}/api/employees/{created['id']}", token=token)
    check("employee record deleted", status == 200)

    print("7. Retention budget planner (novelty)")
    status, plan, _ = request("POST", f"{BASE}/api/plan", {"budget": 1700000}, token=token)
    check("plan returned", status == 200 and plan["keep_pot"] + plan["reserve_pot"] - plan["total_budget"] < 2)
    check("plan never costs more than doing nothing", plan["total_budget"] <= plan["do_nothing_budget"])
    check("chance that the budget is enough is reported", 0 <= plan["budget_check"]["chance_enough_with_plan"] <= 1)
    team_only = {"employees": [dict(e["record"], EmployeeId=e["id"]) for e in FIXTURES["team"]]}
    status, plan2, _ = request("POST", f"{BASE}/api/plan", team_only, token=token)
    check("plan for the 294 test employees equals the Python research result",
          status == 200 and abs(plan2["total_budget"] - FIXTURES["plan"]["total"]) <= 1,
          f"{plan2.get('total_budget')} vs {FIXTURES['plan']['total']}")

    print("8. Team analytics, batch scoring and drift")
    status, dep, _ = request("GET", f"{BASE}/api/analytics/departments", token=token)
    check("department analytics add up to all employees", status == 200 and sum(d["headcount"] for d in dep["departments"]) == lst["summary"]["total"])
    status, batch, _ = request("POST", f"{BASE}/api/batch", {"employees": [e["input"] for e in FIXTURES["employees"][:10]]}, token=token)
    check("batch scored with a drift report", status == 200 and batch["summary"]["valid"] == 10 and batch["drift"] is not None)

    print("9. Model performance and DevOps information")
    status, rep, _ = request("GET", f"{BASE}/api/report", token=token)
    check("training report: accuracy >= 75% and all quality gates passed",
          status == 200 and rep["champion_test"]["accuracy"] >= 0.75 and rep["gates"]["all_passed"])
    status, sysinfo, _ = request("GET", f"{BASE}/api/system", token=token)
    check("system page reports 3 services", status == 200 and len(sysinfo["services"]) == 3)

    print("10. Logout")
    request("POST", f"{BASE}/api/auth/logout", {}, token=token)
    status, _, _ = request("GET", f"{BASE}/api/auth/me", token=token)
    check("token no longer works after logout", status == 401)

    print(f"\n{passed} passed, {failed} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
