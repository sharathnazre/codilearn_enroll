<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
CouponHelper::ensureManualWorkflowSchema($pdo);

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $user = Auth::requireAnyPermission($pdo, ['referrals.view', 'referrals.manage', 'referrals.reports', 'coupons.view']);
    if (!SchemaCompat::hasTable($pdo, 'crm_referral_profiles')) {
        Response::ok([
            'migration_required' => true,
            'profiles' => [],
            'attributions' => [],
            'summary' => [
                'total_profiles' => 0,
                'active_profiles' => 0,
                'total_visits' => 0,
                'total_enquiries' => 0,
                'total_coupons_assigned' => 0,
                'total_coupons_applied' => 0,
                'confirmed_enrolments' => 0,
                'redeemed_coupons' => 0,
                'total_discount_granted' => 0.0,
            ],
            'staff_users' => [],
        ]);
    }

    try {
        $canSeeAll = ($user['role_slug'] ?? '') === 'super_admin' || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports']);
        $search = Validator::cleanString($_GET['search'] ?? '', 120);
        $status = Validator::cleanString($_GET['status'] ?? '', 30);
        $ownerType = Validator::cleanString($_GET['owner_type'] ?? '', 30);
        $courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : 0;
        $dateFrom = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($_GET['date_from'] ?? '')) ? (string)$_GET['date_from'] : '';
        $dateTo = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($_GET['date_to'] ?? '')) ? (string)$_GET['date_to'] : '';
        $couponStatus = Validator::cleanString($_GET['coupon_status'] ?? '', 30);
        $enrolmentStatus = Validator::cleanString($_GET['enrolment_status'] ?? '', 30);

        $where = ['1=1'];
        $params = [];
        if (!$canSeeAll) {
            $where[] = 'rp.owner_admin_id = :own_uid';
            $params[':own_uid'] = (int)$user['id'];
        }
        if (in_array($status, CouponHelper::REFERRAL_STATUSES, true)) {
            $where[] = 'rp.status = :st';
            $params[':st'] = $status;
        }
        if (in_array($ownerType, CouponHelper::REFERRAL_OWNER_TYPES, true)) {
            $where[] = 'rp.owner_type = :otype';
            $params[':otype'] = $ownerType;
        }
        if ($search !== '') {
            $where[] = '(rp.referral_code LIKE :s1 OR rp.owner_name LIKE :s2 OR COALESCE(rp.email, "") LIKE :s3 OR COALESCE(rp.phone, "") LIKE :s4)';
            $like = '%' . $search . '%';
            $params[':s1'] = $like;
            $params[':s2'] = $like;
            $params[':s3'] = $like;
            $params[':s4'] = $like;
        }

        $pStmt = $pdo->prepare(
            "SELECT rp.*,
                    rp.email AS owner_email,
                    rp.phone AS owner_phone,
                    adm.full_name AS owner_admin_name
             FROM crm_referral_profiles rp
             LEFT JOIN crm_admins adm ON adm.id = rp.owner_admin_id
             WHERE " . implode(' AND ', $where) . "
             ORDER BY rp.created_at DESC, rp.id DESC
             LIMIT 200"
        );
        $pStmt->execute($params);
        $rawProfiles = $pStmt->fetchAll();

        // Optional course eligibility filter in PHP for MySQL/MariaDB JSON compatibility
        $profilesById = [];
        foreach ($rawProfiles as $row) {
            $eligibleCourses = CouponHelper::decodeIdList($row['eligible_course_ids_json'] ?? null);
            if ($courseId > 0 && !empty($eligibleCourses) && !in_array($courseId, $eligibleCourses, true)) {
                continue;
            }
            $pid = (int)$row['id'];
            $row['referral_url'] = Security::appUrl('admission-offer/' . $row['referral_code']);
            $row['eligible_course_ids'] = $eligibleCourses;
            $row['link_visits_count'] = 0;
            $row['total_enquiries_count'] = 0;
            $row['coupons_assigned_count'] = 0;
            $row['coupons_applied_count'] = 0;
            $row['applications_accepted_count'] = 0;
            $row['converted_enrolments_count'] = 0;
            $row['confirmed_count'] = 0;
            $row['redeemed_coupons_count'] = 0;
            $row['total_discount_granted'] = 0.0;
            $row['linked_coupons'] = [];
            $profilesById[$pid] = $row;
        }

        $hasAttrTbl = SchemaCompat::hasTable($pdo, 'crm_referral_attributions');
        $hasVisitsTbl = SchemaCompat::hasTable($pdo, 'crm_referral_visits');
        $hasCouponsTbl = SchemaCompat::hasTable($pdo, 'crm_coupons');
        $hasAssignTbl = SchemaCompat::hasTable($pdo, 'crm_coupon_assignments');
        $hasInvTbl = SchemaCompat::hasTable($pdo, 'crm_coupon_invitations');
        $hasEnrolTbl = SchemaCompat::hasTable($pdo, 'crm_enrolments');

        $profileIds = array_keys($profilesById);
        if (!empty($profileIds)) {
            $inPlaceholders = [];
            $inParams = [];
            foreach ($profileIds as $idx => $pid) {
                $ph = ':pid_' . $idx;
                $inPlaceholders[] = $ph;
                $inParams[$ph] = $pid;
            }
            $inSql = implode(', ', $inPlaceholders);

            // 1. Link Visits count
            if ($hasVisitsTbl) {
                $vWhere = ["rv.referral_profile_id IN ({$inSql})"];
                $vParams = $inParams;
                if ($dateFrom !== '') {
                    $vWhere[] = 'DATE(rv.created_at) >= :vdf';
                    $vParams[':vdf'] = $dateFrom;
                }
                if ($dateTo !== '') {
                    $vWhere[] = 'DATE(rv.created_at) <= :vdt';
                    $vParams[':vdt'] = $dateTo;
                }
                $vStmt = $pdo->prepare(
                    "SELECT rv.referral_profile_id, COUNT(*) AS visits_count
                     FROM crm_referral_visits rv
                     WHERE " . implode(' AND ', $vWhere) . "
                     GROUP BY rv.referral_profile_id"
                );
                $vStmt->execute($vParams);
                foreach ($vStmt->fetchAll() as $vr) {
                    $pid = (int)$vr['referral_profile_id'];
                    if (isset($profilesById[$pid])) {
                        $profilesById[$pid]['link_visits_count'] = (int)$vr['visits_count'];
                    }
                }
            }

            // 2. Attributed Enquiries & Enrolment funnel counts
            if ($hasAttrTbl) {
                $attrAggWhere = ["ra.referral_profile_id IN ({$inSql})"];
                $attrAggParams = $inParams;
                if ($dateFrom !== '') {
                    $attrAggWhere[] = 'DATE(ra.created_at) >= :adf';
                    $attrAggParams[':adf'] = $dateFrom;
                }
                if ($dateTo !== '') {
                    $attrAggWhere[] = 'DATE(ra.created_at) <= :adt';
                    $attrAggParams[':adt'] = $dateTo;
                }
                if ($courseId > 0 && $hasEnrolTbl) {
                    $attrAggWhere[] = '(en.course_id = :acid OR EXISTS (SELECT 1 FROM crm_enquiry_interests ei WHERE ei.enquiry_id = ra.enquiry_id AND ei.course_id = :acid2))';
                    $attrAggParams[':acid'] = $courseId;
                    $attrAggParams[':acid2'] = $courseId;
                }
                if ($enrolmentStatus !== '' && $hasEnrolTbl) {
                    $attrAggWhere[] = 'en.enrolment_status = :aest';
                    $attrAggParams[':aest'] = $enrolmentStatus;
                }
                $attrAggSql = $hasEnrolTbl
                    ? "SELECT ra.referral_profile_id,
                              COUNT(*) AS total_enquiries_count,
                              SUM(CASE WHEN ra.enrolment_id IS NOT NULL THEN 1 ELSE 0 END) AS converted_enrolments_count,
                              SUM(CASE WHEN ra.status = 'Confirmed' OR en.enrolment_status IN ('Enrolled','Active','Completed') THEN 1 ELSE 0 END) AS confirmed_count
                       FROM crm_referral_attributions ra
                       LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
                       WHERE " . implode(' AND ', $attrAggWhere) . "
                       GROUP BY ra.referral_profile_id"
                    : "SELECT ra.referral_profile_id,
                              COUNT(*) AS total_enquiries_count,
                              SUM(CASE WHEN ra.enrolment_id IS NOT NULL THEN 1 ELSE 0 END) AS converted_enrolments_count,
                              SUM(CASE WHEN ra.status = 'Confirmed' THEN 1 ELSE 0 END) AS confirmed_count
                       FROM crm_referral_attributions ra
                       WHERE " . implode(' AND ', $attrAggWhere) . "
                       GROUP BY ra.referral_profile_id";
                $aaStmt = $pdo->prepare($attrAggSql);
                $aaStmt->execute($attrAggParams);
                foreach ($aaStmt->fetchAll() as $ar) {
                    $pid = (int)$ar['referral_profile_id'];
                    if (isset($profilesById[$pid])) {
                        $profilesById[$pid]['total_enquiries_count'] = (int)($ar['total_enquiries_count'] ?? 0);
                        $profilesById[$pid]['converted_enrolments_count'] = (int)($ar['converted_enrolments_count'] ?? 0);
                        $profilesById[$pid]['confirmed_count'] = (int)($ar['confirmed_count'] ?? 0);
                    }
                }
            }

            // 3. Linked Coupons
            if ($hasCouponsTbl) {
                $lcWhere = ["c.referral_profile_id IN ({$inSql})"];
                $lcParams = $inParams;
                if ($couponStatus !== '' && in_array($couponStatus, CouponHelper::MASTER_STATUSES, true)) {
                    $lcWhere[] = 'c.status = :lcst';
                    $lcParams[':lcst'] = $couponStatus;
                }
                $lcStmt = $pdo->prepare(
                    "SELECT c.id, c.referral_profile_id, c.coupon_code, c.coupon_name, c.category,
                            c.discount_type, c.discount_value, c.max_discount_amount, c.min_eligible_fee,
                            c.applicable_course_ids_json, c.valid_from, c.valid_until,
                            c.usage_limit, c.max_usage_per_student, c.used_count, c.status, c.terms_conditions
                     FROM crm_coupons c
                     WHERE " . implode(' AND ', $lcWhere) . "
                     ORDER BY CASE WHEN c.status = 'Active' THEN 0 ELSE 1 END ASC, c.id DESC"
                );
                $lcStmt->execute($lcParams);
                foreach ($lcStmt->fetchAll() as $cr) {
                    $pid = (int)$cr['referral_profile_id'];
                    if (isset($profilesById[$pid])) {
                        $cr['applicable_course_ids'] = CouponHelper::decodeIdList($cr['applicable_course_ids_json'] ?? null);
                        $cr['discount_value'] = (float)$cr['discount_value'];
                        $cr['max_discount_amount'] = $cr['max_discount_amount'] !== null ? (float)$cr['max_discount_amount'] : null;
                        $cr['min_eligible_fee'] = (float)$cr['min_eligible_fee'];
                        $cr['usage_limit'] = $cr['usage_limit'] !== null ? (int)$cr['usage_limit'] : null;
                        $cr['max_usage_per_student'] = isset($cr['max_usage_per_student']) && $cr['max_usage_per_student'] !== null ? (int)$cr['max_usage_per_student'] : null;
                        $cr['used_count'] = (int)$cr['used_count'];
                        $profilesById[$pid]['linked_coupons'][] = $cr;
                    }
                }
            }

            // 4. Coupon Assignments & Unlinked Invitations attributed to each referral profile
            if ($hasAssignTbl && $hasCouponsTbl) {
                $caSql = "SELECT COALESCE(c.referral_profile_id, ra.referral_profile_id) AS ref_pid,
                                 COUNT(*) AS assigned_cnt,
                                 SUM(CASE WHEN ca.status IN ('Applied','Accepted','Pending Enrolment','Redeemed') THEN 1 ELSE 0 END) AS applied_cnt,
                                 SUM(CASE WHEN ca.status IN ('Accepted','Pending Enrolment','Redeemed') OR ca.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted_cnt,
                                 SUM(CASE WHEN ca.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_cnt,
                                 COALESCE(SUM(CASE WHEN ca.status = 'Redeemed' THEN ca.discount_amount ELSE 0 END), 0) AS disc_amt
                          FROM crm_coupon_assignments ca
                          LEFT JOIN crm_coupons c ON c.id = ca.coupon_id
                          LEFT JOIN crm_enrolments en ON en.id = ca.enrolment_id
                          LEFT JOIN crm_referral_attributions ra ON (ra.enrolment_id = ca.enrolment_id OR (ca.enquiry_id IS NOT NULL AND ra.enquiry_id = ca.enquiry_id))
                          WHERE COALESCE(c.referral_profile_id, ra.referral_profile_id) IN ({$inSql})";
                $caParams = $inParams;
                if ($dateFrom !== '') {
                    $caSql .= ' AND DATE(ca.assigned_at) >= :cadf';
                    $caParams[':cadf'] = $dateFrom;
                }
                if ($dateTo !== '') {
                    $caSql .= ' AND DATE(ca.assigned_at) <= :cadt';
                    $caParams[':cadt'] = $dateTo;
                }
                if ($courseId > 0) {
                    $caSql .= ' AND en.course_id = :cacid';
                    $caParams[':cacid'] = $courseId;
                }
                if ($enrolmentStatus !== '') {
                    $caSql .= ' AND en.enrolment_status = :caest';
                    $caParams[':caest'] = $enrolmentStatus;
                }
                $caSql .= " GROUP BY COALESCE(c.referral_profile_id, ra.referral_profile_id)";
                $caStmt = $pdo->prepare($caSql);
                $caStmt->execute($caParams);
                foreach ($caStmt->fetchAll() as $car) {
                    $pid = (int)$car['ref_pid'];
                    if (isset($profilesById[$pid])) {
                        $profilesById[$pid]['coupons_assigned_count'] += (int)($car['assigned_cnt'] ?? 0);
                        $profilesById[$pid]['coupons_applied_count'] += (int)($car['applied_cnt'] ?? 0);
                        $profilesById[$pid]['applications_accepted_count'] += (int)($car['accepted_cnt'] ?? 0);
                        $profilesById[$pid]['redeemed_coupons_count'] += (int)($car['redeemed_cnt'] ?? 0);
                        $profilesById[$pid]['total_discount_granted'] = FeeHelper::roundMoney(
                            $profilesById[$pid]['total_discount_granted'] + (float)($car['disc_amt'] ?? 0)
                        );
                    }
                }
            }

            if ($hasInvTbl && $hasCouponsTbl) {
                $ciSql = "SELECT COALESCE(c.referral_profile_id, ra.referral_profile_id) AS ref_pid,
                                 COUNT(*) AS assigned_cnt,
                                 SUM(CASE WHEN ci.status IN ('Applied','Accepted','Pending Enrolment','Reserved','Redeemed') THEN 1 ELSE 0 END) AS applied_cnt,
                                 SUM(CASE WHEN ci.status IN ('Accepted','Pending Enrolment','Reserved','Redeemed') OR ci.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted_cnt,
                                 SUM(CASE WHEN ci.status = 'Redeemed' THEN 1 ELSE 0 END) AS redeemed_cnt,
                                 COALESCE(SUM(CASE WHEN ci.status = 'Redeemed' THEN ci.discount_amount_snapshot ELSE 0 END), 0) AS disc_amt
                          FROM crm_coupon_invitations ci
                          LEFT JOIN crm_coupons c ON c.id = ci.coupon_id
                          LEFT JOIN crm_referral_attributions ra ON ra.enquiry_id = ci.enquiry_id
                          WHERE ci.assignment_id IS NULL
                            AND COALESCE(c.referral_profile_id, ra.referral_profile_id) IN ({$inSql})";
                $ciParams = $inParams;
                if ($dateFrom !== '') {
                    $ciSql .= ' AND DATE(ci.created_at) >= :cidf';
                    $ciParams[':cidf'] = $dateFrom;
                }
                if ($dateTo !== '') {
                    $ciSql .= ' AND DATE(ci.created_at) <= :cidt';
                    $ciParams[':cidt'] = $dateTo;
                }
                if ($courseId > 0) {
                    $ciSql .= ' AND ci.course_id = :cicid';
                    $ciParams[':cicid'] = $courseId;
                }
                $ciSql .= " GROUP BY COALESCE(c.referral_profile_id, ra.referral_profile_id)";
                $ciStmt = $pdo->prepare($ciSql);
                $ciStmt->execute($ciParams);
                foreach ($ciStmt->fetchAll() as $cir) {
                    $pid = (int)$cir['ref_pid'];
                    if (isset($profilesById[$pid])) {
                        $profilesById[$pid]['coupons_assigned_count'] += (int)($cir['assigned_cnt'] ?? 0);
                        $profilesById[$pid]['coupons_applied_count'] += (int)($cir['applied_cnt'] ?? 0);
                        $profilesById[$pid]['applications_accepted_count'] += (int)($cir['accepted_cnt'] ?? 0);
                        $profilesById[$pid]['redeemed_coupons_count'] += (int)($cir['redeemed_cnt'] ?? 0);
                        $profilesById[$pid]['total_discount_granted'] = FeeHelper::roundMoney(
                            $profilesById[$pid]['total_discount_granted'] + (float)($cir['disc_amt'] ?? 0)
                        );
                    }
                }
            }
        }

        $profiles = array_values($profilesById);

        // Attributions ledger (uses ra.created_at; aliased as attributed_at for UI compatibility)
        $attributions = [];
        if ($hasAttrTbl) {
            $aWhere = ['1=1'];
            $aParams = [];
            if (!$canSeeAll) {
                $aWhere[] = 'rp.owner_admin_id = :a_uid';
                $aParams[':a_uid'] = (int)$user['id'];
            }
            if ($dateFrom !== '') {
                $aWhere[] = 'DATE(ra.created_at) >= :attdf';
                $aParams[':attdf'] = $dateFrom;
            }
            if ($dateTo !== '') {
                $aWhere[] = 'DATE(ra.created_at) <= :attdt';
                $aParams[':attdt'] = $dateTo;
            }
            if ($search !== '') {
                $aWhere[] = '(rp.referral_code LIKE :as1 OR rp.owner_name LIKE :as2 OR COALESCE(eq.full_name, "") LIKE :as3 OR COALESCE(en.full_name, "") LIKE :as4)';
                $aLike = '%' . $search . '%';
                $aParams[':as1'] = $aLike;
                $aParams[':as2'] = $aLike;
                $aParams[':as3'] = $aLike;
                $aParams[':as4'] = $aLike;
            }
            if ($enrolmentStatus !== '' && $hasEnrolTbl) {
                $aWhere[] = 'en.enrolment_status = :atest';
                $aParams[':atest'] = $enrolmentStatus;
            }
            if ($courseId > 0 && $hasEnrolTbl) {
                $aWhere[] = '(en.course_id = :atcid OR EXISTS (SELECT 1 FROM crm_enquiry_interests ei2 WHERE ei2.enquiry_id = ra.enquiry_id AND ei2.course_id = :atcid2))';
                $aParams[':atcid'] = $courseId;
                $aParams[':atcid2'] = $courseId;
            }

            $attrStmt = $pdo->prepare(
                "SELECT ra.*,
                        ra.created_at AS attributed_at,
                        rp.owner_name, rp.owner_type,
                        eq.enquiry_code, eq.full_name AS enquiry_name, eq.mobile_number AS enquiry_mobile, eq.status_name AS enquiry_status,
                        en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status,
                        " . ($hasInvTbl ? "(SELECT ci.coupon_code_snapshot FROM crm_coupon_invitations ci WHERE ci.enquiry_id = ra.enquiry_id ORDER BY ci.id DESC LIMIT 1)" : "NULL") . " AS coupon_code,
                        " . ($hasInvTbl ? "(SELECT ci.status FROM crm_coupon_invitations ci WHERE ci.enquiry_id = ra.enquiry_id ORDER BY ci.id DESC LIMIT 1)" : "NULL") . " AS coupon_status,
                        " . ($hasAssignTbl ? "COALESCE((SELECT ca.discount_amount FROM crm_coupon_assignments ca WHERE ca.enrolment_id = ra.enrolment_id AND ca.status = 'Redeemed' ORDER BY ca.id DESC LIMIT 1), 0)" : "0") . " AS redeemed_discount
                 FROM crm_referral_attributions ra
                 INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
                 LEFT JOIN crm_enquiries eq ON eq.id = ra.enquiry_id
                 LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
                 WHERE " . implode(' AND ', $aWhere) . "
                 ORDER BY ra.created_at DESC, ra.id DESC
                 LIMIT 200"
            );
            $attrStmt->execute($aParams);
            $attributions = $attrStmt->fetchAll();
        }

        $activeProfiles = 0;
        $totalVisits = 0;
        $totalEnq = 0;
        $totalAssigned = 0;
        $totalApplied = 0;
        $totalConf = 0;
        $totalRedeemed = 0;
        $totalDisc = 0.0;
        foreach ($profiles as $p) {
            if (($p['status'] ?? '') === 'Active') {
                $activeProfiles++;
            }
            $totalVisits += (int)$p['link_visits_count'];
            $totalEnq += (int)$p['total_enquiries_count'];
            $totalAssigned += (int)$p['coupons_assigned_count'];
            $totalApplied += (int)$p['coupons_applied_count'];
            $totalConf += (int)$p['confirmed_count'];
            $totalRedeemed += (int)$p['redeemed_coupons_count'];
            $totalDisc = FeeHelper::roundMoney($totalDisc + (float)$p['total_discount_granted']);
        }

        $staffUsers = [];
        if ($canSeeAll) {
            $staffUsers = $pdo->query(
                "SELECT a.id, a.full_name, a.email, r.slug AS role_slug, r.name AS role_name
                 FROM crm_admins a
                 INNER JOIN crm_roles r ON r.id = a.role_id
                 WHERE a.is_active = 1
                 ORDER BY a.full_name ASC"
            )->fetchAll();
        }

        Response::ok([
            'migration_required' => false,
            'profiles' => $profiles,
            'attributions' => $attributions,
            'summary' => [
                'total_profiles' => count($profiles),
                'active_profiles' => $activeProfiles,
                'total_visits' => $totalVisits,
                'total_enquiries' => $totalEnq,
                'total_coupons_assigned' => $totalAssigned,
                'total_coupons_applied' => $totalApplied,
                'confirmed_enrolments' => $totalConf,
                'redeemed_coupons' => $totalRedeemed,
                'total_discount_granted' => $totalDisc,
            ],
            'staff_users' => $staffUsers,
            'can_manage' => Auth::hasPermission($user, 'referrals.manage') && !Auth::isReadOnlyRole($user),
        ]);
    } catch (\PDOException $e) {
        Response::logException($e, 'REFERRALS_LIST_DB');
        Response::error('Failed to load referral records due to a database error.', 500);
    } catch (\Throwable $e) {
        Response::logException($e, 'REFERRALS_LIST');
        Response::error('An internal server error occurred while loading referrals.', 500);
    }
}

// POST: Create, update, toggle status, or generate code
Security::verifyCsrfToken();
$user = Auth::requirePermission($pdo, 'referrals.manage');
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot modify referral profiles.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_referral_profiles', 'Referral Management', 'v2026_12_16_0012');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'create', 30);

if ($action === 'generate_code') {
    $ownerName = Validator::cleanString((string)($body['owner_name'] ?? 'REF'), 80);
    $code = CouponHelper::generateUniqueReferralCode($pdo, $ownerName);
    Response::ok([
        'referral_code' => $code,
        'referral_url' => Security::appUrl('admission-offer/' . $code),
    ]);
}

if ($action === 'toggle_status') {
    $id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    $newStatus = Validator::cleanString((string)($body['status'] ?? ''), 20);
    if ($id <= 0 || !in_array($newStatus, CouponHelper::REFERRAL_STATUSES, true)) {
        Response::error('Valid referral profile ID and status are required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_referral_profiles WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $id]);
    $existing = $stmt->fetch();
    if (!$existing) {
        Response::error('Referral profile not found.', 404);
    }
    $pdo->prepare("UPDATE crm_referral_profiles SET status = :st WHERE id = :id")
        ->execute([':st' => $newStatus, ':id' => $id]);

    CouponHelper::logAudit(
        $pdo,
        null,
        null,
        $id,
        null,
        'admin',
        (int)$user['id'],
        'referral_status_changed',
        "Changed referral {$existing['referral_code']} status to {$newStatus}."
    );
    Response::ok(['id' => $id, 'status' => $newStatus], "Referral status updated to {$newStatus}.");
}

if (!in_array($action, ['create', 'update'], true)) {
    Response::error('Unsupported referral action.', 422);
}

$id = $action === 'update' && isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$existing = null;
if ($action === 'update') {
    if ($id <= 0) {
        Response::error('Valid referral profile ID is required.', 422);
    }
    $exStmt = $pdo->prepare("SELECT * FROM crm_referral_profiles WHERE id = :id LIMIT 1");
    $exStmt->execute([':id' => $id]);
    $existing = $exStmt->fetch() ?: null;
    if (!$existing) {
        Response::error('Referral profile not found.', 404);
    }
}

$ownerName = Validator::cleanString((string)($body['owner_name'] ?? ($existing['owner_name'] ?? '')), 140);
$ownerType = Validator::cleanString((string)($body['owner_type'] ?? ($existing['owner_type'] ?? 'Trainer')), 20);
$ownerAdminId = array_key_exists('owner_admin_id', $body)
    ? (is_numeric($body['owner_admin_id']) && (int)$body['owner_admin_id'] > 0 ? (int)$body['owner_admin_id'] : null)
    : ($existing && $existing['owner_admin_id'] !== null ? (int)$existing['owner_admin_id'] : null);
$ownerEmail = array_key_exists('owner_email', $body)
    ? Validator::cleanString((string)$body['owner_email'], 160)
    : (string)($existing['email'] ?? '');
$ownerPhone = array_key_exists('owner_phone', $body)
    ? Validator::cleanString((string)$body['owner_phone'], 24)
    : (string)($existing['phone'] ?? '');
$eligibleCoursesJson = array_key_exists('eligible_course_ids', $body)
    ? CouponHelper::encodeIdList($body['eligible_course_ids'])
    : ($existing['eligible_course_ids_json'] ?? null);
$refCodeRaw = (string)($body['referral_code'] ?? ($existing['referral_code'] ?? ''));
$refCode = $refCodeRaw !== ''
    ? CouponHelper::normalizeCode($refCodeRaw)
    : CouponHelper::generateUniqueReferralCode($pdo, $ownerName);
$status = Validator::cleanString((string)($body['status'] ?? ($existing['status'] ?? 'Active')), 20);
$validFrom = array_key_exists('valid_from', $body)
    ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['valid_from']) ? (string)$body['valid_from'] : null)
    : ($existing['valid_from'] ?? null);
$validUntil = array_key_exists('valid_until', $body)
    ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['valid_until']) ? (string)$body['valid_until'] : null)
    : ($existing['valid_until'] ?? null);
