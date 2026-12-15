<?php
declare(strict_types=1);

/**
 * Hostinger Cron Automation Runner (Asia/Kolkata timezone):
 * 1. Sends scheduled follow-up email reminders to counsellors (configurable lead minutes).
 * 2. Sends upcoming Google Meet reminders to counsellors (default 15 minutes before).
 * 3. Sends pending Task / Reminder alerts to assigned counsellors (default 10 minutes before).
 * 4. Marks overdue follow-ups with missed_at timestamp when past scheduled window.
 * 5. Executes Prospect/Callback Auto-Lost retention ONLY when administrator has explicitly enabled
 *    `auto_lost_enabled = 1` in CRM Settings — every transition is logged to crm_activity_logs.
 *
 * Hostinger hPanel Cron Command (every 5-15 minutes):
 *   /usr/bin/php /path/to/enroll.codilearn.com/backend/cron/followup_reminders.php
 */

require_once dirname(__DIR__) . '/app/Response.php';
require_once dirname(__DIR__) . '/app/Database.php';
require_once dirname(__DIR__) . '/app/Security.php';
require_once dirname(__DIR__) . '/app/Validator.php';
require_once dirname(__DIR__) . '/app/Auth.php';
require_once dirname(__DIR__) . '/app/Settings.php';
require_once dirname(__DIR__) . '/app/Mailer.php';
require_once dirname(__DIR__) . '/app/EnquiryHelper.php';
require_once dirname(__DIR__) . '/app/SchemaCompat.php';

use App\Auth;
use App\Database;
use App\EnquiryHelper;
use App\Mailer;
use App\SchemaCompat;
use App\Settings;

$cfg = Database::getConfig();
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

$pdo = Database::connection();
$pdo->exec("SET time_zone = '+05:30'");

$autoSettings = Settings::getGroup($pdo, 'automation');
$fuLeadMin = max(5, (int)($autoSettings['followup_reminder_minutes'] ?? 10));
$meetLeadMin = max(5, (int)($autoSettings['meet_reminder_minutes'] ?? 15));
$taskLeadMin = max(5, (int)($autoSettings['task_reminder_minutes'] ?? 10));
$autoLostEnabled = !empty($autoSettings['auto_lost_enabled']);
$prospectDays = max(1, (int)($autoSettings['prospect_retention_days'] ?? 15));
$callbackDays = max(1, (int)($autoSettings['callback_inactivity_days'] ?? 5));

$summary = [
    'timezone' => date_default_timezone_get(),
    'ran_at' => date('Y-m-d H:i:s'),
    'followups_due' => 0,
    'followups_sent' => 0,
    'followups_failed' => 0,
    'followups_marked_missed' => 0,
    'meetings_reminded' => 0,
    'tasks_reminded' => 0,
    'auto_lost_enabled' => $autoLostEnabled,
    'auto_lost_moved' => 0,
];

// 1. Follow-up reminders due now or within configured window
$fuStmt = $pdo->prepare(
    "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.notes,
            e.enquiry_code, e.full_name, e.mobile_number,
            a.email AS counsellor_email, a.full_name AS counsellor_name
     FROM crm_followups f
     INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
     INNER JOIN crm_admins a ON a.id = f.counsellor_admin_id
     WHERE f.status = 'Pending'
       AND f.reminder_sent_at IS NULL
       AND e.deleted_at IS NULL
       AND a.is_active = 1
       AND a.email <> ''
       AND (
            f.scheduled_date < CURDATE()
            OR (f.scheduled_date = CURDATE() AND (f.scheduled_time IS NULL OR TIMESTAMP(f.scheduled_date, f.scheduled_time) <= DATE_ADD(NOW(), INTERVAL :lead MINUTE)))
       )
     LIMIT 50"
);
$fuStmt->bindValue(':lead', $fuLeadMin, \PDO::PARAM_INT);
$fuStmt->execute();
$due = $fuStmt->fetchAll();
$summary['followups_due'] = count($due);

