# Data dictionary: IBM HR Analytics Employee Attrition & Performance

**File:** `dataset/WA_Fn-UseC_-HR-Employee-Attrition.csv` (227 KB, so the full dataset is in the repository).  
**Source:** IBM HR Analytics Employee Attrition & Performance (fictional data created by IBM data scientists), distributed on Kaggle: https://www.kaggle.com/datasets/pavansubhasht/ibm-hr-analytics-attrition-dataset  
**Size:** 1470 employees, 35 columns, no missing values, no duplicate rows.  
**Target:** `Attrition`: 237 employees left (16.1%), 1233 stayed.

| Column | Type | Values in the data | Meaning | Used by the model |
|---|---|---|---|---|
| `Age` | integer | 18 - 60 | Age in years | yes |
| `Attrition` | category | No, Yes | TARGET: did the employee leave? (Yes/No) | target |
| `BusinessTravel` | category | Non-Travel, Travel_Frequently, Travel_Rarely | How often the employee travels for work | yes |
| `DailyRate` | integer | 102 - 1499 | Daily pay rate | yes |
| `Department` | category | Human Resources, Research & Development, Sales | Department | yes |
| `DistanceFromHome` | integer | 1 - 29 | Distance from home to work | yes |
| `Education` | integer | 1 - 5 | Education level: 1 Below College, 2 College, 3 Bachelor, 4 Master, 5 Doctor | yes |
| `EducationField` | category | Human Resources, Life Sciences, Marketing, Medical, Other, Technical Degree | Field of education | yes |
| `EmployeeCount` | integer | 1 - 1 | Always 1 (constant, dropped) | dropped |
| `EmployeeNumber` | integer | 1 - 2068 | Employee ID (identifier, dropped) | dropped |
| `EnvironmentSatisfaction` | integer | 1 - 4 | Survey: satisfaction with the work environment (1 Low - 4 Very high) | yes |
| `Gender` | category | Female, Male | Gender | yes |
| `HourlyRate` | integer | 30 - 100 | Hourly pay rate | yes |
| `JobInvolvement` | integer | 1 - 4 | Survey: job involvement (1 Low - 4 Very high) | yes |
| `JobLevel` | integer | 1 - 5 | Seniority level (1-5) | yes |
| `JobRole` | category | Healthcare Representative, Human Resources, Laboratory Technician, Manager, Manufacturing Director, Research Director, Research Scientist, Sales Executive, Sales Representative | Job role | yes |
| `JobSatisfaction` | integer | 1 - 4 | Survey: job satisfaction (1 Low - 4 Very high) | yes |
| `MaritalStatus` | category | Divorced, Married, Single | Marital status | yes |
| `MonthlyIncome` | integer | 1009 - 19999 | Monthly income | yes |
| `MonthlyRate` | integer | 2094 - 26999 | Monthly pay rate | yes |
| `NumCompaniesWorked` | integer | 0 - 9 | Number of previous employers | yes |
| `Over18` | category | Y | Always 'Y' (constant, dropped) | dropped |
| `OverTime` | category | No, Yes | Works overtime (Yes/No) | yes |
| `PercentSalaryHike` | integer | 11 - 25 | Last salary increase (%) | yes |
| `PerformanceRating` | integer | 3 - 4 | Performance rating (3 Excellent, 4 Outstanding in this data) | yes |
| `RelationshipSatisfaction` | integer | 1 - 4 | Survey: satisfaction with work relationships (1-4) | yes |
| `StandardHours` | integer | 80 - 80 | Always 80 (constant, dropped) | dropped |
| `StockOptionLevel` | integer | 0 - 3 | Stock option level (0-3) | yes |
| `TotalWorkingYears` | integer | 0 - 40 | Total years of work experience | yes |
| `TrainingTimesLastYear` | integer | 0 - 6 | Number of trainings last year | yes |
| `WorkLifeBalance` | integer | 1 - 4 | Survey: work-life balance (1 Bad - 4 Best) | yes |
| `YearsAtCompany` | integer | 0 - 40 | Years at this company | yes |
| `YearsInCurrentRole` | integer | 0 - 18 | Years in the current role | yes |
| `YearsSinceLastPromotion` | integer | 0 - 15 | Years since the last promotion | yes |
| `YearsWithCurrManager` | integer | 0 - 17 | Years with the current manager | yes |

## Engineered features (created in `ml-service/certihr_ml/features.py`)

| Feature | Formula | Idea |
|---|---|---|
| `TenureRatio` | YearsAtCompany / (TotalWorkingYears + 1) | share of the career spent at this company |
| `PromotionGap` | YearsSinceLastPromotion / (YearsAtCompany + 1) | waiting long for a promotion |
| `IncomePerLevel` | MonthlyIncome / JobLevel | pay compared with seniority |
| `SatisfactionIndex` | mean of the 5 survey answers | overall satisfaction |
| `JobHopRate` | NumCompaniesWorked / (TotalWorkingYears + 1) | how often the person changes jobs |
| `ManagerStability` | YearsWithCurrManager / (YearsAtCompany + 1) | time with the same manager |
| `LogIncome` | log(MonthlyIncome) | income on a log scale (less skewed) |

## Preprocessing summary

1. **Validation** (`validate_data`): 35 columns, no missing values, no duplicates, Attrition is Yes/No. The pipeline stops if a rule is broken.
2. **Cleaning:** the 3 constant columns and the ID are dropped, leaving 30 inputs.
3. **Feature engineering:** 7 features are added row by row (no information leaks between employees).
4. **Split:** 80% train (1,176) / 20% test (294), stratified on Attrition, seed 42.
5. **Scaling and encoding:** `StandardScaler` for numbers and `OneHotEncoder` for categories, fitted on the training split only inside the scikit-learn pipeline, giving 58 model inputs.

`preprocessing/preprocess.py` reproduces steps 1-4 and writes `processed/train.csv`, `processed/test.csv` and `processed/summary.json`.
