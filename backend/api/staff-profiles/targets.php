<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/StaffProfileHelper.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\StaffProfileHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
StaffProfileHelper::requireModuleAccess($pdo);
$user = Auth::requirePermission($pdo, 'staff_profiles.targets');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot modify staff targets or attribution settings.', 403);
}

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save_target', 40);

if ($action === 'save_attribution_policy') {
    $policy = Validator::cleanString($body['policy'] ?? '', 64);
    if (!in_array($policy, StaffProfileHelper::VALID_ATTRIBUTION_POLICIES, true)) {
        Response::error('Invalid collection attribution policy.', 422);
    }
    $prev = StaffProfileHelper::getAttributionPolicy($pdo);
    Settings::upsertMany($pdo, 'admissions', ['staff_collection_attribution' => $policy], (int)$user['id']);
    Auth::auditLog(
        $pdo,
        'staff_profiles',
        'attribution_policy_updated',
        null,
        ['staff_collection_attribution' => $prev],
        ['staff_collection_attribution' => $policy],
        "Collection attribution policy updated to {$policy}",
        (int)$user['id']
    );
    Response::ok(['attribution_policy' => $policy], 'Collection attribution policy updated.');
}

SchemaCompat::requireTable($pdo, 'crm_staff_targets', 'Optional Staff Targets', 'v2026_12_18_0016');

