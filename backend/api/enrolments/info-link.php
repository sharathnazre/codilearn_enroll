<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\Mailer;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['student_info.manage', 'enrolments.edit', 'enrolments.create']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot generate or manage student portal invitations.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_student_registration_tokens', 'Student Information Portal', 'v2026_12_16_0011');

$body = Security::getJsonBody();
$enrolmentId = isset($body['enrolment_id']) && is_numeric($body['enrolment_id']) ? (int)$body['enrolment_id'] : 0;
$action = strtolower(Validator::cleanString($body['action'] ?? 'generate', 30));

if ($enrolmentId <= 0) {
    Response::error('Valid enrolment_id is required.', 422);
}
if (!in_array($action, ['generate', 'regenerate', 'revoke', 'send_email', 'log_whatsapp'], true)) {
    Response::error('Unsupported student info link action.', 422);
}

try {
$enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
$enStmt->execute([':id' => $enrolmentId]);
$enrolment = $enStmt->fetch();
if (!$enrolment) {
    Response::error('Student enrolment not found.', 404);
}

if (
    !Auth::hasPermission($user, 'enrolments.view')
    && !Auth::hasPermission($user, 'student_info.manage')
    && !EnrolmentHelper::isAssignedToUser($user, $enrolment)
) {
    Response::error('You are not authorized to manage the Student Information Form for this student.', 403);
}

$portalConfig = StudentPortalHelper::getPortalConfig($pdo, !empty($enrolment['course_id']) ? (int)$enrolment['course_id'] : null);
if ($action !== 'revoke' && empty($portalConfig['portal_enabled'])) {
    Response::error('Student Information Collection Portal is currently disabled in Settings -> Student Portal.', 422);
}

$validityDays = isset($body['validity_days']) && is_numeric($body['validity_days'])
    ? Validator::clampInt($body['validity_days'], 1, 90, $portalConfig['link_validity_days'])
    : $portalConfig['link_validity_days'];

// Helper: issue fresh token and revoke any existing active token
$issueFreshToken = static function (?string $sentVia = null) use ($pdo, $enrolmentId, $user, $validityDays): array {
    $pdo->prepare(
        "UPDATE crm_student_registration_tokens
         SET status = 'Revoked', revoked_at = NOW(), revoked_by_admin_id = :aid
         WHERE enrolment_id = :enid AND status = 'Active'"
    )->execute([':aid' => (int)$user['id'], ':enid' => $enrolmentId]);

    $rawToken = bin2hex(random_bytes(32));
    $hash = StudentPortalHelper::hashToken($rawToken);
    $encrypted = StudentPortalHelper::encryptToken($rawToken);
    $expiresAt = date('Y-m-d H:i:s', time() + ($validityDays * 86400));

    $ins = $pdo->prepare(
        "INSERT INTO crm_student_registration_tokens (
            enrolment_id, token_hash, token_encrypted, status, expires_at,
            sent_via, sent_at, created_by_admin_id
         ) VALUES (
            :enid, :th, :te, 'Active', :exp,
            :sv, :sat, :aid
         )"
    );
    $ins->execute([
        ':enid' => $enrolmentId,
        ':th' => $hash,
        ':te' => $encrypted !== '' ? $encrypted : null,
        ':exp' => $expiresAt,
        ':sv' => $sentVia,
        ':sat' => $sentVia !== null ? date('Y-m-d H:i:s') : null,
        ':aid' => (int)$user['id'],
    ]);
    $tokenId = (int)$pdo->lastInsertId();

    $subStmt = $pdo->prepare("SELECT * FROM crm_student_information_submissions WHERE enrolment_id = :enid LIMIT 1");
    $subStmt->execute([':enid' => $enrolmentId]);
    $sub = $subStmt->fetch();
    if (!$sub) {
        StudentPortalHelper::ensureSubmissionRecord($pdo, $enrolmentId, $tokenId, 'Link Sent');
        StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Link Sent');
    } else {
        $nextSubStatus = in_array((string)$sub['status'], ['Not Sent', 'Rejected'], true) ? 'Link Sent' : (string)$sub['status'];
        $pdo->prepare(
            "UPDATE crm_student_information_submissions SET token_id = :tid, status = :st WHERE id = :id"
        )->execute([':tid' => $tokenId, ':st' => $nextSubStatus, ':id' => (int)$sub['id']]);
        StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, $nextSubStatus);
    }

    return [
        'token_id' => $tokenId,
        'raw_token' => $rawToken,
        'portal_url' => StudentPortalHelper::buildPortalUrl($rawToken),
        'expires_at' => $expiresAt,
    ];
};

