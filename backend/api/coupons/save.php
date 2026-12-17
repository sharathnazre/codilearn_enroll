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

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot create or modify coupons.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_coupons', 'Coupons & Offers', 'v2026_12_16_0012');
CouponHelper::ensureManualWorkflowSchema($pdo);

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'create', 30);

// 1. Live discount preview calculation (requires coupons.assign or coupons.view)
if ($action === 'preview_discount') {
    Auth::requireAnyPermission($pdo, ['coupons.assign', 'coupons.view', 'coupons.manage']);
    $couponId = isset($body['coupon_id']) && is_numeric($body['coupon_id']) ? (int)$body['coupon_id'] : 0;
    $courseId = isset($body['course_id']) && is_numeric($body['course_id']) ? (int)$body['course_id'] : null;
    $grossFee = isset($body['gross_fee']) && is_numeric($body['gross_fee']) ? max(0.0, (float)$body['gross_fee']) : 0.0;
    $manualDiscount = isset($body['manual_discount_amount']) && is_numeric($body['manual_discount_amount'])
        ? max(0.0, (float)$body['manual_discount_amount'])
        : 0.0;
    $enrolmentId = isset($body['enrolment_id']) && is_numeric($body['enrolment_id']) ? (int)$body['enrolment_id'] : 0;
    $enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
    $mobile = Validator::cleanString((string)($body['mobile_number'] ?? ''), 20);
    $email = Validator::cleanString((string)($body['email'] ?? ''), 160);

    if ($couponId <= 0) {
        Response::error('Valid coupon_id is required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $couponId]);
    $coupon = $stmt->fetch();
    if (!$coupon) {
        Response::error('Coupon not found.', 404);
    }

    $res = CouponHelper::validateCouponForEnrolment($pdo, $coupon, [
        'course_id' => $courseId,
        'gross_fee' => $grossFee,
        'manual_discount_amount' => $manualDiscount,
        'enrolment_id' => $enrolmentId,
        'enquiry_id' => $enquiryId,
        'mobile_number' => $mobile,
        'email' => $email,
    ]);

    Response::ok([
        'eligible' => !empty($res['ok']),
        'error' => $res['error'] ?? null,
        'discount_amount' => (float)($res['discount_amount'] ?? 0.0),
        'coupon' => [
            'id' => (int)$coupon['id'],
            'coupon_code' => (string)$coupon['coupon_code'],
            'coupon_name' => (string)$coupon['coupon_name'],
            'category' => (string)$coupon['category'],
            'discount_type' => (string)$coupon['discount_type'],
            'discount_value' => (float)$coupon['discount_value'],
            'max_discount_amount' => $coupon['max_discount_amount'] !== null ? (float)$coupon['max_discount_amount'] : null,
            'combinable_with_other_discounts' => (bool)$coupon['combinable_with_other_discounts'],
            'terms_conditions' => (string)($coupon['terms_conditions'] ?? ''),
            'valid_until' => $coupon['valid_until'],
        ],
    ]);
}

// 2. Generate unique coupon code
if ($action === 'generate_code') {
    Auth::requireAnyPermission($pdo, ['coupons.create', 'coupons.manage']);
    $prefix = Validator::cleanString((string)($body['prefix'] ?? 'OFFER'), 12);
    Response::ok(['coupon_code' => CouponHelper::generateUniqueCouponCode($pdo, $prefix)]);
}

// 3. Toggle / change master coupon status (never mutates existing student assignment snapshots)
if ($action === 'toggle_status') {
    Auth::requirePermission($pdo, 'coupons.manage');
    $id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    $newStatus = Validator::cleanString((string)($body['status'] ?? ''), 20);
    if ($id <= 0 || !in_array($newStatus, CouponHelper::MASTER_STATUSES, true)) {
        Response::error('Valid coupon ID and status (Draft, Active, Expired, Disabled) are required.', 422);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $id]);
    $existing = $stmt->fetch();
    if (!$existing) {
        Response::error('Coupon not found.', 404);
    }

    $pdo->prepare("UPDATE crm_coupons SET status = :st WHERE id = :id")
        ->execute([':st' => $newStatus, ':id' => $id]);

    CouponHelper::logAudit(
        $pdo,
        $id,
        null,
        !empty($existing['referral_profile_id']) ? (int)$existing['referral_profile_id'] : null,
        null,
        'admin',
        (int)$user['id'],
        'status_changed',
        "Changed master coupon {$existing['coupon_code']} status from {$existing['status']} to {$newStatus}.",
        ['status' => $existing['status']],
        ['status' => $newStatus]
    );
    Auth::auditLog($pdo, (int)$user['id'], 'coupons', 'status_changed', $id, ['status' => $existing['status']], ['status' => $newStatus]);

    Response::ok(['id' => $id, 'status' => $newStatus], "Coupon status updated to {$newStatus}.");
}

// 4. Duplicate an existing coupon cleanly
if ($action === 'duplicate') {
    Auth::requirePermission($pdo, 'coupons.create');
    $sourceId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($sourceId <= 0) {
        Response::error('Valid source coupon ID is required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $sourceId]);
    $src = $stmt->fetch();
    if (!$src) {
        Response::error('Source coupon not found.', 404);
    }
    $newCode = CouponHelper::generateUniqueCouponCode($pdo, substr((string)$src['coupon_code'], 0, 5));
    $hasPerStuDup = SchemaCompat::hasColumn($pdo, 'crm_coupons', 'max_usage_per_student');
    $ins = $pdo->prepare(
        "INSERT INTO crm_coupons (
            coupon_code, coupon_name, category, discount_type, discount_value,
            max_discount_amount, min_eligible_fee, applicable_course_ids_json,
            referral_profile_id, target_enquiry_id, target_student_mobile, target_student_email,
            valid_from, valid_until, usage_limit, " . ($hasPerStuDup ? "max_usage_per_student, " : "") . "used_count,
            combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
         ) VALUES (
            :code, :name, :cat, :dtype, :dval,
            :mcap, :minf, :courses,
            :rpid, :teid, :tmob, :temail,
            :vf, :vu, :ulim, " . ($hasPerStuDup ? ":mps, " : "") . "0,
            :comb, 'Draft', :terms, :by_id
         )"
    );
    $dupExec = [
        ':code' => $newCode,
        ':name' => substr((string)$src['coupon_name'] . ' (Copy)', 0, 140),
        ':cat' => (string)$src['category'],
        ':dtype' => (string)$src['discount_type'],
        ':dval' => (float)$src['discount_value'],
        ':mcap' => $src['max_discount_amount'] !== null ? (float)$src['max_discount_amount'] : null,
        ':minf' => (float)$src['min_eligible_fee'],
        ':courses' => $src['applicable_course_ids_json'],
        ':rpid' => $src['referral_profile_id'] !== null ? (int)$src['referral_profile_id'] : null,
        ':teid' => $src['target_enquiry_id'] !== null ? (int)$src['target_enquiry_id'] : null,
        ':tmob' => $src['target_student_mobile'],
        ':temail' => $src['target_student_email'],
        ':vf' => $src['valid_from'],
        ':vu' => $src['valid_until'],
        ':ulim' => $src['usage_limit'] !== null ? (int)$src['usage_limit'] : null,
        ':comb' => (int)$src['combinable_with_other_discounts'],
        ':terms' => $src['terms_conditions'],
        ':by_id' => (int)$user['id'],
    ];
    if ($hasPerStuDup) {
        $dupExec[':mps'] = isset($src['max_usage_per_student']) && $src['max_usage_per_student'] !== null ? (int)$src['max_usage_per_student'] : null;
    }
    $ins->execute($dupExec);
    $newId = (int)$pdo->lastInsertId();
    CouponHelper::logAudit($pdo, $newId, null, null, null, 'admin', (int)$user['id'], 'duplicated', "Duplicated {$src['coupon_code']} into {$newCode} (Draft).");
    Response::ok(['id' => $newId, 'coupon_code' => $newCode], 'Coupon duplicated as Draft.', 201);
}

// 5. Create or Update master coupon
if (!in_array($action, ['create', 'update'], true)) {
    Response::error('Unsupported coupon action.', 422);
}

if ($action === 'create') {
    Auth::requirePermission($pdo, 'coupons.create');
} else {
    Auth::requirePermission($pdo, 'coupons.manage');
}

$id = $action === 'update' && isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$existing = null;
if ($action === 'update') {
    if ($id <= 0) {
        Response::error('Valid coupon ID is required for update.', 422);
    }
    $exStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
    $exStmt->execute([':id' => $id]);
    $existing = $exStmt->fetch() ?: null;
    if (!$existing) {
        Response::error('Coupon not found.', 404);
    }
}

$couponCodeRaw = (string)($body['coupon_code'] ?? ($existing['coupon_code'] ?? ''));
$couponCode = $couponCodeRaw !== ''
    ? CouponHelper::normalizeCode($couponCodeRaw)
    : CouponHelper::generateUniqueCouponCode($pdo, 'OFFER');

$couponName = Validator::cleanString((string)($body['coupon_name'] ?? ($existing['coupon_name'] ?? '')), 140);
$category = Validator::cleanString((string)($body['category'] ?? ($existing['category'] ?? 'Campaign')), 20);
$discountType = Validator::cleanString((string)($body['discount_type'] ?? ($existing['discount_type'] ?? 'Fixed Amount')), 20);
$discountValue = isset($body['discount_value']) && is_numeric($body['discount_value'])
    ? FeeHelper::roundMoney((float)$body['discount_value'])
    : (float)($existing['discount_value'] ?? 0.0);
$maxDiscountCap = array_key_exists('max_discount_amount', $body)
    ? (is_numeric($body['max_discount_amount']) && (float)$body['max_discount_amount'] > 0 ? FeeHelper::roundMoney((float)$body['max_discount_amount']) : null)
    : ($existing && $existing['max_discount_amount'] !== null ? (float)$existing['max_discount_amount'] : null);
$minEligibleFee = array_key_exists('min_eligible_fee', $body)
    ? (is_numeric($body['min_eligible_fee']) && (float)$body['min_eligible_fee'] >= 0 ? FeeHelper::roundMoney((float)$body['min_eligible_fee']) : 0.0)
    : (float)($existing['min_eligible_fee'] ?? 0.0);

$applicableCourseIdsJson = array_key_exists('applicable_course_ids', $body)
    ? CouponHelper::encodeIdList($body['applicable_course_ids'])
    : ($existing['applicable_course_ids_json'] ?? null);

$referralProfileId = array_key_exists('referral_profile_id', $body)
    ? (is_numeric($body['referral_profile_id']) && (int)$body['referral_profile_id'] > 0 ? (int)$body['referral_profile_id'] : null)
    : ($existing && $existing['referral_profile_id'] !== null ? (int)$existing['referral_profile_id'] : null);
$targetEnquiryId = array_key_exists('target_enquiry_id', $body)
    ? (is_numeric($body['target_enquiry_id']) && (int)$body['target_enquiry_id'] > 0 ? (int)$body['target_enquiry_id'] : null)
    : ($existing && $existing['target_enquiry_id'] !== null ? (int)$existing['target_enquiry_id'] : null);
$targetMobile = array_key_exists('target_student_mobile', $body)
    ? Validator::cleanString((string)$body['target_student_mobile'], 20)
    : (string)($existing['target_student_mobile'] ?? '');
$targetEmail = array_key_exists('target_student_email', $body)
    ? Validator::cleanString((string)$body['target_student_email'], 160)
    : (string)($existing['target_student_email'] ?? '');

$validFrom = array_key_exists('valid_from', $body)
    ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['valid_from']) ? (string)$body['valid_from'] : null)
    : ($existing['valid_from'] ?? null);
