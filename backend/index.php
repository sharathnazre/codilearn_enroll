<?php
declare(strict_types=1);

/**
 * Hostinger Subdomain Entry Point (https://enroll.codilearn.com/index.php).
 * Serves the compiled React SPA shell with centralized subdomain runtime configuration
 * and <base href="/" /> so every route, redirect, API call, and asset resolves cleanly at the subdomain root.
 */

$backendRoot = is_dir(__DIR__ . '/app')
    ? __DIR__
    : (is_dir(__DIR__ . '/backend/app') ? __DIR__ . '/backend' : __DIR__);

$appUrl = 'https://enroll.codilearn.com';
$basePath = '/';
$apiBase = 'https://enroll.codilearn.com/backend/api';
$loginPath = '/login/';
$dashboardPath = '/dashboard/';
$loginUrl = 'https://enroll.codilearn.com/login/';
$dashboardUrl = 'https://enroll.codilearn.com/dashboard/';
$installed = false;
$dbPasswordConfigured = false;

try {
    if (is_file($backendRoot . '/app/Response.php')) {
        require_once $backendRoot . '/app/Response.php';
        require_once $backendRoot . '/app/Database.php';
        require_once $backendRoot . '/app/Security.php';

        $cfg = \App\Database::getConfig();
        date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));
        \App\Response::initErrorHandling((bool)($cfg['app']['debug'] ?? false));

        $appUrl = \App\Security::appUrl();
        $basePath = \App\Security::basePath();
        $apiBase = \App\Security::apiUrl();
        $loginPath = \App\Security::loginPath();
        $dashboardPath = \App\Security::dashboardPath();
        $loginUrl = \App\Security::loginUrl();
        $dashboardUrl = \App\Security::dashboardUrl();
        $installed = is_file((string)$cfg['paths']['install_lock']);
        $dbPasswordConfigured = \App\Database::isPasswordConfigured();
    }
} catch (\Throwable $e) {
    // Never blank-screen the frontend shell if PHP config fails; React will surface real API diagnostics.
}

$runtimeConfig = [
    'appUrl' => $appUrl,
    'basePath' => $basePath,
    'apiBase' => $apiBase,
    'loginPath' => $loginPath,
    'dashboardPath' => $dashboardPath,
    'loginUrl' => $loginUrl,
    'dashboardUrl' => $dashboardUrl,
    'installed' => $installed,
    'dbPasswordConfigured' => $dbPasswordConfigured,
];

$htmlCandidates = [
    __DIR__ . '/index.html',
    __DIR__ . '/dist-hostinger/index.html',
    dirname(__DIR__) . '/index.html',
    dirname(__DIR__) . '/dist-hostinger/index.html',
];

$devHtmlUploaded = false;
foreach ($htmlCandidates as $candidate) {
    if (!is_file($candidate) || !is_readable($candidate)) {
        continue;
    }
    $html = (string)file_get_contents($candidate);
    if (stripos($html, '/src/main.tsx') !== false) {
        $devHtmlUploaded = true;
        continue;
    }

    $inject = '<script>window.__CRM_CONFIG__=' . json_encode($runtimeConfig, JSON_UNESCAPED_SLASHES) . ';</script>';
    $baseHref = rtrim($basePath, '/') . '/';
    $baseTag = stripos($html, '<base ') === false
        ? '<base href="' . htmlspecialchars($baseHref, ENT_QUOTES, 'UTF-8') . '" />' . "\n    "
        : '';
    $html = preg_replace_callback(
        '/<head>/i',
        static fn (): string => "<head>\n    {$baseTag}{$inject}",
        $html,
        1
    ) ?? $html;
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    echo $html;
    exit;
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
http_response_code(503);
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Student Enquiry CRM — Deployment Pending</title>
    <style>
        body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; padding: 48px 20px; }
        .card { max-width: 620px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 32px; }
        a { color: #1d4ed8; font-weight: 600; }
    </style>
</head>
<body>
    <div class="card">
        <h1>Student Enquiry CRM</h1>
        <?php if ($devHtmlUploaded): ?>
            <p><strong>Uncompiled Vite development <code>index.html</code> detected.</strong> The uploaded <code>index.html</code> still references <code>/src/main.tsx</code> instead of compiled <code>/assets/*.js</code> and <code>/assets/*.css</code>.</p>
            <p>Upload the compiled production <code>index.html</code> and <code>assets/</code> (from <code>dist-hostinger/</code>) into the <code>enroll.codilearn.com</code> document root without overwriting <code>backend/</code> or <code>backend/config/secrets.php</code>.</p>
        <?php else: ?>
            <p>The PHP backend is active at <code><?= htmlspecialchars($appUrl, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></code>, but the compiled frontend bundle (<code>index.html</code> &amp; <code>assets/</code>) has not been deployed into the subdomain root yet.</p>
            <p>Upload the compiled production <code>index.html</code> and <code>assets/</code> into the subdomain document root. To verify database setup, open <a href="<?= htmlspecialchars(rtrim($appUrl, '/') . '/install.php', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>">install.php</a>.</p>
        <?php endif; ?>
    </div>
</body>
</html>
