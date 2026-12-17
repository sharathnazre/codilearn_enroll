<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $user = Auth::requireAnyPermission($pdo, ['referrals.view', 'referrals.manage', 'referrals.reports', 'coupons.view']);
    if (!SchemaCompat::hasTable($pdo, 'crm_referral_profiles')) {
        Response::ok([
            'migration_required' => true,
            'profiles' => [],
            'attributions' => [],
            'summary' => ['total_profiles' => 0, 'active_profiles' => 0, 'total_enquiries' => 0, 'confirmed_enrolments' => 0],
            'staff_users' => [],
        ]);
    }

    $canSeeAll = ($user['role_slug'] ?? '') === 'super_admin' || Auth::hasAnyPermission($user, ['referrals.manage', 'referrals.reports']);
    $search = Validator::cleanString($_GET['search'] ?? '', 120);
    $status = Validator::cleanString($_GET['status'] ?? '', 30);
    $ownerType = Validator::cleanString($_GET['owner_type'] ?? '', 30);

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
        $where[] = '(rp.referral_code LIKE :s1 OR rp.owner_name LIKE :s2 OR COALESCE(rp.email, "") LIKE :s3)';
        $like = '%' . $search . '%';
        $params[':s1'] = $like;
        $params[':s2'] = $like;
        $params[':s3'] = $like;
    }

    $pStmt = $pdo->prepare(
        "SELECT rp.*,
                rp.email AS owner_email,
                rp.phone AS owner_phone,
                adm.full_name AS owner_admin_name,
                (SELECT COUNT(*) FROM crm_referral_attributions ra WHERE ra.referral_profile_id = rp.id) AS total_enquiries_count,
                (SELECT COUNT(*) FROM crm_referral_attributions ra2 WHERE ra2.referral_profile_id = rp.id AND ra2.enrolment_id IS NOT NULL) AS converted_enrolments_count,
                (SELECT COUNT(*) FROM crm_referral_attributions ra3 WHERE ra3.referral_profile_id = rp.id AND ra3.status = 'Confirmed') AS confirmed_count
         FROM crm_referral_profiles rp
         LEFT JOIN crm_admins adm ON adm.id = rp.owner_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY rp.created_at DESC, rp.id DESC
         LIMIT 200"
    );
    $pStmt->execute($params);
    $profiles = [];
    foreach ($pStmt->fetchAll() as $row) {
        $row['referral_url'] = Security::appUrl('admission-offer/' . $row['referral_code']);
        $row['eligible_course_ids'] = CouponHelper::decodeIdList($row['eligible_course_ids_json'] ?? null);
        $row['total_enquiries_count'] = (int)($row['total_enquiries_count'] ?? 0);
        $row['converted_enrolments_count'] = (int)($row['converted_enrolments_count'] ?? 0);
        $row['confirmed_count'] = (int)($row['confirmed_count'] ?? 0);
        $profiles[] = $row;
    }

    $aWhere = ['1=1'];
    $aParams = [];
    if (!$canSeeAll) {
        $aWhere[] = 'rp.owner_admin_id = :a_uid';
        $aParams[':a_uid'] = (int)$user['id'];
    }
    $attrStmt = $pdo->prepare(
        "SELECT ra.*,
                rp.owner_name, rp.owner_type,
                eq.enquiry_code, eq.full_name AS enquiry_name, eq.mobile_number AS enquiry_mobile, eq.status_name AS enquiry_status,
                en.admission_number, en.full_name AS student_name, en.course_name, en.enrolment_status
         FROM crm_referral_attributions ra
         INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
         LEFT JOIN crm_enquiries eq ON eq.id = ra.enquiry_id
         LEFT JOIN crm_enrolments en ON en.id = ra.enrolment_id
         WHERE " . implode(' AND ', $aWhere) . "
         ORDER BY ra.attributed_at DESC, ra.id DESC
         LIMIT 150"
    );
    $attrStmt->execute($aParams);
    $attributions = $attrStmt->fetchAll();

    $activeProfiles = 0;
    $totalEnq = 0;
    $totalConf = 0;
    foreach ($profiles as $p) {
        if ($p['status'] === 'Active') {
            $activeProfiles++;
        }
        $totalEnq += $p['total_enquiries_count'];
        $totalConf += $p['confirmed_count'];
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
            'total_enquiries' => $totalEnq,
            'confirmed_enrolments' => $totalConf,
        ],
        'staff_users' => $staffUsers,
        'can_manage' => Auth::hasPermission($user, 'referrals.manage') && !Auth::isReadOnlyRole($user),
    ]);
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
    Response::error('Owner name and referral code are required.', 422);
}
if (!in_array($ownerType, CouponHelper::REFERRAL_OWNER_TYPES, true)) {
    Response::error('Invalid owner type (must be Trainer, Counsellor, or Partner).', 422);
}
if (!in_array($status, CouponHelper::REFERRAL_STATUSES, true)) {
    Response::error('Invalid referral status.', 422);
}
if ($ownerEmail !== '' && !Validator::isValidEmail($ownerEmail)) {
    Response::error('Invalid owner email format.', 422);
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
    $newId = (int)$pdo->lastInsertId();
    CouponHelper::logAudit($pdo, null, null, $newId, null, 'admin', (int)$user['id'], 'referral_created', "Created referral profile {$refCode} for {$ownerName} ({$ownerType}).");
    Response::ok([
        'id' => $newId,
        'referral_code' => $refCode,
        'referral_url' => Security::appUrl('admission-offer/' . $refCode),
    ], 'Referral profile created successfully.', 201);
}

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
    ':id' => $id,
]);
CouponHelper::logAudit($pdo, null, null, $id, null, 'admin', (int)$user['id'], 'referral_updated', "Updated referral profile {$refCode}.");
Response::ok([
    'id' => $id,
    'referral_code' => $refCode,
    'referral_url' => Security::appUrl('admission-offer/' . $refCode),
], 'Referral profile updated successfully.');