$maxReferrals = array_key_exists('max_referrals', $body)
    ? (is_numeric($body['max_referrals']) && (int)$body['max_referrals'] > 0 ? (int)$body['max_referrals'] : null)
    : ($existing && $existing['max_referrals'] !== null ? (int)$existing['max_referrals'] : null);
$notes = array_key_exists('notes', $body)
    ? Validator::cleanString((string)$body['notes'], 1000)
    : (string)($existing['notes'] ?? '');

if ($ownerName === '' || $refCode === '') {
    Response::error('Referral person name and referral code are required.', 422);
}
if (!in_array($ownerType, CouponHelper::REFERRAL_OWNER_TYPES, true)) {
    Response::error('Invalid referral type (must be Trainer, Counsellor, Employee, Partner, or Other).', 422);
}
if (!in_array($status, CouponHelper::REFERRAL_STATUSES, true)) {
    Response::error('Invalid referral status.', 422);
}
if ($ownerEmail !== '' && !Validator::isValidEmail($ownerEmail)) {
    Response::error('Invalid owner email format.', 422);
}
if ($validFrom !== null && $validUntil !== null && $validUntil < $validFrom) {
    Response::error('Valid Until date cannot be earlier than Valid From date.', 422);
}

$dupSql = "SELECT COUNT(*) FROM crm_referral_profiles WHERE referral_code = :c" . ($action === 'update' ? " AND id <> :id" : "");
$dupStmt = $pdo->prepare($dupSql);
$dupParams = [':c' => $refCode];
if ($action === 'update') {
    $dupParams[':id'] = $id;
}
$dupStmt->execute($dupParams);
if ((int)$dupStmt->fetchColumn() > 0) {
    Response::error("Referral code {$refCode} already exists.", 409);
}