if ($action === 'toggle_target') {
    $targetId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    $enabled = !empty($body['is_enabled']) ? 1 : 0;
    if ($targetId <= 0) {
        Response::error('Valid target ID is required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_staff_targets WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $targetId]);
    $existing = $stmt->fetch();
    if (!$existing) {
        Response::error('Target configuration not found.', 404);
    }
    $pdo->prepare("UPDATE crm_staff_targets SET is_enabled = :en, updated_by_admin_id = :uid WHERE id = :id")
        ->execute([':en' => $enabled, ':uid' => (int)$user['id'], ':id' => $targetId]);

    Auth::auditLog(
        $pdo,
        'staff_profiles',
        $enabled ? 'target_enabled' : 'target_disabled',
        $targetId,
        ['is_enabled' => (int)$existing['is_enabled']],
        ['is_enabled' => $enabled],
        "Staff target #{$targetId} " . ($enabled ? 'enabled' : 'disabled'),
        (int)$user['id']
    );
    Response::ok(['id' => $targetId, 'is_enabled' => $enabled === 1], $enabled ? 'Target enabled.' : 'Target disabled.');
}

if ($action === 'delete_target') {
    $targetId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($targetId <= 0) {
        Response::error('Valid target ID is required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_staff_targets WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $targetId]);
    $existing = $stmt->fetch();
    if (!$existing) {
        Response::error('Target configuration not found.', 404);
    }
    $pdo->prepare("DELETE FROM crm_staff_targets WHERE id = :id")->execute([':id' => $targetId]);
    Auth::auditLog(
        $pdo,
        'staff_profiles',
        'target_deleted',
        $targetId,
        $existing,
        null,
        "Deleted optional target #{$targetId}",
        (int)$user['id']
    );
    Response::ok(['id' => $targetId], 'Target removed.');
}

// Create or update optional staff target
$targetId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$adminId = isset($body['admin_id']) && is_numeric($body['admin_id']) ? (int)$body['admin_id'] : 0;
if ($adminId <= 0) {
    Response::error('Valid staff user ID is required.', 422);
}
$staff = StaffProfileHelper::fetchStaffUser($pdo, $adminId);
if (!$staff) {
    Response::error('Target staff user not found.', 404);
}

$periodType = ($body['period_type'] ?? 'monthly') === 'custom' ? 'custom' : 'monthly';
$startDate = Validator::cleanString($body['start_date'] ?? '', 20);
$endDate = Validator::cleanString($body['end_date'] ?? '', 20);
$periodLabel = Validator::cleanString($body['period_label'] ?? '', 80);

if ($periodType === 'monthly' && !empty($body['month']) && preg_match('/^\d{4}-\d{2}$/', (string)$body['month'])) {
    $startDate = (string)$body['month'] . '-01';
    $endDate = date('Y-m-t', strtotime($startDate));
    if ($periodLabel === '') {
        $periodLabel = date('F Y', strtotime($startDate));
    }
}

if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $endDate)) {
    Response::error('Valid start date and end date (YYYY-MM-DD) are required.', 422);
}
if ($startDate > $endDate) {
    Response::error('Target start date cannot be after end date.', 422);
}
if ($periodLabel === '') {
    $periodLabel = $periodType === 'monthly'
        ? date('F Y', strtotime($startDate))
        : ($startDate . ' to ' . $endDate);
}

$parseOptionalInt = static function (mixed $v): ?int {
    if ($v === null || $v === '') {
        return null;
    }
    if (!is_numeric($v)) {
        return null;
    }
    $n = (int)$v;
    return $n >= 0 ? $n : null;
};

$parseOptionalMoney = static function (mixed $v): ?float {
    if ($v === null || $v === '') {
        return null;
    }
    if (!is_numeric($v)) {
        return null;
    }
    $f = round((float)$v, 2);
    return $f >= 0 ? $f : null;
};

$leadTarget = $parseOptionalInt($body['lead_assignment_target'] ?? null);
$enrolTarget = $parseOptionalInt($body['enrolment_target'] ?? null);
$collectTarget = $parseOptionalMoney($body['collection_target'] ?? null);
$followupTarget = $parseOptionalInt($body['followup_completion_target'] ?? null);

if ($leadTarget === null && $enrolTarget === null && $collectTarget === null && $followupTarget === null) {
    Response::error('Configure at least one optional target value or disable the target instead.', 422);
}

$isEnabled = array_key_exists('is_enabled', $body) ? (!empty($body['is_enabled']) ? 1 : 0) : 1;
$notes = Validator::cleanString($body['notes'] ?? '', 255);

if ($targetId > 0) {
    $chk = $pdo->prepare("SELECT * FROM crm_staff_targets WHERE id = :id LIMIT 1");
    $chk->execute([':id' => $targetId]);
    $existing = $chk->fetch();
    if (!$existing) {
        Response::error('Target record not found.', 404);
    }

    $upd = $pdo->prepare(
        "UPDATE crm_staff_targets
         SET admin_id = :aid,
             period_type = :ptype,
             period_label = :plabel,
             start_date = :sd,
             end_date = :ed,
             lead_assignment_target = :lt,
             enrolment_target = :et,
             collection_target = :ct,
             followup_completion_target = :ft,
             is_enabled = :en,
             notes = :notes,
             updated_by_admin_id = :uid
         WHERE id = :id"
    );
    $upd->execute([
        ':aid' => $adminId,
        ':ptype' => $periodType,
        ':plabel' => $periodLabel,
        ':sd' => $startDate,
        ':ed' => $endDate,
        ':lt' => $leadTarget,
        ':et' => $enrolTarget,
        ':ct' => $collectTarget,
        ':ft' => $followupTarget,
        ':en' => $isEnabled,
        ':notes' => $notes !== '' ? $notes : null,
        ':uid' => (int)$user['id'],
        ':id' => $targetId,
    ]);

    Auth::auditLog(
        $pdo,
        'staff_profiles',
        'target_updated',
        $targetId,
        $existing,
        ['period_label' => $periodLabel, 'start_date' => $startDate, 'end_date' => $endDate, 'is_enabled' => $isEnabled],
        "Updated target '{$periodLabel}' for {$staff['full_name']}",
        (int)$user['id']
    );

    Response::ok(['id' => $targetId], 'Staff target updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_staff_targets
        (admin_id, period_type, period_label, start_date, end_date,
         lead_assignment_target, enrolment_target, collection_target, followup_completion_target,
         is_enabled, notes, created_by_admin_id, updated_by_admin_id)
     VALUES
        (:aid, :ptype, :plabel, :sd, :ed, :lt, :et, :ct, :ft, :en, :notes, :uid1, :uid2)"
);
$ins->execute([
    ':aid' => $adminId,
    ':ptype' => $periodType,
    ':plabel' => $periodLabel,
    ':sd' => $startDate,
    ':ed' => $endDate,
    ':lt' => $leadTarget,
    ':et' => $enrolTarget,
    ':ct' => $collectTarget,
    ':ft' => $followupTarget,
    ':en' => $isEnabled,
    ':notes' => $notes !== '' ? $notes : null,
    ':uid1' => (int)$user['id'],
    ':uid2' => (int)$user['id'],
]);
$newId = (int)$pdo->lastInsertId();

Auth::auditLog(
    $pdo,
    'staff_profiles',
    'target_created',
    $newId,
    null,
    ['admin_id' => $adminId, 'period_label' => $periodLabel, 'start_date' => $startDate, 'end_date' => $endDate],
    "Created target '{$periodLabel}' for {$staff['full_name']}",
    (int)$user['id']
);

Response::ok(['id' => $newId], 'Staff target created successfully.');
