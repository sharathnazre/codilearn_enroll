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
    $user = Auth::requireAnyPermission($pdo, ['coupons.view', 'coupons.assign', 'coupons.manage', 'coupons.reports']);
    if (!SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
        Response::ok([
            'migration_required' => true,
            'invitations' => [],
            'history' => null,
        ]);
    }

    // Auto-expire past-due unredeemed invitations on read
    try {
        $pdo->query(
            "UPDATE crm_coupon_invitations
             SET status = 'Expired'
             WHERE status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Removed','Accepted','Pending Enrolment','Reserved')
               AND expires_at < NOW()"
        );
    } catch (\Throwable $ignored) {
    }

    $couponId = isset($_GET['coupon_id']) && is_numeric($_GET['coupon_id']) ? (int)$_GET['coupon_id'] : 0;
    $enquiryId = isset($_GET['enquiry_id']) && is_numeric($_GET['enquiry_id']) ? (int)$_GET['enquiry_id'] : 0;
    $enrolmentId = isset($_GET['enrolment_id']) && is_numeric($_GET['enrolment_id']) ? (int)$_GET['enrolment_id'] : 0;
    $status = Validator::cleanString($_GET['status'] ?? '', 40);
    $search = Validator::cleanString($_GET['search'] ?? '', 120);
    $includeHistory = !empty($_GET['include_history']);

    if ($includeHistory && $couponId > 0) {
        $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
        $cStmt->execute([':id' => $couponId]);
        $coupon = $cStmt->fetch();
        if (!$coupon) {
            Response::error('Coupon not found.', 404);
        }

        $asStmt = $pdo->prepare(
            "SELECT ca.*, en.admission_number, en.full_name AS student_name, en.mobile_number, en.course_name, en.enrolment_status,
                    adm.full_name AS assigned_by_name
             FROM crm_coupon_assignments ca
             INNER JOIN crm_enrolments en ON en.id = ca.enrolment_id
             LEFT JOIN crm_admins adm ON adm.id = ca.assigned_by_admin_id
             WHERE ca.coupon_id = :cid
             ORDER BY ca.assigned_at DESC, ca.id DESC
             LIMIT 100"
        );
        $asStmt->execute([':cid' => $couponId]);

        $invStmt = $pdo->prepare(
            "SELECT ci.*, eq.enquiry_code, crs.name AS course_name, adm.full_name AS created_by_name
             FROM crm_coupon_invitations ci
             LEFT JOIN crm_enquiries eq ON eq.id = ci.enquiry_id
             LEFT JOIN crm_courses crs ON crs.id = ci.course_id
             LEFT JOIN crm_admins adm ON adm.id = ci.created_by_admin_id
             WHERE ci.coupon_id = :cid
             ORDER BY ci.created_at DESC, ci.id DESC
             LIMIT 100"
        );
        $invStmt->execute([':cid' => $couponId]);
        $histInvs = [];
        foreach ($invStmt->fetchAll() as $ir) {
            $rawTok = CouponHelper::decryptInvitationToken($ir['token_ciphertext'] ?? null);
            $ir['application_url'] = $rawTok !== null ? CouponHelper::buildApplicationUrl($rawTok) : '';
            $ir['otp_verified'] = !empty($ir['otp_verified_at']);
            $ir = CouponHelper::reconcileOfferSnapshot($pdo, $ir, true);
            unset($ir['token_hash'], $ir['token_ciphertext'], $ir['otp_hash']);
            $histInvs[] = $ir;
        }

        $logStmt = $pdo->prepare(
            "SELECT l.*, adm.full_name AS actor_admin_name
             FROM crm_coupon_audit_logs l
             LEFT JOIN crm_admins adm ON adm.id = l.actor_admin_id
             WHERE l.coupon_id = :cid
             ORDER BY l.created_at DESC, l.id DESC
             LIMIT 100"
        );
        $logStmt->execute([':cid' => $couponId]);

        Response::ok([
            'migration_required' => false,
            'history' => [
                'coupon' => $coupon,
                'assignments' => $asStmt->fetchAll(),
                'invitations' => $histInvs,
                'audit_logs' => $logStmt->fetchAll(),
            ],
        ]);
    }

    $where = ['1=1'];
    $params = [];
    if ($couponId > 0) {
        $where[] = 'ci.coupon_id = :cid';
        $params[':cid'] = $couponId;
    }
    if ($enquiryId > 0) {
        $where[] = 'ci.enquiry_id = :eid';
        $params[':eid'] = $enquiryId;
    }
    if ($enrolmentId > 0) {
        $where[] = 'ci.enrolment_id = :enid';
        $params[':enid'] = $enrolmentId;
    }
    if (in_array($status, CouponHelper::INVITATION_STATUSES, true)) {
        $where[] = 'ci.status = :st';
        $params[':st'] = $status;
    }
    if ($search !== '') {
        $where[] = '(ci.student_name LIKE :s1 OR ci.mobile_number LIKE :s2 OR ci.coupon_code_snapshot LIKE :s3 OR COALESCE(eq.enquiry_code, "") LIKE :s4)';
        $like = '%' . $search . '%';
        $params[':s1'] = $like;
        $params[':s2'] = $like;
        $params[':s3'] = $like;
        $params[':s4'] = $like;
    }

    $stmt = $pdo->prepare(
        "SELECT ci.*,
                eq.enquiry_code,
                eq.status_name AS enquiry_status,
                crs.name AS course_name,
                adm.full_name AS created_by_name,
                rv.full_name AS revoked_by_name,
                COALESCE(rp.id, rp_enq.id) AS referral_profile_id,
                COALESCE(rp.referral_code, ra_enq.referral_code) AS referral_code,
                COALESCE(rp.owner_name, rp_enq.owner_name) AS referral_owner_name,
                COALESCE(rp.owner_type, rp_enq.owner_type) AS referral_owner_type
         FROM crm_coupon_invitations ci
         LEFT JOIN crm_enquiries eq ON eq.id = ci.enquiry_id
         LEFT JOIN crm_courses crs ON crs.id = ci.course_id
         LEFT JOIN crm_admins adm ON adm.id = ci.created_by_admin_id
         LEFT JOIN crm_admins rv ON rv.id = ci.revoked_by_admin_id
         LEFT JOIN crm_coupons c ON c.id = ci.coupon_id
         LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
         LEFT JOIN crm_referral_attributions ra_enq ON ra_enq.enquiry_id = ci.enquiry_id
         LEFT JOIN crm_referral_profiles rp_enq ON rp_enq.id = ra_enq.referral_profile_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY ci.created_at DESC, ci.id DESC
         LIMIT 200"
    );
    $stmt->execute($params);
    $invitations = [];
    foreach ($stmt->fetchAll() as $row) {
        $rawTok = CouponHelper::decryptInvitationToken($row['token_ciphertext'] ?? null);
        $appUrl = $rawTok !== null ? CouponHelper::buildApplicationUrl($rawTok) : '';
        $row['application_url'] = $appUrl;
        $row['otp_verified'] = !empty($row['otp_verified_at']);
        $row['require_otp'] = !empty($row['require_otp']);
        $row = CouponHelper::reconcileOfferSnapshot($pdo, $row, true);
        $waTpl = CouponHelper::renderLifecycleTemplate($pdo, 'link_shared', 'WhatsApp', $row, $rawTok);
        $row['whatsapp_message'] = $waTpl['body'];
        unset($row['token_hash'], $row['token_ciphertext'], $row['otp_hash']);
        $invitations[] = $row;
    }

    Response::ok([
        'migration_required' => false,
        'invitations' => $invitations,
    ]);
}

