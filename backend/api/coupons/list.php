<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['coupons.view', 'coupons.assign', 'coupons.manage', 'coupons.reports']);

if (!CouponHelper::tablesReady($pdo)) {
    Response::ok([
        'migration_required' => true,
        'coupons' => [],
        'kpis' => [
            'total_coupons' => 0,
            'active_coupons' => 0,
            'redeemed_count' => 0,
            'pending_offers' => 0,
            'total_discount_given' => 0.0,
        ],
        'courses' => [],
        'referral_profiles' => [],
        'recent_assignments' => [],
        'audit_logs' => [],
    ]);
}

// Auto-expire past-due active coupons cleanly on read
try {
    $pdo->query(
        "UPDATE crm_coupons
         SET status = 'Expired'
         WHERE status = 'Active' AND valid_until IS NOT NULL AND valid_until < CURDATE()"
    );
} catch (\Throwable $ignored) {
}

$category = Validator::cleanString($_GET['category'] ?? '', 30);
$status = Validator::cleanString($_GET['status'] ?? '', 30);
$search = Validator::cleanString($_GET['search'] ?? '', 120);
$courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : 0;
$forEnrolment = !empty($_GET['for_enrolment']);
$includeAudit = !empty($_GET['include_audit']);

$where = ['1=1'];
$params = [];

if ($forEnrolment) {
    $where[] = "c.status = 'Active'";
    $where[] = "(c.valid_from IS NULL OR c.valid_from <= CURDATE())";
    $where[] = "(c.valid_until IS NULL OR c.valid_until >= CURDATE())";
    $where[] = "(c.usage_limit IS NULL OR c.usage_limit = 0 OR c.used_count < c.usage_limit)";
} elseif (in_array($status, CouponHelper::MASTER_STATUSES, true)) {
    $where[] = 'c.status = :st';
    $params[':st'] = $status;
}

if (in_array($category, CouponHelper::CATEGORIES, true)) {
    $where[] = 'c.category = :cat';
    $params[':cat'] = $category;
}

if ($search !== '') {
    $where[] = '(c.coupon_code LIKE :s1 OR c.coupon_name LIKE :s2 OR COALESCE(c.target_student_mobile, "") LIKE :s3 OR COALESCE(c.target_student_email, "") LIKE :s4)';
    $like = '%' . $search . '%';
    $params[':s1'] = $like;
    $params[':s2'] = $like;
    $params[':s3'] = $like;
    $params[':s4'] = $like;
}

// Trainers/counsellors without global coupons.view/manage only see referral coupons they own or general active coupons when assigning
$canManageCoupons = Auth::hasAnyPermission($user, ['coupons.manage', 'coupons.create']);
if (($user['role_slug'] ?? '') === 'trainer' && !$canManageCoupons) {
    $where[] = '(rp.owner_admin_id = :truid)';
    $params[':truid'] = (int)$user['id'];
}

$sql = "SELECT c.*,
               rp.referral_code AS linked_referral_code,
               rp.owner_name AS referral_owner_name,
               rp.owner_type AS referral_owner_type,
               adm.full_name AS created_by_name,
               (SELECT COUNT(*) FROM crm_coupon_assignments ca WHERE ca.coupon_id = c.id) AS total_assigned_count,
               (SELECT COUNT(*) FROM crm_coupon_assignments ca2 WHERE ca2.coupon_id = c.id AND ca2.status IN ('Assigned','Viewed','Accepted')) AS pending_assigned_count,
               (SELECT COALESCE(SUM(ca3.discount_amount), 0) FROM crm_coupon_assignments ca3 WHERE ca3.coupon_id = c.id AND ca3.status = 'Redeemed') AS total_redeemed_discount
        FROM crm_coupons c
        LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
        LEFT JOIN crm_admins adm ON adm.id = c.created_by_admin_id
        WHERE " . implode(' AND ', $where) . "
        ORDER BY CASE WHEN c.status = 'Active' THEN 0 WHEN c.status = 'Draft' THEN 1 ELSE 2 END ASC, c.created_at DESC
        LIMIT 300";

$stmt = $pdo->prepare($sql);
$stmt->execute($params);
$rows = $stmt->fetchAll();

