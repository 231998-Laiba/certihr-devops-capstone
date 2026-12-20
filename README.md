# CertiHR: Intelligent Employee Retention & Workforce Decisions

CertiHR is an HR web app. It predicts which employees are likely to leave, explains why, and plans
next year's retention budget with the **Keep-or-Replace Budget Planner** (the research novelty).
It is built and shipped with a complete DevOps toolchain: GitHub Actions CI/CD, Docker images,
Docker Compose, end-to-end tests, AWS EC2 deployment and Ansible configuration management.

> DevOps Lab Semester VII capstone. Everything in this README was run on a real machine, and the
> outputs are in `docs/evidence/`. The AWS EC2 deployment is the only manual step: it needs your own
> AWS account (see [section 13](#13-aws-ec2-deployment)). Live: http://16.178.87.234/

---

## Contents

1. [Problem and solution](#1-problem-and-solution)
2. [Research novelty: Keep-or-Replace Budget Planner](#2-research-novelty-keep-or-replace-budget-planner)
3. [System architecture](#3-system-architecture)
4. [Technology stack](#4-technology-stack)
5. [Repository structure](#5-repository-structure)
6. [Dataset](#6-dataset)
7. [Machine-learning pipeline and results](#7-machine-learning-pipeline-and-results)
8. [The web app (7 sections)](#8-the-web-app-7-sections)
9. [REST API](#9-rest-api)
10. [Run it locally](#10-run-it-locally)
11. [Tests](#11-tests)
12. [CI/CD pipelines (GitHub Actions)](#12-cicd-pipelines-github-actions)
13. [AWS EC2 deployment](#13-aws-ec2-deployment)
14. [Ansible configuration management](#14-ansible-configuration-management)
15. [Configuration and security](#15-configuration-and-security)
16. [Troubleshooting, limitations, submission checklist and demo script](#16-troubleshooting-limitations-submission-checklist-and-demo-script)

---

## 1. Problem and solution

When an employee leaves, the company pays to hire and train a replacement: roughly 50–100% of a
year's salary, depending on seniority. HR teams usually know too late who will leave and have no
clear way to decide **how much money** to ask for next year.

CertiHR answers three questions:

| Question | How CertiHR answers it |
|---|---|
| Who is likely to leave? | A trained Logistic Regression model gives each employee a chance of leaving (Low < 30%, Medium 30–60%, High ≥ 60%). |
| Why? | The 5 inputs that raise that person's risk the most, compared with a typical employee. |
| How much budget do we need? | The Keep-or-Replace planner splits the budget into retention packages and a hiring reserve, and finds the smallest total. |

## 2. Research novelty: Keep-or-Replace Budget Planner

Most attrition projects stop at "this employee is high risk". CertiHR turns the predictions into a
**budget with a guarantee**:

- **Pot 1, retention packages.** Offer a package (default 10% of annual salary) to a person when it
  costs less than the loss it prevents: `package cost < risk × effectiveness × replacement cost`.
- **Pot 2, hiring reserve.** Money to replace the people who still leave. Each person leaves or not
  (a Bernoulli event with the model's probability), so the total replacement cost has
  `mean = Σ p·c` and `sd = √Σ p(1−p)c²`. The reserve is `mean + z·sd`, where `z = 1.28` means it is
  enough in 90% of years.
- Packages are added best-value first. The planner stops where **Pot 1 + Pot 2 is lowest**.

Results on the 294 held-out test employees (default settings, from `ml-service/models/report.json`):

| | Value |
|---|---|
| Expected replacement cost if nobody is retained | $1,387,479 |
| 90% reserve (normal formula) / Monte-Carlo check | $1,752,915 / $1,770,487 (1.0% apart) |
| Real replacement cost of the people who actually left | $1,580,781, which the 90% reserve **covers** |
| Reserve with a flat company-wide rate (naive method) | $3,255,626 |
| Plan: keep 14 people ($60,251) + reserve $1,677,159 | **$1,737,410** vs $1,752,915 doing nothing |
| 90% reserve covered the real cost in the 5 cross-validation folds | 4 of 5 folds |

The sensitivity analysis shows the planner is honest. With a weak package (10% effectiveness) it
buys **no** packages and recommends the reserve only. At 50% effectiveness it keeps 38 people and saves $104,834.

## 3. System architecture

```
                         Docker Compose project "certihr" — bridge network certihr-net
  Browser ──HTTP:80──▶ ┌──────────────────────┐   /api/*   ┌────────────────────────┐  HTTP:5000  ┌──────────────────────┐
                       │ frontend             │──────────▶ │ backend-php            │───────────▶ │ ml-service           │
                       │ Nginx 1.27 + Angular │            │ PHP 8.3 + Apache       │             │ Python 3.12, Flask,  │
                       │ (static SPA, proxy)  │            │ REST API, auth, SQLite │             │ gunicorn, sklearn    │
                       └──────────────────────┘            └──────────┬─────────────┘             └──────────────────────┘
                              port 80 public              port 8080 public │ volume certihr-data        port 5000 internal only
                                                                       ▼
                                                              certihr.sqlite (users, sessions,
                                                              employees, predictions)
```

- The **frontend** container serves the built Angular app and forwards `/api/` to `backend-php`
  (same origin, so the browser never needs CORS in production).
- The **backend-php** container checks every input, handles login, stores records and assessments in SQLite,
  runs the budget planner and calls the ML service using its Docker DNS name `http://ml-service:5000`.
- The **ml-service** container loads `models/model.joblib`, the complete scikit-learn pipeline
  (feature engineering → scaling/one-hot → Logistic Regression), and is reachable only inside the network.
- Start-up order is controlled with healthchecks: ML healthy → PHP starts → PHP healthy → Nginx starts.

## 4. Technology stack

| Layer | Technology |
|---|---|
| Frontend | Angular 21 (standalone components, signals), TypeScript, ESLint 9 + angular-eslint, Vitest, Nginx 1.27-alpine |
| Backend | PHP 8.3, Apache, Composer (PSR-4), PDO SQLite, PHPUnit 11, PHPStan level 5 |
| ML service | Python 3.12, scikit-learn 1.9.1, pandas 3.0.6, numpy 2.5.4, Flask 3.1.2, gunicorn 23, pytest |
| Containers | Docker, multi-stage Dockerfiles, Docker Compose v2, named volume, bridge network |
| CI/CD | GitHub Actions: `backend-ci.yml`, `frontend-ci.yml`, `integration-e2e.yml` |
| Cloud | AWS EC2, Ubuntu 24.04, security group, SSH key pair |
| Configuration | Ansible with the `community.docker.docker` connection plugin |

## 5. Repository structure

```
semester-research-devops/
├── backend-php/            PHP REST API (src/, public/index.php, tests/, Dockerfile, composer.json, phpstan.neon, phpunit.xml)
├── ml-service/             Python ML service (app.py, certihr_ml/features.py, training/train.py, models/, tests/, Dockerfile)
├── frontend/               Angular app (src/app/pages/*, nginx.conf, Dockerfile, eslint.config.js)
├── dataset/
│   ├── WA_Fn-UseC_-HR-Employee-Attrition.csv   raw IBM HR dataset (1,470 rows)
│   ├── data_dictionary.md                       every column explained
│   ├── preprocessing/preprocess.py              validation, cleaning, feature engineering, 80/20 split
│   └── processed/                               train.csv, test.csv, summary.json (output of preprocess.py)
├── ansible/                inventory.ini, install_monitoring.yml, ansible.cfg, Dockerfile (control node), run.ps1
├── .github/workflows/      backend-ci.yml, frontend-ci.yml, integration-e2e.yml
├── tests/e2e/test_e2e.py   end-to-end tests against the running Compose stack
├── deploy/ec2-setup.sh     one-time EC2 instance setup script
├── docs/                   aws-ec2-deployment.md, evidence/ (real command outputs)
├── paper/                  research manuscript (main.tex + Journal_Manuscript.pdf, to be added)
├── compose.yaml            the whole platform in one file
├── .env.example            configuration template (copy to .env)
└── README.md
```

## 6. Dataset

**IBM HR Analytics Employee Attrition & Performance**: 1,470 employees, 35 columns, 237 leavers
(16.1%). It is fictional data created by IBM, available on
[Kaggle](https://www.kaggle.com/datasets/pavansubhasht/ibm-hr-analytics-attrition-dataset).
The file is small (227 KB), so the full dataset is committed in `dataset/`.

- `dataset/data_dictionary.md`: every column, its type, its range and its meaning, plus the 7 engineered features.
- `dataset/preprocessing/preprocess.py`: validates the data, drops 3 constant columns and the ID,
  adds the 7 engineered features and makes the stratified 80/20 split (seed 42). It writes `dataset/processed/`.

```powershell
docker run --rm -v "${PWD}:/repo" -w /repo certihr/ml-service:v1.0.0 python dataset/preprocessing/preprocess.py
```

## 7. Machine-learning pipeline and results

`ml-service/training/train.py` does the whole pipeline in one run (about 35 seconds):

1. **Validate** the CSV: 35 columns, no missing values, no duplicates, valid labels. The SHA-256 of the file is recorded.
2. **Clean** the data: drop `EmployeeCount`, `Over18`, `StandardHours` (constant) and `EmployeeNumber` (ID).
3. **Engineer 7 features**: TenureRatio, PromotionGap, IncomePerLevel, SatisfactionIndex, JobHopRate, ManagerStability, LogIncome.
4. **Split** the data 80/20, stratified: 1,176 train / 294 test. The test set is used only once, at the end.
5. **Preprocess** inside the pipeline: StandardScaler + OneHotEncoder, fitted on training folds only (no leakage), giving 58 inputs.
6. **Train 4 models**, each with 5-fold cross-validated grid search.
7. **Select** the champion with a written rule: CV AUC within 1 standard error of the best, CV accuracy ≥ 75%,
   above the majority baseline, overfitting gap ≤ 5 points. Among eligible models the **simplest** wins.
8. **Quality gates** run before release: test accuracy ≥ 75%, train–test gap ≤ 5 points, beats the baseline,
   predicted leaver count within 25% of the real count.

| Model | CV AUC | CV accuracy | CV gap | Test accuracy | Test AUC |
|---|---|---|---|---|---|
| **Logistic Regression (champion)** | **0.846** | **89.7%** | 1.7 pts | **86.7%** | **0.822** |
| Decision Tree | 0.725 | 84.4% | 2.7 pts | 83.0% | 0.763 |
| Random Forest | 0.819 | 86.5% | 2.5 pts | 83.3% | 0.775 |
| Gradient Boosting | 0.831 | 87.8% | 2.4 pts | 85.4% | 0.795 |

Champion on the test set: accuracy 86.7% (95% CI 82.7–90.8%), majority baseline 84.0%, train–test
gap 4.5 points, MCC 0.41, Brier score 0.097, and 43.7 predicted vs 47 real leavers. **All 4 gates passed.**

Honest limitation: recall for leavers is 34% at the 50% threshold. The planner therefore uses the
**probabilities** (which are well calibrated: 43.7 vs 47), not hard yes/no labels.

Retrain (inside the ML image, so the library versions match production):

```powershell
docker build -t certihr-ml-train ml-service
docker run --rm -u root -v "${PWD}:/repo" -w /repo/ml-service certihr-ml-train python training/train.py
```

## 8. The web app (7 sections)

| Section | What it shows |
|---|---|
| Executive Dashboard | KPIs (employees, high risk, expected leavers, replacement cost, budget to ask for), risk donut, budget split, top-risk table |
| Employee Intelligence | Searchable/filterable employee table with live risk, add/delete records, CSV export, profile pages with risk gauge, keep-or-replace advice and risk factors |
| Attrition Risk Analysis | Form with the 30 model inputs → prediction, explanation, keep-or-replace advice; save the assessment to the database |
| Retention Budget Planner | The novelty: settings sliders, Pot 1 / Pot 2, total-budget curve, list of people to keep |
| Team Analytics | Per-department headcount, risk mix and replacement cost; CSV upload for a team with drift check |
| Model Performance | Pipeline steps, the 4-model comparison, quality gates, model registry |
| DevOps & System Health | Live health of the 3 containers and the database, version/commit/host, request journey, CI/CD pipeline |

Login is required for everything except the sign-in page. Passwords are stored with bcrypt, and
sessions use random tokens that expire after 8 hours.

## 9. REST API

Base URL: `http://localhost:8080/api` (direct) or `http://localhost/api` (through Nginx).
All responses are JSON. Every route except the first three needs `Authorization: Bearer <token>`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | status of the API, database and ML service |
| POST | `/auth/register` | create an account `{name, email, password}` → 201 + token |
| POST | `/auth/login` | `{email, password}` → token (401 when wrong) |
| GET | `/auth/me` · POST `/auth/logout` | current user · end the session |
| GET | `/schema` | input fields, allowed values, typical values, model version |
| GET / POST | `/employees` | list with filters `q, department, risk, overtime` · create a record |
| GET / DELETE | `/employees/{id}` | one record with prediction, drivers and advice · delete |
| POST | `/predict` | `{record, save?, label?, employee_id?}` → probability, risk band, drivers, advice |
| GET | `/predictions` | the user's saved assessments |
| POST | `/plan` | Keep-or-Replace plan for the database (or an uploaded list) with custom settings |
| POST | `/batch` | score an uploaded CSV team + data drift report |
| GET | `/analytics/departments` | department statistics |
| GET | `/report` · `/registry` · `/system` | training report · model registry · deployment info |

Errors: 400 bad JSON, 401 not logged in, 404 not found, 409 email exists, 422 invalid fields (with a list of messages), 502 ML service unavailable.
CORS: only origins in `CORS_ALLOWED_ORIGINS` get `Access-Control-Allow-Origin`, and preflight `OPTIONS` returns 204.

## 10. Run it locally

**Prerequisites:** Docker Desktop (Windows/macOS) or Docker Engine + Compose plugin (Ubuntu) and Git. Nothing else is needed: PHP, Node and Python run inside containers.

Windows PowerShell:

```powershell
git clone <your-repository-url> semester-research-devops
```
```powershell
cd semester-research-devops
```
```powershell
Copy-Item .env.example .env
```
```powershell
docker compose up -d --build
```
```powershell
docker compose ps
```

Ubuntu:

```bash
git clone <your-repository-url> semester-research-devops && cd semester-research-devops
cp .env.example .env
docker compose up -d --build
docker compose ps
```

Open **http://localhost/** → *Create account* → sign in. The API health check is at http://localhost:8080/api/health.
If port 80 is busy on Windows, set `FRONTEND_PORT=8081` in `.env` and open http://localhost:8081/.

Useful commands: `docker compose logs -f backend-php`, `docker compose restart`, `docker compose down`
(keeps the database), `docker compose down -v` (also deletes the database volume).

Frontend development with live reload (with the stack running for the API): `cd frontend; npm ci; npm start` → http://localhost:4200.

## 11. Tests

| Suite | Command | Result on 20 Dec 2026 |
|---|---|---|
| ML service (pytest) | `docker run --rm certihr/ml-service:v1.0.0 python -m pytest -q` | 5 passed |
| PHP syntax | `php -l` on every file (in CI) | no errors |
| PHP static analysis | `vendor/bin/phpstan analyse` | level 5, no errors |
| PHP unit + route tests | `vendor/bin/phpunit` | 31 tests, 124 assertions, OK |
| Frontend lint / types | `npm run lint` · `npm run typecheck` | 0 problems · clean |
| Frontend unit tests | `npm test` | 9 passed |
| Frontend build | `npm run build` | success |
| **End-to-end** | `python tests/e2e/test_e2e.py` (stack running) | **33 passed, 0 failed** |
| Ansible | `.\ansible\run.ps1` twice | run 1 changed=1 per container, run 2 changed=0 (idempotent) |

Without local PHP, run the PHP checks in a container:

```powershell
docker run --rm -v "${PWD}/backend-php:/app" -w /app composer:2 install
```
```powershell
docker run --rm -v "${PWD}/backend-php:/app" -w /app php:8.3-apache vendor/bin/phpunit
```

The E2E suite checks the health of the 3 services and Nginx, the CORS preflight, register/login (including
wrong password, duplicate email and invalid input), record listing, filtering and details, inference with
explanation, saving and listing results, record create/delete, the budget planner (matches the Python
numbers within $1) and logout. It exits with code 1 if any check fails, which blocks deployment.

## 12. CI/CD pipelines (GitHub Actions)

| Workflow | Runs when | Steps |
|---|---|---|
| `backend-ci.yml` | files in `backend-php/**` change | setup PHP 8.3 → `composer install` → `php -l` → PHPStan → PHPUnit → upload JUnit report + production package |
| `frontend-ci.yml` | files in `frontend/**` change | Node 22 → `npm ci` → ESLint → type check → Vitest → production build → upload `dist` |
| `integration-e2e.yml` | every push / PR to `main` or `develop` | ML pytest → `docker compose up -d --build` → wait for healthy → E2E tests → Ansible (twice, idempotency check) → logs on failure → **deploy to EC2 only if E2E passed** (`needs: e2e`, main only) |

The two CI workflows are path-filtered, so a frontend failure never marks the backend red, and the other way round.
Branching strategy: `main` (released), `develop` (integration), `feature/*` (one feature per branch, merged into `develop` by pull request).

## 13. AWS EC2 deployment

Full guide: [docs/aws-ec2-deployment.md](docs/aws-ec2-deployment.md). In short: launch Ubuntu 24.04
(`t3.small`), create the `certihr-key` key pair and open ports 22 (your IP), 80, 443 and 8080 in the
security group. Then SSH in and run `deploy/ec2-setup.sh`, which installs Docker and Compose, writes
`.env` with the public IP in CORS and starts the stack. Automatic deploys need the
`EC2_HOST`, `EC2_USER` and `EC2_SSH_KEY` secrets.

**Status: deployed** on 21 Dec 2026: free-tier `t3.small`, Ubuntu 24.04, region ap-southeast-2 (Sydney), created from AWS CloudShell with `deploy/aws-launch.sh`.
Public URL: **http://16.178.87.234/**, API: http://16.178.87.234:8080/api/health. E2E against the public IP: 33/33. Ansible on EC2: changed=1, then changed=0.
Cleanup after grading: run `deploy/aws-cleanup.sh` in CloudShell.

## 14. Ansible configuration management

`ansible/inventory.ini` lists the 3 running containers with `ansible_connection=community.docker.docker`,
so Ansible works through `docker exec` and needs no SSH inside the containers. `ansible/install_monitoring.yml`:

1. detects the package manager (apt on the Debian-based PHP/ML images, apk on Alpine Nginx);
2. installs `curl` and `htop` **only if missing**, and reports `changed` only when it installed something;
3. verifies both tools run (`failed_when` on a non-zero exit code) and prints their versions.

Run it on Windows without installing Ansible (a control-node container with the Docker socket mounted):

```powershell
.\ansible\run.ps1
```

Run it on Ubuntu with Ansible installed (`pip install ansible-core docker` + `ansible-galaxy collection install community.docker`):

```bash
cd ansible && ansible-playbook -i inventory.ini install_monitoring.yml
```

Real output: `docs/evidence/ansible-run-1.txt` (changed=1 on all 3) and `ansible-run-2.txt` (changed=0, idempotent).

## 15. Configuration and security

| Variable (`.env`) | Default | Meaning |
|---|---|---|
| `IMAGE_TAG` | `v1.0.0` | version tag for all 3 images (each is also tagged `latest`) |
| `APP_ENV` | `production` | shown on the DevOps page |
| `GIT_COMMIT` | `unknown` | filled in by CI / the EC2 script |
| `FRONTEND_PORT` / `BACKEND_PORT` | `80` / `8080` | host ports |
| `CORS_ALLOWED_ORIGINS` | `http://localhost,http://localhost:4200` | browser origins allowed to call the API |
| `SESSION_HOURS` | `8` | login lifetime |

- `.env`, `*.pem`, `node_modules/`, `vendor/` and build output are in `.gitignore`. No passwords, tokens or AWS keys are in the code.
- Passwords are hashed with bcrypt. Login tokens are 32 random bytes, and only their SHA-256 hash is stored.
- Every input is validated on the server (types, ranges, allowed categories). SQL uses prepared statements.
- The ML service has no public port. The ML container runs as a non-root user.
- Nginx sends `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy` headers, and `index.html` is never cached.

## 16. Troubleshooting, limitations, submission checklist and demo script

### Troubleshooting

| Problem | Fix |
|---|---|
| `port is already allocated` | another app uses 80/8080 → change `FRONTEND_PORT`/`BACKEND_PORT` in `.env` |
| `container name "/certihr-frontend" is already in use` | an older copy is running → `docker rm -f certihr-frontend` (or `docker compose down` in the old folder) |
| page shows "ML service unavailable" | `docker compose logs ml-service`. The PHP API waits for it to be healthy. |
| old page after an update | hard refresh (Ctrl+F5) |
| EC2 build killed | instance too small → use `t3.small` or keep the swap file from `ec2-setup.sh` |

### Limitations

- The data is a fictional IBM dataset (1,470 employees). The results show the method; they are not a claim about a real company.
- Replacement costs and package effectiveness are assumptions that HR can change in the planner settings.
- The 90% reserve covered the real cost in 4 of 5 cross-validation folds and on the test set. It is a probability, not a promise.
- SQLite suits a single server. A larger deployment would use MySQL/PostgreSQL.

### Submission checklist

- [x] Monorepo with `backend-php/`, `ml-service/`, `frontend/`, `dataset/`, `ansible/`, `.github/workflows/`, `paper/`
- [x] Dataset + `data_dictionary.md` + `preprocessing/`
- [x] `backend-ci.yml`, `frontend-ci.yml`, `integration-e2e.yml` (path-filtered, independent, deploy gated on E2E)
- [x] Dockerfiles + `.dockerignore` for all 3 services; images tagged `v1.0.0` and `latest`
- [x] `compose.yaml` with bridge network, `.env.example`, single-command start
- [x] REST API with CORS; E2E tests 33/33
- [x] Ansible inventory + idempotent playbook, real output in `docs/evidence/`
- [x] Pushed to GitHub with `main`, `develop`, `feature/*` branches; all Actions runs green
- [x] Deployed on AWS EC2 (http://16.178.87.234/), evidence in `docs/evidence/` and the report
- [x] `paper/main.tex` + `paper/Journal_Manuscript.pdf` (Overleaf-ready) and `report/report.pdf`

### Demo script (about 5 minutes)

1. `docker compose ps`: three healthy containers on one network; `docker images | findstr certihr`: the v1.0.0 and latest tags.
2. Open http://localhost/ → create an account → the **Executive Dashboard** loads real model numbers.
3. **Employee Intelligence**: filter to High risk → open the top employee → risk gauge, keep-or-replace advice, risk factors.
4. **Attrition Risk Analysis**: set Overtime = Yes and Job satisfaction = 1 → predict → explanation → save the assessment.
5. **Retention Budget Planner**: move the effectiveness slider from 30% to 10% → the plan stops buying packages (honest behaviour).
6. **Model Performance**: the 4 models, the selection rule, all gates passed.
7. **DevOps & System Health**: live container status, version, commit.
8. Terminal: `python tests/e2e/test_e2e.py` → 33 passed; `.\ansible\run.ps1` twice → changed then ok.
9. GitHub: the Actions tab with the three workflows (after pushing).