// POST actions
Security::verifyCsrfToken();
$user = Auth::requireAuth($pdo);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot modify coupon invitations.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_coupon_invitations', 'Coupon Invitations & Application Links', 'v2026_12_17_0013');

$body = Security::getJsonBody();
$action = Validator::cleanString((string)($body['action'] ?? 'assign_enquiry'), 40);

if ($action === 'assign_enquiry') {
    Auth::requirePermission($pdo, 'coupons.assign');

    $enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
    $couponId = isset($body['coupon_id']) && is_numeric($body['coupon_id']) && (int)$body['coupon_id'] > 0
        ? (int)$body['coupon_id']
        : null;
    $inlineIndividual = isset($body['inline_individual_coupon']) && is_array($body['inline_individual_coupon'])
        ? $body['inline_individual_coupon']
        : null;
    $courseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
        ? (int)$body['course_id']
        : null;
    $expiryDays = isset($body['expiry_days']) && is_numeric($body['expiry_days'])
        ? max(1, min(90, (int)$body['expiry_days']))
        : 7;
    $customExpiry = Validator::cleanString((string)($body['expires_at'] ?? ''), 30);
    $requireOtp = array_key_exists('require_otp', $body) ? !empty($body['require_otp']) : true;
    $customTerms = Validator::cleanString((string)($body['offer_terms'] ?? ''), 1500);
    $sendEmail = !empty($body['send_offer_email']);

    if ($enquiryId <= 0) {
        Response::error('Valid enquiry_id is required to assign a coupon offer.', 422);
    }
    if ($couponId === null && $inlineIndividual === null) {
        Response::error('Please select a coupon or provide individual coupon details.', 422);
    }
    if ($inlineIndividual !== null && !Auth::hasPermission($user, 'coupons.create')) {
        Response::error('You do not have permission (coupons.create) to issue custom individual coupons.', 403);
    }

    $eqStmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
    $eqStmt->execute([':id' => $enquiryId]);
    $enquiry = $eqStmt->fetch();
    if (!$enquiry) {
        Response::error('Student enquiry not found.', 404);
    }

    // Resolve default course from enquiry interests if not passed explicitly
    if ($courseId === null) {
        $intStmt = $pdo->prepare(
            "SELECT course_id FROM crm_enquiry_interests WHERE enquiry_id = :eid AND course_id IS NOT NULL ORDER BY id ASC LIMIT 1"
        );
        $intStmt->execute([':eid' => $enquiryId]);
        $foundCid = $intStmt->fetchColumn();
        if ($foundCid) {
            $courseId = (int)$foundCid;
        }
    }

    $courseName = '';
    if ($courseId !== null) {
        $cNameStmt = $pdo->prepare("SELECT name FROM crm_courses WHERE id = :id LIMIT 1");
        $cNameStmt->execute([':id' => $courseId]);
        $courseName = (string)($cNameStmt->fetchColumn() ?: '');
    }

    $grossFee = CouponHelper::resolveCourseGrossFee($pdo, $courseId);
    if ($grossFee <= 0 && isset($body['estimated_fee']) && is_numeric($body['estimated_fee'])) {
        $grossFee = FeeHelper::roundMoney(max(0.0, (float)$body['estimated_fee']));
    }

    $expiresAt = date('Y-m-d 23:59:59', strtotime("+{$expiryDays} days"));
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $customExpiry)) {
        $expiresAt = $customExpiry . ' 23:59:59';
    }

    $pdo->beginTransaction();
    try {
        // Prevent duplicate live invitation on same enquiry unless revoked/expired/rejected/removed
        $dupInvStmt = $pdo->prepare(
            "SELECT id, coupon_code_snapshot, status
             FROM crm_coupon_invitations
             WHERE enquiry_id = :eid
               AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Pending Enrolment','Reserved')
               AND expires_at >= NOW()
             LIMIT 1 FOR UPDATE"
        );
        $dupInvStmt->execute([':eid' => $enquiryId]);
        if ($dupInv = $dupInvStmt->fetch()) {
            $pdo->rollBack();
            Response::error(
                "This enquiry already has an active coupon invitation ({$dupInv['coupon_code_snapshot']} — {$dupInv['status']}). Revoke it first before assigning a new offer.",
                409
            );
        }

        if ($couponId !== null) {
            $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1 FOR UPDATE");
            $cStmt->execute([':id' => $couponId]);
            $coupon = $cStmt->fetch();
            if (!$coupon) {
                $pdo->rollBack();
                Response::error('Selected coupon not found.', 404);
            }

            $chk = CouponHelper::validateCouponForEnrolment($pdo, $coupon, [
                'course_id' => $courseId,
                'mobile_number' => (string)$enquiry['mobile_number'],
                'email' => (string)($enquiry['email'] ?? ''),
                'enquiry_id' => $enquiryId,
                'gross_fee' => $grossFee > 0 ? $grossFee : (float)$coupon['min_eligible_fee'],
                'manual_discount_amount' => 0.0,
            ]);
            if (empty($chk['ok'])) {
                $pdo->rollBack();
                Response::error((string)($chk['error'] ?? 'Coupon is not eligible for this enquiry.'), 422);
            }
            $discountAmount = $grossFee > 0 ? (float)$chk['discount_amount'] : (
                $coupon['discount_type'] === 'Fixed Amount' ? (float)$coupon['discount_value'] : 0.0
            );
        } else {
            $inName = Validator::cleanString((string)($inlineIndividual['coupon_name'] ?? 'Individual Admission Offer'), 140);
            $inType = Validator::cleanString((string)($inlineIndividual['discount_type'] ?? 'Fixed Amount'), 20);
            $inVal = isset($inlineIndividual['discount_value']) && is_numeric($inlineIndividual['discount_value']) ? (float)$inlineIndividual['discount_value'] : 0.0;
            $inMaxCap = isset($inlineIndividual['max_discount_amount']) && is_numeric($inlineIndividual['max_discount_amount']) && (float)$inlineIndividual['max_discount_amount'] > 0
                ? (float)$inlineIndividual['max_discount_amount']
                : null;
            $inValidUntil = Validator::cleanString((string)($inlineIndividual['valid_until'] ?? ''), 20);
            $inValidUntil = preg_match('/^\d{4}-\d{2}-\d{2}$/', $inValidUntil) ? $inValidUntil : substr($expiresAt, 0, 10);
            $inComb = !empty($inlineIndividual['combinable_with_other_discounts']) ? 1 : 0;
            $inTerms = Validator::cleanString((string)($inlineIndividual['terms_conditions'] ?? $customTerms), 1500);
            $inCode = CouponHelper::normalizeCode((string)($inlineIndividual['coupon_code'] ?? ''));

            if (!in_array($inType, CouponHelper::DISCOUNT_TYPES, true) || $inVal <= 0) {
                $pdo->rollBack();
                Response::error('Valid discount type and positive value are required.', 422);
            }
            if ($inType === 'Percentage' && $inVal > 100) {
                $pdo->rollBack();
                Response::error('Percentage discount cannot exceed 100%.', 422);
            }
            if ($inCode === '') {
                $inCode = CouponHelper::generateUniqueCouponCode($pdo, 'IND');
            } else {
                $dupC = $pdo->prepare("SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :c");
                $dupC->execute([':c' => $inCode]);
                if ((int)$dupC->fetchColumn() > 0) {
                    $pdo->rollBack();
                    Response::error("Coupon code {$inCode} already exists.", 409);
                }
            }

            $pdo->prepare(
                "INSERT INTO crm_coupons (
                    coupon_code, coupon_name, category, discount_type, discount_value,
                    max_discount_amount, min_eligible_fee, applicable_course_ids_json,
                    target_enquiry_id, target_student_name, target_student_mobile, target_student_email,
                    valid_from, valid_until, usage_limit, used_count,
                    combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
                 ) VALUES (
                    :code, :name, 'Individual', :dtype, :dval,
                    :mcap, 0.00, :courses,
                    :teid, :tname, :tmob, :temail,
                    CURDATE(), :vu, 1, 0,
                    :comb, 'Active', :terms, :by_id
                 )"
            )->execute([
                ':code' => $inCode,
                ':name' => $inName !== '' ? $inName : 'Individual Admission Offer',
                ':dtype' => $inType,
                ':dval' => $inVal,
                ':mcap' => $inMaxCap,
                ':courses' => $courseId !== null ? json_encode([$courseId]) : null,
                ':teid' => $enquiryId,
                ':tname' => (string)$enquiry['full_name'],
                ':tmob' => Validator::normalizeIndianMobile((string)$enquiry['mobile_number']) ?: (string)$enquiry['mobile_number'],
                ':temail' => !empty($enquiry['email']) ? strtolower((string)$enquiry['email']) : null,
                ':vu' => $inValidUntil,
                ':comb' => $inComb,
                ':terms' => $inTerms !== '' ? $inTerms : null,
                ':by_id' => (int)$user['id'],
            ]);
            $couponId = (int)$pdo->lastInsertId();
            $cStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
            $cStmt->execute([':id' => $couponId]);
            $coupon = $cStmt->fetch();

            $calc = $grossFee > 0 ? CouponHelper::calculateDiscountForFee($coupon, $grossFee) : ['discount_amount' => ($inType === 'Fixed Amount' ? $inVal : 0.0)];
            $discountAmount = (float)($calc['discount_amount'] ?? 0.0);
        }

        // Respect master coupon expiry if earlier than link expiry
        if (!empty($coupon['valid_until']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$coupon['valid_until'])) {
            $masterEnd = (string)$coupon['valid_until'] . ' 23:59:59';
            if ($masterEnd < $expiresAt) {
                $expiresAt = $masterEnd;
            }
        }

        $rawToken = bin2hex(random_bytes(32));
        $tokenHash = CouponHelper::hashInvitationToken($rawToken);
        $tokenCipher = CouponHelper::encryptInvitationToken($rawToken);
        $terms = $customTerms !== '' ? $customTerms : (string)($coupon['terms_conditions'] ?? '');

        // Initial assignment NEVER auto-applies discount; stores 0.00 applied discount and original grossFee
        $hasDiscAppliedCol = SchemaCompat::hasColumn($pdo, 'crm_coupon_invitations', 'discount_applied');
        $insInv = $pdo->prepare(
            $hasDiscAppliedCol
                ? "INSERT INTO crm_coupon_invitations (
                    token_hash, token_ciphertext, coupon_id, enquiry_id, course_id,
                    student_name, mobile_number, email,
                    coupon_code_snapshot, coupon_name_snapshot, category_snapshot,
                    original_fee_snapshot, discount_type_snapshot, discount_value_snapshot,
                    discount_amount_snapshot, final_payable_snapshot, discount_applied, terms_snapshot,
                    require_otp, status, expires_at, created_by_admin_id
                 ) VALUES (
                    :th, :tc, :cid, :eid, :crsid,
                    :sname, :mob, :em,
                    :ccode, :cname, :ccat,
                    :ofee, :dtype, :dval,
                    0.00, :fpay, 0, :terms,
                    :rotp, 'Link Generated', :exp, :by_id
                 )"
                : "INSERT INTO crm_coupon_invitations (
                    token_hash, token_ciphertext, coupon_id, enquiry_id, course_id,
                    student_name, mobile_number, email,
                    coupon_code_snapshot, coupon_name_snapshot, category_snapshot,
                    original_fee_snapshot, discount_type_snapshot, discount_value_snapshot,
                    discount_amount_snapshot, final_payable_snapshot, terms_snapshot,
                    require_otp, status, expires_at, created_by_admin_id
                 ) VALUES (
                    :th, :tc, :cid, :eid, :crsid,
                    :sname, :mob, :em,
                    :ccode, :cname, :ccat,
                    :ofee, :dtype, :dval,
                    0.00, :fpay, :terms,
                    :rotp, 'Link Generated', :exp, :by_id
                 )"
        );
        $insInv->execute([
            ':th' => $tokenHash,
            ':tc' => $tokenCipher !== '' ? $tokenCipher : null,
            ':cid' => (int)$coupon['id'],
            ':eid' => $enquiryId,
            ':crsid' => $courseId,
            ':sname' => (string)$enquiry['full_name'],
            ':mob' => (string)$enquiry['mobile_number'],
            ':em' => !empty($enquiry['email']) ? (string)$enquiry['email'] : null,
            ':ccode' => (string)$coupon['coupon_code'],
            ':cname' => (string)$coupon['coupon_name'],
            ':ccat' => (string)$coupon['category'],
            ':ofee' => $grossFee,
            ':dtype' => (string)$coupon['discount_type'],
            ':dval' => (float)$coupon['discount_value'],
            ':fpay' => $grossFee,
            ':terms' => $terms !== '' ? $terms : null,
            ':rotp' => $requireOtp ? 1 : 0,
            ':exp' => $expiresAt,
            ':by_id' => (int)$user['id'],
        ]);
        $invitationId = (int)$pdo->lastInsertId();

        CouponHelper::logAudit(
            $pdo,
            (int)$coupon['id'],
            null,
            !empty($coupon['referral_profile_id']) ? (int)$coupon['referral_profile_id'] : null,
            null,
            'admin',
            (int)$user['id'],
            'invitation_generated',
            "Assigned coupon {$coupon['coupon_code']} and generated secure application link for enquiry #{$enquiryId} ({$enquiry['full_name']}).",
            null,
            ['invitation_id' => $invitationId, 'expires_at' => $expiresAt, 'require_otp' => $requireOtp],
            $invitationId
        );
        Auth::logActivity(
            $pdo,
            $enquiryId,
            (int)$user['id'],
            'coupon_invitation_created',
            "Generated application link for coupon {$coupon['coupon_code']} (valid until {$expiresAt})"
        );
        Auth::auditLog($pdo, (int)$user['id'], 'coupons', 'invitation_created', $invitationId, null, [
            'enquiry_id' => $enquiryId,
            'coupon_id' => (int)$coupon['id'],
            'coupon_code' => $coupon['coupon_code'],
        ]);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    $invStmt = $pdo->prepare(
        "SELECT ci.*, eq.enquiry_code, crs.name AS course_name,
                COALESCE(rp.id, rp_enq.id) AS referral_profile_id,
                COALESCE(rp.referral_code, ra_enq.referral_code) AS referral_code,
                COALESCE(rp.owner_name, rp_enq.owner_name) AS referral_owner_name,
                COALESCE(rp.owner_type, rp_enq.owner_type) AS referral_owner_type
         FROM crm_coupon_invitations ci
         LEFT JOIN crm_enquiries eq ON eq.id = ci.enquiry_id
         LEFT JOIN crm_courses crs ON crs.id = ci.course_id
         LEFT JOIN crm_coupons c ON c.id = ci.coupon_id
         LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
         LEFT JOIN crm_referral_attributions ra_enq ON ra_enq.enquiry_id = ci.enquiry_id
         LEFT JOIN crm_referral_profiles rp_enq ON rp_enq.id = ra_enq.referral_profile_id
         WHERE ci.id = :id LIMIT 1"
    );
    $invStmt->execute([':id' => $invitationId]);
    $invRow = $invStmt->fetch();

    $emailResult = null;
    if ($sendEmail && $invRow) {
        $emailResult = CouponHelper::sendInvitationNotification(
            $pdo,
            'link_shared',
            $invRow,
            $rawToken,
            (int)$user['id'],
            ['course_name' => $courseName]
        );
        if (!empty($emailResult['sent'])) {
            $pdo->prepare("UPDATE crm_coupon_invitations SET status = 'Link Sent', link_sent_at = COALESCE(link_sent_at, NOW()) WHERE id = :id AND status IN ('Assigned','Link Generated')")
                ->execute([':id' => $invitationId]);
            $invRow['status'] = 'Link Sent';
        }
    }

    $appUrl = CouponHelper::buildApplicationUrl($rawToken);
    $waTpl = CouponHelper::renderLifecycleTemplate($pdo, 'link_shared', 'WhatsApp', $invRow ?: [], $rawToken, ['course_name' => $courseName]);
    if ($invRow) {
        $invRow['application_url'] = $appUrl;
        $invRow['whatsapp_message'] = $waTpl['body'];
        $invRow['otp_verified'] = false;
        $invRow['require_otp'] = $requireOtp;
        unset($invRow['token_hash'], $invRow['token_ciphertext'], $invRow['otp_hash']);
    }

    Response::ok([
        'invitation' => $invRow,
        'application_url' => $appUrl,
        'email_result' => $emailResult,
    ], "Coupon {$coupon['coupon_code']} assigned and secure application link generated.", 201);
}

