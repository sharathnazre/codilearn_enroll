<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['enquiries.view', 'enquiries.view_assigned']);

$id = isset($_GET['id']) && is_numeric($_GET['id']) ? (int)$_GET['id'] : 0;
if ($id <= 0) {
    Response::error('Valid enquiry ID is required.', 422);
}

$stmt = $pdo->prepare(
    "SELECT e.*, a.full_name AS counsellor_name, a.email AS counsellor_email
     FROM crm_enquiries e
     LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
     WHERE e.id = :id AND e.deleted_at IS NULL
     LIMIT 1"
);
$stmt->execute([':id' => $id]);
$enquiry = $stmt->fetch();

if (!$enquiry) {
    Response::error('Enquiry not found.', 404);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
if (!$canViewAll && (int)$enquiry['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You are not authorized to view this enquiry.', 403);
}

unset($enquiry['autosave_token_hash']);

$interestsStmt = $pdo->prepare("SELECT id, course_id, category_id, interest_label FROM crm_enquiry_interests WHERE enquiry_id = :id ORDER BY id ASC");
$interestsStmt->execute([':id' => $id]);
$enquiry['interests'] = $interestsStmt->fetchAll();

$notesStmt = $pdo->prepare(
    "SELECT n.*, a.full_name AS admin_name
     FROM crm_enquiry_notes n
     LEFT JOIN crm_admins a ON a.id = n.admin_id
     WHERE n.enquiry_id = :id
     ORDER BY n.created_at DESC"
);
$notesStmt->execute([':id' => $id]);
$enquiry['notes'] = $notesStmt->fetchAll();

$fuStmt = $pdo->prepare(
    "SELECT f.*, a.full_name AS counsellor_name
     FROM crm_followups f
     LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
     WHERE f.enquiry_id = :id
     ORDER BY f.scheduled_date DESC, f.scheduled_time DESC"
);
$fuStmt->execute([':id' => $id]);
$enquiry['followups'] = $fuStmt->fetchAll();

$actStmt = $pdo->prepare(
    "SELECT al.*, a.full_name AS admin_name
     FROM crm_activity_logs al
     LEFT JOIN crm_admins a ON a.id = al.admin_id
     WHERE al.enquiry_id = :id
     ORDER BY al.created_at DESC
     LIMIT 100"
);
$actStmt->execute([':id' => $id]);
$enquiry['activity_logs'] = $actStmt->fetchAll();

$admStmt = $pdo->prepare(
    "SELECT adm.*, a.full_name AS converted_by_name
     FROM crm_admissions adm
     LEFT JOIN crm_admins a ON a.id = adm.converted_by_admin_id
     WHERE adm.enquiry_id = :id LIMIT 1"
);
$admStmt->execute([':id' => $id]);
$enquiry['admission'] = $admStmt->fetch() ?: null;

$enquiry['enrolment'] = null;
if (SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
    $enStmt = $pdo->prepare(
        "SELECT id, admission_number, course_id, course_name, enrolment_status, payment_status, final_fee, admission_date
         FROM crm_enrolments
         WHERE enquiry_id = :id
         LIMIT 1"
    );
    $enStmt->execute([':id' => $id]);
    $enquiry['enrolment'] = $enStmt->fetch() ?: null;
}

// Duplicate detection by matching mobile or non-empty email
$dupWhere = ['id <> :id', 'deleted_at IS NULL'];
$dupParams = [':id' => $id];
if (!empty($enquiry['email'])) {
    $dupWhere[] = '(mobile_number = :mob OR LOWER(email) = LOWER(:em))';
    $dupParams[':mob'] = (string)$enquiry['mobile_number'];
    $dupParams[':em'] = (string)$enquiry['email'];
} else {
    $dupWhere[] = 'mobile_number = :mob';
    $dupParams[':mob'] = (string)$enquiry['mobile_number'];
}
$dupStmt = $pdo->prepare(
    "SELECT id, enquiry_code, full_name, mobile_number, email, status_name, created_at
     FROM crm_enquiries
     WHERE " . implode(' AND ', $dupWhere) . "
     ORDER BY created_at DESC LIMIT 10"
);
$dupStmt->execute($dupParams);
$enquiry['duplicates'] = $dupStmt->fetchAll();

// Related Meetings, Live Sessions, Tasks, Communications, Lost Reasons (migration-safe)
$enquiry['meetings'] = [];
if (SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $mStmt = $pdo->prepare(
        "SELECT m.*, a.full_name AS counsellor_name
         FROM crm_meetings m
         LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
         WHERE m.enquiry_id = :id
         ORDER BY m.meeting_date DESC, m.meeting_time DESC LIMIT 50"
    );
    $mStmt->execute([':id' => $id]);
    $enquiry['meetings'] = $mStmt->fetchAll();
}

$enquiry['sessions'] = [];
if (SchemaCompat::hasTable($pdo, 'crm_sessions')) {
    $sStmt = $pdo->prepare(
        "SELECT s.*, a.full_name AS counsellor_name
         FROM crm_sessions s
         LEFT JOIN crm_admins a ON a.id = s.counsellor_admin_id
         WHERE s.enquiry_id = :id
         ORDER BY s.started_at DESC LIMIT 50"
    );
    $sStmt->execute([':id' => $id]);
    $enquiry['sessions'] = $sStmt->fetchAll();
}

$enquiry['tasks'] = [];
if (SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $tStmt = $pdo->prepare(
        "SELECT t.*, a.full_name AS counsellor_name
         FROM crm_tasks t
         LEFT JOIN crm_admins a ON a.id = t.counsellor_admin_id
         WHERE t.enquiry_id = :id
         ORDER BY t.due_date ASC, t.due_time ASC LIMIT 50"
    );
    $tStmt->execute([':id' => $id]);
    $enquiry['tasks'] = $tStmt->fetchAll();
}

$enquiry['communications'] = [];
if (SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
    $cStmt = $pdo->prepare(
        "SELECT cl.*, a.full_name AS admin_name, tpl.name AS template_name
         FROM crm_communication_logs cl
         LEFT JOIN crm_admins a ON a.id = cl.admin_id
         LEFT JOIN crm_message_templates tpl ON tpl.id = cl.template_id
         WHERE cl.enquiry_id = :id
         ORDER BY cl.created_at DESC LIMIT 50"
    );
    $cStmt->execute([':id' => $id]);
    $enquiry['communications'] = $cStmt->fetchAll();
}

$enquiry['lost_reasons'] = SchemaCompat::hasTable($pdo, 'crm_lost_reasons')
    ? $pdo->query("SELECT * FROM crm_lost_reasons WHERE is_active = 1 ORDER BY sort_order ASC, id ASC")->fetchAll()
    : [];

if (!isset($enquiry['lead_score']) || (int)$enquiry['lead_score'] === 0) {
    $enquiry['lead_score'] = SchemaCompat::computeLeadScore($pdo, $id);
}

$enquiry['referral_attribution'] = null;
if (SchemaCompat::hasTable($pdo, 'crm_referral_attributions') && SchemaCompat::hasTable($pdo, 'crm_referral_profiles')) {
    $raStmt = $pdo->prepare(
        "SELECT ra.*, rp.owner_name, rp.owner_type, rp.status AS profile_status
         FROM crm_referral_attributions ra
         INNER JOIN crm_referral_profiles rp ON rp.id = ra.referral_profile_id
         WHERE ra.enquiry_id = :id
         LIMIT 1"
    );
    $raStmt->execute([':id' => $id]);
    $enquiry['referral_attribution'] = $raStmt->fetch() ?: null;
}

$enquiry['coupon_invitations'] = [];
if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
    CouponHelper::ensureManualWorkflowSchema($pdo);
    $hasRefTbls = SchemaCompat::hasTable($pdo, 'crm_coupons') && SchemaCompat::hasTable($pdo, 'crm_referral_profiles');
    $ciStmt = $pdo->prepare(
        $hasRefTbls
            ? "SELECT ci.*, crs.name AS course_name, adm.full_name AS created_by_name,
                      c.referral_profile_id AS coupon_referral_profile_id,
                      COALESCE(rp.id, rp_enq.id) AS referral_profile_id,
                      COALESCE(rp.referral_code, ra_enq.referral_code) AS referral_code,
                      COALESCE(rp.owner_name, rp_enq.owner_name) AS referral_owner_name,
                      COALESCE(rp.owner_type, rp_enq.owner_type) AS referral_owner_type
               FROM crm_coupon_invitations ci
               LEFT JOIN crm_courses crs ON crs.id = ci.course_id
               LEFT JOIN crm_admins adm ON adm.id = ci.created_by_admin_id
               LEFT JOIN crm_coupons c ON c.id = ci.coupon_id
               LEFT JOIN crm_referral_profiles rp ON rp.id = c.referral_profile_id
               LEFT JOIN crm_referral_attributions ra_enq ON ra_enq.enquiry_id = ci.enquiry_id
               LEFT JOIN crm_referral_profiles rp_enq ON rp_enq.id = ra_enq.referral_profile_id
               WHERE ci.enquiry_id = :id
               ORDER BY ci.created_at DESC, ci.id DESC
               LIMIT 25"
            : "SELECT ci.*, crs.name AS course_name, adm.full_name AS created_by_name
               FROM crm_coupon_invitations ci
               LEFT JOIN crm_courses crs ON crs.id = ci.course_id
               LEFT JOIN crm_admins adm ON adm.id = ci.created_by_admin_id
               WHERE ci.enquiry_id = :id
               ORDER BY ci.created_at DESC, ci.id DESC
               LIMIT 25"
    );
    $ciStmt->execute([':id' => $id]);
    foreach ($ciStmt->fetchAll() as $ir) {
        $rawTok = CouponHelper::decryptInvitationToken($ir['token_ciphertext'] ?? null);
        $ir['application_url'] = $rawTok !== null ? CouponHelper::buildApplicationUrl($rawTok) : '';
        $ir['otp_verified'] = !empty($ir['otp_verified_at']);
        $ir['require_otp'] = !empty($ir['require_otp']);
        $ir = CouponHelper::reconcileOfferSnapshot($pdo, $ir, true);
        $waTpl = CouponHelper::renderLifecycleTemplate($pdo, 'link_shared', 'WhatsApp', $ir, $rawTok);
        $ir['whatsapp_message'] = $waTpl['body'];
        unset($ir['token_hash'], $ir['token_ciphertext'], $ir['otp_hash']);
        $enquiry['coupon_invitations'][] = $ir;
    }
}

$isReadOnly = Auth::isReadOnlyRole($user);
$enquiry['permissions_context'] = [
    'can_view_offers' => Auth::hasAnyPermission($user, ['coupons.view', 'coupons.assign', 'coupons.manage', 'coupons.revoke']),
    'can_assign_offers' => Auth::hasPermission($user, 'coupons.assign') && !$isReadOnly,
    'can_revoke_offers' => Auth::hasAnyPermission($user, ['coupons.revoke', 'coupons.manage', 'coupons.assign']) && !$isReadOnly,
    'can_reverse_redeemed' => Auth::hasAnyPermission($user, ['coupons.revoke', 'coupons.manage', 'fees.discounts']) && !$isReadOnly,
    'can_reverse_with_payments' => (Auth::hasAnyPermission($user, ['fees.discounts', 'fees.configure']) || ($user['role_slug'] ?? '') === 'super_admin') && !$isReadOnly,
];

Response::ok($enquiry);