// Locate existing usable active token if any
$findActiveToken = static function () use ($pdo, $enrolmentId): ?array {
    $stmt = $pdo->prepare(
        "SELECT * FROM crm_student_registration_tokens
         WHERE enrolment_id = :enid AND status = 'Active' AND expires_at > NOW()
         ORDER BY id DESC LIMIT 1"
    );
    $stmt->execute([':enid' => $enrolmentId]);
    $row = $stmt->fetch();
    if (!$row) {
        return null;
    }
    $plain = StudentPortalHelper::decryptToken($row['token_encrypted'] ?? null);
    if ($plain === null) {
        return null;
    }
    return [
        'token_id' => (int)$row['id'],
        'raw_token' => $plain,
        'portal_url' => StudentPortalHelper::buildPortalUrl($plain),
        'expires_at' => (string)$row['expires_at'],
    ];
};

if ($action === 'revoke') {
    $upd = $pdo->prepare(
        "UPDATE crm_student_registration_tokens
         SET status = 'Revoked', revoked_at = NOW(), revoked_by_admin_id = :aid
         WHERE enrolment_id = :enid AND status = 'Active'"
    );
    $upd->execute([':aid' => (int)$user['id'], ':enid' => $enrolmentId]);

    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        'link_revoked',
        'Revoked active Student Information Portal registration link'
    );
    Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'student_info_link_revoked', $enrolmentId);

    Response::ok(['revoked' => true], 'Registration link revoked.');
}

if ($action === 'generate') {
    $existing = $findActiveToken();
    if ($existing !== null && empty($body['force_new'])) {
        Response::ok($existing, 'Active student information portal link ready.');
    }
    $issued = $issueFreshToken('Link Generated');
    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        'link_generated',
        "Generated private Student Information Portal link (valid {$validityDays} days)"
    );
    Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'student_info_link_generated', $enrolmentId);
    Response::ok($issued, 'Secure student information portal link generated.');
}

if ($action === 'regenerate') {
    $issued = $issueFreshToken('Link Regenerated');
    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        'link_regenerated',
        "Regenerated Student Information Portal link and invalidated previous token (valid {$validityDays} days)"
    );
    Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'student_info_link_regenerated', $enrolmentId);
    Response::ok($issued, 'Previous link invalidated and new portal link generated.');
}

// Shared template rendering for send_email / log_whatsapp
$tokenInfo = $findActiveToken();
if ($tokenInfo === null) {
    $tokenInfo = $issueFreshToken($action === 'send_email' ? 'Email' : 'WhatsApp');
}

$branding = Settings::getBranding($pdo);
$general = Settings::getGroup($pdo, 'general', false);
$instituteName = (string)($general['institute_name'] ?? $branding['crm_name'] ?: 'Admissions');
$expiryFormatted = date('d M Y, h:i A', strtotime($tokenInfo['expires_at']) ?: time());
$vars = [
    '{Student Name}' => (string)$enrolment['full_name'],
    '{Admission Number}' => (string)$enrolment['admission_number'],
    '{Course Name}' => (string)$enrolment['course_name'],
    '{Institute Name}' => $instituteName,
    '{Portal Link}' => $tokenInfo['portal_url'],
    '{Expiry Date}' => $expiryFormatted,
];

