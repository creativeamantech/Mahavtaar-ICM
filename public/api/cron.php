<?php
declare(strict_types=1);

/**
 * Mahavtaar Intelligent Case Manager — Scheduled Cron Worker (CLI Only)
 *
 * Hostinger cron recommendation (Section 34):
 *   */5 * * * * /usr/bin/php /home/<USER>/domains/<DOMAIN>/public_html/api/cron.php >> /home/<USER>/storage/cron.log 2>&1
 *
 * Tasks executed:
 *   1. Revoke/prune expired user sessions & expired idempotency keys.
 *   2. Verify ownership interval integrity across all active organizations
 *      (no open-interval overlaps, no released_at < assigned_at, no cases.current_owner_id drift).
 *   3. Log reconciliation check snapshot to dashboard_reconciliation_logs.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    echo 'Forbidden: CLI only.';
    exit(1);
}

require_once __DIR__ . '/src/Config/Database.php';

use Mahavtaar\Config\Database;

try {
    $pdo = Database::connection();

    // 1. Prune expired sessions and expired idempotency keys
    $sessionsDeleted = $pdo->exec(
        "DELETE FROM user_sessions
         WHERE expires_at < UTC_TIMESTAMP(6)
            OR (revoked_at IS NOT NULL AND revoked_at < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 7 DAY))"
    );
    $idemDeleted = $pdo->exec(
        "DELETE FROM idempotency_keys WHERE expires_at < UTC_TIMESTAMP(6)"
    );

    // 2. Ownership interval integrity scan (Section 33.8)
    $badIntervals = (int)$pdo->query(
        "SELECT COUNT(*) FROM case_ownership_history
         WHERE released_at IS NOT NULL AND released_at < assigned_at"
    )->fetchColumn();

    $ownerDrift = (int)$pdo->query(
        "SELECT COUNT(*) FROM cases c
         LEFT JOIN case_ownership_history o
           ON o.case_id = c.id AND o.released_at IS NULL
         WHERE (c.current_owner_id IS NOT NULL AND (o.id IS NULL OR o.owner_id <> c.current_owner_id))
            OR (c.current_owner_id IS NULL AND o.id IS NOT NULL)"
    )->fetchColumn();

    $orgs = $pdo->query("SELECT id FROM organizations WHERE status = 'ACTIVE'")->fetchAll(PDO::FETCH_COLUMN);
    foreach ($orgs as $orgIdRaw) {
        $orgId = (int)$orgIdRaw;
        $totRow = $pdo->prepare(
            "SELECT
                COUNT(*) AS total_cases,
                COALESCE(SUM(principal_outstanding), 0.00) AS total_pos,
                SUM(CASE WHEN case_status IN ('ACTIVE','RELEASE_REQUESTED') THEN 1 ELSE 0 END) AS assigned_cases,
                SUM(CASE WHEN case_status IN ('UNASSIGNED','READY_TO_ASSIGN') THEN 1 ELSE 0 END) AS unassigned_cases,
                SUM(CASE WHEN case_status = 'ALREADY_PAID' THEN 1 ELSE 0 END) AS settled_cases,
                SUM(CASE WHEN case_status IN ('ROLLBACK_ASSIGNED','ROLLBACK_CLOSED') THEN 1 ELSE 0 END) AS rollback_cases,
                SUM(CASE WHEN case_status = 'RESTRICTED' THEN 1 ELSE 0 END) AS restricted_cases
             FROM cases WHERE organization_id = :org_id"
        );
        $totRow->execute([':org_id' => $orgId]);
        $agg = $totRow->fetch();

        $discrepancies = [];
        if ($badIntervals > 0) {
            $discrepancies[] = "Found {$badIntervals} ownership interval(s) with released_at < assigned_at.";
        }
        if ($ownerDrift > 0) {
            $discrepancies[] = "Found {$ownerDrift} case(s) whose current_owner_id drifts from open ownership interval.";
        }
        $sumBuckets = (int)$agg['assigned_cases'] + (int)$agg['unassigned_cases'] + (int)$agg['settled_cases'] + (int)$agg['rollback_cases'] + (int)$agg['restricted_cases'];
        if ($sumBuckets !== (int)$agg['total_cases']) {
            $discrepancies[] = "Case lifecycle sum ({$sumBuckets}) does not equal total cases ({$agg['total_cases']}).";
        }

        $ins = $pdo->prepare(
            "INSERT INTO dashboard_reconciliation_logs
             (organization_id, total_cases, total_pos, is_reconciled, discrepancies_json, checked_by, created_at)
             VALUES (:org_id, :tc, :tp, :ok, :disc, NULL, UTC_TIMESTAMP(6))"
        );
        $ins->execute([
            ':org_id' => $orgId,
            ':tc' => (int)$agg['total_cases'],
            ':tp' => (string)$agg['total_pos'],
            ':ok' => count($discrepancies) === 0 ? 1 : 0,
            ':disc' => json_encode($discrepancies, JSON_UNESCAPED_UNICODE),
        ]);
    }

    echo sprintf(
        "[%s UTC] Cron completed: sessions_pruned=%d idempotency_pruned=%d bad_intervals=%d owner_drift=%d\n",
        gmdate('Y-m-d H:i:s'),
        (int)$sessionsDeleted,
        (int)$idemDeleted,
        $badIntervals,
        $ownerDrift
    );
} catch (Throwable $e) {
    fwrite(STDERR, '[' . gmdate('Y-m-d H:i:s') . ' UTC] Cron error: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
