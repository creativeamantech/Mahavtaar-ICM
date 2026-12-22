#!/usr/bin/env bash
set -euo pipefail

# Mahavtaar Intelligent Case Manager — Hostinger Deployment Bundle Builder
# Assembles a clean deployment tree in ./deploy_bundle/ ready to upload to Hostinger.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/deploy_bundle"

echo "1. Building production frontend bundle..."
cd "${ROOT_DIR}"
npm run build

echo "2. Preparing Hostinger deployment layout in ${OUT_DIR}..."
rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}/public_html/app"
mkdir -p "${OUT_DIR}/public_html/api"
mkdir -p "${OUT_DIR}/database"
mkdir -p "${OUT_DIR}/storage/uploads" "${OUT_DIR}/storage/exports" "${OUT_DIR}/storage/backups"

# Copy compiled frontend SPA into public_html/app/
cp -R "${ROOT_DIR}/dist/"* "${OUT_DIR}/public_html/app/"

# Add SPA rewrite & long-lived cache headers for hashed assets
cat > "${OUT_DIR}/public_html/app/.htaccess" <<'EOF'
Options -Indexes
RewriteEngine On

<IfModule mod_expires.c>
  ExpiresActive On
  ExpiresByType text/html "access plus 0 seconds"
  ExpiresByType application/javascript "access plus 1 year"
  ExpiresByType text/css "access plus 1 year"
</IfModule>

RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.html [L]
EOF

# Copy PHP 8.2 REST API into public_html/api/
cp -R "${ROOT_DIR}/public/api/"* "${OUT_DIR}/public_html/api/"
cp "${ROOT_DIR}/public/api/.htaccess" "${OUT_DIR}/public_html/api/.htaccess"

# Copy SQL migrations and seeds outside public_html
cp -R "${ROOT_DIR}/database/"* "${OUT_DIR}/database/"
cp "${ROOT_DIR}/.env.example" "${OUT_DIR}/.env.example"

cat > "${OUT_DIR}/storage/.htaccess" <<'EOF'
Require all denied
Deny from all
EOF

echo "3. Hostinger bundle ready at ${OUT_DIR}"
echo "   - Upload deploy_bundle/public_html/* -> your domain public_html/"
echo "   - Upload deploy_bundle/database and deploy_bundle/storage -> one level ABOVE public_html/"
echo "   - Configure DB_* and APP_HMAC_SECRET environment variables, then run: php public_html/api/install.php"
