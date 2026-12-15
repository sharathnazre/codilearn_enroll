<?php
declare(strict_types=1);

/**
 * Optional Hostinger Cron Job for Scheduled Follow-up Email Reminders.
 *
 * Hostinger hPanel Cron Command (every 15 minutes):
 *   /usr/bin/php /home/u732498060/domains/codilearn.com/public_html/enroll/cron/followup_reminders.php
 */

require_once dirname(__DIR__) . '/app/Response.php';
require_once dirname(__DIR__) . '/app/Database.php';
require_once dirname(__DIR__) . '/app/Security.php';
require_once dirname(__DIR__) . '/app/Validator.php';
require_once dirname(__DIR__) . '/app/Settings.php';
require_once dirname(__DIR__) . '/app/Mailer.php';

$cfg = \App\Database::getConfig();
date_default_timezone_set((string)($cfg['app']['timezone'] ?? 'Asia/Kolkata'));

// Allow CLI execution or authenticated cron secret HTTP call only
if (PHP_SAPI !== 'cli') {
    $secret = (string)($cfg['app']['cron_secret'] ?? '');
    $provided = (string)($_GET['token'] ?? $_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
    if ($secret === '' || !hash_equals($secret, $provided)) {
        http_response_code(403);
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'message' => 'Forbidden']);
        exit;
    }
}

$pdo = \App\Database::connection();
$stmt = $pdo->query(
    "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.notes,
            e.enquiry_code, e.full_name, e.mobile_number,
            a.email AS counsellor_email, a.full_name AS counsellor_name
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     INNER JOIN crm_admins a ON a.id = f.counsellor_admin_id
     WHERE f.status = 'Pending'
       AND f.reminder_sent_at IS NULL
       AND f.scheduled_date <= CURDATE()
       AND a.is_active = 1
       AND a.email <> ''
     LIMIT 50"
);

$due = $stmt->fetchAll();
$sentCount = 0;
$failedCount = 0;

$markStmt = $pdo->prepare("UPDATE crm_followups SET reminder_sent_at = NOW() WHERE id = :id");

foreach ($due as $row) {
    $res = \App\Mailer::sendFollowupReminder($pdo, $row, (string)$row['counsellor_email'], (string)$row['counsellor_name']);
    if (!empty($res['sent'])) {
        $markStmt->execute([':id' => (int)$row['id']]);
        $sentCount++;
    } else {
        $failedCount++;
    }
}

$output = sprintf("Follow-up reminders processed: %d due, %d sent, %d failed.\n", count($due), $sentCount, $failedCount);
if (PHP_SAPI === 'cli') {
    echo $output;
} else {
    header('Content-Type: application/json');
    echo json_encode(['success' => true, 'due' => count($due), 'sent' => $sentCount, 'failed' => $failedCount]);
}
