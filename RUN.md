# RUN.md – MarketSphere (Windows PowerShell)

Prerequisites: Node.js 22 LTS, Git, Docker Desktop (for Postgres). Python 3.12+ (Phase 3 only).

## 1. Start Postgres (PowerShell)
```powershell
docker run -d --name ms-pg -e POSTGRES_USER=ms -e POSTGRES_PASSWORD=ms -e POSTGRES_DB=marketsphere -p 5432:5432 postgres:16-alpine
docker exec ms-pg psql -U ms -c "CREATE DATABASE marketsphere_test"
```
Success: a long container id is printed, then `CREATE DATABASE`.

## 2. API (PowerShell, new window)
```powershell
cd apps\api
npm install
npm run seed
npm run dev
```
Success: `seeded: 4 sellers, 8 users, 24 products` then `api listening on 4000`. Check http://localhost:4000/ready shows `"db":"ok"`.

## 3. Web (PowerShell, another window)
```powershell
cd apps\web
npm install
npm run dev
```
Open http://localhost:3000. Demo password for all accounts: `Demo@1234` (see README for emails).

## 4. Tests (PowerShell, in apps\api)
```powershell
npm test
```
Success: `Tests  N passed`. JUnit report: `apps/api/test-results/junit.xml`.

## 5. Python service (PowerShell, new window) – optional, recs fall back without it
```powershell
cd services\py
python -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:DATABASE_URL="postgres://ms:ms@localhost:5432/marketsphere"; uvicorn app.main:app --port 8000
```
Then restart the API with `$env:RECS_URL="http://localhost:8000"; npm run dev`. Tests: `python -m pytest -q` → `19 passed`.

## 6. Everything with Docker (alternative to 1–5)
```powershell
docker compose up --build
```
Open http://localhost:3000 (Swagger: http://localhost:4000/docs).

## 7. Web tests
```powershell
cd apps\web
npm test                 # 5 passed
npx playwright test      # needs API + web running and Google Chrome installed; 2 passed
```
