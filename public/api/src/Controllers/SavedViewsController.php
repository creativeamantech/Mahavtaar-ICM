<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Support\Http;
use PDO;

final class SavedViewsController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $entity = trim((string)($_GET['entity_type'] ?? 'cases'));

        $stmt = $pdo->prepare(
            'SELECT id, name, entity_type, is_shared, config_json, user_id, created_at
             FROM saved_views
             WHERE organization_id = :org_id AND entity_type = :entity
               AND (user_id = :uid OR is_shared = 1)
             ORDER BY is_shared DESC, name ASC'
        );
        $stmt->execute([
            ':org_id' => $ctx['organization_id'],
            ':entity' => $entity,
            ':uid' => $ctx['user_id'],
        ]);
        $rows = $stmt->fetchAll();
        foreach ($rows as &$r) {
            $r['config'] = json_decode((string)$r['config_json'], true) ?: [];
            unset($r['config_json']);
        }
        unset($r);
        Http::success($rows);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $name = trim((string)($body['name'] ?? ''));
        $entity = trim((string)($body['entity_type'] ?? 'cases'));
        $isShared = ($ctx['role_code'] === 'MANAGEMENT' && !empty($body['is_shared'])) ? 1 : 0;
        $config = (array)($body['config'] ?? []);

        if ($name === '') {
            Http::error(422, 'VALIDATION_ERROR', 'View name is required.');
        }

        $stmt = $pdo->prepare(
            'INSERT INTO saved_views (organization_id, user_id, entity_type, name, is_shared, config_json)
             VALUES (:org_id, :uid, :entity, :name, :shared, :cfg)'
        );
        $stmt->execute([
            ':org_id' => $ctx['organization_id'],
            ':uid' => $ctx['user_id'],
            ':entity' => $entity,
            ':name' => substr($name, 0, 120),
            ':shared' => $isShared,
            ':cfg' => json_encode($config, JSON_UNESCAPED_UNICODE),
        ]);

        Http::success([
            'id' => (int)$pdo->lastInsertId(),
            'name' => $name,
            'entity_type' => $entity,
            'is_shared' => (bool)$isShared,
            'config' => $config,
        ], null, 201);
    }

    public static function remove(PDO $pdo, int $viewId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $stmt = $pdo->prepare('SELECT user_id FROM saved_views WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $stmt->execute([':id' => $viewId, ':org_id' => $ctx['organization_id']]);
        $row = $stmt->fetch();
        if (!$row) {
            Http::error(404, 'VIEW_NOT_FOUND', 'Saved view not found.');
        }
        if ((int)$row['user_id'] !== (int)$ctx['user_id'] && $ctx['role_code'] !== 'MANAGEMENT') {
            Http::error(403, 'FORBIDDEN', 'You can only delete your own saved views.');
        }
        $pdo->prepare('DELETE FROM saved_views WHERE id = :id')->execute([':id' => $viewId]);
        Http::success(['deleted' => true]);
    }
}
