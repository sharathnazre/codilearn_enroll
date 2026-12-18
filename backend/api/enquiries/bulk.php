<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/StaffProfileHelper.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StaffProfileHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? '', 40);

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

// Duplicate detection scan (read-only)
if ($action === 'find_duplicates') {
    Auth::requireAnyPermission($pdo, ['enquiries.view', 'enquiries.view_assigned']);
    $scope = $canViewAll ? '1=1' : 'assigned_counsellor_id = :uid';
    $params = $canViewAll ? [] : [':uid' => (int)$user['id']];
    $stmt = $pdo->prepare(
        "SELECT mobile_number, COUNT(*) AS cnt, GROUP_CONCAT(enquiry_code ORDER BY id ASC SEPARATOR ', ') AS codes
         FROM crm_enquiries
         WHERE deleted_at IS NULL AND mobile_number <> '' AND {$scope}
         GROUP BY mobile_number
         HAVING COUNT(*) > 1
         ORDER BY cnt DESC
         LIMIT 50"
    );
    $stmt->execute($params);
    Response::ok(['duplicates' => $stmt->fetchAll()]);
}

$rawIds = isset($body['ids']) && is_array($body['ids']) ? $body['ids'] : [];
$ids = array_values(array_unique(array_filter(array_map('intval', $rawIds), static fn (int $v): bool => $v > 0)));
if (empty($ids)) {
    Response::error('Select at least one enquiry to perform a bulk action.', 422);
}
if (count($ids) > 200) {
    Response::error('Maximum 200 enquiries can be modified in a single bulk operation.', 422);
}

$placeholders = [];
$idParams = [];
foreach ($ids as $idx => $id) {
    $ph = ":id_{$idx}";
    $placeholders[] = $ph;
    $idParams[$ph] = $id;
}
$inClause = implode(',', $placeholders);

if ($action === 'status') {
    Auth::requirePermission($pdo, 'enquiries.edit');
    $statusName = Validator::cleanString($body['status_name'] ?? '', 100);
    if ($statusName === '') {
        Response::error('Target status is required.', 422);
    }
    $stStmt = $pdo->prepare("SELECT id, name FROM crm_enquiry_statuses WHERE LOWER(name) = LOWER(:sn) LIMIT 1");
    $stStmt->execute([':sn' => $statusName]);
    $st = $stStmt->fetch();
    if (!$st) {
        Response::error('Selected status does not exist.', 422);
    }

    $scopeWhere = $canViewAll ? '' : ' AND assigned_counsellor_id = :my_uid';
    $params = array_merge($idParams, [':sid' => (int)$st['id'], ':sname' => (string)$st['name']]);
    if (!$canViewAll) {
        $params[':my_uid'] = (int)$user['id'];
    }

    $upd = $pdo->prepare("UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id IN ({$inClause}) AND deleted_at IS NULL{$scopeWhere}");
    $upd->execute($params);
    $affected = $upd->rowCount();
    foreach ($ids as $eid) {
        SchemaCompat::computeLeadScore($pdo, $eid);
        Auth::logActivity($pdo, $eid, (int)$user['id'], 'bulk_status_changed', "Bulk status updated to '{$st['name']}'");
    }
    Response::ok(['affected' => $affected], "Updated status to {$st['name']} for {$affected} enquiries.");
}

if ($action === 'assign') {
    Auth::requirePermission($pdo, 'enquiries.assign');
    if (Auth::isReadOnlyRole($user)) {
        Response::error('Read-only accounts cannot assign or reassign leads.', 403);
    }
    $counsellorId = isset($body['counsellor_id']) && is_numeric($body['counsellor_id']) ? (int)$body['counsellor_id'] : 0;
    if ($counsellorId <= 0) {
        Response::error('Valid counsellor ID is required.', 422);
    }
    $cStmt = $pdo->prepare("SELECT id, full_name FROM crm_admins WHERE id = :cid AND is_active = 1 AND deleted_at IS NULL LIMIT 1");
    $cStmt->execute([':cid' => $counsellorId]);
    $counsellor = $cStmt->fetch();
    if (!$counsellor) {
        Response::error('Selected counsellor was not found or is inactive.', 422);
    }

    $remarks = Validator::cleanString($body['remarks'] ?? 'Bulk assignment', 255) ?: 'Bulk assignment';
    $affected = 0;
    $pdo->beginTransaction();
    try {
        foreach ($ids as $eid) {
            StaffProfileHelper::assignOrReassignLead($pdo, $eid, $counsellorId, (int)$user['id'], $remarks);
            $affected++;
        }
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        Response::error($e->getMessage(), 422);
    }
    Response::ok(['affected' => $affected], "Assigned {$affected} enquiries to {$counsellor['full_name']}.");
}