// Actions on existing invitation_id
$invitationId = isset($body['invitation_id']) && is_numeric($body['invitation_id']) ? (int)$body['invitation_id'] : 0;
if ($invitationId <= 0) {
    Response::error('Valid invitation_id is required.', 422);
}

$iStmt = $pdo->prepare(
    "SELECT ci.*, crs.name AS course_name
     FROM crm_coupon_invitations ci
     LEFT JOIN crm_courses crs ON crs.id = ci.course_id
     WHERE ci.id = :id LIMIT 1"
);
$iStmt->execute([':id' => $invitationId]);
$inv = $iStmt->fetch();
if (!$inv) {
    Response::error('Coupon invitation record not found.', 404);
}

if ($action === 'revoke_link') {
    Auth::requireAnyPermission($pdo, ['coupons.manage', 'coupons.assign', 'coupons.revoke']);
    $pdo->beginTransaction();
    try {
        $revRes = CouponHelper::revokeInvitationInTx($pdo, $invitationId, (int)$user['id'], (string)($body['reason'] ?? ''));
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($e instanceof \RuntimeException) {
            $code = (int)$e->getCode();
            $httpCode = in_array($code, [403, 404, 409, 422], true) ? $code : 422;
            Response::error($e->getMessage(), $httpCode);
        }
        throw $e;
    }
    Response::ok([
        'revoked' => true,
        'already_revoked' => !empty($revRes['already_revoked']),
        'fee_summary' => $revRes['fee_summary'] ?? null,
    ], !empty($revRes['already_revoked']) ? 'Application link is already revoked.' : 'Application link and linked offer revoked cleanly.');
}

