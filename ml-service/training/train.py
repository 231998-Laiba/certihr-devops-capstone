"""CertiHR training pipeline (MLOps stage 1).

Steps: validate data -> feature engineering -> stratified 80/20 split -> preprocessing
-> tune 4 models with 5-fold CV on the training split only -> choose the champion
-> final test evaluation -> budget-planner validation (novelty) -> quality gates
-> save the scikit-learn pipeline (model.joblib) for the Python ML service
-> export metadata (schema, defaults, drift reference) and PHP test fixtures -> update the model registry.

Run (inside the ML image, so library versions match the service):
    docker compose run --rm ml-service python training/train.py
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib  # saves the fitted scikit-learn pipeline to a file
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, brier_score_loss, confusion_matrix, f1_score, matthews_corrcoef,
                             precision_score, recall_score, roc_auc_score)
from sklearn.model_selection import GridSearchCV, StratifiedKFold, cross_val_predict, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeClassifier

SERVICE = Path(__file__).resolve().parents[1]          # ml-service/
sys.path.insert(0, str(SERVICE))                        # makes "certihr_ml" importable
from certihr_ml.features import (BANDS, CATEGORICAL, DROP, ENGINEERED, SURVEY, TARGET,  # noqa: E402
                                 engineer, validate_data)

ROOT = SERVICE.parent                                   # repository root
DATA = Path(os.environ.get("CERTIHR_DATA", ROOT / "dataset" / "WA_Fn-UseC_-HR-Employee-Attrition.csv"))
MODELS = SERVICE / "models"                             # trained model + reports
PHP_TESTS = ROOT / "backend-php" / "tests" / "fixtures"  # data the PHP unit tests compare against
PHP_SEED = ROOT / "backend-php" / "seed"                # employee records loaded into the PHP database
SEED = 42
TEST_SIZE = 0.20                      # 80% train / 20% test

# ---------------- Budget planner settings (novelty). HR can change all of these in the app ----------------
BUDGET = {
    # cost of replacing someone = share of their ANNUAL salary, by job level (hiring, onboarding, lost work).
    # Published estimates range from about 50% to 200% of annual pay; we use the lower end by default.
    "replacement_share_by_level": {"1": 0.5, "2": 0.5, "3": 0.75, "4": 1.0, "5": 1.0},
    "package_share": 0.10,            # retention package = 10% of annual salary (raise, bonus, training...)
    "effectiveness": 0.30,            # a package lowers the chance of leaving by 30% (an assumption, editable)
    "confidence": 0.90,               # the hiring reserve must be enough in 90% of outcomes
}

# ---------------- Quality gates (the pipeline fails if one is broken) ----------------
GATES = {
    "min_test_accuracy": 0.75,        # at least 75% on unseen data
    "max_overfit_gap": 0.05,          # train accuracy - test accuracy at most 5 points
    "min_beats_baseline": 0.0,        # not worse than "everyone stays"
    "max_leaver_count_error": 0.25,   # novelty: predicted number of leavers within 25% of the real number
}


# Data validation and feature engineering live in certihr_ml/features.py (shared with the API)


def make_pipeline(numeric, categorical, clf):
    pre = ColumnTransformer([("num", StandardScaler(), numeric),
                             ("cat", OneHotEncoder(handle_unknown="ignore"), categorical)])
    return Pipeline([("fe", FunctionTransformer(engineer)), ("pre", pre), ("clf", clf)])


# ---------------- 3. Models and grids ----------------
def candidates():
    return {
        "Logistic Regression": (LogisticRegression(max_iter=3000, solver="liblinear"),
                                {"clf__C": [0.03, 0.1, 0.3, 1.0], "clf__l1_ratio": [0.0, 1.0]}),
        "Decision Tree": (DecisionTreeClassifier(random_state=SEED),
                          {"clf__max_depth": [3, 4, 5], "clf__min_samples_leaf": [10, 20, 40]}),
        "Random Forest": (RandomForestClassifier(n_estimators=150, random_state=SEED, n_jobs=-1),
                          {"clf__max_depth": [4, 6, 8], "clf__min_samples_leaf": [5, 10]}),
        "Gradient Boosting": (GradientBoostingClassifier(random_state=SEED, subsample=0.8),
                              {"clf__n_estimators": [100, 200], "clf__max_depth": [2, 3],
                               "clf__learning_rate": [0.05, 0.1]}),
    }


SIMPLICITY = ["Logistic Regression", "Decision Tree", "Random Forest", "Gradient Boosting"]


def metrics(y, p, threshold=0.5) -> dict:
    yhat = (p >= threshold).astype(int)
    return {"accuracy": round(accuracy_score(y, yhat), 4), "roc_auc": round(roc_auc_score(y, p), 4),
            "precision": round(precision_score(y, yhat, zero_division=0), 4),
            "recall": round(recall_score(y, yhat), 4), "f1": round(f1_score(y, yhat), 4),
            "weighted_f1": round(f1_score(y, yhat, average="weighted"), 4),
            "mcc": round(matthews_corrcoef(y, yhat), 4), "brier": round(brier_score_loss(y, p), 4),
            "predicted_leavers": round(float(p.sum()), 1), "actual_leavers": int(y.sum()),
            "confusion_matrix": confusion_matrix(y, yhat).tolist()}


# ---------------- 4. Novelty: Keep-or-Replace budget planner ----------------
Z = {0.80: 0.8416, 0.90: 1.2816, 0.95: 1.6449, 0.99: 2.3263}


def replacement_cost(X: pd.DataFrame, cfg=BUDGET) -> np.ndarray:
    share = X["JobLevel"].astype(int).astype(str).map(cfg["replacement_share_by_level"]).to_numpy(float)
    return share * X["MonthlyIncome"].to_numpy(float) * 12


def reserve(p, R, confidence):
    """Hiring reserve that is enough in `confidence` of outcomes (normal approximation, Central Limit Theorem)."""
    mean = float(np.sum(R * p))
    sd = float(np.sqrt(np.sum(R ** 2 * p * (1 - p))))
    return mean, sd, mean + Z[confidence] * sd


def plan(p, X, cfg=BUDGET):
    """Two pots: retention packages (pot 1) + hiring reserve (pot 2). Find the split with the smallest total."""
    R = replacement_cost(X, cfg)
    c = cfg["package_share"] * X["MonthlyIncome"].to_numpy(float) * 12
    e = cfg["effectiveness"]
    gain = p * e * R - c                       # expected saving of giving employee i a package
    order = np.argsort(-(gain / c))             # best value per dollar first
    order = order[gain[order] > 0]              # only packages that pay for themselves on average
    rows, q = [], p.copy()
    mean, sd, res = reserve(q, R, cfg["confidence"])
    rows.append({"k": 0, "keep": 0.0, "reserve": res, "total": res})
    keep = 0.0
    for k, i in enumerate(order, start=1):
        q[i] = p[i] * (1 - e)
        keep += c[i]
        _, _, res = reserve(q, R, cfg["confidence"])
        rows.append({"k": k, "keep": keep, "reserve": res, "total": keep + res})
    best = min(rows, key=lambda r: r["total"])
    return {"chosen": order[:best["k"]].tolist(), "keep_pot": best["keep"], "reserve_pot": best["reserve"],
            "total": best["total"], "do_nothing_total": rows[0]["total"], "curve": rows}


def validate_budget(p, y, X, cfg=BUDGET) -> dict:
    """Is the 90% hiring reserve really enough? Checked against the real leavers of the test set."""
    rng = np.random.default_rng(SEED)
    R = replacement_cost(X, cfg)
    mean, sd, res = reserve(p, R, cfg["confidence"])
    actual = float(np.sum(R * y))
    # normal approximation vs. 20,000 simulated years (how good is the simple formula?)
    sims = (rng.random((20000, len(p))) < p) @ R
    mc90 = float(np.percentile(sims, cfg["confidence"] * 100))
    # coverage: in 1,000 resampled teams, how often is the real replacement cost below the reserve?
    hits, covers = [], {}
    for conf in (0.80, 0.90, 0.95):
        ok = 0
        for _ in range(1000):
            idx = rng.integers(0, len(p), len(p))
            _, _, r = reserve(p[idx], R[idx], conf)
            ok += float(np.sum(R[idx] * y[idx])) <= r
        covers[str(conf)] = round(ok / 1000, 3)
    # no model: reserve from the company average attrition rate only (what HR does without ML)
    base_rate = float(cfg.get("_train_rate", y.mean()))
    _, _, flat = reserve(np.full(len(p), base_rate), R, cfg["confidence"])
    return {"expected_replacement_cost": round(mean), "sd": round(sd), "reserve_90": round(res),
            "monte_carlo_90": round(mc90), "normal_vs_mc_error": round(abs(res - mc90) / mc90, 4),
            "actual_replacement_cost": round(actual), "reserve_covers_actual": bool(actual <= res),
            "coverage_by_confidence": covers, "flat_rate_reserve_90": round(flat),
            "predicted_leavers": round(float(p.sum()), 1), "actual_leavers": int(y.sum())}


# ---------------- 5. Export to JSON for PHP ----------------
def export_trees(estimators, kind):
    trees = []
    for est in estimators:
        t = est.tree_
        value = t.value[:, 0, 0] if kind == "gb" else t.value[:, 0, 1] / t.value[:, 0, :].sum(axis=1)
        trees.append({"feature": t.feature.tolist(), "threshold": [float(x) for x in t.threshold],
                      "left": t.children_left.tolist(), "right": t.children_right.tolist(),
                      "value": [float(x) for x in value]})
    return trees


def export_model(name, pipe, numeric, categorical, X_train_raw):
    pre, clf = pipe.named_steps["pre"], pipe.named_steps["clf"]
    scaler, ohe = pre.named_transformers_["num"], pre.named_transformers_["cat"]
    spec = {"numeric": numeric, "mean": scaler.mean_.tolist(), "scale": scaler.scale_.tolist(),
            "categorical": categorical, "categories": [c.tolist() for c in ohe.categories_]}
    if name == "Logistic Regression":
        model = {"type": "logistic", "coef": clf.coef_[0].tolist(), "intercept": float(clf.intercept_[0])}
    elif name == "Decision Tree":
        model = {"type": "forest", "trees": export_trees([clf], "rf")}
    elif name == "Random Forest":
        model = {"type": "forest", "trees": export_trees(clf.estimators_, "rf")}
    else:
        one = pre.transform(engineer(X_train_raw.iloc[:1]))
        raw = clf.decision_function(one)[0]
        tree_sum = sum(e[0].predict(one)[0] for e in clf.estimators_)
        model = {"type": "boosting", "init": float(raw - clf.learning_rate * tree_sum),
                 "learning_rate": float(clf.learning_rate), "trees": export_trees([e[0] for e in clf.estimators_], "gb")}
    return spec, model


def json_predict(spec, model, X_eng: pd.DataFrame) -> np.ndarray:
    """Pure-numpy re-implementation of the exported model, used to prove the JSON is correct."""
    num = (X_eng[spec["numeric"]].to_numpy(float) - np.array(spec["mean"])) / np.array(spec["scale"])
    cats = [np.column_stack([(X_eng[c].to_numpy() == v).astype(float) for v in cv])
            for c, cv in zip(spec["categorical"], spec["categories"])]
    X = np.hstack([num] + cats)

    def walk(tree, x):
        node = 0
        while tree["left"][node] != -1:   # sklearn trees compare the feature as a 32-bit float
            node = tree["left"][node] if np.float32(x[tree["feature"][node]]) <= tree["threshold"][node] else tree["right"][node]
        return tree["value"][node]

    if model["type"] == "logistic":
        return 1 / (1 + np.exp(-(X @ np.array(model["coef"]) + model["intercept"])))
    if model["type"] == "forest":
        return np.array([np.mean([walk(t, x) for t in model["trees"]]) for x in X])
    z = np.array([model["init"] + model["learning_rate"] * sum(walk(t, x) for t in model["trees"]) for x in X])
    return 1 / (1 + np.exp(-z))


def bootstrap_ci(y, p, n=1000):
    rng = np.random.default_rng(SEED)
    accs = [accuracy_score(y[i], (p[i] >= 0.5).astype(int)) for i in (rng.integers(0, len(y), len(y)) for _ in range(n))]
    return [round(float(np.percentile(accs, 2.5)), 4), round(float(np.percentile(accs, 97.5)), 4)]


def main():
    t0 = time.time()
    df = pd.read_csv(DATA)
    data_info = validate_data(df, DATA)
    print(f"[1] data valid: {data_info['rows']} rows, {data_info['left']} left")

    y_all = (df[TARGET] == "Yes").astype(int).to_numpy()
    X_all = df.drop(columns=[TARGET] + DROP)
    raw_inputs = list(X_all.columns)
    numeric = [c for c in raw_inputs if c not in CATEGORICAL] + ENGINEERED

    X_tr, X_te, y_tr, y_te = train_test_split(X_all, y_all, test_size=TEST_SIZE, stratify=y_all, random_state=SEED)
    X_tr, X_te = X_tr.reset_index(drop=True), X_te.reset_index(drop=True)
    print(f"[2] split 80/20: train {len(X_tr)}, test {len(X_te)}")

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    results = {}
    for name, (clf, grid) in candidates().items():
        gs = GridSearchCV(make_pipeline(numeric, CATEGORICAL, clf), grid, scoring="roc_auc", cv=cv, n_jobs=-1,
                          return_train_score=True)
        gs.fit(X_tr, y_tr)
        i = gs.best_index_
        best = gs.best_estimator_
        # overfitting check inside CV: train accuracy vs validation accuracy for the chosen settings
        tr_acc, va_acc = [], []
        for tr_idx, va_idx in cv.split(X_tr, y_tr):
            m = make_pipeline(numeric, CATEGORICAL, clf.__class__(**best.named_steps["clf"].get_params()))
            m.fit(X_tr.iloc[tr_idx], y_tr[tr_idx])
            tr_acc.append(accuracy_score(y_tr[tr_idx], m.predict(X_tr.iloc[tr_idx])))
            va_acc.append(accuracy_score(y_tr[va_idx], m.predict(X_tr.iloc[va_idx])))
        results[name] = {"pipe": best, "params": {k.replace("clf__", ""): v for k, v in gs.best_params_.items()},
                         "cv_auc": float(gs.cv_results_["mean_test_score"][i]), "cv_auc_std": float(gs.cv_results_["std_test_score"][i]),
                         "cv_accuracy": float(np.mean(va_acc)), "cv_gap": float(np.mean(tr_acc) - np.mean(va_acc))}
        r = results[name]
        print(f"[3] {name:20s} CV AUC {r['cv_auc']:.3f}  CV acc {r['cv_accuracy']:.3f}  CV gap {r['cv_gap']:+.3f}")

    # ---------------- Model selection (test set never used) ----------------
    cv_baseline = float(1 - y_tr.mean())
    best_name = max(results, key=lambda n: results[n]["cv_auc"])
    best_auc, se = results[best_name]["cv_auc"], results[best_name]["cv_auc_std"] / math.sqrt(5)
    eligible = [n for n, r in results.items() if r["cv_auc"] >= best_auc - se and r["cv_accuracy"] >= GATES["min_test_accuracy"]
                and r["cv_accuracy"] > cv_baseline and r["cv_gap"] <= GATES["max_overfit_gap"]]
    if not eligible:
        raise SystemExit("No model passed the CV checks")
    champion = min(eligible, key=SIMPLICITY.index)
    print(f"[4] eligible: {eligible} -> champion {champion} (simplest of the eligible models)")

    # ---------------- Final evaluation on the untouched 20% test split ----------------
    comparison = []
    for name, r in results.items():
        pt = r["pipe"].predict_proba(X_te)[:, 1]
        r["test"] = metrics(y_te, pt)
        r["train_accuracy"] = round(accuracy_score(y_tr, r["pipe"].predict(X_tr)), 4)
        r["test_gap"] = round(r["train_accuracy"] - r["test"]["accuracy"], 4)
        comparison.append({"model": name, "params": r["params"], "cv_auc": round(r["cv_auc"], 4),
                           "cv_auc_std": round(r["cv_auc_std"], 4), "cv_accuracy": round(r["cv_accuracy"], 4),
                           "cv_gap": round(r["cv_gap"], 4), "train_accuracy": r["train_accuracy"], "test": r["test"],
                           "test_gap": r["test_gap"], "eligible": name in eligible, "champion": name == champion})

    champ = results[champion]
    pipe = champ["pipe"]
    p_test = pipe.predict_proba(X_te)[:, 1]
    baseline = round(float(1 - y_te.mean()), 4)
    print(f"[5] champion test accuracy {champ['test']['accuracy']:.3f}, AUC {champ['test']['roc_auc']:.3f}, "
          f"gap {champ['test_gap']:+.3f}, baseline {baseline:.3f}")

    # ---------------- Novelty: budget planner validation ----------------
    cfg = dict(BUDGET, _train_rate=float(y_tr.mean()))
    budget_check = validate_budget(p_test, y_te, X_te, cfg)
    # the same check on the 5 CV folds of the training data (out-of-fold probabilities)
    oof = cross_val_predict(make_pipeline(numeric, CATEGORICAL, pipe.named_steps["clf"]), X_tr, y_tr, cv=cv, method="predict_proba")[:, 1]
    fold_checks = []
    for _, va in cv.split(X_tr, y_tr):
        Xv = X_tr.iloc[va].reset_index(drop=True)
        R = replacement_cost(Xv)
        _, _, res = reserve(oof[va], R, BUDGET["confidence"])
        fold_checks.append({"reserve_90": round(res), "actual": round(float(np.sum(R * y_tr[va]))),
                            "covered": bool(np.sum(R * y_tr[va]) <= res)})
    demo_plan = plan(p_test, X_te)
    # sensitivity: how the plan changes with the (unknown) effectiveness of a retention package
    sensitivity = []
    for eff in (0.10, 0.20, 0.30, 0.50):
        pl = plan(p_test, X_te, dict(BUDGET, effectiveness=eff))
        sensitivity.append({"effectiveness": eff, "employees": len(pl["chosen"]), "keep_pot": round(pl["keep_pot"]),
                            "reserve_pot": round(pl["reserve_pot"]), "total": round(pl["total"]),
                            "saving_vs_do_nothing": round(pl["do_nothing_total"] - pl["total"])})
    print(f"[6] budget: expected replacement cost ${budget_check['expected_replacement_cost']:,}, 90% reserve "
          f"${budget_check['reserve_90']:,} (simulation ${budget_check['monte_carlo_90']:,}), actual ${budget_check['actual_replacement_cost']:,}; "
          f"plan keeps {len(demo_plan['chosen'])} employees, total ${demo_plan['total']:,.0f} vs ${demo_plan['do_nothing_total']:,.0f} doing nothing")

    leaver_error = abs(p_test.sum() - y_te.sum()) / y_te.sum()
    gate_results = {
        "min_test_accuracy": champ["test"]["accuracy"] >= GATES["min_test_accuracy"],
        "max_overfit_gap": champ["test_gap"] <= GATES["max_overfit_gap"],
        "min_beats_baseline": champ["test"]["accuracy"] - baseline >= GATES["min_beats_baseline"],
        "max_leaver_count_error": bool(leaver_error <= GATES["max_leaver_count_error"]),
    }
    print(f"[7] quality gates: {gate_results}")

    # ---------------- Export for PHP ----------------
    spec, model = export_model(champion, pipe, numeric, CATEGORICAL, X_tr)
    parity = float(np.max(np.abs(json_predict(spec, model, engineer(X_te)) - p_test)))
    if parity > 1e-6:
        raise SystemExit(f"Export parity failed: max diff {parity}")
    print(f"[8] JSON export parity with sklearn: max diff {parity:.2e}")

    def is_whole(c):  # True when every value of the column is a whole number (e.g. MonthlyIncome)
        return bool(np.all(np.equal(np.mod(X_all[c], 1), 0)))
    # "typical employee" = most common category / median number; medians of whole-number columns are
    # rounded (a median of 5004.5 dollars would be rejected by the API's whole-number check)
    defaults = {c: (X_tr[c].mode()[0] if c in CATEGORICAL else
                    float(round(X_tr[c].median())) if is_whole(c) else float(X_tr[c].median())) for c in raw_inputs}
    schema = {c: ({"type": "category", "values": sorted(X_tr[c].unique().tolist())} if c in CATEGORICAL else
                  {"type": "number", "min": float(X_all[c].min()), "max": float(X_all[c].max()),
                   "integer": bool(np.all(np.equal(np.mod(X_all[c], 1), 0)))}) for c in raw_inputs}
    drift_ref = {}
    for c in [c for c in raw_inputs if c not in CATEGORICAL]:
        edges = np.unique(np.quantile(X_tr[c], np.linspace(0, 1, 11)))
        counts = np.histogram(X_tr[c], bins=edges)[0]
        drift_ref[c] = {"edges": edges.tolist(), "share": (counts / counts.sum()).tolist()}

    version = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    report = {
        "project": "CertiHR - Attrition prediction with Keep-or-Replace budget planning",
        "version": version, "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "data": data_info, "split": {"train": len(X_tr), "test": len(X_te), "test_size": TEST_SIZE, "seed": SEED, "stratified": True},
        "features": {"raw_inputs": raw_inputs, "dropped": DROP, "engineered": ENGINEERED, "categorical": CATEGORICAL,
                     "numeric_after_fe": numeric, "model_inputs_after_one_hot": len(numeric) + sum(len(c) for c in spec["categories"])},
        "selection": {"rule": "Eligible: CV ROC-AUC within 1 standard error of the best, CV accuracy >= 75% and above the "
                              "majority baseline, and CV overfitting gap (train - validation accuracy) <= 5 points. "
                              "Champion: the simplest eligible model (LR < Decision Tree < Random Forest < Gradient Boosting). "
                              "The test set is never used for selection.",
                      "best_cv_model": best_name, "standard_error": round(se, 4), "eligible": eligible, "champion": champion},
        "models": comparison, "champion": champion, "baseline_accuracy": baseline,
        "champion_test": champ["test"], "champion_ci_accuracy": bootstrap_ci(y_te, p_test),
        "gates": {"thresholds": GATES, "passed": gate_results, "all_passed": all(gate_results.values()),
                  "leaver_count_error": round(float(leaver_error), 4)},
        "budget": {"settings": BUDGET, "test_check": budget_check, "cv_fold_checks": fold_checks,
                   "demo_plan": {"employees": len(demo_plan["chosen"]), "keep_pot": round(demo_plan["keep_pot"]),
                                 "reserve_pot": round(demo_plan["reserve_pot"]), "total": round(demo_plan["total"]),
                                 "do_nothing_total": round(demo_plan["do_nothing_total"])},
                   "sensitivity": sensitivity},
        "parity_max_diff": parity, "seconds": round(time.time() - t0, 1),
    }
    bundle = {"version": version, "champion": champion, "threshold": 0.5, "bands": BANDS, "raw_inputs": raw_inputs,
              "schema": schema, "defaults": defaults, "preprocess": spec, "model": model, "drift_reference": drift_ref,
              "budget": BUDGET, "z": {str(k): v for k, v in Z.items()}}
    order = np.argsort(-p_test)
    def row(i):
        return {k: (v.item() if hasattr(v, "item") else v) for k, v in X_te.iloc[i].to_dict().items()}
    fixtures = {"employees": [{"input": row(i), "probability": float(p_test[i])}
                              for i in list(order[:10]) + list(order[-5:]) + list(range(10))],
                # every test employee with the sklearn probability, so PHP can check the planner without the ML service
                "team": [{"id": f"E{1000 + i}", "record": row(i), "probability": float(p_test[i])} for i in range(len(X_te))],
                "plan": {"keep_pot": demo_plan["keep_pot"], "reserve_pot": demo_plan["reserve_pot"], "total": demo_plan["total"],
                         "do_nothing_total": demo_plan["do_nothing_total"], "employees": len(demo_plan["chosen"])}}
    demo = X_te.copy()
    demo.insert(0, "EmployeeId", [f"E{1000 + i}" for i in range(len(demo))])

    MODELS.mkdir(exist_ok=True)
    joblib.dump(pipe, MODELS / "model.joblib")                     # the real sklearn model used by the ML service
    (MODELS / "model.json").write_text(json.dumps(bundle))          # metadata + exported weights (portable copy)
    (MODELS / "report.json").write_text(json.dumps(report, indent=2))
    (MODELS / "test_fixtures.json").write_text(json.dumps(fixtures["employees"], indent=1))  # for ML service tests
    if PHP_TESTS.parent.exists():                                   # skipped inside the ML image (no PHP folder)
        PHP_TESTS.mkdir(exist_ok=True)
        (PHP_TESTS / "fixtures.json").write_text(json.dumps(fixtures, indent=1))
        meta_keys = ["version", "champion", "threshold", "bands", "raw_inputs", "schema", "defaults", "drift_reference", "budget"]
        (PHP_TESTS / "metadata.json").write_text(json.dumps({k: bundle[k] for k in meta_keys}, indent=1))  # = GET /metadata
        PHP_SEED.mkdir(exist_ok=True)
        demo.to_csv(PHP_SEED / "employees.csv", index=False)          # held-out employees = demo HR records

    reg_path = MODELS / "registry.json"
    registry = json.loads(reg_path.read_text()) if reg_path.exists() else []
    passed = all(gate_results.values())
    for entry in registry:
        if passed and entry["status"] == "production":
            entry["status"] = "archived"
    registry.append({"version": version, "trained_at": report["trained_at"], "champion": champion,
                     "data_sha256": data_info["sha256"][:16], "test_accuracy": champ["test"]["accuracy"],
                     "test_auc": champ["test"]["roc_auc"], "overfit_gap": champ["test_gap"],
                     "leaver_count_error": round(float(leaver_error), 4), "gates_passed": passed,
                     "status": "production" if passed else "rejected"})
    reg_path.write_text(json.dumps(registry[-20:], indent=2))
    print(f"[9] saved models/model.joblib + model.json (version {version}), report, registry, fixtures in {report['seconds']}s")
    if not passed:
        sys.exit("QUALITY GATE FAILED - model not promoted")


if __name__ == "__main__":
    main()
