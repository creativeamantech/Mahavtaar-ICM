<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class AuthController
{
    private const SESSION_TTL_SECONDS = 28800; // 8 hours

    public static function setupStatus(PDO $pdo): never
    {
        $prodAdmins = (int)$pdo->query(
            "SELECT COUNT(*) FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             INNER JOIN organizations o ON o.id = u.organization_id
             WHERE r.code = 'MANAGEMENT' AND o.is_demo = 0"
        )->fetchColumn();

        $hasDemo = (int)$pdo->query(
            "SELECT COUNT(*) FROM organizations WHERE is_demo = 1 AND status = 'ACTIVE'"
        )->fetchColumn() > 0;

        Http::success([
            'needs_first_admin' => $prodAdmins === 0,
            'demo_available' => $hasDemo,
        ]);
    }

    public static function setupAdmin(PDO $pdo): never
    {
        Http::enforceRateLimit('auth_setup_admin', 10, 60);
        $body = Http::jsonBody();
        $orgName = trim((string)($body['organization_name'] ?? ''));
        $orgCode = strtoupper(trim((string)($body['organization_code'] ?? '')));
        $fullName = trim((string)($body['full_name'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $mobile = preg_replace('/\D+/', '', (string)($body['mobile_number'] ?? '')) ?? '';
        $password = (string)($body['password'] ?? '');

        $fields = [];
        if ($orgName === '') $fields['organization_name'] = 'Organization name is required.';
        if ($orgCode === '' || preg_match('/^[A-Z0-9_]{2,32}$/', $orgCode) !== 1) {
            $fields['organization_code'] = 'Use 2-32 uppercase letters, numbers, or underscores.';
        }
        if ($fullName === '') $fields['full_name'] = 'Full name is required.';
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $fields['email'] = 'Enter a valid email address.';
        if (strlen($mobile) !== 10) $fields['mobile_number'] = 'Enter a valid 10-digit mobile number.';
        if (strlen($password) < 8) $fields['password'] = 'Password must be at least 8 characters.';
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', $fields);
        }

        $pdo->beginTransaction();
        try {
            $existingProdAdmins = (int)$pdo->query(
                "SELECT COUNT(*) FROM users u
                 INNER JOIN roles r ON r.id = u.role_id
                 INNER JOIN organizations o ON o.id = u.organization_id
                 WHERE r.code = 'MANAGEMENT' AND o.is_demo = 0
                 FOR UPDATE"
            )->fetchColumn();

            if ($existingProdAdmins > 0) {
                $pdo->rollBack();
                Http::error(409, 'SETUP_ALREADY_COMPLETED', 'Initial administrator has already been configured.');
            }

            $orgStmt = $pdo->prepare(
                'INSERT INTO organizations (name, code, brand_color, is_demo, status)
                 VALUES (:name, :code, :color, 0, "ACTIVE")'
            );
            $orgStmt->execute([':name' => $orgName, ':code' => $orgCode, ':color' => '#3730A3']);
            $orgId = (int)$pdo->lastInsertId();

            $roleId = (int)$pdo->query("SELECT id FROM roles WHERE code = 'MANAGEMENT' LIMIT 1")->fetchColumn();
            $passwordHash = password_hash($password, PASSWORD_DEFAULT);

            $userStmt = $pdo->prepare(
                'INSERT INTO users
                 (organization_id, role_id, employee_code, full_name, email, mobile_number, city, password_hash, status, is_demo)
                 VALUES
                 (:org_id, :role_id, :emp_code, :full_name, :email, :mobile, NULL, :phash, "ACTIVE", 0)'
            );
            $userStmt->execute([
                ':org_id' => $orgId,
                ':role_id' => $roleId,
                ':emp_code' => 'MGT-001',
                ':full_name' => $fullName,
                ':email' => $email,
                ':mobile' => $mobile,
                ':phash' => $passwordHash,
            ]);
            $userId = (int)$pdo->lastInsertId();

            AuditService::log(
                $pdo,
                $orgId,
                null,
                $userId,
                'MANAGEMENT',
                'FIRST_ADMIN_SETUP',
                'user',
                $userId,
                null,
                ['organization_id' => $orgId, 'email' => $email, 'role' => 'MANAGEMENT']
            );

            $session = self::issueSession($pdo, $userId, $orgId);
            $pdo->commit();

            Http::success(self::buildSessionPayload($pdo, $userId, $session), null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function login(PDO $pdo): never
    {
        Http::enforceRateLimit('auth_login', 20, 60);
        $body = Http::jsonBody();
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = (string)($body['password'] ?? '');

        $fields = [];
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $fields['email'] = 'Enter a valid email address.';
        if ($password === '') $fields['password'] = 'Password is required.';
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Email and password are required.', $fields);
        }

        $stmt = $pdo->prepare(
            'SELECT u.id, u.organization_id, u.password_hash, u.status, r.code AS role_code, o.status AS org_status
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             INNER JOIN organizations o ON o.id = u.organization_id
             WHERE u.email = :email
             ORDER BY o.is_demo ASC, u.id ASC
             LIMIT 1'
        );
        $stmt->execute([':email' => $email]);
        $user = $stmt->fetch();

        if (!$user || !password_verify($password, (string)$user['password_hash'])) {
            Http::error(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
        }

        if ($user['status'] !== 'ACTIVE' || $user['org_status'] !== 'ACTIVE') {
            Http::error(403, 'ACCOUNT_INACTIVE', 'Your account is inactive. Contact management.');
        }

        $pdo->beginTransaction();
        try {
            $session = self::issueSession($pdo, (int)$user['id'], (int)$user['organization_id']);
            $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP(6) WHERE id = :id')
                ->execute([':id' => $user['id']]);
            AuditService::log(
                $pdo,
                (int)$user['organization_id'],
                null,
                (int)$user['id'],
                (string)$user['role_code'],
                'USER_LOGIN',
                'user',
                $user['id'],
                null,
                ['method' => 'password']
            );
            $pdo->commit();
            Http::success(self::buildSessionPayload($pdo, (int)$user['id'], $session));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function demoLogin(PDO $pdo): never
    {
        $body = Http::jsonBody();
        $role = strtoupper(trim((string)($body['role'] ?? 'MANAGEMENT')));
        if (!in_array($role, ['MANAGEMENT', 'EMPLOYEE'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Demo role must be MANAGEMENT or EMPLOYEE.');
        }

        $stmt = $pdo->prepare(
            'SELECT u.id, u.organization_id, r.code AS role_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             INNER JOIN organizations o ON o.id = u.organization_id
             WHERE o.is_demo = 1 AND o.status = "ACTIVE" AND u.status = "ACTIVE" AND r.code = :role
             ORDER BY u.id ASC
             LIMIT 1'
        );
        $stmt->execute([':role' => $role]);
        $user = $stmt->fetch();
        if (!$user) {
            Http::error(404, 'DEMO_UNAVAILABLE', 'Demo workspace user is not seeded.');
        }

        $pdo->beginTransaction();
        try {
            $session = self::issueSession($pdo, (int)$user['id'], (int)$user['organization_id']);
            AuditService::log(
                $pdo,
                (int)$user['organization_id'],
                null,
                (int)$user['id'],
                (string)$user['role_code'],
                'USER_DEMO_LOGIN',
                'user',
                $user['id'],
                null,
                ['demo_role' => $role]
            );
            $pdo->commit();
            Http::success(self::buildSessionPayload($pdo, (int)$user['id'], $session));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function me(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        Http::success(self::formatContext($pdo, $ctx));
    }

    public static function logout(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $pdo->prepare('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(6) WHERE id = :id')
            ->execute([':id' => $ctx['session_id']]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'USER_LOGOUT',
            'user_session',
            $ctx['session_id'],
            null,
            ['revoked' => true]
        );

        setcookie(AuthMiddleware::COOKIE_NAME, '', [
            'expires' => time() - 3600,
            'path' => '/',
            'secure' => true,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);

        Http::success(['logged_out' => true]);
    }

    public static function updatePreferences(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $theme = (string)($body['theme_preference'] ?? '');
        if (!in_array($theme, ['light', 'dark', 'system'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'theme_preference must be light, dark, or system.');
        }

        $pdo->prepare('UPDATE users SET theme_preference = :theme WHERE id = :id AND organization_id = :org_id')
            ->execute([
                ':theme' => $theme,
                ':id' => $ctx['user_id'],
                ':org_id' => $ctx['organization_id'],
            ]);

        Http::success(['theme_preference' => $theme]);
    }

    private static function issueSession(PDO $pdo, int $userId, int $orgId): array
    {
        $rawToken = bin2hex(random_bytes(32));
        $tokenHash = hash('sha256', $rawToken);
        $csrfToken = bin2hex(random_bytes(32));

        $stmt = $pdo->prepare(
            'INSERT INTO user_sessions (user_id, organization_id, token_hash, csrf_token, ip_address, user_agent, expires_at)
             VALUES (:user_id, :org_id, :thash, :csrf, :ip, :ua, DATE_ADD(UTC_TIMESTAMP(6), INTERVAL :ttl SECOND))'
        );
        $stmt->execute([
            ':user_id' => $userId,
            ':org_id' => $orgId,
            ':thash' => $tokenHash,
            ':csrf' => $csrfToken,
            ':ip' => Http::clientIp(),
            ':ua' => substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
            ':ttl' => self::SESSION_TTL_SECONDS,
        ]);

        setcookie(AuthMiddleware::COOKIE_NAME, $rawToken, [
            'expires' => time() + self::SESSION_TTL_SECONDS,
            'path' => '/',
            'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);

        return [
            'access_token' => $rawToken,
            'csrf_token' => $csrfToken,
            'expires_in_seconds' => self::SESSION_TTL_SECONDS,
        ];
    }

    private static function buildSessionPayload(PDO $pdo, int $userId, array $session): array
    {
        $stmt = $pdo->prepare(
            'SELECT
                u.id AS user_id, u.organization_id, u.employee_code, u.full_name, u.email,
                u.mobile_number, u.city, u.theme_preference,
                r.code AS role_code,
                o.name AS organization_name, o.code AS organization_code, o.brand_color, o.is_demo AS org_is_demo
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             INNER JOIN organizations o ON o.id = u.organization_id
             WHERE u.id = :id LIMIT 1'
        );
        $stmt->execute([':id' => $userId]);
        $row = $stmt->fetch();

        return [
            'access_token' => $session['access_token'],
            'csrf_token' => $session['csrf_token'],
            'expires_in_seconds' => $session['expires_in_seconds'],
            'user' => [
                'id' => (int)$row['user_id'],
                'employee_code' => $row['employee_code'],
                'full_name' => $row['full_name'],
                'email' => $row['email'],
                'mobile_number' => $row['mobile_number'],
                'city' => $row['city'],
                'role' => $row['role_code'],
                'theme_preference' => $row['theme_preference'],
            ],
            'organization' => [
                'id' => (int)$row['organization_id'],
                'name' => $row['organization_name'],
                'code' => $row['organization_code'],
                'brand_color' => $row['brand_color'],
                'is_demo' => (bool)$row['org_is_demo'],
            ],
        ];
    }

    private static function formatContext(PDO $pdo, array $ctx): array
    {
        $cStmt = $pdo->prepare(
            'SELECT c.id, c.name, c.code, c.status
             FROM clients c
             WHERE c.organization_id = :org_id AND c.id IN (' .
            (count($ctx['authorized_client_ids']) > 0 ? implode(',', array_map('intval', $ctx['authorized_client_ids'])) : '0') .
            ') ORDER BY c.name ASC'
        );
        $cStmt->execute([':org_id' => $ctx['organization_id']]);

        return [
            'csrf_token' => $ctx['csrf_token'],
            'user' => [
                'id' => (int)$ctx['user_id'],
                'employee_code' => $ctx['employee_code'],
                'full_name' => $ctx['full_name'],
                'email' => $ctx['email'],
                'mobile_number' => $ctx['mobile_number'],
                'city' => $ctx['city'],
                'role' => $ctx['role_code'],
                'theme_preference' => $ctx['theme_preference'],
            ],
            'organization' => [
                'id' => (int)$ctx['organization_id'],
                'name' => $ctx['organization_name'],
                'code' => $ctx['organization_code'],
                'brand_color' => $ctx['brand_color'],
                'is_demo' => (bool)$ctx['org_is_demo'],
            ],
            'authorized_clients' => $cStmt->fetchAll(),
        ];
    }
}