// Optional linked coupon configuration submitted with the referral profile
$linkedCouponCfg = isset($body['linked_coupon']) && is_array($body['linked_coupon']) ? $body['linked_coupon'] : null;
$saveLinkedCoupon = $linkedCouponCfg !== null && !empty($linkedCouponCfg['enabled']);
$lcId = 0;
$lcCode = '';
$lcName = '';
$lcType = 'Percentage';
$lcVal = 0.0;
$lcMaxCap = null;
$lcMinFee = 0.0;
$lcCoursesJson = $eligibleCoursesJson;
$lcValidFrom = $validFrom;
$lcValidUntil = $validUntil;
$lcUsageLimit = null;
$lcMaxPerStu = null;
$lcStatus = 'Active';
$lcTerms = '';

if ($saveLinkedCoupon) {
    if (!SchemaCompat::hasTable($pdo, 'crm_coupons')) {
        Response::error('Coupons table is not ready yet. Please verify migrations first.', 503);
    }
    $lcId = isset($linkedCouponCfg['id']) && is_numeric($linkedCouponCfg['id']) ? (int)$linkedCouponCfg['id'] : 0;
    $lcCodeRaw = trim((string)($linkedCouponCfg['coupon_code'] ?? ''));
    $lcCode = $lcCodeRaw !== '' ? CouponHelper::normalizeCode($lcCodeRaw) : $refCode;
    $lcName = Validator::cleanString((string)($linkedCouponCfg['coupon_name'] ?? "{$ownerName} Referral Offer"), 140);
    if ($lcName === '') {
        $lcName = "{$ownerName} Referral Offer";
    }
    $lcType = Validator::cleanString((string)($linkedCouponCfg['discount_type'] ?? 'Percentage'), 20);
    $lcVal = isset($linkedCouponCfg['discount_value']) && is_numeric($linkedCouponCfg['discount_value'])
        ? FeeHelper::roundMoney((float)$linkedCouponCfg['discount_value'])
        : 0.0;
    $lcMaxCap = isset($linkedCouponCfg['max_discount_amount']) && is_numeric($linkedCouponCfg['max_discount_amount']) && (float)$linkedCouponCfg['max_discount_amount'] > 0
        ? FeeHelper::roundMoney((float)$linkedCouponCfg['max_discount_amount'])
        : null;
    $lcMinFee = isset($linkedCouponCfg['min_eligible_fee']) && is_numeric($linkedCouponCfg['min_eligible_fee']) && (float)$linkedCouponCfg['min_eligible_fee'] >= 0
        ? FeeHelper::roundMoney((float)$linkedCouponCfg['min_eligible_fee'])
        : 0.0;
    if (array_key_exists('applicable_course_ids', $linkedCouponCfg)) {
        $lcCoursesJson = CouponHelper::encodeIdList($linkedCouponCfg['applicable_course_ids']);
    }
    $lcValidFrom = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($linkedCouponCfg['valid_from'] ?? ''))
        ? (string)$linkedCouponCfg['valid_from']
        : $validFrom;
    $lcValidUntil = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($linkedCouponCfg['valid_until'] ?? ''))
        ? (string)$linkedCouponCfg['valid_until']
        : $validUntil;
    $lcUsageLimit = isset($linkedCouponCfg['usage_limit']) && is_numeric($linkedCouponCfg['usage_limit']) && (int)$linkedCouponCfg['usage_limit'] > 0
        ? (int)$linkedCouponCfg['usage_limit']
        : null;
    $lcMaxPerStu = isset($linkedCouponCfg['max_usage_per_student']) && is_numeric($linkedCouponCfg['max_usage_per_student']) && (int)$linkedCouponCfg['max_usage_per_student'] > 0
        ? (int)$linkedCouponCfg['max_usage_per_student']
        : null;
    $lcStatus = Validator::cleanString((string)($linkedCouponCfg['status'] ?? 'Active'), 20);
    $lcTerms = Validator::cleanString((string)($linkedCouponCfg['terms_conditions'] ?? ''), 2000);

    if (strlen($lcCode) < 3) {
        Response::error('Linked coupon code must be at least 3 alphanumeric characters.', 422);
    }
    if (!in_array($lcType, CouponHelper::DISCOUNT_TYPES, true) || $lcVal <= 0) {
        Response::error('Linked coupon discount type and positive discount value are required.', 422);
    }
    if ($lcType === 'Percentage' && $lcVal > 100) {
        Response::error('Linked coupon percentage discount cannot exceed 100%.', 422);
    }
    if (!in_array($lcStatus, CouponHelper::MASTER_STATUSES, true)) {
        Response::error('Invalid linked coupon status.', 422);
    }
    if ($lcValidFrom !== null && $lcValidUntil !== null && $lcValidUntil < $lcValidFrom) {
        Response::error('Linked coupon Valid Until date cannot be earlier than Valid From date.', 422);
    }

    $cDupSql = "SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :cc" . ($lcId > 0 ? " AND id <> :cid" : "");
    $cDupStmt = $pdo->prepare($cDupSql);
    $cDupParams = [':cc' => $lcCode];
    if ($lcId > 0) {
        $cDupParams[':cid'] = $lcId;
    }
    $cDupStmt->execute($cDupParams);
    if ((int)$cDupStmt->fetchColumn() > 0) {
        Response::error("Coupon code {$lcCode} is already in use.", 409);
    }
}

