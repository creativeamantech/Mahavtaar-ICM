<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class ClientBucketRulesController
{
    public static function index(PDO $pdo, int $clientId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $cStmt = $pdo->prepare('SELECT id, name, code FROM clients WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $cStmt->execute([':id' => $clientId, ':org_id' => $ctx['organization_id']]);
        $client = $cStmt->fetch();
        if (!$client) {
            Http::error(404, 'CLIENT_NOT_FOUND', 'Client record not found.');
        }

        $rules = EmiAnalyticsService::seedDefaultBucketRulesForClient($pdo, (int)$ctx['organization_id'], (int)$client['id']);
        Http::success([
            'client' => [
                'id' => (int)$client['id'],
                'name' => (string)$client['name'],
                'code' => (string)$client['code'],
            ],
            'rules' => $rules,
        ]);
    }

    public static function update(PDO $pdo, int $clientId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $cStmt = $pdo->prepare('SELECT id, name, code FROM clients WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $cStmt->execute([':id' => $clientId, ':org_id' => $ctx['organization_id']]);
        $client = $cStmt->fetch();
        if (!$client) {
            Http::error(404, 'CLIENT_NOT_FOUND', 'Client record not found.');
        }

        $body = Http::jsonBody();
        $incoming = is_array($body['rules'] ?? null) ? $body['rules'] : [];
        if ($incoming === []) {
            Http::error(422, 'VALIDATION_ERROR', 'Provide at least one bucket rule to save.');
        }

        $orgId = (int)$ctx['organization_id'];
        $before = EmiAnalyticsService::seedDefaultBucketRulesForClient($pdo, $orgId, $clientId);

        $upsert = $pdo->prepare(
            'INSERT INTO client_bucket_rules
             (organization_id, client_id, bucket_code, display_label, required_emis,
              main_min_emis, team_min_emis, rollback_min_emis,
              main_allows_pos_clear, team_allows_pos_clear,
              main_rollback_allows_pos_clear, team_rollback_allows_pos_clear,
              settlement_counts_for_main, settlement_counts_for_team,
              rollback_excludes_settlement, foreclosure_counts_for_main, foreclosure_counts_for_team, is_active)
             VALUES
             (:org_id, :cid, :bcode, :dlabel, :req_emis,
              :main_min, :team_min, :rb_min,
              :main_pos, :team_pos,
              :main_rb_pos, :team_rb_pos,
              :sett_main, :sett_team,
              :rb_excl_sett, :fc_main, :fc_team, :active)
             ON DUPLICATE KEY UPDATE
              display_label = VALUES(display_label),
              required_emis = VALUES(required_emis),
              main_min_emis = VALUES(main_min_emis),
              team_min_emis = VALUES(team_min_emis),
              rollback_min_emis = VALUES(rollback_min_emis),
              main_allows_pos_clear = VALUES(main_allows_pos_clear),
              team_allows_pos_clear = VALUES(team_allows_pos_clear),
              main_rollback_allows_pos_clear = VALUES(main_rollback_allows_pos_clear),
              team_rollback_allows_pos_clear = VALUES(team_rollback_allows_pos_clear),
              settlement_counts_for_main = VALUES(settlement_counts_for_main),
              settlement_counts_for_team = VALUES(settlement_counts_for_team),
              rollback_excludes_settlement = VALUES(rollback_excludes_settlement),
              foreclosure_counts_for_main = VALUES(foreclosure_counts_for_main),
              foreclosure_counts_for_team = VALUES(foreclosure_counts_for_team),
              is_active = VALUES(is_active)'
        );

        $pdo->beginTransaction();
        try {
            foreach ($incoming as $item) {
                $code = EmiAnalyticsService::normalizeBucketCode((string)($item['bucket_code'] ?? ''));
                if ($code === '') {
                    continue;
                }
                $label = substr(trim((string)($item['display_label'] ?? $code)) ?: $code, 0, 60);
                $upsert->execute([
                    ':org_id' => $orgId,
                    ':cid' => $clientId,
                    ':bcode' => $code,
                    ':dlabel' => $label,
                    ':req_emis' => max(1, min(24, (int)($item['required_emis'] ?? 1))),
                    ':main_min' => max(1, min(24, (int)($item['main_min_emis'] ?? 1))),
                    ':team_min' => max(1, min(24, (int)($item['team_min_emis'] ?? 1))),
                    ':rb_min' => max(1, min(24, (int)($item['rollback_min_emis'] ?? 2))),
                    ':main_pos' => array_key_exists('main_allows_pos_clear', $item) ? (!empty($item['main_allows_pos_clear']) ? 1 : 0) : 1,
                    ':team_pos' => array_key_exists('team_allows_pos_clear', $item) ? (!empty($item['team_allows_pos_clear']) ? 1 : 0) : 0,
                    ':main_rb_pos' => array_key_exists('main_rollback_allows_pos_clear', $item) ? (!empty($item['main_rollback_allows_pos_clear']) ? 1 : 0) : 1,
                    ':team_rb_pos' => array_key_exists('team_rollback_allows_pos_clear', $item) ? (!empty($item['team_rollback_allows_pos_clear']) ? 1 : 0) : 0,
                    ':sett_main' => array_key_exists('settlement_counts_for_main', $item) ? (!empty($item['settlement_counts_for_main']) ? 1 : 0) : 1,
                    ':sett_team' => array_key_exists('settlement_counts_for_team', $item) ? (!empty($item['settlement_counts_for_team']) ? 1 : 0) : 1,
                    ':rb_excl_sett' => array_key_exists('rollback_excludes_settlement', $item) ? (!empty($item['rollback_excludes_settlement']) ? 1 : 0) : 1,
                    ':fc_main' => array_key_exists('foreclosure_counts_for_main', $item) ? (!empty($item['foreclosure_counts_for_main']) ? 1 : 0) : 1,
                    ':fc_team' => array_key_exists('foreclosure_counts_for_team', $item) ? (!empty($item['foreclosure_counts_for_team']) ? 1 : 0) : 1,
                    ':active' => array_key_exists('is_active', $item) ? (!empty($item['is_active']) ? 1 : 0) : 1,
                ]);
            }

            $after = EmiAnalyticsService::seedDefaultBucketRulesForClient($pdo, $orgId, $clientId);
            AuditService::log(
                $pdo,
                $orgId,
                $clientId,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CLIENT_BUCKET_RULES_UPDATED',
                'client_bucket_rule',
                $clientId,
                $before,
                $after
            );

            $pdo->commit();
            Http::success([
                'client' => [
                    'id' => (int)$client['id'],
                    'name' => (string)$client['name'],
                    'code' => (string)$client['code'],
                ],
                'rules' => $after,
            ]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }
}