$validUntil = array_key_exists('valid_until', $body)
    ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['valid_until']) ? (string)$body['valid_until'] : null)
    : ($existing['valid_until'] ?? null);

$usageLimit = array_key_exists('usage_limit', $body)
    ? (is_numeric($body['usage_limit']) && (int)$body['usage_limit'] > 0 ? (int)$body['usage_limit'] : null)
    : ($existing && $existing['usage_limit'] !== null ? (int)$existing['usage_limit'] : null);
$maxUsagePerStudent = array_key_exists('max_usage_per_student', $body)
    ? (is_numeric($body['max_usage_per_student']) && (int)$body['max_usage_per_student'] > 0 ? (int)$body['max_usage_per_student'] : null)
    : ($existing && isset($existing['max_usage_per_student']) && $existing['max_usage_per_student'] !== null ? (int)$existing['max_usage_per_student'] : null);

// Individual coupons default to single-use (usage_limit = 1) unless explicitly set higher
if ($category === 'Individual' && $usageLimit === null) {
    $usageLimit = 1;
}

$combinable = array_key_exists('combinable_with_other_discounts', $body)
    ? (!empty($body['combinable_with_other_discounts']) ? 1 : 0)
    : (int)($existing['combinable_with_other_discounts'] ?? 0);

$status = Validator::cleanString((string)($body['status'] ?? ($existing['status'] ?? 'Active')), 20);
$terms = array_key_exists('terms_conditions', $body)
    ? Validator::cleanString((string)$body['terms_conditions'], 2000)
    : (string)($existing['terms_conditions'] ?? '');

