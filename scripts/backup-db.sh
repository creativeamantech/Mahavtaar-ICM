#!/usr/bin/env bash
set -euo pipefail

# Mahavtaar Intelligent Case Manager — MySQL Backup Script
# Usage: DB_USER=... DB_PASS=... DB_NAME=... ./scripts/backup-db.sh [backup_dir]

BACKUP_DIR="${1:-./storage/backups}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-mahavtaar_crm}"
DB_USER="${DB_USER:?Set DB_USER environment variable}"
DB_PASS="${DB_PASS:?Set DB_PASS environment variable}"

mkdir -p "${BACKUP_DIR}"
STAMP="$(date -u +%Y%m%d_%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/mahavtaar_${DB_NAME}_${STAMP}.sql.gz"

MYSQL_PWD="${DB_PASS}" mysqldump \
  --host="${DB_HOST}" \
  --port="${DB_PORT}" \
  --user="${DB_USER}" \
  --single-transaction \
  --routines \
  --triggers \
  --set-gtid-purged=OFF \
  --default-character-set=utf8mb4 \
  "${DB_NAME}" | gzip -c > "${OUT_FILE}"

sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
chmod 600 "${OUT_FILE}" "${OUT_FILE}.sha256"

echo "Backup created: ${OUT_FILE}"
echo "Checksum file:  ${OUT_FILE}.sha256"
