<?php
declare(strict_types=1);

namespace Mahavtaar\Support;

use PDO;

final class Http
{
    private static string $requestId = '';

    public static function initRequestId(): string
    {
        $incoming = $_SERVER['HTTP_X_REQUEST_ID'] ?? '';
        if (is_string($incoming) && preg_match('/^[A-Za-z0-9_-]{8,64}$/', $incoming) === 1) {
            self::$requestId = $incoming;
        } else {
            self::$requestId = 'req_' . bin2hex(random_bytes(12));
        }
        header('X-Request-Id: ' . self::$requestId);
        return self::$requestId;
    }

    public static function requestId(): string
    {
        return self::$requestId !== '' ? self::$requestId : self::initRequestId();
    }

    public static function jsonBody(): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || trim($raw) === '') {
            return [];
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            self::error(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        return $decoded;
    }

    public static function success(mixed $data = null, ?array $meta = null, int $status = 200): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        $payload = ['ok' => true, 'data' => $data];
        if ($meta !== null) {
            $payload['meta'] = $meta;
        }
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function error(
        int $status,
        string $code,
        string $message,
        array $fields = []
    ): never {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        $err = [
            'code' => $code,
            'message' => $message,
            'request_id' => self::requestId(),
        ];
        if ($fields !== []) {
            $err['fields'] = $fields;
        }
        echo json_encode(['ok' => false, 'error' => $err], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function pagination(): array
    {
        $page = max(1, (int)($_GET['page'] ?? 1));
        $perPage = (int)($_GET['per_page'] ?? 25);
        if ($perPage < 1) {
            $perPage = 25;
        }
        if ($perPage > 200) {
            $perPage = 200;
        }
        $offset = ($page - 1) * $perPage;
        return [$page, $perPage, $offset];
    }

    public static function clientIp(): ?string
    {
        $ip = $_SERVER['REMOTE_ADDR'] ?? null;
        return is_string($ip) ? substr($ip, 0, 45) : null;
    }

    public static function enforceRateLimit(string $bucket, int $maxHits = 20, int $windowSeconds = 60): void
    {
        $ip = self::clientIp() ?? 'unknown';
        $dir = (getenv('PRIVATE_STORAGE_DIR') ?: sys_get_temp_dir()) . '/mahavtaar_rl';
        if (!is_dir($dir)) {
            @mkdir($dir, 0750, true);
        }
        $file = $dir . '/' . hash('sha256', $bucket . '|' . $ip) . '.json';
        $now = time();
        $hits = [];
        if (is_file($file)) {
            $decoded = json_decode((string)@file_get_contents($file), true);
            if (is_array($decoded)) {
                $hits = array_values(array_filter(
                    $decoded,
                    static fn($ts): bool => is_int($ts) && ($now - $ts) < $windowSeconds
                ));
            }
        }
        if (count($hits) >= $maxHits) {
            self::error(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please wait a minute and retry.');
        }
        $hits[] = $now;
        @file_put_contents($file, json_encode($hits), LOCK_EX);
    }

    public static function checkIdempotency(PDO $pdo, int $orgId, ?int $userId, string $endpoint, array $body): ?string
    {
        $key = $_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? '';
        if (!is_string($key) || trim($key) === '') {
            return null;
        }
        $key = trim($key);
        if (strlen($key) > 128) {
            self::error(422, 'VALIDATION_ERROR', 'Idempotency-Key exceeds maximum length.');
        }
        $reqHash = hash('sha256', json_encode($body, JSON_UNESCAPED_UNICODE) ?: '');
        $stmt = $pdo->prepare(
            'SELECT request_hash, response_status, response_body_json
             FROM idempotency_keys
             WHERE organization_id = :org_id AND endpoint = :endpoint AND idempotency_key = :ikey AND expires_at > UTC_TIMESTAMP(6)
             LIMIT 1'
        );
        $stmt->execute([
            ':org_id' => $orgId,
            ':endpoint' => $endpoint,
            ':ikey' => $key,
        ]);
        $row = $stmt->fetch();
        if ($row) {
            if (!hash_equals((string)$row['request_hash'], $reqHash)) {
                self::error(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was reused with a different request payload.');
            }
            http_response_code((int)$row['response_status']);
            header('Content-Type: application/json; charset=utf-8');
            echo (string)$row['response_body_json'];
            exit;
        }
        return $key;
    }

    public static function storeIdempotency(
        PDO $pdo,
        int $orgId,
        ?int $userId,
        string $endpoint,
        ?string $key,
        array $body,
        int $status,
        array $responsePayload
    ): void {
        if ($key === null) {
            return;
        }
        $reqHash = hash('sha256', json_encode($body, JSON_UNESCAPED_UNICODE) ?: '');
        $json = json_encode($responsePayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}';
        $stmt = $pdo->prepare(
            'INSERT INTO idempotency_keys (organization_id, user_id, endpoint, idempotency_key, request_hash, response_status, response_body_json, expires_at)
             VALUES (:org_id, :user_id, :endpoint, :ikey, :rhash, :status, :body, DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 24 HOUR))
             ON DUPLICATE KEY UPDATE response_status = VALUES(response_status)'
        );
        $stmt->execute([
            ':org_id' => $orgId,
            ':user_id' => $userId,
            ':endpoint' => $endpoint,
            ':ikey' => $key,
            ':rhash' => $reqHash,
            ':status' => $status,
            ':body' => $json,
        ]);
    }
}
