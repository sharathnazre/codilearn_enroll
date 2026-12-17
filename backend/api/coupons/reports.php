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
$user = Auth::requireAnyPermission($pdo, ['coupons.reports', 'referrals.reports', 'coupons.view', 'referrals.view', 'reports.view']);

if (!CouponHelper::tablesReady($pdo)) {
    Response::ok([
        'migration_required' => true,
        'kpis' => [],
        'by_campaign' => [],
        'by_referral' => [],
        'by_course' => [],
        'assignments' => [],
        'referral_attributions' => [],
    ]);
}

$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);
$category = Validator::cleanString($_GET['category'] ?? '', 30);
$status = Validator::cleanString($_GET['status'] ?? '', 30);
$format = strtolower(Validator::cleanString($_GET['format'] ?? 'json', 10));
$reportType = strtolower(Validator::cleanString($_GET['report_type'] ?? 'assignments', 20));

$canSeeAllRefs = ($user['role_slug'] ?? '') === 'super_admin' || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports', 'reports.view']);

$aWhere = ['1=1'];
$aParams = [];
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $aWhere[] = 'DATE(ca.assigned_at) >= :adf';
    $aParams[':adf'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $aWhere[] = 'DATE(ca.assigned_at) <= :adt';
    $aParams[':adt'] = $dateTo;
}
if (in_array($category, CouponHelper::CATEGORIES, true)) {
    $aWhere[] = 'ca.category_snapshot = :acat';
    $aParams[':acat'] = $category;
}
if (in_array($status, CouponHelper::ASSIGNMENT_STATUSES, true)) {
    $aWhere[] = 'ca.status = :ast';
    $aParams[':ast'] = $status;
}
$aSql = implode(' AND ', $aWhere);

$rWhere = $canSeeAllRefs ? ['1=1'] : ['rp.owner_admin_id = :ruid'];
$rParams = $canSeeAllRefs ? [] : [':ruid' => (int)$user['id']];
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $rWhere[] = 'DATE(ra.attributed_at) >= :rdf';
    $rParams[':rdf'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $rWhere[] = 'DATE(ra.attributed_at) <= :rdt';
    $rParams[':rdt'] = $dateTo;
}
$rSql = implode(' AND ', $rWhere);

// CSV Export helper (neutralizes spreadsheet formula injection)
$sendCsv = static function (string $filename, array $headers, array $rows): never {
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('X-Content-Type-Options: nosniff');
    $out = fopen('php://output', 'w');
    if ($out === false) {
        exit;
    }
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, $headers);
    foreach ($rows as $r) {
        $safe = [];
        foreach ($r as $val) {
            $s = (string)($val ?? '');
            if ($s !== '' && preg_match('/^[=+\-@\t\r]/', $s)) {
                $s = "'" . $s;
            }
            $safe[] = $s;
        }
        fputcsv($out, $safe);
    }
    fclose($out);
    exit;
};