$markFu = $pdo->prepare("UPDATE crm_followups SET reminder_sent_at = NOW() WHERE id = :id");
foreach ($due as $row) {
    $res = Mailer::sendFollowupReminder($pdo, $row, (string)$row['counsellor_email'], (string)$row['counsellor_name']);
    if (!empty($res['sent'])) {
        $markFu->execute([':id' => (int)$row['id']]);
        $summary['followups_sent']++;
    } else {
        $summary['followups_failed']++;
    }
}

// 2. Mark missed follow-ups (more than 24h past scheduled date/time, still Pending)
if (SchemaCompat::hasColumn($pdo, 'crm_followups', 'missed_at')) {
    $missedStmt = $pdo->exec(
        "UPDATE crm_followups
         SET missed_at = NOW()
         WHERE status = 'Pending'
           AND missed_at IS NULL
           AND scheduled_date < CURDATE()"
    );
    $summary['followups_marked_missed'] = (int)$missedStmt;
}

// 3. Google Meet upcoming reminders
if (SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $mStmt = $pdo->prepare(
        "SELECT m.id, m.enquiry_id, m.title, m.learner_name, m.learner_phone, m.meeting_date, m.meeting_time, m.meet_url,
                a.email AS counsellor_email, a.full_name AS counsellor_name
         FROM crm_meetings m
         INNER JOIN crm_admins a ON a.id = m.counsellor_admin_id
         WHERE m.status IN ('Scheduled','Rescheduled')
           AND m.reminder_sent_at IS NULL
           AND a.is_active = 1 AND a.email <> ''
           AND TIMESTAMP(m.meeting_date, m.meeting_time) BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL :lead MINUTE)
         LIMIT 30"
    );
    $mStmt->bindValue(':lead', $meetLeadMin, \PDO::PARAM_INT);
    $mStmt->execute();
    $markMeet = $pdo->prepare("UPDATE crm_meetings SET reminder_sent_at = NOW() WHERE id = :id");
    foreach ($mStmt->fetchAll() as $m) {
        $html = sprintf(
            '<p>Hi %s,</p><p>Upcoming Google Meet in %d minutes:</p><ul><li><strong>Title:</strong> %s</li><li><strong>Learner:</strong> %s (%s)</li><li><strong>Schedule:</strong> %s %s IST</li>%s</ul>',
            htmlspecialchars((string)$m['counsellor_name'], ENT_QUOTES, 'UTF-8'),
            $meetLeadMin,
            htmlspecialchars((string)$m['title'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$m['learner_name'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)($m['learner_phone'] ?? ''), ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$m['meeting_date'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$m['meeting_time'], ENT_QUOTES, 'UTF-8'),
            !empty($m['meet_url']) ? '<li><strong>Link:</strong> ' . htmlspecialchars((string)$m['meet_url'], ENT_QUOTES, 'UTF-8') . '</li>' : ''
        );
        $res = Mailer::send($pdo, (string)$m['counsellor_email'], (string)$m['counsellor_name'], 'Meeting Reminder: ' . (string)$m['title'], $html, 'meeting_reminder', (int)$m['enquiry_id']);
        if (!empty($res['sent'])) {
            $markMeet->execute([':id' => (int)$m['id']]);
            $summary['meetings_reminded']++;
        }
    }
}

// 4. Task & Reminder alerts
if (SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $tStmt = $pdo->prepare(
        "SELECT t.id, t.enquiry_id, t.task_type, t.title, t.due_date, t.due_time, t.notes,
                a.email AS counsellor_email, a.full_name AS counsellor_name
         FROM crm_tasks t
         INNER JOIN crm_admins a ON a.id = t.counsellor_admin_id
         WHERE t.status IN ('Pending','In Progress','Rescheduled')
           AND t.reminder_sent_at IS NULL
           AND a.is_active = 1 AND a.email <> ''
           AND (
                t.due_date < CURDATE()
                OR (t.due_date = CURDATE() AND (t.due_time IS NULL OR TIMESTAMP(t.due_date, t.due_time) <= DATE_ADD(NOW(), INTERVAL :lead MINUTE)))
           )
         LIMIT 30"
    );
    $tStmt->bindValue(':lead', $taskLeadMin, \PDO::PARAM_INT);
    $tStmt->execute();
    $markTask = $pdo->prepare("UPDATE crm_tasks SET reminder_sent_at = NOW() WHERE id = :id");
    foreach ($tStmt->fetchAll() as $tk) {
        $html = sprintf(
            '<p>Hi %s,</p><p>%s due:</p><ul><li><strong>Title:</strong> %s</li><li><strong>Due:</strong> %s %s IST</li><li><strong>Notes:</strong> %s</li></ul>',
            htmlspecialchars((string)$tk['counsellor_name'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$tk['task_type'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$tk['title'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)$tk['due_date'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)($tk['due_time'] ?? 'Anytime'), ENT_QUOTES, 'UTF-8'),
            htmlspecialchars((string)($tk['notes'] ?? '—'), ENT_QUOTES, 'UTF-8')
        );
        $res = Mailer::send($pdo, (string)$tk['counsellor_email'], (string)$tk['counsellor_name'], 'CRM Reminder: ' . (string)$tk['title'], $html, 'task_reminder', $tk['enquiry_id'] ? (int)$tk['enquiry_id'] : null);
        if (!empty($res['sent'])) {
            $markTask->execute([':id' => (int)$tk['id']]);
            $summary['tasks_reminded']++;
        }
    }
}

// 5. Configurable Auto-Lost Retention Rules (ONLY when explicitly approved & enabled by Admin)
if ($autoLostEnabled && SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active')) {
    $lostStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'lost', 'Lost');
    $candStmt = $pdo->prepare(
        "SELECT id, enquiry_code, status_name, retention_keep_active, retention_off_at, updated_at
         FROM crm_enquiries
         WHERE deleted_at IS NULL
           AND (
                (LOWER(status_name) = 'prospect' AND retention_keep_active = 0 AND retention_off_at IS NOT NULL AND retention_off_at <= DATE_SUB(NOW(), INTERVAL :pdays DAY))
                OR
                (LOWER(status_name) IN ('callback','follow-up required') AND updated_at <= DATE_SUB(NOW(), INTERVAL :cdays DAY))
           )
         LIMIT 100"
    );
    $candStmt->bindValue(':pdays', $prospectDays, \PDO::PARAM_INT);
    $candStmt->bindValue(':cdays', $callbackDays, \PDO::PARAM_INT);
    $candStmt->execute();
    $updLost = $pdo->prepare("UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id = :id");
    foreach ($candStmt->fetchAll() as $lead) {
        $reason = strtolower((string)$lead['status_name']) === 'prospect'
            ? "Auto-moved to Lost by approved retention rule: retention OFF for {$prospectDays}+ days"
            : "Auto-moved to Lost by approved retention rule: {$lead['status_name']} inactive for {$callbackDays}+ days";
        $updLost->execute([
            ':sid' => $lostStatus['status_id'],
            ':sname' => $lostStatus['status_name'],
            ':id' => (int)$lead['id'],
        ]);
        Auth::logActivity($pdo, (int)$lead['id'], null, 'auto_lost_retention', $reason, [
            'previous_status' => $lead['status_name'],
            'new_status' => $lostStatus['status_name'],
            'source' => 'cron',
        ]);
        $summary['auto_lost_moved']++;
    }
}

if (PHP_SAPI === 'cli') {
    echo json_encode($summary, JSON_PRETTY_PRINT) . "\n";
} else {
    header('Content-Type: application/json');
    echo json_encode(['success' => true, 'data' => $summary]);
}