if ($action === 'reversal_preview') {
    Auth::requireAnyPermission($pdo, ['coupons.revoke', 'coupons.manage', 'fees.discounts']);
    try {
        $impact = CouponHelper::inspectRedemptionReversalImpact($pdo, null, $invitationId, 0, $user);
    } catch (\RuntimeException $e) {
        $code = (int)$e->getCode();
        Response::error($e->getMessage(), in_array($code, [403, 404, 409, 422], true) ? $code : 422);
    }
    Response::ok(['impact' => $impact]);
}

if ($action === 'reverse_redeemed') {
    Auth::requireAnyPermission($pdo, ['coupons.revoke', 'coupons.manage', 'fees.discounts']);
    $confirmReversal = !empty($body['confirm_reversal']);
    $allowPaymentDependent = Auth::hasAnyPermission($user, ['fees.discounts', 'fees.configure']) || ($user['role_slug'] ?? '') === 'super_admin';

    $pdo->beginTransaction();
    try {
        $revRes = CouponHelper::reverseRedeemedInvitationInTx(
            $pdo,
            $invitationId,
            (int)$user['id'],
            (string)($body['reason'] ?? ''),
            $allowPaymentDependent,
            $confirmReversal
        );
        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($e instanceof \RuntimeException) {
            $code = (int)$e->getCode();
            $httpCode = in_array($code, [403, 404, 409, 422], true) ? $code : 422;
            Response::error($e->getMessage(), $httpCode);
        }
        throw $e;
    }

    Response::ok([
        'reversed' => true,
        'impact' => $revRes['impact'] ?? null,
        'fee_summary' => $revRes['fee_summary'] ?? null,
    ], 'Redeemed coupon invitation reversed, usage count updated, and student fee balance recalculated.');
}