if ($format === 'csv') {
    if ($reportType === 'coupons') {
        Auth::requireAnyPermission($pdo, ['coupons.reports', 'coupons.view', 'reports.view']);
        $rows = $pdo->query(
            "SELECT c.coupon_code, c.coupon_name, c.category, c.discount_type, c.discount_value,
                    c.max_discount_amount, c.min_eligible_fee, c.usage_limit, c.used_count,
                    c.status, c.valid_from, c.valid_until,
                    (SELECT COALESCE(SUM(ca.discount_amount), 0) FROM crm_coupon_assignments ca WHERE ca.coupon_id = c.id AND ca.status = 'Redeemed') AS total_redeemed_discount
             FROM crm_coupons c
             ORDER BY c.created_at DESC"
        )->fetchAll();
        $csvRows = array_map(static fn (array $r): array => [
            $r['coupon_code'],
            $r['coupon_name'],
            $r['category'],
            $r['discount_type'],
            $r['discount_value'],
            $r['max_discount_amount'] ?? '',
            $r['min_eligible_fee'],
            $r['usage_limit'] ?? 'Unlimited',
            $r['used_count'],
            $r['status'],
            $r['valid_from'] ?? '',
            $r['valid_until'] ?? '',
            $r['total_redeemed_discount'],
        ], $rows);
        $sendCsv(
            'coupons_summary_' . date('Ymd_His') . '.csv',
            ['Coupon Code', 'Offer Name', 'Category', 'Discount Type', 'Discount Value', 'Max Cap', 'Min Fee', 'Usage Limit', 'Redeemed Count', 'Status', 'Valid From', 'Valid Until', 'Total Redeemed Discount (INR)'],
            $csvRows
        );
    }

    if ($reportType === 'referrals') {
        Auth::requireAnyPermission($pdo, ['referrals.reports', 'referrals.view', 'reports.view']);
        $stmt = $pdo->prepare(
            "SELECT ra.referral_code, rp.owner_name, rp.owner_type,
                    eq.enquiry_code, eq.full_name AS enquiry_name, eq.mobile_number AS enquiry_mobile,
                    en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                    ra.status AS attribution_status, ra.attributed_at, ra.confirmed_at
             FROM crm_referral_attributions ra
             INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
             LEFT JOIN crm_enquiries eq ON eq.id = ra.enquiry_id
             LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
             WHERE {$rSql}
             ORDER BY ra.attributed_at DESC"
        );
        $stmt->execute($rParams);
        $rows = $stmt->fetchAll();
        $csvRows = array_map(static fn (array $r): array => [
            $r['referral_code'],
            $r['owner_name'],
            $r['owner_type'],
            $r['enquiry_code'] ?? '',
            $r['enquiry_name'] ?? '',
            $r['enquiry_mobile'] ?? '',
            $r['admission_number'] ?? '',
            $r['student_name'] ?? '',
            $r['course_name'] ?? '',
            $r['enrolment_status'] ?? '',
            $r['attribution_status'],
            $r['attributed_at'],
            $r['confirmed_at'] ?? '',
        ], $rows);
        $sendCsv(
            'referral_attributions_' . date('Ymd_His') . '.csv',
            ['Referral Code', 'Owner Name', 'Owner Type', 'Enquiry Code', 'Enquiry Name', 'Enquiry Mobile', 'Admission Number', 'Student Name', 'Course', 'Enrolment Status', 'Attribution Status', 'Attributed At', 'Confirmed At'],
            $csvRows
        );
    }

    Auth::requireAnyPermission($pdo, ['coupons.reports', 'coupons.view', 'reports.view']);
    $stmt = $pdo->prepare(
        "SELECT ca.coupon_code_snapshot, ca.coupon_name_snapshot, ca.category_snapshot,
                en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                ca.original_total_fee, ca.discount_amount, ca.final_payable_snapshot,
                ca.status, ca.assigned_at, ca.viewed_at, ca.accepted_at, ca.redeemed_at,
                adm.full_name AS assigned_by_name
         FROM crm_coupon_assignments ca
         INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
         LEFT JOIN crm_admins adm ON adm.id = ca.assigned_by_admin_id
         WHERE {$aSql}
         ORDER BY ca.assigned_at DESC"
    );
    $stmt->execute($aParams);
    $rows = $stmt->fetchAll();
    $csvRows = array_map(static function (array $r): array {
        $isApp = in_array((string)$r['status'], ['Applied', 'Accepted', 'Pending Enrolment', 'Redeemed'], true);
        return [
            $r['coupon_code_snapshot'],
            $r['coupon_name_snapshot'],
            $r['category_snapshot'],
            $r['admission_number'],
            $r['student_name'],
            $r['course_name'],
            $r['enrolment_status'],
            $isApp ? 'Yes' : 'No',
            $r['original_total_fee'],
            $isApp ? $r['discount_amount'] : '0.00',
            $isApp ? $r['final_payable_snapshot'] : $r['original_total_fee'],
            $r['status'],
            $r['status'] === 'Redeemed' ? 'Redeemed' : 'Not Redeemed',
            $r['assigned_at'],
            $r['viewed_at'] ?? '',
            $r['accepted_at'] ?? '',
            $r['redeemed_at'] ?? '',
            $r['assigned_by_name'] ?? '',
        ];
    }, $rows);
    $sendCsv(
        'coupon_assignments_' . date('Ymd_His') . '.csv',
        ['Coupon Code', 'Offer Name', 'Category', 'Admission #', 'Student Name', 'Course', 'Enrolment Status', 'Applied', 'Original Fee (INR)', 'Discount (INR)', 'Final Payable (INR)', 'Application Status', 'Redemption Status', 'Assigned At', 'Viewed At', 'Accepted At', 'Redeemed At', 'Assigned By'],
        $csvRows
    );
}

// JSON analytics bundle
$byCampaignStmt = $pdo->prepare(
    "SELECT ca.coupon_code_snapshot AS coupon_code,
            ca.coupon_name_snapshot AS coupon_name,
            ca.category_snapshot AS category,
            COUNT(*) AS assigned_count,
            SUM(CASE WHEN ca.status IN ('Applied','Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS applied_count,
            SUM(CASE WHEN ca.status IN ('Accepted','Pending Enrolment','Redeemed') OR ca.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted_count,
            SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_count,
            SUM(CASE WHEN ca.status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_count,
            SUM(CASE WHEN ca.status = 'Removed' THEN 1 ELSE 0 END) AS removed_count,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.discount_amount ELSE 0 END), 0) AS total_discount,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.final_payable_snapshot ELSE 0 END), 0) AS total_revenue
     FROM crm_coupon_assignments ca
     WHERE {$aSql}
     GROUP BY ca.coupon_code_snapshot, ca.coupon_name_snapshot, ca.category_snapshot
     ORDER BY redeemed_count DESC, assigned_count DESC
     LIMIT 30"
);
$byCampaignStmt->execute($aParams);
$byCampaign = $byCampaignStmt->fetchAll();