if ($couponCode === '' || strlen($couponCode) < 3) {
    Response::error('Coupon code must be at least 3 alphanumeric characters.', 422);
}
if ($couponName === '') {
    Response::error('Coupon / offer title is required.', 422);
}
if (!in_array($category, CouponHelper::CATEGORIES, true)) {
    Response::error('Invalid coupon category.', 422);
}
if (!in_array($discountType, CouponHelper::DISCOUNT_TYPES, true)) {
    Response::error('Invalid discount type.', 422);
}
if ($discountValue <= 0) {
    Response::error('Discount value must be greater than zero.', 422);
}
if ($discountType === 'Percentage' && $discountValue > 100) {
    Response::error('Percentage discount cannot exceed 100%.', 422);
}
if (!in_array($status, CouponHelper::MASTER_STATUSES, true)) {
    Response::error('Invalid coupon status.', 422);
}
if ($validFrom !== null && $validUntil !== null && $validUntil < $validFrom) {
    Response::error('Valid Until date cannot be earlier than Valid From date.', 422);
}
if ($targetEmail !== '' && !Validator::isValidEmail($targetEmail)) {
    Response::error('Invalid target student email format.', 422);
}
if ($category === 'Referral' && $referralProfileId !== null) {
    $rpChk = $pdo->prepare("SELECT id FROM crm_referral_profiles WHERE id = :id LIMIT 1");
    $rpChk->execute([':id' => $referralProfileId]);
    if (!$rpChk->fetchColumn()) {
        Response::error('Linked referral profile not found.', 422);
    }
}