if ($action === 'regenerate_link') {
    Auth::requirePermission($pdo, 'coupons.assign');
    if (in_array((string)$inv['status'], ['Redeemed', 'Revoked', 'Reversed'], true)) {
        Response::error("Cannot regenerate a link that is already {$inv['status']}.", 409);
    }
    $expiryDays = isset($body['expiry_days']) && is_numeric($body['expiry_days']) ? max(1, min(90, (int)$body['expiry_days'])) : 7;
    $newExpiry = date('Y-m-d 23:59:59', strtotime("+{$expiryDays} days"));
    $rawToken = bin2hex(random_bytes(32));
    $tokenHash = CouponHelper::hashInvitationToken($rawToken);
    $tokenCipher = CouponHelper::encryptInvitationToken($rawToken);

    $pdo->prepare(
        "UPDATE crm_coupon_invitations
         SET token_hash = :th,
             token_ciphertext = :tc,
             otp_hash = NULL,
             otp_expires_at = NULL,
             otp_verified_at = NULL,
             otp_attempts = 0,
             status = 'Link Generated',
             expires_at = :exp
         WHERE id = :id"
    )->execute([
        ':th' => $tokenHash,
        ':tc' => $tokenCipher !== '' ? $tokenCipher : null,
        ':exp' => $newExpiry,
        ':id' => $invitationId,
    ]);
    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'admin',
        (int)$user['id'],
        'invitation_regenerated',
        "Regenerated secure application link #{$invitationId} (invalidated previous token).",
        null,
        ['expires_at' => $newExpiry],
        $invitationId
    );
    Response::ok([
        'application_url' => CouponHelper::buildApplicationUrl($rawToken),
        'expires_at' => $newExpiry,
    ], 'New secure application link generated and previous link invalidated.');
}

