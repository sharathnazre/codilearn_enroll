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

Security::requireMethod('GET');
$pdo = crm_db();
$user = StaffProfileHelper::requireModuleAccess($pdo);

$preset = Validator::cleanString($_GET['date_preset'] ?? 'this_month', 32);
$dateFromRaw = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateToRaw = Validator::cleanString($_GET['date_to'] ?? '', 20);
$range = StaffProfileHelper::resolveDateRange($preset, $dateFromRaw, $dateToRaw);
$dateFrom = $range['date_from'];
$dateTo = $range['date_to'];

$roleFilter = Validator::cleanString($_GET['role'] ?? 'all', 64);
$statusFilter = Validator::cleanString($_GET['status'] ?? 'all', 20);
$search = Validator::cleanString($_GET['search'] ?? '', 120);
$sortBy = Validator::cleanString($_GET['sort_by'] ?? 'most_leads', 40);

$policy = StaffProfileHelper::getAttributionPolicy($pdo);
$staffRows = StaffProfileHelper::fetchAuthorizedLeadStaff($pdo, [
    'role' => $roleFilter,
    'status' => $statusFilter,
    'search' => $search,
]);

$directory = [];
foreach ($staffRows as $staff) {
    $sid = (int)$staff['id'];
    $metrics = StaffProfileHelper::computeStaffMetrics($pdo, $sid, $dateFrom, $dateTo, $policy);
    $targetsInfo = StaffProfileHelper::fetchTargetsForStaff($pdo, $sid, $dateFrom, $dateTo);
    $achievement = StaffProfileHelper::evaluateTargetAchievement($targetsInfo['active_target'], $metrics);

    $directory[] = array_merge($staff, [
        'metrics' => $metrics,
        'active_target' => $targetsInfo['active_target'],
        'target_achievement' => $achievement,
    ]);
}

// Sort staff comparison directory
usort($directory, static function (array $a, array $b) use ($sortBy): int {
    $ma = $a['metrics'];
    $mb = $b['metrics'];
    switch ($sortBy) {
        case 'most_enrolments':
            $cmp = ($mb['enrolled_students'] <=> $ma['enrolled_students'])
                ?: ($mb['conversion_rate'] <=> $ma['conversion_rate']);
            break;
        case 'highest_conversion':
            $cmp = ($mb['conversion_rate'] <=> $ma['conversion_rate'])
                ?: ($mb['enrolled_students'] <=> $ma['enrolled_students']);
            break;
        case 'highest_collection':
            $cmp = ($mb['total_collected_amount'] <=> $ma['total_collected_amount'])
                ?: ($mb['enrolled_students'] <=> $ma['enrolled_students']);
            break;
        case 'most_pending_followups':
            $cmp = ($mb['followups_pending'] <=> $ma['followups_pending'])
                ?: ($mb['overdue_followups'] <=> $ma['overdue_followups']);
            break;
        case 'name_asc':
            $cmp = strcasecmp((string)$a['full_name'], (string)$b['full_name']);
            break;
        case 'most_leads':
        default:
            $cmp = ($mb['total_assigned_leads'] <=> $ma['total_assigned_leads'])
                ?: ($mb['enrolled_students'] <=> $ma['enrolled_students']);
            break;
    }
    return $cmp !== 0 ? $cmp : ($a['id'] <=> $b['id']);
});

// Deduplicated team-wide totals (avoids double-counting reassigned leads or multi-touch records)
$unassignedLeadsCount = (int)$pdo->query(
    "SELECT COUNT(*) FROM crm_enquiries WHERE deleted_at IS NULL AND assigned_counsellor_id IS NULL"
)->fetchColumn();

$teamLeadWhere = ['e.deleted_at IS NULL'];
$teamLeadParams = [];
if ($dateFrom !== null) {
    $teamLeadWhere[] = 'DATE(e.created_at) >= :tdf';
    $teamLeadParams[':tdf'] = $dateFrom;
}
if ($dateTo !== null) {
    $teamLeadWhere[] = 'DATE(e.created_at) <= :tdt';
    $teamLeadParams[':tdt'] = $dateTo;
}
$tlStmt = $pdo->prepare(
    "SELECT COUNT(DISTINCT e.id) AS total_leads,
            SUM(CASE WHEN e.assigned_counsellor_id IS NULL THEN 1 ELSE 0 END) AS unassigned_in_range,
            SUM(CASE WHEN LOWER(e.status_name) IN ('lost','not interested') THEN 1 ELSE 0 END) AS lost_leads,
            SUM(CASE WHEN LOWER(e.status_name) = 'junk' THEN 1 ELSE 0 END) AS junk_leads
     FROM crm_enquiries e
     WHERE " . implode(' AND ', $teamLeadWhere)
);
$tlStmt->execute($teamLeadParams);
$tlRow = $tlStmt->fetch() ?: [];

