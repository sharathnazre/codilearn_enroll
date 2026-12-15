<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\EnquiryHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\Validator;

$pdo = crm_db();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method === 'GET') {
    Auth::requirePermission($pdo, 'followups.manage');
    $auto = Settings::getGroup($pdo, 'automation');
    $prospectDays = max(1, (int)($auto['prospect_retention_days'] ?? 15));
    $callbackDays = max(1, (int)($auto['callback_inactivity_days'] ?? 5));
    $hasRetention = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active');

    $watchList = [];
    $eligibleForLost = [];

    if ($hasRetention) {
        $wStmt = $pdo->prepare(
            "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.status_name,
                    e.retention_keep_active, e.retention_off_at, e.updated_at,
                    DATEDIFF(DATE_ADD(e.retention_off_at, INTERVAL :pdays DAY), NOW()) AS days_remaining,
                    a.full_name AS counsellor_name
             FROM crm_enquiries e
             LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
             WHERE e.deleted_at IS NULL
               AND LOWER(e.status_name) IN ('prospect','new','contacted','interested')
               AND e.retention_keep_active = 0
               AND e.retention_off_at IS NOT NULL
             ORDER BY e.retention_off_at ASC
             LIMIT 100"
        );
        $wStmt->bindValue(':pdays', $prospectDays, PDO::PARAM_INT);
        $wStmt->execute();
        $watchList = $wStmt->fetchAll();

        $eStmt = $pdo->prepare(
            "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.status_name,
                    e.retention_keep_active, e.retention_off_at, e.updated_at,
                    CASE
                        WHEN LOWER(e.status_name) = 'prospect' THEN CONCAT('Retention OFF for ', DATEDIFF(NOW(), e.retention_off_at), ' days')
                        ELSE CONCAT(e.status_name, ' inactive for ', DATEDIFF(NOW(), e.updated_at), ' days')
                    END AS trigger_reason
             FROM crm_enquiries e
             WHERE e.deleted_at IS NULL
               AND (
                    (LOWER(e.status_name) = 'prospect' AND e.retention_keep_active = 0 AND e.retention_off_at IS NOT NULL AND e.retention_off_at <= DATE_SUB(NOW(), INTERVAL :pdays DAY))
                    OR
                    (LOWER(e.status_name) IN ('callback','follow-up required') AND e.updated_at <= DATE_SUB(NOW(), INTERVAL :cdays DAY))
               )
             ORDER BY e.updated_at ASC
             LIMIT 100"
        );
        $eStmt->bindValue(':pdays', $prospectDays, PDO::PARAM_INT);
        $eStmt->bindValue(':cdays', $callbackDays, PDO::PARAM_INT);
        $eStmt->execute();
        $eligibleForLost = $eStmt->fetchAll();
    }

    Response::ok([
        'rules' => [
            'auto_lost_enabled' => !empty($auto['auto_lost_enabled']),
            'prospect_retention_days' => $prospectDays,
            'callback_inactivity_days' => $callbackDays,
            'meet_reminder_minutes' => max(5, (int)($auto['meet_reminder_minutes'] ?? 15)),
            'followup_reminder_minutes' => max(5, (int)($auto['followup_reminder_minutes'] ?? 10)),
            'task_reminder_minutes' => max(5, (int)($auto['task_reminder_minutes'] ?? 10)),
        ],
        'schema_ready' => $hasRetention,
        'watch_list' => $watchList,
        'eligible_for_lost' => $eligibleForLost,
    ]);
}

Security::requireMethod('POST');
Security::verifyCsrfToken();
$user = Auth::requireRole($pdo, ['super_admin', 'admin']);
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save_rules', 40);

if ($action === 'save_rules') {
    Settings::setMany($pdo, 'automation', [
        'auto_lost_enabled' => !empty($body['auto_lost_enabled']) ? '1' : '0',
        'prospect_retention_days' => (string)Validator::clampInt($body['prospect_retention_days'] ?? 15, 1, 365, 15),
        'callback_inactivity_days' => (string)Validator::clampInt($body['callback_inactivity_days'] ?? 5, 1, 180, 5),
        'meet_reminder_minutes' => (string)Validator::clampInt($body['meet_reminder_minutes'] ?? 15, 5, 120, 15),
        'followup_reminder_minutes' => (string)Validator::clampInt($body['followup_reminder_minutes'] ?? 10, 5, 120, 10),
        'task_reminder_minutes' => (string)Validator::clampInt($body['task_reminder_minutes'] ?? 10, 5, 120, 10),
    ], (int)$user['id']);
    Auth::logActivity($pdo, null, (int)$user['id'], 'automation_rules_updated', 'Updated follow-up reminder & retention governance rules');
    Response::ok(['saved' => true], 'Automation & retention rules saved.');
}

if ($action === 'run_approved_auto_lost') {
    if (empty($body['approved_by_admin'])) {
        Response::error('Explicit administrator approval is required before transitioning leads to Lost.', 403);
    }
    if (!SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active')) {
        Response::error('Run the additive migration (v2026_12_15_0006) first.', 503);
    }

    $auto = Settings::getGroup($pdo, 'automation');
    $prospectDays = max(1, (int)($auto['prospect_retention_days'] ?? 15));
    $callbackDays = max(1, (int)($auto['callback_inactivity_days'] ?? 5));
    $lostStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'lost', 'Lost');

    $selectedIds = isset($body['enquiry_ids']) && is_array($body['enquiry_ids'])
        ? array_values(array_filter(array_map('intval', $body['enquiry_ids']), static fn (int $v): bool => $v > 0))
        : [];

    $candStmt = $pdo->prepare(
        "SELECT id, enquiry_code, status_name, retention_off_at, updated_at
         FROM crm_enquiries
         WHERE deleted_at IS NULL
           AND (
                (LOWER(status_name) = 'prospect' AND retention_keep_active = 0 AND retention_off_at IS NOT NULL AND retention_off_at <= DATE_SUB(NOW(), INTERVAL :pdays DAY))
                OR
                (LOWER(status_name) IN ('callback','follow-up required') AND updated_at <= DATE_SUB(NOW(), INTERVAL :cdays DAY))
           )
         LIMIT 100"
    );
    $candStmt->bindValue(':pdays', $prospectDays, PDO::PARAM_INT);
    $candStmt->bindValue(':cdays', $callbackDays, PDO::PARAM_INT);
    $candStmt->execute();
    $candidates = $candStmt->fetchAll();

    $moved = 0;
    $upd = $pdo->prepare("UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id = :id");
    foreach ($candidates as $lead) {
        $eid = (int)$lead['id'];
        if (!empty($selectedIds) && !in_array($eid, $selectedIds, true)) {
            continue;
        }
        $upd->execute([
            ':sid' => $lostStatus['status_id'],
            ':sname' => $lostStatus['status_name'],
            ':id' => $eid,
        ]);
        SchemaCompat::computeLeadScore($pdo, $eid);
        Auth::logActivity(
            $pdo,
            $eid,
            (int)$user['id'],
            'auto_lost_approved',
            "Moved from '{$lead['status_name']}' to 'Lost' under administrator-approved retention rule",
            ['previous_status' => $lead['status_name'], 'new_status' => $lostStatus['status_name']]
        );
        $moved++;
    }

    Response::ok(['moved' => $moved], $moved > 0 ? "Moved {$moved} eligible lead(s) to Lost with full audit logs." : 'No leads matched the retention threshold.');
}

Response::error('Unsupported automation action.', 422);
