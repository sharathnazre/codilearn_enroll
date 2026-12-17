<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\StudentPortalHelper;

Security::requireMethod('GET');
$pdo = crm_db();
StudentPortalHelper::enforcePublicRateLimit($pdo, 'session', 100, 10);

try {
CouponHelper::ensureManualWorkflowSchema($pdo);
$branding = Settings::getBranding($pdo);
$allSettings = Settings::getAll($pdo, false);
$general = $allSettings['general'] ?? [];
$theme = Settings::getTheme($pdo);

$safeBranding = [
    ...$branding,
    'institute_name' => (string)($general['institute_name'] ?? $branding['crm_name']),
    'contact_email' => (string)($general['contact_email'] ?? ''),
    'contact_phone' => (string)($general['contact_phone'] ?? ''),
    'whatsapp_number' => (string)($general['whatsapp_number'] ?? ''),
];

if (!SchemaCompat::hasTable($pdo, 'crm_student_registration_tokens')) {
    Response::ok([
        'valid' => false,
        'reason' => 'unavailable',
        'message' => 'Student Information Portal is not initialized yet. Please contact the institute administrator.',
        'branding' => $safeBranding,
        'theme' => $theme,
    ]);
}

$rawToken = (string)($_GET['token'] ?? '');
$resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);

if (empty($resolved['valid'])) {
    Response::ok([
        'valid' => false,
        'reason' => (string)($resolved['reason'] ?? 'not_found'),
        'message' => (string)($resolved['message'] ?? 'Invalid or expired registration link.'),
        'branding' => $safeBranding,
        'theme' => $theme,
    ]);
}

$tokenRow = $resolved['token'];
$enrolmentId = (int)$tokenRow['enrolment_id'];
$tokenId = (int)$tokenRow['id'];
$submission = $resolved['submission'];
$portalConfig = $resolved['course_config'];

$isFirstOpen = empty($tokenRow['first_opened_at']);
$pdo->prepare(
    "UPDATE crm_student_registration_tokens
     SET opened_count = opened_count + 1,
         first_opened_at = COALESCE(first_opened_at, NOW()),
         last_opened_at = NOW(),
         last_opened_ip = :ip
     WHERE id = :id"
)->execute([':ip' => Security::clientIp(), ':id' => $tokenId]);

if ($submission === null) {
    $submission = StudentPortalHelper::ensureSubmissionRecord($pdo, $enrolmentId, $tokenId, 'Opened');
    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Opened');
} elseif (in_array((string)$submission['status'], ['Not Sent', 'Link Sent'], true)) {
    $pdo->prepare(
        "UPDATE crm_student_information_submissions
         SET status = 'Opened', token_id = :tid
         WHERE id = :id"
    )->execute([':tid' => $tokenId, ':id' => (int)$submission['id']]);
    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Opened');
    $submission['status'] = 'Opened';
}

if ($isFirstOpen) {
    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'student',
        null,
        'link_opened',
        'Student opened the Student Information Portal link for the first time'
    );
}

$status = (string)($submission['status'] ?? 'Opened');
$isLocked = in_array($status, StudentPortalHelper::LOCKED_FOR_STUDENT_STATUSES, true);
$isCorrectionMode = ($status === 'Correction Required');

$correctionFields = json_decode((string)($submission['correction_fields_json'] ?? '[]'), true);
$correctionDocs = json_decode((string)($submission['correction_docs_json'] ?? '[]'), true);
if (!is_array($correctionFields)) {
    $correctionFields = [];
}
if (!is_array($correctionDocs)) {
    $correctionDocs = [];
}

$studentData = StudentPortalHelper::buildPrepopulatedStudentData($pdo, $enrolmentId, $tokenRow);
$assignedOffer = CouponHelper::getStudentPortalOffer($pdo, $enrolmentId, true);
$feeSummary = CouponHelper::getSafePortalFeeSummary($pdo, $enrolmentId, $assignedOffer);

// Return strictly student-scoped metadata (never expose internal remarks, fee payment ledgers, or staff data)
Response::ok([
    'valid' => true,
    'reason' => 'ok',
    'csrf_token' => Security::getCsrfToken(),
    'branding' => $safeBranding,
    'theme' => $theme,
    'portal_config' => [
        'portal_enabled' => $portalConfig['portal_enabled'],
        'allow_doc_replace_before_submit' => $portalConfig['allow_doc_replace_before_submit'],
        'show_gender_field' => $portalConfig['show_gender_field'],
        'mandatory_fields' => $portalConfig['mandatory_fields'],
        'mandatory_docs' => $portalConfig['effective_mandatory_docs'],
        'all_doc_categories' => StudentPortalHelper::DOC_CATEGORIES,
        'instructions_text' => $portalConfig['instructions_text'],
        'privacy_notice_text' => $portalConfig['privacy_notice_text'],
    ],
    'enrolment_summary' => [
        'admission_number' => (string)$tokenRow['admission_number'],
        'course_name' => (string)$tokenRow['course_name'],
        'training_mode' => (string)$tokenRow['training_mode'],
        'batch_name' => (string)($tokenRow['batch_name'] ?? ''),
        'duration_label' => (string)($tokenRow['duration_label'] ?? ''),
        'admission_date' => (string)$tokenRow['admission_date'],
    ],
    'submission' => [
        'status' => $status,
        'current_step' => max(1, min(7, (int)($submission['current_step'] ?? 1))),
        'consent_accepted' => !empty($submission['consent_accepted']),
        'correction_fields' => $correctionFields,
        'correction_docs' => $correctionDocs,
        'correction_note' => $isCorrectionMode ? (string)($submission['correction_note'] ?? '') : '',
        'draft_saved_at' => $submission['draft_saved_at'] ?? null,
        'submitted_at' => $submission['submitted_at'] ?? null,
        'expires_at' => $tokenRow['expires_at'],
        'is_locked' => $isLocked,
        'is_correction_mode' => $isCorrectionMode,
    ],
    'assigned_offer' => $assignedOffer,
    'fee_summary' => $feeSummary,
    'data' => $studentData,
]);
} catch (\PDOException $e) {
    Response::logException($e, 'STUDENT_PORTAL_SESSION_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error('The Student Information Portal is temporarily unavailable while database setup completes. Please retry shortly or contact admissions.', 503);
    }
    Response::error('Unable to load your student registration session right now. Please retry.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'STUDENT_PORTAL_SESSION');
    Response::error('An internal server error occurred while loading the student registration portal.', 500);
}
