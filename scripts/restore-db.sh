#!/usr/bin/env bash
set -euo pipefail

# Mahavtaar Intelligent Case Manager — MySQL Restore & Checksum Verification Script
# Usage: DB_USER=... DB_PASS=... DB_NAME=... ./scripts/restore-db.sh <backup_file.sql.gz>

BACKUP_FILE="${1:?Provide path to .sql.gz backup file}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-mahavtaar_crm}"
DB_USER="${DB_USER:?Set DB_USER environment variable}"
DB_PASS="${DB_PASS:?Set DB_PASS environment variable}"

if [ ! -f "${BACKUP_FILE}" ]; then
  echo "Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

if [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "Verifying backup SHA-256 checksum..."
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

echo "Restoring ${BACKUP_FILE} into database ${DB_NAME}..."
gunzip -c "${BACKUP_FILE}" | MYSQL_PWD="${DB_PASS}" mysql \
  --host="${DB_HOST}" \
  --port="${DB_PORT}" \
  --user="${DB_USER}" \
  "${DB_NAME}"

echo "Restore complete. Verify triggers & ownership integrity by running: php public/api/cron.php"