if ($action === 'send_email') {
    $recipientEmail = Validator::cleanString($body['recipient'] ?? ($enrolment['email'] ?? ''), 160);
    if ($recipientEmail === '' || !Validator::isValidEmail($recipientEmail)) {
        Response::error('A valid student email address is required to send the invitation.', 422);
    }
    $subject = trim((string)($body['subject'] ?? '')) ?: StudentPortalHelper::renderTemplate($portalConfig['email_invite_subject'], $vars);
    $message = trim((string)($body['message'] ?? '')) ?: StudentPortalHelper::renderTemplate($portalConfig['email_invite_template'], $vars);
    $enquiryId = !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null;

    $smtpRes = Mailer::sendCustomEmail(
        $pdo,
        $recipientEmail,
        (string)$enrolment['full_name'],
        $subject,
        $message,
        $enquiryId,
        'student_info_portal_invite'
    );

    $pdo->prepare("UPDATE crm_student_registration_tokens SET sent_via = 'Email', sent_at = NOW() WHERE id = :tid")
        ->execute([':tid' => $tokenInfo['token_id']]);

    if ($enquiryId !== null && SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
        $pdo->prepare(
            "INSERT INTO crm_communication_logs (
                enquiry_id, admin_id, channel, recipient, subject, message_preview, action_status, external_reference, error_message
             ) VALUES (:eid, :aid, 'Email', :rec, :subj, :msg, :st, :ref, :err)"
        )->execute([
            ':eid' => $enquiryId,
            ':aid' => (int)$user['id'],
            ':rec' => $recipientEmail,
            ':subj' => substr($subject, 0, 255),
            ':msg' => mb_substr($message, 0, 4000),
            ':st' => !empty($smtpRes['sent']) ? 'Sent' : 'Failed',
            ':ref' => isset($smtpRes['log_id']) ? ('email_log:' . $smtpRes['log_id']) : null,
            ':err' => !empty($smtpRes['sent']) ? null : (string)($smtpRes['error'] ?? 'SMTP failed'),
        ]);
    }

    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        (int)$user['id'],
        !empty($smtpRes['sent']) ? 'invite_email_sent' : 'invite_email_failed',
        !empty($smtpRes['sent'])
            ? "Sent Student Information Portal email invitation to {$recipientEmail}"
            : "Attempted email invitation to {$recipientEmail}: " . (string)($smtpRes['error'] ?? 'SMTP error')
    );

    if (empty($smtpRes['sent'])) {
        Response::ok([
            ...$tokenInfo,
            'sent' => false,
            'error' => (string)($smtpRes['error'] ?? 'SMTP is not configured.'),
        ], 'Link is ready, but SMTP email delivery failed: ' . (string)($smtpRes['error'] ?? 'SMTP error'));
    }

    Response::ok([
        ...$tokenInfo,
        'sent' => true,
    ], 'Student Information Form invitation sent via Email.');
}

// WhatsApp invitation log + URL
$waPhone = Validator::normalizeIndianMobile((string)($body['recipient'] ?? $enrolment['alternate_phone'] ?? $enrolment['mobile_number']));
$waDigits = preg_replace('/\D+/', '', (string)($body['recipient'] ?? $enrolment['alternate_phone'] ?? $enrolment['mobile_number'])) ?? '';
if (strlen($waDigits) === 10) {
    $waDigits = '91' . $waDigits;
} elseif (strlen($waPhone) === 10) {
    $waDigits = '91' . $waPhone;
}
$waMessage = trim((string)($body['message'] ?? '')) ?: StudentPortalHelper::renderTemplate($portalConfig['whatsapp_invite_template'], $vars);
$waUrl = $waDigits !== '' ? ('https://wa.me/' . $waDigits . '?text=' . rawurlencode($waMessage)) : '';

$pdo->prepare("UPDATE crm_student_registration_tokens SET sent_via = 'WhatsApp', sent_at = NOW() WHERE id = :tid")
    ->execute([':tid' => $tokenInfo['token_id']]);

if (!empty($enrolment['enquiry_id']) && SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
    $pdo->prepare(
        "INSERT INTO crm_communication_logs (
            enquiry_id, admin_id, channel, recipient, message_preview, action_status
         ) VALUES (:eid, :aid, 'WhatsApp', :rec, :msg, 'Triggered')"
    )->execute([
        ':eid' => (int)$enrolment['enquiry_id'],
        ':aid' => (int)$user['id'],
        ':rec' => $waDigits !== '' ? $waDigits : (string)$enrolment['mobile_number'],
        ':msg' => mb_substr($waMessage, 0, 4000),
    ]);
}

StudentPortalHelper::logAudit(
    $pdo,
    $enrolmentId,
    'admin',
    (int)$user['id'],
    'invite_whatsapp_prepared',
    'Prepared WhatsApp Student Information Portal invitation'
);

Response::ok([
    ...$tokenInfo,
    'whatsapp_message' => $waMessage,
    'whatsapp_url' => $waUrl,
], 'WhatsApp Student Information invitation prepared.');
} catch (\PDOException $e) {
    Response::logException($e, 'ENROLMENTS_INFO_LINK_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error('Database schema or connection needs attention. Please verify migrations in Database Diagnostics.', 503);
    }
    Response::error('Unable to manage the student registration link right now. Please retry.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'ENROLMENTS_INFO_LINK');
    Response::error('An internal server error occurred while processing the registration link request.', 500);
}
