# Mahavtaar Intelligent Case Manager — Hostinger Deployment & Operations Guide

This guide covers deploying **Mahavtaar Intelligent Case Manager** onto Hostinger shared hosting (PHP 8.2+, MySQL 8.0 / MariaDB 10.6+, Apache `mod_rewrite`).

---

## 1. Directory Layout on Hostinger

Inside your Hostinger domain root (`/home/<USER>/domains/<DOMAIN>/`):

```text
/home/<USER>/domains/<DOMAIN>/
├── database/                      # ABOVE public_html (never web-accessible)
│   ├── migrations/                # 001_phase1_foundation.sql .. 007_phase7_intelligence_and_reports.sql
│   └── seeds/                     # Optional clearly-labelled Demo seeds (do NOT run in production unless testing)
├── storage/                       # ABOVE public_html (chmod 750, protected by Deny-all .htaccess)
│   ├── uploads/
│   ├── exports/
│   ├── backups/
│   └── mahavtaar_rl/
└── public_html/
    ├── .htaccess                  # Optional root redirect from / -> /app/
    ├── app/                       # Compiled React + Vite SPA (`dist/*`) + SPA rewrite `.htaccess`
    └── api/                       # Contents of `public/api/` (`index.php`, `.htaccess`, `install.php`, `cron.php`, `src/`)
```

You can generate this exact folder layout automatically from your workstation:

```bash
chmod +x scripts/deploy-hostinger.sh scripts/backup-db.sh scripts/restore-db.sh
./scripts/deploy-hostinger.sh
```

This builds `dist/` and outputs the ready-to-upload tree under `./deploy_bundle/`.

---

## 2. Create MySQL Database & Environment Configuration

1. Open **hPanel -> Databases -> Management** and create a new MySQL database (e.g. `u123456_mahavtaar`) and database user with full privileges on that database.
2. Note your `DB_HOST` (usually `127.0.0.1` or `localhost`), `DB_NAME`, `DB_USER`, and `DB_PASS`.
3. Generate a 64-character hex HMAC secret for signing allocation preview tokens:
   ```bash
   openssl rand -hex 32
   ```
4. Configure environment variables via Hostinger `.htaccess` `SetEnv` inside `public_html/api/.htaccess` (above the rewrite rules) or PHP pool config — **never commit real credentials to Git**:
   ```apache
   SetEnv DB_HOST "127.0.0.1"
   SetEnv DB_PORT "3306"
   SetEnv DB_NAME "u123456_mahavtaar"
   SetEnv DB_USER "u123456_admin"
   SetEnv DB_PASS "REPLACE_WITH_STRONG_PASSWORD"
   SetEnv PRIVATE_STORAGE_DIR "/home/<USER>/domains/<DOMAIN>/storage"
   SetEnv APP_HMAC_SECRET "REPLACE_WITH_64_HEX_SECRET"
   ```
   *(For CLI cron jobs, export those same variables in `~/.bashrc` or pass them before `/usr/bin/php`.)*

---

## 3. Run Database Migrations (`install.php`)

### Option A — Via Hostinger SSH (Recommended)
```bash
cd /home/<USER>/domains/<DOMAIN>
php public_html/api/install.php
```
*Only if you want a separate staging/demo copy populated with demo records, pass `--with-demo`.*

### Option B — Via Token-Protected Web Call (If SSH is unavailable)
1. Temporarily set a random `INSTALL_TOKEN` in `public_html/api/.htaccess`:
   ```apache
   SetEnv INSTALL_TOKEN "your-one-time-random-token"
   ```
2. Visit or `curl` once:
   ```bash
   curl -H "X-Install-Token: your-one-time-random-token" "https://<DOMAIN>/api/install.php"
   ```
3. `install.php` verifies PHP >= 8.2, `pdo_mysql`, `openssl`, `mbstring`, runs migrations `001`–`007` inside `schema_migrations`, creates `storage/` with `Deny from all`, and writes `storage/install.lock` so `install.php` permanently locks itself (`403 INSTALLER_LOCKED`).
4. Remove `INSTALL_TOKEN` from `.htaccess` and delete `public_html/api/install.php` after verification.

---

## 4. Configure Scheduled Maintenance & Integrity Cron (`cron.php`)

In **hPanel -> Advanced -> Cron Jobs**, add a **Custom Cron Job** running every 5 minutes:

```cron
*/5 * * * * DB_HOST=127.0.0.1 DB_NAME=u123456_mahavtaar DB_USER=u123456_admin DB_PASS='YOUR_PASSWORD' PRIVATE_STORAGE_DIR=/home/<USER>/domains/<DOMAIN>/storage /usr/bin/php /home/<USER>/domains/<DOMAIN>/public_html/api/cron.php >> /home/<USER>/domains/<DOMAIN>/storage/cron.log 2>&1
```

**What `cron.php` verifies & maintains:**
1. Prunes expired `user_sessions` and expired `idempotency_keys`.
2. Audits `case_ownership_history` for any invalid intervals (`released_at < assigned_at`) or drift between `cases.current_owner_id` and the single open interval (`released_at IS NULL`).
3. Writes an automated snapshot to `dashboard_reconciliation_logs` for every active organization.

*(Note: `cron.php` rejects HTTP requests with `403 Forbidden: CLI only.`)*

---

## 5. First-Time Production Onboarding

1. Open `https://<DOMAIN>/app/` and verify `GET /api/v1/health` returns `{"ok":true,"data":{"status":"healthy","phase":"8-production-readiness"}}`.
2. On the login screen, click **Claim First Management Account** (`POST /api/v1/auth/setup-admin`) to create your primary **Management** profile and organization (**Mahavtaar Enterprises**). Once one production admin exists, bootstrap setup automatically locks.
3. Go to **Clients** -> Add your financial lender clients (e.g., bank/NBFC codes) and configure their **Cross-Client Transfer Approval** and **Daily POS/Count limits** if needed.
4. Go to **Employees** -> Add each field executive with their `Employee Code`, city, authorized clients, `max_active_cases`, and `max_active_pos`. Share their initial password securely and ask them to rotate it after first login.
5. Go to **Master Imports** -> Download the CSV template, upload your client's Master Allocation Excel/CSV sheet, map headers, review validation/change preview, and commit.

---

## 6. Daily Backup & Disaster Recovery Runbook

### Daily Compressed Backup with SHA-256 Checksum
Schedule daily via cron (off-peak 02:30 IST / 21:00 UTC):
```bash
DB_HOST=127.0.0.1 DB_NAME=u123456_mahavtaar DB_USER=u123456_admin DB_PASS='YOUR_PASSWORD' \
  ./scripts/backup-db.sh /home/<USER>/domains/<DOMAIN>/storage/backups
```

### Restore & Integrity Verification
```bash
DB_HOST=127.0.0.1 DB_NAME=u123456_mahavtaar DB_USER=u123456_admin DB_PASS='YOUR_PASSWORD' \
  ./scripts/restore-db.sh /home/<USER>/domains/<DOMAIN>/storage/backups/mahavtaar_u123456_mahavtaar_YYYYMMDD_HHMMSSZ.sql.gz
php public_html/api/cron.php
```
`restore-db.sh` verifies the `.sha256` checksum before piping the dump into MySQL, and running `cron.php` confirms ownership intervals and POS reconciliation match 100%.
