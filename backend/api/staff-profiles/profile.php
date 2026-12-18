<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/StaffProfileHelper.php';

use App\Auth;
use App\Response;
use App\Security;
use App\StaffProfileHelper;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = StaffProfileHelper::requireModuleAccess($pdo);

$staffId = isset($_GET['staff_id']) && is_numeric($_GET['staff_id']) ? (int)$_GET['staff_id'] : 0;
if ($staffId <= 0) {
    Response::error('Valid staff_id is required.', 422);
}

$staff = StaffProfileHelper::fetchStaffUser($pdo, $staffId);
if (!$staff) {
    Response::error('Selected staff user was not found.', 404);
}

$preset = Validator::cleanString($_GET['date_preset'] ?? 'this_month', 32);
$dateFromRaw = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateToRaw = Validator::cleanString($_GET['date_to'] ?? '', 20);
$range = StaffProfileHelper::resolveDateRange($preset, $dateFromRaw, $dateToRaw);
$dateFrom = $range['date_from'];
$dateTo = $range['date_to'];

$bucket = Validator::cleanString($_GET['bucket'] ?? 'new_assigned', 32);
$allowedBuckets = ['new_assigned', 'attempted', 'followups', 'enrolled', 'lost', 'junk'];
if (!in_array($bucket, $allowedBuckets, true)) {
    $bucket = 'new_assigned';
}
$followupSub = Validator::cleanString($_GET['followup_sub'] ?? 'all', 24);
$search = Validator::cleanString($_GET['search'] ?? '', 120);

$policy = StaffProfileHelper::getAttributionPolicy($pdo);
$metrics = StaffProfileHelper::computeStaffMetrics($pdo, $staffId, $dateFrom, $dateTo, $policy);
$bucketData = StaffProfileHelper::fetchBucketItems($pdo, $staffId, $bucket, $dateFrom, $dateTo, $policy, [
    'followup_sub' => $followupSub,
    'search' => $search,
]);
$targetsInfo = StaffProfileHelper::fetchTargetsForStaff($pdo, $staffId, $dateFrom, $dateTo);
$achievement = StaffProfileHelper::evaluateTargetAchievement($targetsInfo['active_target'], $metrics);
$assignmentHistory = StaffProfileHelper::fetchAssignmentHistory($pdo, $staffId, 80);

// Also provide active eligible assignees list for quick reassign modal
$activeStaffOptions = StaffProfileHelper::fetchAuthorizedLeadStaff($pdo, ['active_only' => true]);

Response::ok([
    'migration_required' => !StaffProfileHelper::tablesReady($pdo),
    'date_range' => $range,
    'attribution_policy' => $policy,
    'staff' => $staff,
    'kpis' => $metrics,
    'bucket_counts' => [
        'new_assigned' => $metrics['new_leads'],
        'attempted' => $metrics['attempted_leads'],
        'followups' => ($metrics['followups_pending'] + $metrics['followups_completed']),
        'enrolled' => $metrics['enrolled_students'],
        'lost' => $metrics['lost_leads'],
        'junk' => $metrics['junk_leads'],
    ],
    'active_bucket' => $bucketData,
    'targets' => $targetsInfo['all_targets'],
    'active_target' => $targetsInfo['active_target'],
    'target_achievement' => $achievement,
    'assignment_history' => $assignmentHistory,
    'active_staff_options' => array_map(static fn (array $s): array => [
        'id' => $s['id'],
        'full_name' => $s['full_name'],
        'role_name' => $s['role_name'],
        'role_slug' => $s['role_slug'],
    ], $activeStaffOptions),
    'permissions_context' => [
        'can_assign' => Auth::hasPermission($user, 'enquiries.assign') && !Auth::isReadOnlyRole($user),
        'can_manage_targets' => Auth::hasPermission($user, 'staff_profiles.targets') && !Auth::isReadOnlyRole($user),
    ],
]);