if (in_array($action, ['send_email', 'send_expiry_reminder'], true)) {
    Auth::requirePermission($pdo, 'coupons.assign');
    $rawToken = CouponHelper::decryptInvitationToken($inv['token_ciphertext'] ?? null);
    if ($rawToken === null) {
        Response::error('This link cannot be recovered. Please regenerate the application link first.', 422);
    }
    $eventKey = $action === 'send_expiry_reminder' ? 'expiry_reminder' : 'link_shared';
    $res = CouponHelper::sendInvitationNotification($pdo, $eventKey, $inv, $rawToken, (int)$user['id']);
    if (empty($res['sent'])) {
        Response::error((string)($res['error'] ?? 'Failed to dispatch email notification.'), 422);
    }
    if ($action === 'send_expiry_reminder') {
        $pdo->prepare("UPDATE crm_coupon_invitations SET last_reminder_sent_at = NOW() WHERE id = :id")
            ->execute([':id' => $invitationId]);
    } else {
        $pdo->prepare(
            "UPDATE crm_coupon_invitations
             SET status = CASE WHEN status IN ('Assigned','Link Generated') THEN 'Link Sent' ELSE status END,
                 link_sent_at = COALESCE(link_sent_at, NOW())
             WHERE id = :id"
        )->execute([':id' => $invitationId]);
    }
    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'admin',
        (int)$user['id'],
        $action === 'send_expiry_reminder' ? 'expiry_reminder_sent' : 'invitation_email_sent',
        "Sent {$eventKey} email to {$inv['email']} for invitation #{$invitationId}.",
        null,
        null,
        $invitationId
    );
    Response::ok(['sent' => true], $action === 'send_expiry_reminder' ? 'Expiry reminder email sent.' : 'Application link email sent.');
}