$teamEnrolled = 0;
$teamCollected = 0.0;
$teamOutstanding = 0.0;
if (SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
    $teWhere = ["en.enrolment_status IN ('Enrolled','Active','Completed')"];
    $teParams = [];
    if ($dateFrom !== null) {
        $teWhere[] = 'en.admission_date >= :tedf';
        $teParams[':tedf'] = $dateFrom;
    }
    if ($dateTo !== null) {
        $teWhere[] = 'en.admission_date <= :tedt';
        $teParams[':tedt'] = $dateTo;
    }
    $teStmt = $pdo->prepare("SELECT COUNT(DISTINCT en.id) FROM crm_enrolments en WHERE " . implode(' AND ', $teWhere));
    $teStmt->execute($teParams);
    $teamEnrolled = (int)$teStmt->fetchColumn();

    if (SchemaCompat::hasTable($pdo, 'crm_payments')) {
        $tpWhere = ["p.verification_status = 'Verified'", "p.is_reversed = 0"];
        $tpParams = [];
        if ($dateFrom !== null) {
            $tpWhere[] = 'p.payment_date >= :tpdf';
            $tpParams[':tpdf'] = $dateFrom;
        }
        if ($dateTo !== null) {
            $tpWhere[] = 'p.payment_date <= :tpdt';
            $tpParams[':tpdt'] = $dateTo;
        }
        $tpStmt = $pdo->prepare("SELECT COALESCE(SUM(p.amount), 0) FROM crm_payments p WHERE " . implode(' AND ', $tpWhere));
        $tpStmt->execute($tpParams);
        $grossTeamPaid = (float)$tpStmt->fetchColumn();

        $refundTeam = 0.0;
        if (SchemaCompat::hasTable($pdo, 'crm_refunds')) {
            $trWhere = ["rf.status = 'Processed'"];
            $trParams = [];
            if ($dateFrom !== null) {
                $trWhere[] = 'DATE(COALESCE(rf.approved_at, rf.created_at)) >= :trdf';
                $trParams[':trdf'] = $dateFrom;
            }
            if ($dateTo !== null) {
                $trWhere[] = 'DATE(COALESCE(rf.approved_at, rf.created_at)) <= :trdt';
                $trParams[':trdt'] = $dateTo;
            }
            $trStmt = $pdo->prepare("SELECT COALESCE(SUM(rf.amount), 0) FROM crm_refunds rf WHERE " . implode(' AND ', $trWhere));
            $trStmt->execute($trParams);
            $refundTeam = (float)$trStmt->fetchColumn();
        }
        $teamCollected = round(max(0.0, $grossTeamPaid - $refundTeam), 2);
    }

    if (SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
        $teamOutstanding = round((float)$pdo->query(
            "SELECT COALESCE(SUM(sf.outstanding_balance), 0)
             FROM crm_student_fees sf
             INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
             WHERE sf.fee_status <> 'Cancelled'
               AND en.enrolment_status IN ('Enrolled','Active','Completed')"
        )->fetchColumn(), 2);
    }
}

$totalLeadsDeduplicated = (int)($tlRow['total_leads'] ?? 0);
$teamConversionRate = $totalLeadsDeduplicated > 0
    ? round(min(100.0, ($teamEnrolled / $totalLeadsDeduplicated) * 100), 1)
    : 0.0;

$rolesList = $pdo->query("SELECT id, slug, name FROM crm_roles ORDER BY id ASC")->fetchAll();

Response::ok([
    'migration_required' => !StaffProfileHelper::tablesReady($pdo),
    'date_range' => $range,
    'attribution_policy' => $policy,
    'roles' => $rolesList,
    'staff' => $directory,
    'team_summary' => [
        'total_staff' => count($directory),
        'active_staff' => count(array_filter($directory, static fn (array $s): bool => !empty($s['is_active']))),
        'total_leads' => $totalLeadsDeduplicated,
        'unassigned_leads_all_time' => $unassignedLeadsCount,
        'unassigned_in_range' => (int)($tlRow['unassigned_in_range'] ?? 0),
        'enrolled_students' => $teamEnrolled,
        'lost_leads' => (int)($tlRow['lost_leads'] ?? 0),
        'junk_leads' => (int)($tlRow['junk_leads'] ?? 0),
        'team_conversion_rate' => $teamConversionRate,
        'total_collected' => $teamCollected,
        'total_outstanding' => $teamOutstanding,
    ],
    'permissions_context' => [
        'can_assign' => Auth::hasPermission($user, 'enquiries.assign') && !Auth::isReadOnlyRole($user),
        'can_manage_targets' => Auth::hasPermission($user, 'staff_profiles.targets') && !Auth::isReadOnlyRole($user),
    ],
]);
