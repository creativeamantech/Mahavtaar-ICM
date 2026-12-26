<?php
declare(strict_types=1);

// Simple PSR-4 autoloader for Hostinger shared hosting (zero build dependencies)
spl_autoload_register(static function (string $class): void {
    $prefix = 'Mahavtaar\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = str_replace('\\', '/', substr($class, strlen($prefix)));
    $file = __DIR__ . '/src/' . $relative . '.php';
    if (is_file($file)) {
        require_once $file;
    }
});

use Mahavtaar\Config\Database;
use Mahavtaar\Controllers\AllocationsController;
use Mahavtaar\Controllers\AllocationStrategiesController;
use Mahavtaar\Controllers\AuthController;
use Mahavtaar\Controllers\CasesController;
use Mahavtaar\Controllers\ClientBucketRulesController;
use Mahavtaar\Controllers\ClientsController;
use Mahavtaar\Controllers\DashboardController;
use Mahavtaar\Controllers\FeedbackOptionsController;
use Mahavtaar\Controllers\HealthController;
use Mahavtaar\Controllers\ImportsController;
use Mahavtaar\Controllers\IntelligenceController;
use Mahavtaar\Controllers\OwnershipLedgerController;
use Mahavtaar\Controllers\PaymentsController;
use Mahavtaar\Controllers\ReassignPaidCasesController;
use Mahavtaar\Controllers\ReleasesController;
use Mahavtaar\Controllers\ReportsController;
use Mahavtaar\Controllers\SavedViewsController;
use Mahavtaar\Controllers\SearchController;
use Mahavtaar\Controllers\TargetsController;
use Mahavtaar\Controllers\TelecallingController;
use Mahavtaar\Controllers\TransfersController;
use Mahavtaar\Controllers\UsersController;
use Mahavtaar\Controllers\WorkActivityController;
use Mahavtaar\Support\Http;

Http::initRequestId();

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Cache-Control: no-store, private');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$pos = strpos($uriPath, '/api/v1');
$route = $pos !== false ? substr($uriPath, $pos + 7) : $uriPath;
$route = '/' . trim($route, '/');
if ($route === '//') {
    $route = '/';
}