$dupSql = "SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :c" . ($action === 'update' ? " AND id <> :id" : "");
$dupStmt = $pdo->prepare($dupSql);
$dupParams = [':c' => $couponCode];
if ($action === 'update') {
    $dupParams[':id'] = $id;
}
$dupStmt->execute($dupParams);
if ((int)$dupStmt->fetchColumn() > 0) {
    Response::error("Coupon code {$couponCode} is already in use.", 409);
}

$hasPerStuCol = SchemaCompat::hasColumn($pdo, 'crm_coupons', 'max_usage_per_student');

if ($action === 'create') {
    $ins = $pdo->prepare(
        "INSERT INTO crm_coupons (
            coupon_code, coupon_name, category, discount_type, discount_value,
            max_discount_amount, min_eligible_fee, applicable_course_ids_json,
            referral_profile_id, target_enquiry_id, target_student_mobile, target_student_email,
            valid_from, valid_until, usage_limit, " . ($hasPerStuCol ? "max_usage_per_student, " : "") . "used_count,
            combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
         ) VALUES (
            :code, :name, :cat, :dtype, :dval,
            :mcap, :minf, :courses,
            :rpid, :teid, :tmob, :temail,
            :vf, :vu, :ulim, " . ($hasPerStuCol ? ":mps, " : "") . "0,
            :comb, :st, :terms, :by_id
         )"
    );
    $insExec = [
        ':code' => $couponCode,
        ':name' => $couponName,
        ':cat' => $category,
        ':dtype' => $discountType,
        ':dval' => $discountValue,
        ':mcap' => $maxDiscountCap,
        ':minf' => $minEligibleFee,
        ':courses' => $applicableCourseIdsJson,
        ':rpid' => $referralProfileId,
        ':teid' => $targetEnquiryId,
        ':tmob' => $targetMobile !== '' ? (Validator::normalizeIndianMobile($targetMobile) ?: $targetMobile) : null,
        ':temail' => $targetEmail !== '' ? strtolower($targetEmail) : null,
        ':vf' => $validFrom,
        ':vu' => $validUntil,
        ':ulim' => $usageLimit,
        ':comb' => $combinable,
        ':st' => $status,
        ':terms' => $terms !== '' ? $terms : null,
        ':by_id' => (int)$user['id'],
    ];
    if ($hasPerStuCol) {
        $insExec[':mps'] = $maxUsagePerStudent;
    }
    $ins->execute($insExec);
    $newId = (int)$pdo->lastInsertId();

    CouponHelper::logAudit($pdo, $newId, null, $referralProfileId, null, 'admin', (int)$user['id'], 'created', "Created {$category} coupon {$couponCode} ({$couponName}).");
    Auth::auditLog($pdo, (int)$user['id'], 'coupons', 'created', $newId, null, ['coupon_code' => $couponCode, 'category' => $category]);

    Response::ok(['id' => $newId, 'coupon_code' => $couponCode], 'Coupon created successfully.', 201);
}

