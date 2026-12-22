<?php
declare(strict_types=1);

/**
 * Mahavtaar Intelligent Case Manager — Hostinger Installer & Migration Runner
 *
 * Runs all SQL migrations (001..007) safely, creates private storage, initializes
 * HMAC secret if unset, optionally loads Demo seeds, and locks itself via
 * $storageDir/install.lock so it can never be re-run after installation.
 *
 * Security:
 *  - CLI mode: `php public/api/install.php [--with-demo]`
 *  - Web mode: requires `INSTALL_TOKEN` environment variable and matching
 *    `?token=...` query parameter or `X-Install-Token` header. Locked permanently
 *    once `install.lock` exists.
 */

require_once __DIR__ . '/src/Config/Database.php';

use Mahavtaar\Config\Database;

$isCli = PHP_SAPI === 'cli';
$storageDir = getenv('PRIVATE_STORAGE_DIR') ?: dirname(__DIR__, 2) . '/storage';
if (!is_dir($storageDir)) {
    @mkdir($storageDir, 0750, true);
}
$lockFile = rtrim($storageDir, '/') . '/install.lock';

if (!$isCli) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
}

if (is_file($lockFile)) {
    $msg = 'Installer is locked (install.lock exists). Delete install.lock manually only for controlled maintenance.';
    if ($isCli) {
        fwrite(STDERR, $msg . PHP_EOL);
        exit(1);
    }
    http_response_code(403);
    echo json_encode(['ok' => false, 'error' => ['code' => 'INSTALLER_LOCKED', 'message' => $msg]]);
    exit;
}

if (!$isCli) {
    $expectedToken = getenv('INSTALL_TOKEN') ?: '';
    $provided = (string)($_SERVER['HTTP_X_INSTALL_TOKEN'] ?? ($_GET['token'] ?? ''));
    if ($expectedToken === '' || !hash_equals($expectedToken, $provided)) {
        http_response_code(403);
        echo json_encode([
            'ok' => false,
            'error' => [
                'code' => 'FORBIDDEN',
                'message' => 'Web installation requires a matching INSTALL_TOKEN environment secret.',
            ],
        ]);
        exit;
    }
}

$checks = [
    'php_version_ok' => version_compare(PHP_VERSION, '8.2.0', '>='),
    'ext_pdo_mysql' => extension_loaded('pdo_mysql'),
    'ext_json' => extension_loaded('json'),
    'ext_mbstring' => extension_loaded('mbstring'),
    'ext_openssl' => extension_loaded('openssl'),
    'storage_writable' => is_writable($storageDir),
];

if (in_array(false, $checks, true)) {
    $payload = ['ok' => false, 'checks' => $checks, 'message' => 'Pre-flight system checks failed.'];
    if ($isCli) {
        fwrite(STDERR, json_encode($payload, JSON_PRETTY_PRINT) . PHP_EOL);
        exit(1);
    }
    http_response_code(500);
    echo json_encode($payload);
    exit;
}

$withDemo = $isCli ? in_array('--with-demo', $argv ?? [], true) : (($_GET['with_demo'] ?? '') === '1');
$baseRoot = dirname(__DIR__, 2);
$migrationsDir = $baseRoot . '/database/migrations';
$seedsDir = $baseRoot . '/database/seeds';

try {
    $pdo = Database::connection();

    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS schema_migrations (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            filename VARCHAR(180) NOT NULL UNIQUE,
            applied_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
    );

    $applied = $pdo->query('SELECT filename FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN);
    $appliedMap = array_flip(is_array($applied) ? $applied : []);

    $migrationFiles = glob($migrationsDir . '/*.sql') ?: [];
    sort($migrationFiles);
    $executedMigrations = [];

    foreach ($migrationFiles as $file) {
        $name = basename($file);
        if (isset($appliedMap[$name])) {
            continue;
        }
        $sql = file_get_contents($file);
        if ($sql === false) {
            throw new RuntimeException('Unable to read migration: ' . $name);
        }
        $pdo->exec($sql);
        $stmt = $pdo->prepare('INSERT INTO schema_migrations (filename) VALUES (:fn)');
        $stmt->execute([':fn' => $name]);
        $executedMigrations[] = $name;
    }

    $executedSeeds = [];
    if ($withDemo) {
        $seedFiles = glob($seedsDir . '/*.sql') ?: [];
        sort($seedFiles);
        foreach ($seedFiles as $file) {
            $name = basename($file);
            $sql = file_get_contents($file);
            if ($sql !== false) {
                $pdo->exec($sql);
                $executedSeeds[] = $name;
            }
        }
    }

    // Ensure private storage subfolders & deny-all .htaccess exist
    foreach (['uploads', 'exports', 'backups', 'mahavtaar_rl'] as $sub) {
        $p = rtrim($storageDir, '/') . '/' . $sub;
        if (!is_dir($p)) {
            @mkdir($p, 0750, true);
        }
    }
    @file_put_contents(rtrim($storageDir, '/') . '/.htaccess', "Require all denied\nDeny from all\n");

    // Lock installer
    @file_put_contents($lockFile, 'installed_utc=' . gmdate('c') . PHP_EOL, LOCK_EX);
    @chmod($lockFile, 0600);

    $result = [
        'ok' => true,
        'checks' => $checks,
        'migrations_applied' => $executedMigrations,
        'demo_seeds_applied' => $executedSeeds,
        'locked' => true,
        'next_step' => 'Open the app URL and complete First-Admin Setup (/api/v1/auth/setup-admin).',
    ];

    if ($isCli) {
        echo json_encode($result, JSON_PRETTY_PRINT) . PHP_EOL;
    } else {
        echo json_encode($result);
    }
} catch (Throwable $e) {
    $err = [
        'ok' => false,
        'error' => ['code' => 'INSTALL_FAILED', 'message' => $e->getMessage()],
    ];
    if ($isCli) {
        fwrite(STDERR, json_encode($err, JSON_PRETTY_PRINT) . PHP_EOL);
        exit(1);
    }
    http_response_code(500);
    echo json_encode($err);
}