try {
    $pdo = Database::connection();

    if ($method === 'GET' && $route === '/health') {
        HealthController::check($pdo);
    }

    // Auth
    if ($method === 'GET' && $route === '/auth/setup-status') AuthController::setupStatus($pdo);
    if ($method === 'POST' && $route === '/auth/setup-admin') AuthController::setupAdmin($pdo);
    if ($method === 'POST' && $route === '/auth/login') AuthController::login($pdo);
    if ($method === 'POST' && $route === '/auth/demo-login') AuthController::demoLogin($pdo);
    if ($method === 'GET' && $route === '/auth/me') AuthController::me($pdo);
    if ($method === 'POST' && $route === '/auth/logout') AuthController::logout($pdo);
    if ($method === 'PATCH' && $route === '/auth/preferences') AuthController::updatePreferences($pdo);

    // Clients & Bucket Rules
    if ($method === 'GET' && $route === '/clients') ClientsController::index($pdo);
    if ($method === 'POST' && $route === '/clients') ClientsController::create($pdo);
    if ($method === 'PATCH' && preg_match('#^/clients/(\d+)$#', $route, $m) === 1) ClientsController::update($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/clients/(\d+)/bucket-rules$#', $route, $m) === 1) ClientBucketRulesController::index($pdo, (int)$m[1]);
    if ($method === 'PUT' && preg_match('#^/clients/(\d+)/bucket-rules$#', $route, $m) === 1) ClientBucketRulesController::update($pdo, (int)$m[1]);

    // Users
    if ($method === 'GET' && $route === '/users') UsersController::index($pdo);
    if ($method === 'POST' && $route === '/users') UsersController::create($pdo);
    if ($method === 'PATCH' && preg_match('#^/users/(\d+)$#', $route, $m) === 1) UsersController::update($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/users/(\d+)/deactivate$#', $route, $m) === 1) UsersController::deactivate($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/users/(\d+)/activate$#', $route, $m) === 1) UsersController::activate($pdo, (int)$m[1]);

    // Phase 2: Cases
    if ($method === 'GET' && $route === '/cases') CasesController::index($pdo);
    if ($method === 'GET' && $route === '/cases/facets') CasesController::facets($pdo);
    if ($method === 'GET' && $route === '/cases/export') CasesController::exportCsv($pdo);
    if ($method === 'POST' && $route === '/cases/bulk-release') CasesController::bulkRelease($pdo);
    if ($method === 'POST' && $route === '/cases/bulk-quick-assign') CasesController::bulkQuickAssign($pdo);
    if ($method === 'POST' && $route === '/cases/bulk-direct-reassign') CasesController::bulkDirectReassign($pdo);
    if ($method === 'POST' && $route === '/cases/bulk-mark-already-paid-zero-credit') CasesController::bulkMarkAlreadyPaidZeroCredit($pdo);
    if ($method === 'GET' && preg_match('#^/cases/(\d+)$#', $route, $m) === 1) CasesController::show($pdo, (int)$m[1]);
    if ($method === 'PATCH' && preg_match('#^/cases/(\d+)$#', $route, $m) === 1) CasesController::update($pdo, (int)$m[1]);
    if ($method === 'PATCH' && preg_match('#^/cases/(\d+)/contacts$#', $route, $m) === 1) CasesController::updateContacts($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/feedback$#', $route, $m) === 1) CasesController::addFeedback($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/ping-management$#', $route, $m) === 1) CasesController::pingManagement($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/management-pings') CasesController::listManagementPings($pdo);
    if ($method === 'POST' && preg_match('#^/management-pings/(\d+)/resolve$#', $route, $m) === 1) CasesController::resolveManagementPing($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/telecalling/queue') TelecallingController::queue($pdo);
    if ($method === 'GET' && $route === '/feedback-options') FeedbackOptionsController::index($pdo);
    if ($method === 'POST' && $route === '/feedback-options') FeedbackOptionsController::create($pdo);
    if ($method === 'PATCH' && preg_match('#^/feedback-options/(\d+)$#', $route, $m) === 1) FeedbackOptionsController::update($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/notes$#', $route, $m) === 1) CasesController::addNote($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/lock$#', $route, $m) === 1) CasesController::toggleLock($pdo, (int)$m[1], true);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/unlock$#', $route, $m) === 1) CasesController::toggleLock($pdo, (int)$m[1], false);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/hold-action$#', $route, $m) === 1) CasesController::holdAction($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/settle$#', $route, $m) === 1) PaymentsController::settleCase($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/reopen-settled$#', $route, $m) === 1) ReassignPaidCasesController::reopenSettled($pdo, (int)$m[1]);

    // Phase 2: Imports
    if ($method === 'GET' && $route === '/imports') ImportsController::index($pdo);
    if ($method === 'GET' && $route === '/imports/template') ImportsController::template();
    if ($method === 'GET' && preg_match('#^/imports/client-schema/(\d+)$#', $route, $m) === 1) ImportsController::clientSchema($pdo, (int)$m[1]);
    if ($method === 'POST' && $route === '/imports/vlookup-enrich') ImportsController::vlookupEnrich($pdo);
    if ($method === 'POST' && $route === '/imports/master/upload') ImportsController::uploadMaster($pdo);
    if ($method === 'GET' && preg_match('#^/imports/(\d+)$#', $route, $m) === 1) ImportsController::show($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/imports/(\d+)/validate$#', $route, $m) === 1) ImportsController::validateAndPreview($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/imports/(\d+)/commit$#', $route, $m) === 1) ImportsController::commit($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/imports/(\d+)/errors$#', $route, $m) === 1) ImportsController::downloadErrors($pdo, (int)$m[1]);

    // Phase 2: Saved Views & Search
    if ($method === 'GET' && $route === '/saved-views') SavedViewsController::index($pdo);
    if ($method === 'POST' && $route === '/saved-views') SavedViewsController::create($pdo);
    if ($method === 'DELETE' && preg_match('#^/saved-views/(\d+)$#', $route, $m) === 1) SavedViewsController::remove($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/search') SearchController::globalSearch($pdo);

    // Phase 3: Smart Distribution Engine & Strategies
    if ($method === 'GET' && $route === '/allocations') AllocationsController::index($pdo);
    if ($method === 'GET' && $route === '/allocations/date-ledger') AllocationsController::dateLedger($pdo);
    if ($method === 'POST' && $route === '/allocations/preview') AllocationsController::previewEngine($pdo);
    if ($method === 'POST' && $route === '/allocations/bulk/preview') AllocationsController::previewBulk($pdo);
    if ($method === 'GET' && $route === '/allocations/bulk/template') AllocationsController::bulkTemplate();
    if ($method === 'GET' && preg_match('#^/allocations/(\d+)$#', $route, $m) === 1) AllocationsController::show($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/allocations/(\d+)/commit$#', $route, $m) === 1) AllocationsController::commit($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/allocations/(\d+)/sheet$#', $route, $m) === 1) AllocationsController::downloadSheet($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/allocations/(\d+)/errors$#', $route, $m) === 1) AllocationsController::downloadErrors($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/allocation-strategies') AllocationStrategiesController::index($pdo);
    if ($method === 'POST' && $route === '/allocation-strategies') AllocationStrategiesController::create($pdo);
    if ($method === 'DELETE' && preg_match('#^/allocation-strategies/(\d+)$#', $route, $m) === 1) AllocationStrategiesController::remove($pdo, (int)$m[1]);

    // Phase 4: Release Requests, Ready-to-Assign Pool & Transfers
    if ($method === 'GET' && $route === '/queues/counts') ReleasesController::queueCounts($pdo);
    if ($method === 'GET' && $route === '/release-reasons') ReleasesController::listReasons($pdo);
    if ($method === 'POST' && $route === '/release-reasons') ReleasesController::createReason($pdo);
    if ($method === 'PATCH' && preg_match('#^/release-reasons/(\d+)$#', $route, $m) === 1) ReleasesController::updateReason($pdo, (int)$m[1]);

    if ($method === 'GET' && $route === '/releases') ReleasesController::index($pdo);
    if ($method === 'GET' && $route === '/releases/hub') ReleasesController::hub($pdo);
    if ($method === 'POST' && $route === '/releases') ReleasesController::create($pdo);
    if ($method === 'POST' && $route === '/releases/bulk-approve') ReleasesController::bulkApprove($pdo);
    if ($method === 'GET' && preg_match('#^/releases/(\d+)$#', $route, $m) === 1) ReleasesController::show($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/releases/(\d+)/approve$#', $route, $m) === 1) ReleasesController::approve($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/releases/(\d+)/reject$#', $route, $m) === 1) ReleasesController::reject($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/releases/(\d+)/clarify$#', $route, $m) === 1) ReleasesController::clarify($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/releases/(\d+)/reply$#', $route, $m) === 1) ReleasesController::reply($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/releases/(\d+)/withdraw$#', $route, $m) === 1) ReleasesController::withdraw($pdo, (int)$m[1]);

    if ($method === 'GET' && $route === '/ready-to-assign') ReleasesController::readyPool($pdo);

    if ($method === 'GET' && $route === '/transfers/recipients') TransfersController::recipients($pdo);
    if ($method === 'GET' && $route === '/transfers') TransfersController::index($pdo);
    if ($method === 'POST' && $route === '/transfers') TransfersController::create($pdo);
    if ($method === 'POST' && $route === '/transfers/direct-reassign') TransfersController::directReassign($pdo);
    if ($method === 'POST' && preg_match('#^/transfers/(\d+)/accept$#', $route, $m) === 1) TransfersController::accept($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/transfers/(\d+)/approve$#', $route, $m) === 1) TransfersController::approveManagement($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/transfers/(\d+)/reject$#', $route, $m) === 1) TransfersController::reject($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/transfers/(\d+)/cancel$#', $route, $m) === 1) TransfersController::cancel($pdo, (int)$m[1]);

    // Phase 5: Payments, Timestamp Attribution, Reversals & Settlements
    if ($method === 'GET' && $route === '/collections/summary') PaymentsController::collectionsSummary($pdo);
    if ($method === 'GET' && $route === '/settlements/candidates') PaymentsController::settlementCandidates($pdo);
    if ($method === 'GET' && $route === '/payments') PaymentsController::index($pdo);
    if ($method === 'GET' && $route === '/payments/batches') PaymentsController::batches($pdo);
    if ($method === 'GET' && $route === '/payments/template') PaymentsController::template();
    if ($method === 'POST' && $route === '/payments/import/upload') PaymentsController::uploadImport($pdo);
    if ($method === 'POST' && preg_match('#^/payments/import/(\d+)/validate$#', $route, $m) === 1) PaymentsController::validateImport($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/payments/import/(\d+)$#', $route, $m) === 1) PaymentsController::showImport($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/payments/import/(\d+)/commit$#', $route, $m) === 1) PaymentsController::commitImport($pdo, (int)$m[1]);
    if ($method === 'GET' && preg_match('#^/payments/import/(\d+)/errors$#', $route, $m) === 1) PaymentsController::downloadImportErrors($pdo, (int)$m[1]);
    if ($method === 'POST' && $route === '/payments/bulk-decide') PaymentsController::bulkDecide($pdo);
    if ($method === 'GET' && preg_match('#^/payments/(\d+)$#', $route, $m) === 1) PaymentsController::show($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/payments/(\d+)/decide$#', $route, $m) === 1) PaymentsController::decide($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/payments/(\d+)/resolve-attribution$#', $route, $m) === 1) PaymentsController::resolveAttribution($pdo, (int)$m[1]);
    if ($method === 'POST' && preg_match('#^/payments/(\d+)/reverse$#', $route, $m) === 1) PaymentsController::reverse($pdo, (int)$m[1]);

    // Phase 6: Reassign Paid Cases (Management-only, immutable attribution)
    if ($method === 'GET' && $route === '/reassign-paid-cases/eligible') ReassignPaidCasesController::eligible($pdo);
    if ($method === 'GET' && $route === '/reassign-paid-cases/history') ReassignPaidCasesController::history($pdo);
    if ($method === 'GET' && $route === '/reassign-paid-cases/history/export') ReassignPaidCasesController::exportHistory($pdo);
    if ($method === 'POST' && $route === '/reassign-paid-cases/preview') ReassignPaidCasesController::preview($pdo);
    if ($method === 'POST' && $route === '/reassign-paid-cases/commit') ReassignPaidCasesController::commit($pdo);

    // Phase 7: Dashboard Hierarchy, Targets, Intelligence & 29 Collection Reports
    if ($method === 'GET' && $route === '/dashboard/management') DashboardController::management($pdo);
    if ($method === 'POST' && $route === '/dashboard/reconcile') DashboardController::reconcile($pdo);
    if ($method === 'GET' && $route === '/dashboard/employee') DashboardController::employee($pdo);
    if ($method === 'GET' && $route === '/ownership/ledger') OwnershipLedgerController::index($pdo);
    if ($method === 'GET' && $route === '/ownership/ledger/export') OwnershipLedgerController::exportCsv($pdo);
    if ($method === 'GET' && $route === '/exports/pivot-master.csv') OwnershipLedgerController::exportPivotMasterCsv($pdo);
    if ($method === 'GET' && $route === '/exports/mis-workbook.xlsx') OwnershipLedgerController::exportMisWorkbookXlsx($pdo);
    if ($method === 'GET' && $route === '/targets') TargetsController::index($pdo);
    if ($method === 'POST' && $route === '/targets') TargetsController::create($pdo);
    if ($method === 'POST' && $route === '/targets/batch') TargetsController::createBatch($pdo);
    if ($method === 'PATCH' && preg_match('#^/targets/(\d+)$#', $route, $m) === 1) TargetsController::update($pdo, (int)$m[1]);
    if ($method === 'DELETE' && preg_match('#^/targets/(\d+)$#', $route, $m) === 1) TargetsController::remove($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/intelligence') IntelligenceController::index($pdo);
    if ($method === 'GET' && $route === '/reports/catalog') ReportsController::catalog($pdo);
    if ($method === 'GET' && preg_match('#^/reports/([a-z0-9_]+)/export$#', $route, $m) === 1) ReportsController::exportCsv($pdo, $m[1]);
    if ($method === 'GET' && preg_match('#^/reports/([a-z0-9_]+)$#', $route, $m) === 1) ReportsController::show($pdo, $m[1]);

    // M4 Notifications
    if ($method === 'GET' && $route === '/notifications') DashboardController::notifications($pdo);
    if ($method === 'POST' && $route === '/notifications/read-all') DashboardController::markAllNotificationsRead($pdo);
    if ($method === 'POST' && preg_match('#^/notifications/(\d+)/read$#', $route, $m) === 1) DashboardController::markNotificationRead($pdo, (int)$m[1]);

    // Reveal-to-Dial, Working/Break/Idle Mode, Master Pivot Matrix
    if ($method === 'POST' && preg_match('#^/cases/(\d+)/reveal-phone$#', $route, $m) === 1) WorkActivityController::revealPhone($pdo, (int)$m[1]);
    if ($method === 'GET' && $route === '/work-mode') WorkActivityController::getWorkMode($pdo);
    if ($method === 'POST' && $route === '/work-mode') WorkActivityController::setWorkMode($pdo);
    if ($method === 'GET' && $route === '/work-mode/monitor') WorkActivityController::monitor($pdo);
    if ($method === 'GET' && $route === '/dashboard/master-pivot') WorkActivityController::masterPivot($pdo);

    Http::error(404, 'ROUTE_NOT_FOUND', "Endpoint {$method} /api/v1{$route} was not found.");
} catch (\Throwable $e) {
    error_log('[' . Http::requestId() . '] ' . $e->getMessage());
    Http::error(500, 'INTERNAL_SERVER_ERROR', 'An unexpected server error occurred. Please reference the request ID.');
}