$pdo->beginTransaction();
try {
    $profileId = $id;
    if ($action === 'create') {
        $ins = $pdo->prepare(
            "INSERT INTO crm_referral_profiles (
                referral_code, owner_name, owner_type, owner_admin_id, email, phone, eligible_course_ids_json,
                status, valid_from, valid_until, max_referrals, notes, created_by_admin_id
             ) VALUES (
                :rc, :oname, :otype, :oaid, :oem, :oph, :ecourses,
                :st, :vf, :vu, :mref, :notes, :by_id
             )"
        );
        $ins->execute([
            ':rc' => $refCode,
            ':oname' => $ownerName,
            ':otype' => $ownerType,
            ':oaid' => $ownerAdminId,
            ':oem' => $ownerEmail !== '' ? strtolower($ownerEmail) : null,
            ':oph' => $ownerPhone !== '' ? $ownerPhone : null,
            ':ecourses' => $eligibleCoursesJson,
            ':st' => $status,
            ':vf' => $validFrom,
            ':vu' => $validUntil,
            ':mref' => $maxReferrals,
            ':notes' => $notes !== '' ? $notes : null,
            ':by_id' => (int)$user['id'],
        ]);
        $profileId = (int)$pdo->lastInsertId();
        CouponHelper::logAudit($pdo, null, null, $profileId, null, 'admin', (int)$user['id'], 'referral_created', "Created referral profile {$refCode} for {$ownerName} ({$ownerType}).");
    } else {
        $pdo->prepare(
            "UPDATE crm_referral_profiles
             SET referral_code = :rc,
                 owner_name = :oname,
                 owner_type = :otype,
                 owner_admin_id = :oaid,
                 email = :oem,
                 phone = :oph,
                 eligible_course_ids_json = :ecourses,
                 status = :st,
                 valid_from = :vf,
                 valid_until = :vu,
                 max_referrals = :mref,
                 notes = :notes
             WHERE id = :id"
        )->execute([
            ':rc' => $refCode,
            ':oname' => $ownerName,
            ':otype' => $ownerType,
            ':oaid' => $ownerAdminId,
            ':oem' => $ownerEmail !== '' ? strtolower($ownerEmail) : null,
            ':oph' => $ownerPhone !== '' ? $ownerPhone : null,
            ':ecourses' => $eligibleCoursesJson,
            ':st' => $status,
            ':vf' => $validFrom,
            ':vu' => $validUntil,
            ':mref' => $maxReferrals,
            ':notes' => $notes !== '' ? $notes : null,
            ':id' => $profileId,
        ]);
        CouponHelper::logAudit($pdo, null, null, $profileId, null, 'admin', (int)$user['id'], 'referral_updated', "Updated referral profile {$refCode}.");
    }

    $savedCouponId = null;
    if ($saveLinkedCoupon) {
        $hasPerStuCol = SchemaCompat::hasColumn($pdo, 'crm_coupons', 'max_usage_per_student');
        if ($lcId > 0) {
            $updCouponSql = "UPDATE crm_coupons
                             SET coupon_code = :ccode,
                                 coupon_name = :cname,
                                 category = 'Referral',
                                 discount_type = :dtype,
                                 discount_value = :dval,
                                 max_discount_amount = :mcap,
                                 min_eligible_fee = :minf,
                                 applicable_course_ids_json = :courses,
                                 referral_profile_id = :rpid,
                                 valid_from = :vf,
                                 valid_until = :vu,
                                 usage_limit = :ulim,
                                 " . ($hasPerStuCol ? "max_usage_per_student = :mps," : "") . "
                                 status = :cst,
                                 terms_conditions = :terms
                             WHERE id = :cid";
            $updCouponParams = [
                ':ccode' => $lcCode,
                ':cname' => $lcName,
                ':dtype' => $lcType,
                ':dval' => $lcVal,
                ':mcap' => $lcMaxCap,
                ':minf' => $lcMinFee,
                ':courses' => $lcCoursesJson,
                ':rpid' => $profileId,
                ':vf' => $lcValidFrom,
                ':vu' => $lcValidUntil,
                ':ulim' => $lcUsageLimit,
                ':cst' => $lcStatus,
                ':terms' => $lcTerms !== '' ? $lcTerms : null,
                ':cid' => $lcId,
            ];
            if ($hasPerStuCol) {
                $updCouponParams[':mps'] = $lcMaxPerStu;
            }
            $pdo->prepare($updCouponSql)->execute($updCouponParams);
            $savedCouponId = $lcId;
            CouponHelper::logAudit($pdo, $savedCouponId, null, $profileId, null, 'admin', (int)$user['id'], 'referral_coupon_updated', "Updated linked referral coupon {$lcCode} for {$ownerName}.");
        } else {
            $insCouponSql = "INSERT INTO crm_coupons (
                                coupon_code, coupon_name, category, discount_type, discount_value,
                                max_discount_amount, min_eligible_fee, applicable_course_ids_json,
                                referral_profile_id, valid_from, valid_until, usage_limit,
                                " . ($hasPerStuCol ? "max_usage_per_student, " : "") . "used_count,
                                combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
                             ) VALUES (
                                :ccode, :cname, 'Referral', :dtype, :dval,
                                :mcap, :minf, :courses,
                                :rpid, :vf, :vu, :ulim,
                                " . ($hasPerStuCol ? ":mps, " : "") . "0,
                                0, :cst, :terms, :by_id
                             )";
            $insCouponParams = [
                ':ccode' => $lcCode,
                ':cname' => $lcName,
                ':dtype' => $lcType,
                ':dval' => $lcVal,
                ':mcap' => $lcMaxCap,
                ':minf' => $lcMinFee,
                ':courses' => $lcCoursesJson,
                ':rpid' => $profileId,
                ':vf' => $lcValidFrom,
                ':vu' => $lcValidUntil,
                ':ulim' => $lcUsageLimit,
                ':cst' => $lcStatus,
                ':terms' => $lcTerms !== '' ? $lcTerms : null,
                ':by_id' => (int)$user['id'],
            ];
            if ($hasPerStuCol) {
                $insCouponParams[':mps'] = $lcMaxPerStu;
            }
            $pdo->prepare($insCouponSql)->execute($insCouponParams);
            $savedCouponId = (int)$pdo->lastInsertId();
            CouponHelper::logAudit($pdo, $savedCouponId, null, $profileId, null, 'admin', (int)$user['id'], 'referral_coupon_created', "Created linked referral coupon {$lcCode} for {$ownerName} ({$refCode}).");
        }
    }

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    Response::logException($e, 'REFERRALS_SAVE');
    Response::error('Failed to save referral profile.', 500);
}

$msg = $action === 'create'
    ? ($savedCouponId ? "Referral profile {$refCode} and linked coupon {$lcCode} created successfully." : 'Referral profile created successfully.')
    : ($savedCouponId ? "Referral profile {$refCode} and linked coupon {$lcCode} updated successfully." : 'Referral profile updated successfully.');

Response::ok([
    'id' => $profileId,
    'referral_code' => $refCode,
    'referral_url' => Security::appUrl('admission-offer/' . $refCode),
    'linked_coupon_id' => $savedCouponId,
    'linked_coupon_code' => $saveLinkedCoupon ? $lcCode : null,
], $msg, $action === 'create' ? 201 : 200);

