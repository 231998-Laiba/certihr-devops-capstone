"""Shared data rules and feature engineering for CertiHR.

Both the training script (training/train.py) and the prediction API (app.py)
import this file, so the model is always fed features computed the same way.
The saved scikit-learn pipeline (models/model.joblib) refers to `engineer`
by its module path, which is why it lives in an importable package.
"""
from __future__ import annotations  # allows modern type hints on older Python versions

import hashlib  # used to fingerprint the dataset file (MLOps traceability)
from pathlib import Path  # file paths that work on Windows and Linux

import numpy as np  # numeric helper (log of income)
import pandas as pd  # tabular data

TARGET = "Attrition"  # column we predict: "Yes" = the employee left
# Columns removed before training: three are the same for every employee, one is only an ID
DROP = ["EmployeeCount", "Over18", "StandardHours", "EmployeeNumber"]
# Text columns that are one-hot encoded
CATEGORICAL = ["BusinessTravel", "Department", "EducationField", "Gender", "JobRole", "MaritalStatus", "OverTime"]
# 1-4 survey answers that are averaged into one satisfaction score
SURVEY = ["EnvironmentSatisfaction", "JobSatisfaction", "RelationshipSatisfaction", "JobInvolvement", "WorkLifeBalance"]
# Names of the 7 new features created by engineer()
ENGINEERED = ["TenureRatio", "PromotionGap", "IncomePerLevel", "SatisfactionIndex", "JobHopRate",
              "ManagerStability", "LogIncome"]
# Risk levels shown to HR: below 30% Low, 30-60% Medium, 60% or more High
BANDS = {"low": 0.30, "high": 0.60}


def validate_data(df: pd.DataFrame, csv_path: Path) -> dict:
    """Stop the pipeline if the raw dataset breaks a basic rule (data validation step)."""
    problems = []  # collect every problem so they are reported together
    if df.shape[1] != 35:  # the IBM HR file has exactly 35 columns
        problems.append(f"expected 35 columns, got {df.shape[1]}")
    if df.isna().sum().sum():  # any empty cell
        problems.append("missing values found")
    if df.duplicated().sum():  # the same row twice
        problems.append("duplicate rows found")
    if set(df[TARGET].unique()) != {"Yes", "No"}:  # the target must only contain Yes/No
        problems.append("target must be Yes/No")
    if (df["MonthlyIncome"] <= 0).any() or not df["JobLevel"].between(1, 5).all():  # impossible values
        problems.append("income must be positive and job level 1-5")
    if problems:  # fail loudly: training on broken data is worse than not training
        raise SystemExit("DATA VALIDATION FAILED: " + "; ".join(problems))
    return {"rows": int(len(df)), "columns": int(df.shape[1]), "missing": 0, "duplicates": 0,
            "left": int((df[TARGET] == "Yes").sum()), "stayed": int((df[TARGET] == "No").sum()),
            "sha256": hashlib.sha256(csv_path.read_bytes()).hexdigest()}  # fingerprint of the exact file used


def engineer(df: pd.DataFrame) -> pd.DataFrame:
    """Add 7 features. Each uses only the same row, so no information leaks from other employees."""
    out = df.copy()  # never change the caller's table
    out["TenureRatio"] = out["YearsAtCompany"] / (out["TotalWorkingYears"] + 1)  # share of career spent here
    out["PromotionGap"] = out["YearsSinceLastPromotion"] / (out["YearsAtCompany"] + 1)  # waiting for promotion
    out["IncomePerLevel"] = out["MonthlyIncome"] / out["JobLevel"]  # pay compared with seniority
    out["SatisfactionIndex"] = out[SURVEY].mean(axis=1)  # average of the 5 survey answers
    out["JobHopRate"] = out["NumCompaniesWorked"] / (out["TotalWorkingYears"] + 1)  # how often they switch jobs
    out["ManagerStability"] = out["YearsWithCurrManager"] / (out["YearsAtCompany"] + 1)  # time with current manager
    out["LogIncome"] = np.log(out["MonthlyIncome"])  # income on a log scale (reduces skew)
    return out
