<?php
declare(strict_types=1);

/**
 * Hostinger Safe Installation & Upgrade Verification Wizard (/enroll/install.php).
 * - Checks PHP 8.2+, extensions, and secure database password configuration.
 * - Never drops, truncates, or overwrites existing tables or admin accounts.
 * - Creates storage/install.lock after successful installation to prevent public reinstallation.
 */

require_once __DIR__ . '/app/Response.php';
require_once __DIR__ . '/app/Database.php';
require_once __DIR__ . '/app/Security.php';
require_once __DIR__ . '/app/Validator.php';
require_once __DIR__ . '/app/Migrations.php';

use App\Database;
use App\Migrations;
use App\Security;
use App\Validator;

$cfg = Database::getConfig();
date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));
\App\Response::initErrorHandling(false);
Security::startSession();

$lockFile = (string)$cfg['paths']['install_lock'];
$isLocked = is_file($lockFile);
$csrf = Security::getCsrfToken();

$requirements = [
    ['label' => 'PHP Version >= 8.2', 'pass' => version_compare(PHP_VERSION, '8.2.0', '>='), 'detail' => PHP_VERSION],
    ['label' => 'PDO Extension', 'pass' => extension_loaded('pdo'), 'detail' => extension_loaded('pdo') ? 'Loaded' : 'Missing'],
    ['label' => 'PDO MySQL Driver', 'pass' => extension_loaded('pdo_mysql'), 'detail' => extension_loaded('pdo_mysql') ? 'Loaded' : 'Missing'],
    ['label' => 'MBString Extension', 'pass' => extension_loaded('mbstring'), 'detail' => extension_loaded('mbstring') ? 'Loaded' : 'Missing'],
    ['label' => 'JSON Extension', 'pass' => extension_loaded('json'), 'detail' => extension_loaded('json') ? 'Loaded' : 'Missing'],
    ['label' => 'Storage Directory Writable', 'pass' => is_writable($cfg['paths']['storage']) || @mkdir($cfg['paths']['storage'], 0750, true), 'detail' => 'storage/'],
    ['label' => 'Secure DB Password Configured', 'pass' => Database::isPasswordConfigured(), 'detail' => Database::getSafeMeta()['password_source']],
];

$allReqPassed = true;
foreach ($requirements as $req) {
    if (!$req['pass']) {
        $allReqPassed = false;
    }
}

$dbMeta = Database::getSafeMeta();
$dbConnected = false;
$dbError = null;
$serverVersion = null;
$existingTables = [];
$hasSuperAdmin = false;
$migrationReport = [];
$installSuccess = false;
$installMessage = null;

