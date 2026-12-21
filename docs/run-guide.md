# CertiHR: complete run guide (frontend → backend → Docker → AWS)

Follow the parts in order. **PowerShell** = VS Code terminal on Windows.
**Ubuntu** = on the AWS server after `ssh`.

| Part | What you get |
|---|---|
| 0 | Tools checked |
| 1 | Project opened |
| 2 | Backend (ML service + PHP API) running and tested |
| 3 | Frontend (Angular) running and tested |
| 4 | Whole app running in Docker on http://localhost/ |
| 5 | End-to-end tests + Ansible |
| 6 | GitHub CI/CD |
| 7 | AWS EC2 live app |
| 8 | Stop and clean up |

---

## Part 0: Check the tools (PowerShell)

```powershell
docker version
```
```powershell
docker compose version
```
```powershell
node --version
```
```powershell
python --version
```
```powershell
git --version
```
If `docker version` shows an error, open **Docker Desktop** and wait until it says "Engine running".

## Part 1: Open the project (PowerShell)

```powershell
cd C:\Users\user\Downloads\semester-research-devops
```
Create the settings file (only once; it holds the demo login and is never pushed to GitHub):
```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```
Project folders:

| Folder | What it is |
|---|---|
| `dataset/` | IBM HR CSV, preprocessing, 80/20 split |
| `ml-service/` | Python Flask model API (port 5000, internal) |
| `backend-php/` | PHP REST API (port 8080) |
| `frontend/` | Angular HR dashboard (port 80 in Docker, 4200 in dev) |
| `tests/e2e/` | end-to-end tests |
| `ansible/` | monitoring playbook |
| `deploy/` | AWS scripts |
| `.github/workflows/` | CI/CD pipelines |

---

## Part 2: Backend

The backend has two parts: the **ML service** (Python, makes predictions) and the
**PHP API** (login, employees, assessments; calls the ML service). Both run in Docker.

### 2.1 Start the backend
```powershell
docker compose up -d --build ml-service backend-php
```
```powershell
docker compose ps
```
Wait until both show `(healthy)` (about 1 minute).

### 2.2 Check the API
```powershell
curl.exe http://localhost:8080/api/health
```
Expected: `"status":"ok"`.

### 2.3 Test the ML service
```powershell
docker exec certihr-ml-service python -m pytest -q
```
Expected: `5 passed`.

### 2.4 Test the PHP API (same as `backend-ci.yml`)
Download PHP packages (once):
```powershell
docker run --rm -v "${PWD}/backend-php:/app" -w /app composer:2 install
```
Unit tests (expected `OK (31 tests, 124 assertions)`):
```powershell
docker run --rm -v "${PWD}/backend-php:/app" -w /app php:8.3-apache vendor/bin/phpunit
```
Static analysis (expected `[OK] No errors`):
```powershell
docker run --rm -v "${PWD}/backend-php:/app" -w /app php:8.3-apache vendor/bin/phpstan analyse --memory-limit=512M
```

### 2.5 (Optional) Retrain the model
```powershell
docker build -t certihr-ml-train ml-service
```
```powershell
docker run --rm -u root -v "${PWD}:/repo" -w /repo/ml-service certihr-ml-train python training/train.py
```
Then rebuild the ML container so it loads the new model: `docker compose up -d --build ml-service`.

---

## Part 3: Frontend

Keep the backend from Part 2 running: the frontend sends `/api` calls to `localhost:8080`.

### 3.1 Install and start (live reload)
```powershell
cd frontend
```
```powershell
npm ci
```
```powershell
npm start
```
Open **http://localhost:4200/**. Keep this terminal open; press **Ctrl + C** to stop.
If port 4200 is busy: `docker rm -f retainiq-frontend`.

### 3.2 Test the frontend (same as `frontend-ci.yml`)
Open a **second terminal** (the **+** in the terminal panel):
```powershell
cd C:\Users\user\Downloads\semester-research-devops\frontend
```
```powershell
npm run lint
```
```powershell
npm run typecheck
```
```powershell
npm test
```
```powershell
npm run build
```
Expected: no lint errors, no type errors, `9 passed`, "Application bundle generation complete".

Go back to the project folder:
```powershell
cd ..
```

---

## Part 4: Whole app in Docker

### 4.1 Build and start all 3 containers
```powershell
docker compose up -d --build
```
```powershell
docker compose ps
```
All 3 (`certihr-frontend`, `certihr-backend-php`, `certihr-ml-service`) must show `(healthy)`.

### 4.2 Open the app
**http://localhost/** → **Create account** → sign in. Visit the 7 sections:
Dashboard, Employees, Risk Analysis, Budget Planner, Team Analytics, Model Performance, DevOps Health.

