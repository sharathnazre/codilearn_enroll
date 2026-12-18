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
CouponHelper::ensureManualWorkflowSchema($pdo);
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

try {
    $dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
    $dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);
    $category = Validator::cleanString($_GET['category'] ?? '', 30);
    $status = Validator::cleanString($_GET['status'] ?? '', 30);
    $referralProfileId = isset($_GET['referral_profile_id']) && is_numeric($_GET['referral_profile_id']) ? (int)$_GET['referral_profile_id'] : 0;
    $courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : 0;
    $enrolmentStatus = Validator::cleanString($_GET['enrolment_status'] ?? '', 30);
    $format = strtolower(Validator::cleanString($_GET['format'] ?? 'json', 10));
    $reportType = strtolower(Validator::cleanString($_GET['report_type'] ?? 'assignments', 20));

    $canSeeAllRefs = ($user['role_slug'] ?? '') === 'super_admin' || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports', 'reports.view']);
    $hasVisitsTbl = SchemaCompat::hasTable($pdo, 'crm_referral_visits');
    $hasInvTbl = SchemaCompat::hasTable($pdo, 'crm_coupon_invitations');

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
    if ($courseId > 0) {
        $aWhere[] = 'EXISTS (SELECT 1 FROM crm_enrolments enf WHERE enf.id = ca.enrolment_id AND enf.course_id = :acid)';
        $aParams[':acid'] = $courseId;
    }
    if ($enrolmentStatus !== '') {
        $aWhere[] = 'EXISTS (SELECT 1 FROM crm_enrolments enfs WHERE enfs.id = ca.enrolment_id AND enfs.enrolment_status = :aest)';
        $aParams[':aest'] = $enrolmentStatus;
    }
    if ($referralProfileId > 0) {
        $aWhere[] = '(EXISTS (SELECT 1 FROM crm_coupons c_ref WHERE c_ref.id = ca.coupon_id AND c_ref.referral_profile_id = :arpid1) OR EXISTS (SELECT 1 FROM crm_referral_attributions ra_ref WHERE ra_ref.referral_profile_id = :arpid2 AND (ra_ref.enrolment_id = ca.enrolment_id OR (ca.enquiry_id IS NOT NULL AND ra_ref.enquiry_id = ca.enquiry_id))))';
        $aParams[':arpid1'] = $referralProfileId;
        $aParams[':arpid2'] = $referralProfileId;
    }
    $aSql = implode(' AND ', $aWhere);

    $rWhere = $canSeeAllRefs ? ['1=1'] : ['rp.owner_admin_id = :ruid'];
    $rParams = $canSeeAllRefs ? [] : [':ruid' => (int)$user['id']];
    if ($referralProfileId > 0) {
        $rWhere[] = 'rp.id = :rrpid';
        $rParams[':rrpid'] = $referralProfileId;
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $rWhere[] = 'DATE(ra.created_at) >= :rdf';
        $rParams[':rdf'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $rWhere[] = 'DATE(ra.created_at) <= :rdt';
        $rParams[':rdt'] = $dateTo;
    }
    if ($courseId > 0) {
        $rWhere[] = '(en.course_id = :rcid OR EXISTS (SELECT 1 FROM crm_enquiry_interests ei WHERE ei.enquiry_id = ra.enquiry_id AND ei.course_id = :rcid2))';
        $rParams[':rcid'] = $courseId;
        $rParams[':rcid2'] = $courseId;
    }
    if ($enrolmentStatus !== '') {
        $rWhere[] = 'en.enrolment_status = :rest';
        $rParams[':rest'] = $enrolmentStatus;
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
                        rp.owner_name AS referral_owner_name, rp.referral_code AS linked_referral_code,
                        (SELECT COALESCE(SUM(ca.discount_amount), 0) FROM crm_coupon_assignments ca WHERE ca.coupon_id = c.id AND ca.status = 'Redeemed') AS total_redeemed_discount
                 FROM crm_coupons c
                 LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
                 ORDER BY c.created_at DESC"
            )->fetchAll();
            $csvRows = array_map(static fn (array $r): array => [
                $r['coupon_code'],
                $r['coupon_name'],
                $r['category'],
                $r['referral_owner_name'] ?? '',
                $r['linked_referral_code'] ?? '',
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
                ['Coupon Code', 'Offer Name', 'Category', 'Referral Person', 'Referral Code', 'Discount Type', 'Discount Value', 'Max Cap', 'Min Fee', 'Usage Limit', 'Redeemed Count', 'Status', 'Valid From', 'Valid Until', 'Total Redeemed Discount (INR)'],
                $csvRows
            );
        }

        if ($reportType === 'referrals') {
            Auth::requireAnyPermission($pdo, ['referrals.reports', 'referrals.view', 'reports.view']);
            $stmt = $pdo->prepare(
                "SELECT ra.referral_code, rp.owner_name, rp.owner_type,
                        eq.enquiry_code, eq.full_name AS enquiry_name, eq.mobile_number AS enquiry_mobile,
                        en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                        " . ($hasInvTbl ? "(SELECT ci.coupon_code_snapshot FROM crm_coupon_invitations ci WHERE ci.enquiry_id = ra.enquiry_id ORDER BY ci.id DESC LIMIT 1)" : "NULL") . " AS coupon_code,
                        " . ($hasInvTbl ? "(SELECT ci.status FROM crm_coupon_invitations ci WHERE ci.enquiry_id = ra.enquiry_id ORDER BY ci.id DESC LIMIT 1)" : "NULL") . " AS coupon_status,
                        COALESCE((SELECT ca.discount_amount FROM crm_coupon_assignments ca WHERE ca.enrolment_id = ra.enrolment_id AND ca.status = 'Redeemed' ORDER BY ca.id DESC LIMIT 1), 0) AS discount_granted,
                        ra.status AS attribution_status, ra.created_at AS attributed_at, ra.confirmed_at
                 FROM crm_referral_attributions ra
                 INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
                 LEFT JOIN crm_enquiries eq ON eq.id = ra.enquiry_id
                 LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
                 WHERE {$rSql}
                 ORDER BY ra.created_at DESC, ra.id DESC"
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
                $r['coupon_code'] ?? '',
                $r['coupon_status'] ?? '',
                $r['admission_number'] ?? '',
                $r['student_name'] ?? '',
                $r['course_name'] ?? '',
                $r['enrolment_status'] ?? '',
                $r['discount_granted'] ?? '0',
                $r['attribution_status'],
                $r['attributed_at'],
                $r['confirmed_at'] ?? '',
            ], $rows);
            $sendCsv(
                'referral_attributions_' . date('Ymd_His') . '.csv',
                ['Referral Code', 'Referral Person', 'Owner Type', 'Enquiry Code', 'Enquiry Name', 'Enquiry Mobile', 'Coupon Code', 'Coupon Status', 'Admission Number', 'Student Name', 'Course', 'Enrolment Status', 'Discount Granted (INR)', 'Attribution Status', 'Attributed At', 'Confirmed At'],
                $csvRows
            );
        }

        Auth::requireAnyPermission($pdo, ['coupons.reports', 'coupons.view', 'reports.view']);
        $stmt = $pdo->prepare(
            "SELECT ca.coupon_code_snapshot, ca.coupon_name_snapshot, ca.category_snapshot,
                    COALESCE(rp_c.owner_name, rp_e.owner_name) AS referral_owner_name,
                    COALESCE(rp_c.referral_code, ra_e.referral_code) AS referral_code,
                    en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                    ca.original_total_fee, ca.discount_amount, ca.final_payable_snapshot,
                    ca.status, ca.assigned_at, ca.viewed_at, ca.accepted_at, ca.redeemed_at,
                    adm.full_name AS assigned_by_name
             FROM crm_coupon_assignments ca
             INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
             LEFT JOIN crm_coupons c_ref ON c_ref.id = ca.coupon_id
             LEFT JOIN crm_referral_profiles rp_c ON rp_c.id = c_ref.referral_profile_id
             LEFT JOIN crm_referral_attributions ra_e ON (ra_e.enrolment_id = ca.enrolment_id OR (ca.enquiry_id IS NOT NULL AND ra_e.enquiry_id = ca.enquiry_id))
             LEFT JOIN crm_referral_profiles rp_e ON rp_e.id = ra_e.referral_profile_id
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
                $r['referral_owner_name'] ?? '',
                $r['referral_code'] ?? '',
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
            ['Coupon Code', 'Offer Name', 'Category', 'Referral Person', 'Referral Code', 'Admission #', 'Student Name', 'Course', 'Enrolment Status', 'Applied', 'Original Fee (INR)', 'Discount (INR)', 'Final Payable (INR)', 'Application Status', 'Redemption Status', 'Assigned At', 'Viewed At', 'Accepted At', 'Redeemed At', 'Assigned By'],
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
                SUM(CASE WHEN ca.status IN ('Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS accepted_count,
                SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_count,
                SUM(CASE WHEN ca.status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_count,
                SUM(CASE WHEN ca.status = 'Removed' THEN 1 ELSE 0 END) AS removed_count,
                SUM(CASE WHEN ca.status = 'Revoked' THEN 1 ELSE 0 END) AS revoked_count,
                SUM(CASE WHEN ca.status = 'Reversed' THEN 1 ELSE 0 END) AS reversed_count,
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

    $rpFilterWhere = $canSeeAllRefs ? ['1=1'] : ['rp.owner_admin_id = :ruid2'];
    $refAggParams = $canSeeAllRefs ? [] : [':ruid2' => (int)$user['id']];
    if ($referralProfileId > 0) {
        $rpFilterWhere[] = 'rp.id = :rpid2';
        $refAggParams[':rpid2'] = $referralProfileId;
    }

    $raJoinDateSql = '';
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $raJoinDateSql .= ' AND DATE(ra.created_at) >= :rdf2';
        $refAggParams[':rdf2'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $raJoinDateSql .= ' AND DATE(ra.created_at) <= :rdt2';
        $refAggParams[':rdt2'] = $dateTo;
    }

    $byReferralStmt = $pdo->prepare(
        "SELECT rp.id, rp.referral_code, rp.owner_name, rp.owner_type, rp.status,
                COUNT(ra.id) AS total_enquiries,
                SUM(CASE WHEN ra.enrolment_id IS NOT NULL THEN 1 ELSE 0 END) AS total_enrolments,
                SUM(CASE WHEN ra.status = 'Confirmed' OR en.enrolment_status IN ('Enrolled','Active','Completed') THEN 1 ELSE 0 END) AS confirmed_enrolments,
                SUM(CASE WHEN ra.status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_count
         FROM crm_referral_profiles rp
         LEFT JOIN crm_referral_attributions ra ON ra.referral_profile_id = rp.id{$raJoinDateSql}
         LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
         WHERE " . implode(' AND ', $rpFilterWhere) . "
         GROUP BY rp.id, rp.referral_code, rp.owner_name, rp.owner_type, rp.status
         ORDER BY confirmed_enrolments DESC, total_enquiries DESC"
    );
    $byReferralStmt->execute($refAggParams);
    $byReferralRaw = $byReferralStmt->fetchAll();

    // Enrich referral funnel rows cleanly with visits, coupon assignments/invitations & redeemed discount granted
    $refFunnelMap = [];
    foreach ($byReferralRaw as $rr) {
        $rid = (int)$rr['id'];
        $rr['visits_count'] = 0;
        $rr['coupons_assigned'] = 0;
        $rr['coupons_applied'] = 0;
        $rr['accepted_applications'] = 0;
        $rr['redeemed_coupons'] = 0;
        $rr['total_discount_granted'] = 0.0;
        $rr['linked_coupon_codes'] = '';
        $refFunnelMap[$rid] = $rr;
    }

    if (!empty($refFunnelMap)) {
        $rIds = array_keys($refFunnelMap);
        $rInPh = [];
        $rInParams = [];
        foreach ($rIds as $idx => $rid) {
            $ph = ':rid_' . $idx;
            $rInPh[] = $ph;
            $rInParams[$ph] = $rid;
        }
        $rInSql = implode(', ', $rInPh);

        if ($hasVisitsTbl) {
            $vSql = "SELECT rv.referral_profile_id, COUNT(*) AS cnt FROM crm_referral_visits rv WHERE rv.referral_profile_id IN ({$rInSql})";
            $vPar = $rInParams;
            if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
                $vSql .= ' AND DATE(rv.created_at) >= :rvdf';
                $vPar[':rvdf'] = $dateFrom;
            }
            if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
                $vSql .= ' AND DATE(rv.created_at) <= :rvdt';
                $vPar[':rvdt'] = $dateTo;
            }
            $vSql .= ' GROUP BY rv.referral_profile_id';
            $vQ = $pdo->prepare($vSql);
            $vQ->execute($vPar);
            foreach ($vQ->fetchAll() as $vr) {
                $rid = (int)$vr['referral_profile_id'];
                if (isset($refFunnelMap[$rid])) {
                    $refFunnelMap[$rid]['visits_count'] = (int)$vr['cnt'];
                }
            }
        }

        $lcQ = $pdo->prepare(
            "SELECT referral_profile_id, GROUP_CONCAT(coupon_code ORDER BY id DESC SEPARATOR ', ') AS codes
             FROM crm_coupons
             WHERE referral_profile_id IN ({$rInSql})
             GROUP BY referral_profile_id"
        );
        $lcQ->execute($rInParams);
        foreach ($lcQ->fetchAll() as $lcr) {
            $rid = (int)$lcr['referral_profile_id'];
            if (isset($refFunnelMap[$rid])) {
                $refFunnelMap[$rid]['linked_coupon_codes'] = (string)($lcr['codes'] ?? '');
            }
        }

        $caQ = $pdo->prepare(
            "SELECT COALESCE(c.referral_profile_id, ra.referral_profile_id) AS ref_pid,
                    COUNT(*) AS assigned_cnt,
                    SUM(CASE WHEN ca.status IN ('Applied','Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS applied_cnt,
                    SUM(CASE WHEN ca.status IN ('Accepted','Pending Enrolment','Redeemed') OR ca.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted_cnt,
                    SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_cnt,
                    COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.discount_amount ELSE 0 END), 0) AS disc_amt
             FROM crm_coupon_assignments ca
             LEFT JOIN crm_coupons c ON c.id = ca.coupon_id
             LEFT JOIN crm_referral_attributions ra ON (ra.enrolment_id = ca.enrolment_id OR (ca.enquiry_id IS NOT NULL AND ra.enquiry_id = ca.enquiry_id))
             WHERE COALESCE(c.referral_profile_id, ra.referral_profile_id) IN ({$rInSql})
             GROUP BY COALESCE(c.referral_profile_id, ra.referral_profile_id)"
        );
        $caQ->execute($rInParams);
        foreach ($caQ->fetchAll() as $car) {
            $rid = (int)$car['ref_pid'];
            if (isset($refFunnelMap[$rid])) {
                $refFunnelMap[$rid]['coupons_assigned'] += (int)$car['assigned_cnt'];
                $refFunnelMap[$rid]['coupons_applied'] += (int)$car['applied_cnt'];
                $refFunnelMap[$rid]['accepted_applications'] += (int)$car['accepted_cnt'];
                $refFunnelMap[$rid]['redeemed_coupons'] += (int)$car['redeemed_cnt'];
                $refFunnelMap[$rid]['total_discount_granted'] = round((float)$refFunnelMap[$rid]['total_discount_granted'] + (float)$car['disc_amt'], 2);
            }
        }

        if ($hasInvTbl) {
            $ciQ = $pdo->prepare(
                "SELECT COALESCE(c.referral_profile_id, ra.referral_profile_id) AS ref_pid,
                        COUNT(*) AS assigned_cnt,
                        SUM(CASE WHEN ci.status IN ('Applied','Accepted','Pending Enrolment','Reserved','Redeemed') THEN 1 ELSE 0 END) AS applied_cnt,
                        SUM(CASE WHEN ci.status IN ('Accepted','Pending Enrolment','Reserved','Redeemed') OR ci.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted_cnt,
                        SUM(CASE WHEN ci.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_cnt,
                        COALESCE(SUM(CASE WHEN ci.status = 'Redeemed' THEN ci.discount_amount_snapshot ELSE 0 END), 0) AS disc_amt
                 FROM crm_coupon_invitations ci
                 LEFT JOIN crm_coupons c ON c.id = ci.coupon_id
                 LEFT JOIN crm_referral_attributions ra ON ra.enquiry_id = ci.enquiry_id
                 WHERE ci.assignment_id IS NULL
                   AND COALESCE(c.referral_profile_id, ra.referral_profile_id) IN ({$rInSql})
                 GROUP BY COALESCE(c.referral_profile_id, ra.referral_profile_id)"
            );
            $ciQ->execute($rInParams);
            foreach ($ciQ->fetchAll() as $cir) {
                $rid = (int)$cir['ref_pid'];
                if (isset($refFunnelMap[$rid])) {
                    $refFunnelMap[$rid]['coupons_assigned'] += (int)$cir['assigned_cnt'];
                    $refFunnelMap[$rid]['coupons_applied'] += (int)$cir['applied_cnt'];
                    $refFunnelMap[$rid]['accepted_applications'] += (int)$cir['accepted_cnt'];
                    $refFunnelMap[$rid]['redeemed_coupons'] += (int)$cir['redeemed_cnt'];
                    $refFunnelMap[$rid]['total_discount_granted'] = round((float)$refFunnelMap[$rid]['total_discount_granted'] + (float)$cir['disc_amt'], 2);
                }
            }
        }
    }
    $byReferral = array_values($refFunnelMap);

    $assignStmt = $pdo->prepare(
        "SELECT ca.*, en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                adm.full_name AS assigned_by_name,
                COALESCE(rp_c.owner_name, rp_e.owner_name) AS referral_owner_name,
                COALESCE(rp_c.referral_code, ra_e.referral_code) AS referral_code
         FROM crm_coupon_assignments ca
         INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
         LEFT JOIN crm_coupons c_ref ON c_ref.id = ca.coupon_id
         LEFT JOIN crm_referral_profiles rp_c ON rp_c.id = c_ref.referral_profile_id
         LEFT JOIN crm_referral_attributions ra_e ON (ra_e.enrolment_id = ca.enrolment_id OR (ca.enquiry_id IS NOT NULL AND ra_e.enquiry_id = ca.enquiry_id))
         LEFT JOIN crm_referral_profiles rp_e ON rp_e.id = ra_e.referral_profile_id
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
            : (in_array($st, ['Revoked', 'Reversed', 'Expired', 'Rejected', 'Removed'], true) ? $st : 'Not Redeemed');
        $ar['revoke_reason_clean'] = CouponHelper::formatCleanReason($ar['revoke_reason'] ?? null);
        $ar['reversal_reason_clean'] = CouponHelper::formatCleanReason($ar['reversal_reason'] ?? null);
        $assignments[] = $ar;
    }

    $totAssigned = 0;
    $totApplied = 0;
    $totRedeemed = 0;
    $totAccepted = 0;
    $totRejected = 0;
    $totRemoved = 0;
    $totRevoked = 0;
    $totReversed = 0;
    $totDisc = 0.0;
    $totRev = 0.0;
    foreach ($byCampaign as $c) {
        $totAssigned += (int)$c['assigned_count'];
        $totApplied += (int)($c['applied_count'] ?? 0);
        $totRedeemed += (int)$c['redeemed_count'];
        $totAccepted += (int)$c['accepted_count'];
        $totRejected += (int)$c['rejected_count'];
        $totRemoved += (int)($c['removed_count'] ?? 0);
        $totRevoked += (int)($c['revoked_count'] ?? 0);
        $totReversed += (int)($c['reversed_count'] ?? 0);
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
            'revoked_count' => $totRevoked,
            'reversed_count' => $totReversed,
            'total_discount_given' => round($totDisc, 2),
            'total_revenue_with_coupons' => round($totRev, 2),
        ],
        'by_campaign' => $byCampaign,
        'by_course' => $byCourse,
        'by_referral' => $byReferral,
        'assignments' => $assignments,
    ]);
} catch (\PDOException $e) {
    Response::logException($e, 'COUPONS_REPORTS_DB');
    Response::error('Failed to load coupon and referral reports due to a database error.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'COUPONS_REPORTS');
    Response::error('An internal server error occurred while loading reports.', 500);
}