if (Database::isPasswordConfigured()) {
    try {
        $pdo = Database::connection();
        $dbConnected = true;
        $serverVersion = (string)$pdo->query("SELECT VERSION()")->fetchColumn();
        $existingTables = Migrations::getExistingTables($pdo);
        if (in_array('crm_admins', $existingTables, true) && in_array('crm_roles', $existingTables, true)) {
            $hasSuperAdmin = (int)$pdo->query(
                "SELECT COUNT(*) FROM crm_admins a INNER JOIN crm_roles r ON r.id = a.role_id WHERE r.slug = 'super_admin' AND a.deleted_at IS NULL"
            )->fetchColumn() > 0;
        }
    } catch (\Throwable $e) {
        $dbError = $e->getMessage();
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$isLocked && $allReqPassed && $dbConnected) {
    $providedCsrf = (string)($_POST['_csrf_token'] ?? '');
    if (!hash_equals($csrf, $providedCsrf)) {
        $dbError = 'Invalid security token. Please reload the page and try again.';
    } else {
        $pdo = Database::connection();
        $migrationReport = Migrations::runAll($pdo);

        $migrationFailed = false;
        foreach ($migrationReport as $step) {
            if ($step['status'] === 'FAIL') {
                $migrationFailed = true;
            }
        }

        if (!$migrationFailed) {
            // Re-check Super Admin existence safely
            $hasSuperAdmin = (int)$pdo->query(
                "SELECT COUNT(*) FROM crm_admins a INNER JOIN crm_roles r ON r.id = a.role_id WHERE r.slug = 'super_admin' AND a.deleted_at IS NULL"
            )->fetchColumn() > 0;

            if (!$hasSuperAdmin) {
                $fullName = Validator::cleanString($_POST['admin_name'] ?? '', 120);
                $username = strtolower(Validator::cleanString($_POST['admin_username'] ?? '', 80));
                $email = strtolower(Validator::cleanString($_POST['admin_email'] ?? '', 160));
                $password = (string)($_POST['admin_password'] ?? '');

                if ($fullName === '' || $username === '' || !Validator::isValidEmail($email) || $email === '' || strlen($password) < 8) {
                    $dbError = 'Please provide a valid Super Admin name, username, email, and a password of at least 8 characters.';
                } else {
                    $roleId = (int)$pdo->query("SELECT id FROM crm_roles WHERE slug = 'super_admin' LIMIT 1")->fetchColumn();
                    $stmt = $pdo->prepare(
                        "INSERT INTO crm_admins (role_id, full_name, username, email, password_hash, is_active)
                         VALUES (:rid, :fn, :un, :em, :pw, 1)"
                    );
                    $stmt->execute([
                        ':rid' => $roleId,
                        ':fn' => $fullName,
                        ':un' => $username,
                        ':em' => $email,
                        ':pw' => password_hash($password, PASSWORD_BCRYPT),
                    ]);
                    $hasSuperAdmin = true;
                }
            }

            if ($hasSuperAdmin && $dbError === null) {
                // Verify all required tables exist before locking
                $currentTables = Migrations::getExistingTables($pdo);
                $missing = array_diff(Migrations::REQUIRED_TABLES, $currentTables);
                if (empty($missing)) {
                    @file_put_contents($lockFile, "Installed at " . date('c') . "\n", LOCK_EX);
                    $isLocked = true;
                    $installSuccess = true;
                    $installMessage = 'Installation completed cleanly and locked (storage/install.lock created).';
                } else {
                    $dbError = 'Missing tables after migration: ' . implode(', ', $missing);
                }
            }
        } else {
            $dbError = 'One or more migration steps failed. Inspect the diagnostic table below.';
        }
    }
}

header('Content-Type: text/html; charset=utf-8');
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Student Enquiry CRM — Installation &amp; Verification</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px 16px; }
        .wrap { max-width: 780px; margin: 0 auto; }
        .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; margin-bottom: 20px; }
        h1 { margin: 0 0 6px; font-size: 22px; }
        h2 { margin: 0 0 14px; font-size: 16px; }
        p.sub { margin: 0 0 20px; color: #475569; font-size: 14px; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #e2e8f0; }
        .pass { color: #15803d; font-weight: 700; }
        .fail { color: #b91c1c; font-weight: 700; }
        .skip { color: #475569; font-weight: 600; }
        .alert { padding: 12px 14px; border-radius: 8px; margin-bottom: 16px; font-size: 13px; }
        .alert-err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
        .alert-ok { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
        label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 5px; }
        input { width: 100%; box-sizing: border-box; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; }
        button { background: #1d4ed8; color: #ffffff; border: 0; border-radius: 6px; padding: 11px 20px; font-size: 14px; font-weight: 600; cursor: pointer; }
        button:disabled { opacity: 0.5; cursor: not-allowed; }
        a.btn { display: inline-block; background: #0f172a; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-size: 14px; font-weight: 600; }
    </style>
</head>
<body>
<div class="wrap">
    <div class="card">
        <h1>Student Enquiry CRM — Hostinger Installer</h1>
        <p class="sub">Non-destructive MariaDB/MySQL setup for <strong><?= Security::e($dbMeta['database']) ?></strong> on <strong><?= Security::e($dbMeta['host']) ?></strong>.</p>

        <?php if ($installSuccess): ?>
            <div class="alert alert-ok"><?= Security::e((string)$installMessage) ?></div>
        <?php endif; ?>
        <?php if ($dbError !== null): ?>
            <div class="alert alert-err"><?= Security::e($dbError) ?></div>
        <?php endif; ?>

        <?php if ($isLocked): ?>
            <div class="alert alert-ok">
                This installation is locked (<code>storage/install.lock</code> exists). Public reinstallation is disabled to protect existing CRM data.
            </div>
            <p><a class="btn" href="<?= Security::e(Security::appUrl('admin/login')) ?>">Open Admin Login</a></p>
        <?php endif; ?>
    </div>

    <div class="card">
        <h2>1. Server &amp; Database Pre-Flight Checks</h2>
        <table>
            <thead><tr><th>Check</th><th>Status</th><th>Details</th></tr></thead>
            <tbody>
            <?php foreach ($requirements as $r): ?>
                <tr>
                    <td><?= Security::e($r['label']) ?></td>
                    <td class="<?= $r['pass'] ? 'pass' : 'fail' ?>"><?= $r['pass'] ? 'PASS' : 'FAIL' ?></td>
                    <td><?= Security::e((string)$r['detail']) ?></td>
                </tr>
            <?php endforeach; ?>
            <tr>
                <td>Live Hostinger MySQL Connection</td>
                <td class="<?= $dbConnected ? 'pass' : 'fail' ?>"><?= $dbConnected ? 'PASS' : 'FAIL' ?></td>
                <td><?= $dbConnected ? Security::e("Connected ({$serverVersion}) — " . count($existingTables) . " existing tables detected") : 'Not connected' ?></td>
            </tr>
            </tbody>
        </table>
    </div>

    <?php if (!empty($migrationReport)): ?>
    <div class="card">
        <h2>Migration Diagnostic Report</h2>
        <table>
            <thead><tr><th>Version</th><th>Operation</th><th>Result</th><th>Details</th></tr></thead>
            <tbody>
            <?php foreach ($migrationReport as $m): ?>
                <tr>
                    <td><code><?= Security::e($m['version']) ?></code></td>
                    <td><?= Security::e($m['description']) ?></td>
                    <td class="<?= $m['status'] === 'PASS' ? 'pass' : ($m['status'] === 'SKIPPED' ? 'skip' : 'fail') ?>"><?= Security::e($m['status']) ?></td>
                    <td><?= Security::e($m['message']) ?></td>
                </tr>
            <?php endforeach; ?>
            </tbody>
        </table>
    </div>
    <?php endif; ?>

    <?php if (!$isLocked): ?>
    <div class="card">
        <h2>2. <?= $hasSuperAdmin ? 'Safe Upgrade &amp; Verification' : 'Initialize Database &amp; Create Super Admin' ?></h2>
        <form method="post">
            <input type="hidden" name="_csrf_token" value="<?= Security::e($csrf) ?>" />
            <?php if (!$hasSuperAdmin): ?>
                <p class="sub">No Super Admin account detected yet. Create your initial Super Admin credentials below:</p>
                <div class="grid">
                    <div>
                        <label for="admin_name">Full Name</label>
                        <input id="admin_name" name="admin_name" required placeholder="e.g. Admissions Director" />
                    </div>
                    <div>
                        <label for="admin_username">Username</label>
                        <input id="admin_username" name="admin_username" required placeholder="e.g. superadmin" />
                    </div>
                    <div>
                        <label for="admin_email">Email Address</label>
                        <input id="admin_email" type="email" name="admin_email" required placeholder="admin@codilearn.com" />
                    </div>
                    <div>
                        <label for="admin_password">Password (min 8 chars)</label>
                        <input id="admin_password" type="password" name="admin_password" minlength="8" required />
                    </div>
                </div>
            <?php else: ?>
                <p class="sub">An existing Super Admin account was detected. Existing administrator accounts and records will be preserved untouched; only missing tables, migrations, and default settings will be applied.</p>
            <?php endif; ?>
            <div style="margin-top:18px">
                <button type="submit" <?= ($allReqPassed && $dbConnected) ? '' : 'disabled' ?>>
                    <?= $hasSuperAdmin ? 'Run Safe Migrations &amp; Lock Installer' : 'Install CRM &amp; Lock Installer' ?>
                </button>
            </div>
        </form>
    </div>
    <?php endif; ?>
</div>
</body>
</html>