if ($action === 'log_whatsapp') {
    Auth::requirePermission($pdo, 'coupons.assign');
    $rawToken = CouponHelper::decryptInvitationToken($inv['token_ciphertext'] ?? null);
    $waTpl = CouponHelper::renderLifecycleTemplate($pdo, 'link_shared', 'WhatsApp', $inv, $rawToken);
    if (!empty($inv['enquiry_id']) && SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
        $pdo->prepare(
            "INSERT INTO crm_communication_logs (
                enquiry_id, admin_id, template_id, channel, recipient, subject, message_preview, action_status
             ) VALUES (
                :eid, :aid, :tid, 'WhatsApp', :rec, :sub, :msg, 'Triggered'
             )"
        )->execute([
            ':eid' => (int)$inv['enquiry_id'],
            ':aid' => (int)$user['id'],
            ':tid' => $waTpl['template_id'],
            ':rec' => (string)$inv['mobile_number'],
            ':sub' => "Application Offer Link ({$inv['coupon_code_snapshot']})",
            ':msg' => substr($waTpl['body'], 0, 1500),
        ]);
    }
    $pdo->prepare(
        "UPDATE crm_coupon_invitations
         SET status = CASE WHEN status IN ('Assigned','Link Generated') THEN 'Link Sent' ELSE status END,
             link_sent_at = COALESCE(link_sent_at, NOW())
         WHERE id = :id"
    )->execute([':id' => $invitationId]);
    CouponHelper::logAudit(
        $pdo,
        (int)$inv['coupon_id'],
        null,
        null,
        null,
        'admin',
        (int)$user['id'],
        'invitation_whatsapp_logged',
        "Logged WhatsApp share for invitation #{$invitationId} ({$inv['coupon_code_snapshot']}).",
        null,
        null,
        $invitationId
    );
    Response::ok(['logged' => true], 'WhatsApp offer link share recorded.');
}

Response::error('Unsupported coupon invitation action.', 422);