// Update master coupon (NEVER alters existing crm_coupon_assignments snapshots)
$upd = $pdo->prepare(
    "UPDATE crm_coupons
     SET coupon_code = :code,
         coupon_name = :name,
         category = :cat,
         discount_type = :dtype,
         discount_value = :dval,
         max_discount_amount = :mcap,
         min_eligible_fee = :minf,
         applicable_course_ids_json = :courses,
         referral_profile_id = :rpid,
         target_enquiry_id = :teid,
         target_student_mobile = :tmob,
         target_student_email = :temail,
         valid_from = :vf,
         valid_until = :vu,
         usage_limit = :ulim,
         " . ($hasPerStuCol ? "max_usage_per_student = :mps," : "") . "
         combinable_with_other_discounts = :comb,
         status = :st,
         terms_conditions = :terms
     WHERE id = :id"
);
$updExec = [
    ':code' => $couponCode,
    ':name' => $couponName,
    ':cat' => $category,
    ':dtype' => $discountType,
    ':dval' => $discountValue,
    ':mcap' => $maxDiscountCap,
    ':minf' => $minEligibleFee,
    ':courses' => $applicableCourseIdsJson,
    ':rpid' => $referralProfileId,
    ':teid' => $targetEnquiryId,
    ':tmob' => $targetMobile !== '' ? (Validator::normalizeIndianMobile($targetMobile) ?: $targetMobile) : null,
    ':temail' => $targetEmail !== '' ? strtolower($targetEmail) : null,
    ':vf' => $validFrom,
    ':vu' => $validUntil,
    ':ulim' => $usageLimit,
    ':comb' => $combinable,
    ':st' => $status,
    ':terms' => $terms !== '' ? $terms : null,
    ':id' => $id,
];
if ($hasPerStuCol) {
    $updExec[':mps'] = $maxUsagePerStudent;
}
$upd->execute($updExec);

CouponHelper::logAudit(
    $pdo,
    $id,
    null,
    $referralProfileId,
    null,
    'admin',
    (int)$user['id'],
    'updated',
    "Updated master coupon {$couponCode} (existing student offer snapshots preserved).",
    ['coupon_code' => $existing['coupon_code'], 'discount_value' => $existing['discount_value'], 'status' => $existing['status']],
    ['coupon_code' => $couponCode, 'discount_value' => $discountValue, 'status' => $status]
);
Auth::auditLog($pdo, (int)$user['id'], 'coupons', 'updated', $id, $existing, ['coupon_code' => $couponCode, 'discount_value' => $discountValue, 'status' => $status]);

Response::ok(['id' => $id, 'coupon_code' => $couponCode], 'Coupon updated. Existing accepted/redeemed student snapshots remain unchanged.');