if ($action === 'priority') {
    Auth::requirePermission($pdo, 'enquiries.edit');
    if (!SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority')) {
        Response::error('Run the additive database migration (v2026_12_15_0006) to enable lead priorities.', 503);
    }
    $priority = Validator::cleanString($body['priority'] ?? '', 20);
    if (!in_array($priority, ['High', 'Medium', 'Low'], true)) {
        Response::error('Priority must be High, Medium, or Low.', 422);
    }
    $scopeWhere = $canViewAll ? '' : ' AND assigned_counsellor_id = :my_uid';
    $params = array_merge($idParams, [':pr' => $priority]);
    if (!$canViewAll) {
        $params[':my_uid'] = (int)$user['id'];
    }
    $upd = $pdo->prepare("UPDATE crm_enquiries SET priority = :pr WHERE id IN ({$inClause}) AND deleted_at IS NULL{$scopeWhere}");
    $upd->execute($params);
    $affected = $upd->rowCount();
    foreach ($ids as $eid) {
        SchemaCompat::computeLeadScore($pdo, $eid);
        Auth::logActivity($pdo, $eid, (int)$user['id'], 'bulk_priority_changed', "Priority set to {$priority}");
    }
    Response::ok(['affected' => $affected], "Updated priority to {$priority} for {$affected} enquiries.");
}

if ($action === 'retention') {
    Auth::requirePermission($pdo, 'enquiries.edit');
    if (!SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active')) {
        Response::error('Run the additive database migration (v2026_12_15_0006) to enable retention tracking.', 503);
    }
    $keepActive = !empty($body['keep_active']) ? 1 : 0;
    $scopeWhere = $canViewAll ? '' : ' AND assigned_counsellor_id = :my_uid';
    $params = array_merge($idParams, [':ka' => $keepActive]);
    if (!$canViewAll) {
        $params[':my_uid'] = (int)$user['id'];
    }
    $sql = $keepActive === 1
        ? "UPDATE crm_enquiries SET retention_keep_active = :ka, retention_off_at = NULL WHERE id IN ({$inClause}) AND deleted_at IS NULL{$scopeWhere}"
        : "UPDATE crm_enquiries SET retention_keep_active = :ka, retention_off_at = COALESCE(retention_off_at, NOW()) WHERE id IN ({$inClause}) AND deleted_at IS NULL{$scopeWhere}";
    $upd = $pdo->prepare($sql);
    $upd->execute($params);
    $affected = $upd->rowCount();
    foreach ($ids as $eid) {
        SchemaCompat::computeLeadScore($pdo, $eid);
        Auth::logActivity(
            $pdo,
            $eid,
            (int)$user['id'],
            'retention_toggled',
            $keepActive === 1 ? 'Retention switched ON (countdown cancelled)' : 'Retention switched OFF (countdown started)'
        );
    }
    Response::ok(['affected' => $affected], $keepActive === 1 ? "Retention ON for {$affected} lead(s)." : "Retention OFF for {$affected} lead(s).");
}

if ($action === 'delete') {
    Auth::requirePermission($pdo, 'enquiries.delete');
    $upd = $pdo->prepare("UPDATE crm_enquiries SET deleted_at = NOW() WHERE id IN ({$inClause}) AND deleted_at IS NULL");
    $upd->execute($idParams);
    $affected = $upd->rowCount();
    foreach ($ids as $eid) {
        Auth::logActivity($pdo, $eid, (int)$user['id'], 'bulk_deleted', 'Enquiry archived via bulk delete');
    }
    Response::ok(['affected' => $affected], "Archived {$affected} enquiry record(s).");
}

if ($action === 'restore') {
    Auth::requirePermission($pdo, 'enquiries.delete');
    $upd = $pdo->prepare("UPDATE crm_enquiries SET deleted_at = NULL WHERE id IN ({$inClause}) AND deleted_at IS NOT NULL");
    $upd->execute($idParams);
    $affected = $upd->rowCount();
    foreach ($ids as $eid) {
        Auth::logActivity($pdo, $eid, (int)$user['id'], 'enquiry_restored', 'Archived enquiry restored to active records');
    }
    Response::ok(['affected' => $affected], "Restored {$affected} enquiry record(s).");
}

Response::error('Unsupported bulk action.', 422);