### 4.3 Useful Docker commands
Show images with `v1.0.0` and `latest` tags:
```powershell
docker images certihr/*
```
Show the network and the volume:
```powershell
docker network ls; docker volume ls
```
Watch logs (Ctrl + C to stop):
```powershell
docker compose logs -f backend-php
```
Restart after code changes:
```powershell
docker compose up -d --build
```

---

## Part 5: End-to-end tests and Ansible

### 5.1 E2E tests (app must be running from Part 4)
```powershell
python tests/e2e/test_e2e.py
```
Expected: `33 passed, 0 failed`.

### 5.2 Ansible (run it twice)
```powershell
powershell -ExecutionPolicy Bypass -File .\ansible\run.ps1
```
First run: `changed=1` for each container (installs curl and htop).
Second run: `changed=0` (idempotent: nothing left to change).

---

## Part 6: GitHub CI/CD

Push your work (a feature branch, then merge to `develop`, then `main`):
```powershell
git checkout -b feature/my-change
```
```powershell
git add .
```
```powershell
git commit -m "Describe the change"
```
```powershell
git push -u origin feature/my-change
```
Open https://github.com/231998-Laiba/certihr-devops-capstone/actions to see:

| Workflow | Runs when | Does |
|---|---|---|
| `backend-ci` | `backend-php/` changes | lint, PHPStan, PHPUnit, artifact |
| `frontend-ci` | `frontend/` changes | lint, typecheck, tests, build, artifact |
| `integration-e2e` | every push / PR | model tests → full Docker stack → 33 E2E tests → Ansible ×2 → deploy (main only, only if tests pass) |

---

## Part 7: AWS EC2

The live server is already running at **http://16.178.87.234/**.
Full console-click instructions are in [aws-step-by-step.md](aws-step-by-step.md).

### 7.1 Launch (only if starting from zero)
AWS console → region **Asia Pacific (Sydney)** → **CloudShell** (`>_`) → paste:
```bash
curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-launch.sh | bash
```
It prints `PUBLIC IP`. Wait 10–15 minutes, then open `http://PUBLIC-IP/`.

### 7.2 Connect to the server (PowerShell)
```powershell
ssh -i $HOME\.ssh\certihr-ec2 ubuntu@16.178.87.234
```

### 7.3 Check and test on the server (Ubuntu)
```bash
cd ~/semester-research-devops
```
```bash
sudo docker compose ps
```
```bash
curl http://localhost/api/health
```
```bash
BASE_URL=http://localhost API_URL=http://localhost:8080 CORS_ORIGIN=http://localhost python3 tests/e2e/test_e2e.py
```
Ansible on the server (run twice):
```bash
sudo docker run --rm -e ANSIBLE_CONFIG=/ansible/ansible.cfg -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD/ansible:/ansible" certihr/ansible-control -i inventory.ini install_monitoring.yml
```
Leave the server:
```bash
exit
```

### 7.4 Test the live server from your PC (PowerShell)
```powershell
$env:BASE_URL="http://16.178.87.234"; $env:API_URL="http://16.178.87.234:8080"; $env:CORS_ORIGIN="http://16.178.87.234"; python tests/e2e/test_e2e.py
```

### 7.5 Update the server with new code (PowerShell)
```powershell
ssh -i $HOME\.ssh\certihr-ec2 ubuntu@16.178.87.234 "cd ~/semester-research-devops && git pull && sudo docker compose up -d --build && sudo docker compose ps"
```
For automatic deploys, add the GitHub secrets `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`
(see Part 4 of [aws-step-by-step.md](aws-step-by-step.md)).

### 7.6 Screenshots for the report
Save in `report\screenshots\`: `aws-02-instances.png`, `aws-03-security-group.png`,
`aws-04-live-app.png`, `aws-05-api-health.png`.

---

## Part 8: Stop and clean up

Stop the local app (keeps saved data):
```powershell
docker compose down
```
Stop and delete saved data too:
```powershell
docker compose down -v
```
After grading, delete AWS resources (CloudShell):
```bash
curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-cleanup.sh | bash
```

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `docker` error / cannot connect | Open Docker Desktop, wait for "Engine running" |
| Port 80 or 8080 busy | `docker ps`, then `docker rm -f <name>` of the old container |
| Port 4200 busy | `docker rm -f retainiq-frontend` |
| Container `unhealthy` | `docker compose logs <service>`, then `docker compose up -d --build --force-recreate` |
| Page shows old design | Ctrl + F5 in the browser |
| Login fails on AWS after Stop/Start | IP changed: update `CORS_ALLOWED_ORIGINS` in the server `.env`, `sudo docker compose up -d` |
| `npm ci` fails | Delete `frontend\node_modules`, run `npm ci` again |
