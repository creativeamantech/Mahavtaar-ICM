<?php
declare(strict_types=1);

namespace Mahavtaar\Middleware;

use Mahavtaar\Support\Http;
use PDO;

final class AuthMiddleware
{
    public const COOKIE_NAME = 'mahavtaar_sid';

    public static function requireAuth(PDO $pdo, bool $requireCsrf = true): array
    {
        $rawToken = null;
        $authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
        if (is_string($authHeader) && str_starts_with($authHeader, 'Bearer ')) {
            $rawToken = trim(substr($authHeader, 7));
        } elseif (!empty($_COOKIE[self::COOKIE_NAME]) && is_string($_COOKIE[self::COOKIE_NAME])) {
            $rawToken = trim($_COOKIE[self::COOKIE_NAME]);
        }

        if ($rawToken === null || $rawToken === '') {
            Http::error(401, 'UNAUTHENTICATED', 'Authentication is required.');
        }

        $tokenHash = hash('sha256', $rawToken);
        $stmt = $pdo->prepare(
            'SELECT
                s.id AS session_id,
                s.csrf_token,
                s.expires_at,
                u.id AS user_id,
                u.organization_id,
                u.employee_code,
                u.full_name,
                u.email,
                u.mobile_number,
                u.city,
                u.status AS user_status,
                u.is_demo AS user_is_demo,
                u.theme_preference,
                r.code AS role_code,
                o.name AS organization_name,
                o.code AS organization_code,
                o.brand_color,
                o.is_demo AS org_is_demo,
                o.status AS org_status
             FROM user_sessions s
             INNER JOIN users u ON u.id = s.user_id
             INNER JOIN roles r ON r.id = u.role_id
             INNER JOIN organizations o ON o.id = u.organization_id
             WHERE s.token_hash = :token_hash
               AND s.revoked_at IS NULL
               AND s.expires_at > UTC_TIMESTAMP(6)
             LIMIT 1'
        );
        $stmt->execute([':token_hash' => $tokenHash]);
        $session = $stmt->fetch();

        if (!$session) {
            Http::error(401, 'SESSION_EXPIRED', 'Session is invalid or expired.');
        }

        if ($session['user_status'] !== 'ACTIVE' || $session['org_status'] !== 'ACTIVE') {
            Http::error(403, 'ACCOUNT_INACTIVE', 'Your account or organization is inactive.');
        }

        $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        if ($requireCsrf && in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            // If authenticated via cookie (not Bearer), enforce double-submit CSRF header
            $usingBearer = is_string($authHeader) && str_starts_with($authHeader, 'Bearer ');
            if (!$usingBearer) {
                $csrfHeader = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
                if (!is_string($csrfHeader) || !hash_equals((string)$session['csrf_token'], $csrfHeader)) {
                    Http::error(403, 'CSRF_INVALID', 'Missing or invalid CSRF token.');
                }
            }
        }

        // Load authorized client IDs for scope enforcement
        if ($session['role_code'] === 'MANAGEMENT') {
            $cStmt = $pdo->prepare('SELECT id FROM clients WHERE organization_id = :org_id');
            $cStmt->execute([':org_id' => $session['organization_id']]);
            $clientIds = array_map(static fn(array $r): int => (int)$r['id'], $cStmt->fetchAll());
        } else {
            $cStmt = $pdo->prepare(
                'SELECT client_id AS id FROM user_client_permissions
                 WHERE organization_id = :org_id AND user_id = :user_id AND can_view = 1'
            );
            $cStmt->execute([
                ':org_id' => $session['organization_id'],
                ':user_id' => $session['user_id'],
            ]);
            $clientIds = array_map(static fn(array $r): int => (int)$r['id'], $cStmt->fetchAll());
        }

        $session['authorized_client_ids'] = $clientIds;
        return $session;
    }

    public static function requireManagement(array $ctx): void
    {
        if (($ctx['role_code'] ?? '') !== 'MANAGEMENT') {
            Http::error(403, 'FORBIDDEN_ROLE', 'Management authorization is required for this action.');
        }
    }

    public static function assertClientScope(array $ctx, int $clientId): void
    {
        if (!in_array($clientId, $ctx['authorized_client_ids'], true)) {
            Http::error(403, 'FORBIDDEN_CLIENT_SCOPE', 'You do not have access to this client.');
        }
    }
}