// Filter course_id in PHP safely (JSON column compatibility across MariaDB/MySQL)
$coupons = [];
foreach ($rows as $row) {
    $courseIds = CouponHelper::decodeIdList($row['applicable_course_ids_json'] ?? null);
    if ($courseId > 0 && !empty($courseIds) && !in_array($courseId, $courseIds, true)) {
        continue;
    }
    $row['applicable_course_ids'] = $courseIds;
    $row['discount_value'] = (float)$row['discount_value'];
    $row['max_discount_amount'] = $row['max_discount_amount'] !== null ? (float)$row['max_discount_amount'] : null;
    $row['min_eligible_fee'] = (float)$row['min_eligible_fee'];
    $row['usage_limit'] = $row['usage_limit'] !== null ? (int)$row['usage_limit'] : null;
    $row['used_count'] = (int)$row['used_count'];
    $row['total_assigned_count'] = (int)($row['total_assigned_count'] ?? 0);
    $row['pending_assigned_count'] = (int)($row['pending_assigned_count'] ?? 0);
    $row['total_redeemed_discount'] = round((float)($row['total_redeemed_discount'] ?? 0), 2);
    $row['combinable_with_other_discounts'] = (bool)$row['combinable_with_other_discounts'];
    $coupons[] = $row;
}

// KPI summary
$kpiCouponRow = $pdo->query(
    "SELECT
        COUNT(*) AS total_coupons,
        SUM(CASE WHEN status = 'Active' AND (valid_until IS NULL OR valid_until >= CURDATE()) THEN 1 ELSE 0 END) AS active_coupons
     FROM crm_coupons"
)->fetch() ?: [];
$kpiAssignRow = $pdo->query(
    "SELECT
        SUM(CASE WHEN status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_count,
        SUM(CASE WHEN status IN ('Assigned','Viewed','Accepted') THEN 1 ELSE 0 END) AS pending_offers,
        COALESCE(SUM(CASE WHEN status = 'Redeemed' THEN discount_amount ELSE 0 END), 0) AS total_discount_given
     FROM crm_coupon_assignments"
)->fetch() ?: [];

$courses = [];
if (SchemaCompat::hasTable($pdo, 'crm_courses')) {
    $courses = $pdo->query(
        "SELECT id, name, code, fee_amount, is_active
         FROM crm_courses
         WHERE deleted_at IS NULL
         ORDER BY is_active DESC, name ASC"
    )->fetchAll();
}

$referralProfiles = $pdo->query(
    "SELECT id, referral_code, owner_name, owner_type, status
     FROM crm_referral_profiles
     ORDER BY owner_name ASC"
)->fetchAll();

$recentAssignments = [];
if (!$forEnrolment) {
    $recentAssignments = $pdo->query(
        "SELECT ca.*, en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                adm.full_name AS assigned_by_name
         FROM crm_coupon_assignments ca
         INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
         LEFT JOIN crm_admins adm ON adm.id = ca.assigned_by_admin_id
         ORDER BY ca.assigned_at DESC, ca.id DESC
         LIMIT 50"
    )->fetchAll();
}

$auditLogs = [];
if ($includeAudit && SchemaCompat::hasTable($pdo, 'crm_coupon_audit_logs')) {
    $auditLogs = $pdo->query(
        "SELECT l.*, adm.full_name AS actor_admin_name, c.coupon_code
         FROM crm_coupon_audit_logs l
         LEFT JOIN crm_admins adm ON adm.id = l.actor_admin_id
         LEFT JOIN crm_coupons c ON c.id = l.coupon_id
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 100"
    )->fetchAll();
}

Response::ok([
    'migration_required' => false,
    'coupons' => $coupons,
    'kpis' => [
        'total_coupons' => (int)($kpiCouponRow['total_coupons'] ?? 0),
        'active_coupons' => (int)($kpiCouponRow['active_coupons'] ?? 0),
        'redeemed_count' => (int)($kpiAssignRow['redeemed_count'] ?? 0),
        'pending_offers' => (int)($kpiAssignRow['pending_offers'] ?? 0),
        'total_discount_given' => round((float)($kpiAssignRow['total_discount_given'] ?? 0), 2),
    ],
    'courses' => $courses,
    'referral_profiles' => $referralProfiles,
    'recent_assignments' => $recentAssignments,
    'audit_logs' => $auditLogs,
]);
