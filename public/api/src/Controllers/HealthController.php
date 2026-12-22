<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Support\Http;
use PDO;

final class HealthController
{
    public static function check(PDO $pdo): never
    {
        $pdo->query('SELECT 1')->fetchColumn();
        Http::success([
            'status' => 'healthy',
            'utc_time' => gmdate('c'),
            'phase' => '8-production-readiness',
        ]);
    }
}