$byCourseStmt = $pdo->prepare(
    "SELECT en.course_name AS course_name,
            COUNT(*) AS offers_count,
            SUM(CASE WHEN ca.status IN ('Applied','Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS applied_count,
            SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_count,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.discount_amount ELSE 0 END), 0) AS total_discount,
            COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.final_payable_snapshot ELSE 0 END), 0) AS net_revenue
     FROM crm_coupon_assignments ca
     INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
     WHERE {$aSql}
     GROUP BY en.course_name
     ORDER BY redeemed_count DESC, offers_count DESC
     LIMIT 20"
);
$byCourseStmt->execute($aParams);
$byCourse = $byCourseStmt->fetchAll();

$byReferralStmt = $pdo->prepare(
    "SELECT rp.id, rp.referral_code, rp.owner_name, rp.owner_type, rp.status,
            COUNT(ra.id) AS total_enquiries,
            SUM(CASE WHEN ra.enrolment_id IS NOT NULL THEN 1 ELSE 0 END) AS total_enrolments,
            SUM(CASE WHEN ra.status = 'Confirmed' THEN 1 ELSE 0 END) AS confirmed_enrolments,
            SUM(CASE WHEN ra.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_count
     FROM crm_referral_profiles rp
     LEFT JOIN crm_referral_attributions ra ON ra.referral_profile_id = rp.id"
     . ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom) ? " AND DATE(ra.attributed_at) >= :rdf2" : "")
     . ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo) ? " AND DATE(ra.attributed_at) <= :rdt2" : "") . "
     WHERE " . ($canSeeAllRefs ? '1=1' : 'rp.owner_admin_id = :ruid2') . "
     GROUP BY rp.id, rp.referral_code, rp.owner_name, rp.owner_type, rp.status
     ORDER BY confirmed_enrolments DESC, total_enquiries DESC"
);
$refAggParams = $canSeeAllRefs ? [] : [':ruid2' => (int)$user['id']];
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $refAggParams[':rdf2'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $refAggParams[':rdt2'] = $dateTo;
}
$byReferralStmt->execute($refAggParams);
$byReferral = $byReferralStmt->fetchAll();

$assignStmt = $pdo->prepare(
    "SELECT ca.*, en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
            adm.full_name AS assigned_by_name
     FROM crm_coupon_assignments ca
     INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
     LEFT JOIN crm_admins adm ON adm.id = ca.assigned_by_admin_id
     WHERE {$aSql}
     ORDER BY ca.assigned_at DESC, ca.id DESC
     LIMIT 100"
);
$assignStmt->execute($aParams);
$assignments = [];
foreach ($assignStmt->fetchAll() as $ar) {
    $st = (string)$ar['status'];
    $isApp = in_array($st, ['Applied', 'Accepted', 'Pending Enrolment', 'Redeemed'], true);
    $ar['coupon_applied'] = $isApp;
    if (!$isApp) {
        $ar['discount_amount'] = 0.0;
        $ar['final_payable_snapshot'] = (float)$ar['original_total_fee'];
    }
    $ar['application_status'] = $st;
    $ar['redemption_status'] = $st === 'Redeemed'
        ? 'Redeemed'
        : (in_array($st, ['Revoked', 'Expired', 'Rejected', 'Removed'], true) ? $st : 'Not Redeemed');
    $assignments[] = $ar;
}

$totAssigned = 0;
$totApplied = 0;
$totRedeemed = 0;
$totAccepted = 0;
$totRejected = 0;
$totRemoved = 0;
$totDisc = 0.0;
$totRev = 0.0;
foreach ($byCampaign as $c) {
    $totAssigned += (int)$c['assigned_count'];
    $totApplied += (int)($c['applied_count'] ?? 0);
    $totRedeemed += (int)$c['redeemed_count'];
    $totAccepted += (int)$c['accepted_count'];
    $totRejected += (int)$c['rejected_count'];
    $totRemoved += (int)($c['removed_count'] ?? 0);
    $totDisc += (float)$c['total_discount'];
    $totRev += (float)$c['total_revenue'];
}

Response::ok([
    'migration_required' => false,
    'kpis' => [
        'total_assigned' => $totAssigned,
        'applied_count' => $totApplied,
        'accepted_count' => $totAccepted,
        'redeemed_count' => $totRedeemed,
        'rejected_count' => $totRejected,
        'removed_count' => $totRemoved,
        'total_discount_given' => round($totDisc, 2),
        'total_revenue_with_coupons' => round($totRev, 2),
    ],
    'by_campaign' => $byCampaign,
    'by_course' => $byCourse,
    'by_referral' => $byReferral,
    'assignments' => $assignments,
]);
