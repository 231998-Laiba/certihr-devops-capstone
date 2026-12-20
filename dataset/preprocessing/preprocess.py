"""Dataset preprocessing for CertiHR (reproduces the data steps of the research pipeline).

Steps
  1. Load the raw IBM HR file and VALIDATE it (35 columns, no missing values, no duplicates, valid ranges)
  2. CLEAN: drop the 3 constant columns and the ID column
  3. ENGINEER 7 features (row by row, so nothing leaks between employees)
  4. SPLIT 80% train / 20% test, stratified on Attrition, seed 42 (the same split as training)
  5. SAVE processed CSV files + a JSON summary into dataset/processed/

Scaling and one-hot encoding are NOT done here: they are fitted on the training split only,
inside the scikit-learn pipeline in ml-service/training/train.py (this prevents data leakage).

Run inside the ML image (same library versions as the model):
    docker run --rm -v "${PWD}:/repo" -w /repo certihr/ml-service:v1.0.0 python dataset/preprocessing/preprocess.py
"""
import json
import sys
from pathlib import Path

import pandas as pd
from sklearn.model_selection import train_test_split

ROOT = Path(__file__).resolve().parents[2]                    # repository root
sys.path.insert(0, str(ROOT / "ml-service"))                  # share the exact feature code of the model
from certihr_ml.features import DROP, ENGINEERED, TARGET, engineer, validate_data  # noqa: E402

RAW = ROOT / "dataset" / "WA_Fn-UseC_-HR-Employee-Attrition.csv"
OUT = ROOT / "dataset" / "processed"


def main() -> None:
    df = pd.read_csv(RAW)                                     # 1. load
    info = validate_data(df, RAW)                             #    and validate (stops on bad data)
    clean = df.drop(columns=DROP)                             # 2. remove constant / ID columns
    features = engineer(clean)                                # 3. add the 7 engineered features
    y = (features[TARGET] == "Yes").astype(int)
    train, test = train_test_split(features, test_size=0.20, stratify=y, random_state=42)  # 4. split
    OUT.mkdir(exist_ok=True)
    train.to_csv(OUT / "train.csv", index=False)              # 5. save
    test.to_csv(OUT / "test.csv", index=False)
    summary = {"raw": info, "dropped_columns": DROP, "engineered_features": ENGINEERED,
               "columns_after_preprocessing": features.shape[1],
               "train_rows": len(train), "test_rows": len(test),
               "train_attrition_rate": round(float((train[TARGET] == "Yes").mean()), 4),
               "test_attrition_rate": round(float((test[TARGET] == "Yes").mean()), 4)}
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
