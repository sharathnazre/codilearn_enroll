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

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
SchemaCompat::requireTable($pdo, 'crm_student_information_submissions', 'Student Information Portal', 'v2026_12_16_0011');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

try {
if ($method === 'GET') {
    $user = Auth::requireAnyPermission($pdo, ['student_info.view', 'enrolments.view', 'enrolments.view_assigned']);
    $enrolmentId = isset($_GET['enrolment_id']) && is_numeric($_GET['enrolment_id']) ? (int)$_GET['enrolment_id'] : 0;
    if ($enrolmentId <= 0) {
        Response::error('Valid enrolment_id is required.', 422);
    }

    $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
    $enStmt->execute([':id' => $enrolmentId]);
    $enrolment = $enStmt->fetch();
    if (!$enrolment) {
        Response::error('Student enrolment not found.', 404);
    }
    if (!Auth::hasPermission($user, 'student_info.view') && !EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'view')) {
        Response::error('You are not authorized to view student information for this record.', 403);
    }
    if (!EnrolmentHelper::canViewAll($user) && !EnrolmentHelper::isAssignedToUser($user, $enrolment) && !Auth::hasPermission($user, 'student_info.view')) {
        Response::error('You are not authorized to view student information for this record.', 403);
    }

    $canManage = !Auth::isReadOnlyRole($user) && Auth::hasAnyPermission($user, ['student_info.manage', 'enrolments.edit', 'enrolments.create']);
    Response::ok(StudentPortalHelper::getAdminStudentInfoBundle($pdo, $enrolmentId, $enrolment, $canManage));
}

Security::verifyCsrfToken();
$user = Auth::requireAnyPermission($pdo, ['student_info.verify', 'enrolments.edit']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot verify, reject, or request corrections.', 403);
}

$body = Security::getJsonBody();
$enrolmentId = isset($body['enrolment_id']) && is_numeric($body['enrolment_id']) ? (int)$body['enrolment_id'] : 0;
$action = strtolower(Validator::cleanString($body['action'] ?? '', 40));

if ($enrolmentId <= 0) {
    Response::error('Valid enrolment_id is required.', 422);
}

$enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
$enStmt->execute([':id' => $enrolmentId]);
$enrolment = $enStmt->fetch();
if (!$enrolment) {
    Response::error('Student enrolment not found.', 404);
}
if (!Auth::hasPermission($user, 'student_info.verify') && !EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'edit')) {
    Response::error('You are not authorized to review student information for this record.', 403);
}

$sub = StudentPortalHelper::ensureSubmissionRecord($pdo, $enrolmentId, null, (string)($enrolment['student_info_status'] ?? 'Not Sent'));
$adminId = (int)$user['id'];

if ($action === 'mark_under_review') {
    $pdo->prepare("UPDATE crm_student_information_submissions SET status = 'Under Review', reviewed_at = NOW() WHERE enrolment_id = :enid")
        ->execute([':enid' => $enrolmentId]);
    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Under Review');
    StudentPortalHelper::logAudit($pdo, $enrolmentId, 'admin', $adminId, 'marked_under_review', 'Moved Student Information submission to Under Review');
    Response::ok(['status' => 'Under Review'], 'Submission marked Under Review.');
}

if ($action === 'update_remarks') {
    $remarks = Validator::cleanString($body['admin_remarks'] ?? '', 4000);
    $pdo->prepare("UPDATE crm_student_information_submissions SET admin_remarks = :rem WHERE enrolment_id = :enid")
        ->execute([':rem' => $remarks !== '' ? $remarks : null, ':enid' => $enrolmentId]);
    StudentPortalHelper::logAudit($pdo, $enrolmentId, 'admin', $adminId, 'remarks_updated', 'Updated internal verification remarks');
    Response::ok(['admin_remarks' => $remarks], 'Internal verification remarks saved.');
}

if ($action === 'review_document') {
    $docId = isset($body['doc_id']) && is_numeric($body['doc_id']) ? (int)$body['doc_id'] : 0;
    $decision = Validator::cleanString($body['decision'] ?? '', 20);
    $reason = Validator::cleanString($body['rejection_reason'] ?? '', 255);
    if ($docId <= 0 || !in_array($decision, ['Approved', 'Rejected', 'Pending'], true)) {
        Response::error('Valid doc_id and decision (Approved, Rejected, Pending) are required.', 422);
    }
    if ($decision === 'Rejected' && $reason === '') {
        Response::error('Please specify a reason when rejecting a document.', 422);
    }

    $docStmt = $pdo->prepare("SELECT * FROM crm_student_documents WHERE id = :did AND enrolment_id = :enid LIMIT 1");
    $docStmt->execute([':did' => $docId, ':enid' => $enrolmentId]);
    $doc = $docStmt->fetch();
    if (!$doc) {
        Response::error('Document not found for this student.', 404);
    }

    $pdo->prepare(
        "UPDATE crm_student_documents
         SET verification_status = :vs,
             rejection_reason = :rr,
             verified_by_admin_id = :aid,
             verified_at = NOW()
         WHERE id = :did AND enrolment_id = :enid"
    )->execute([
        ':vs' => $decision,
        ':rr' => $decision === 'Rejected' ? $reason : null,
        ':aid' => $adminId,
        ':did' => $docId,
        ':enid' => $enrolmentId,
    ]);

    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        $adminId,
        'document_' . strtolower($decision),
        "Marked document {$doc['doc_category']} ({$doc['original_name']}) as {$decision}" . ($reason !== '' ? ": {$reason}" : '')
    );

    Response::ok(['doc_id' => $docId, 'verification_status' => $decision], "Document marked {$decision}.");
}

if ($action === 'verify_all') {
    if (!empty($body['approve_pending_docs'])) {
        $pdo->prepare(
            "UPDATE crm_student_documents
             SET verification_status = 'Approved', rejection_reason = NULL, verified_by_admin_id = :aid, verified_at = NOW()
             WHERE enrolment_id = :enid AND verification_status = 'Pending'"
        )->execute([':aid' => $adminId, ':enid' => $enrolmentId]);
    }
    if (isset($body['admin_remarks'])) {
        $rem = Validator::cleanString($body['admin_remarks'], 4000);
        $pdo->prepare("UPDATE crm_student_information_submissions SET admin_remarks = :rem WHERE enrolment_id = :enid")
            ->execute([':rem' => $rem !== '' ? $rem : null, ':enid' => $enrolmentId]);
    }

    $pdo->prepare(
        "UPDATE crm_student_registration_tokens SET status = 'Submitted' WHERE enrolment_id = :enid AND status = 'Active'"
    )->execute([':enid' => $enrolmentId]);

    $syncResult = StudentPortalHelper::applyVerifiedDataToEnrolment($pdo, $enrolmentId, $adminId);
    Response::ok([
        'status' => 'Verified',
        'synced_documents' => $syncResult['synced_documents'],
    ], "Student information verified and synchronized with admission profile ({$syncResult['synced_documents']} doc(s) synced).");
}

if ($action === 'request_corrections') {
    $note = Validator::cleanString($body['correction_note'] ?? '', 2000);
    if ($note === '') {
        Response::error('Please provide a clear message explaining what corrections the student needs to make.', 422);
    }
    $cFields = is_array($body['correction_fields'] ?? null)
        ? array_values(array_filter(array_map(static fn ($v) => Validator::cleanString($v, 64), $body['correction_fields'])))
        : [];
    $cDocs = is_array($body['correction_docs'] ?? null)
        ? array_values(array_intersect($body['correction_docs'], StudentPortalHelper::DOC_CATEGORIES))
        : [];

    if (empty($cFields) && empty($cDocs)) {
        $cFields = ['personal', 'contact', 'education', 'employment', 'emergency'];
    }

    // Ensure there is a live active link for the student to open and correct
    $portalConfig = StudentPortalHelper::getPortalConfig($pdo, !empty($enrolment['course_id']) ? (int)$enrolment['course_id'] : null);
    $tokStmt = $pdo->prepare(
        "SELECT * FROM crm_student_registration_tokens
         WHERE enrolment_id = :enid AND status IN ('Active','Submitted')
         ORDER BY id DESC LIMIT 1"
    );
    $tokStmt->execute([':enid' => $enrolmentId]);
    $latestTok = $tokStmt->fetch();
    $portalUrl = null;
    $expiresAt = date('Y-m-d H:i:s', time() + ($portalConfig['link_validity_days'] * 86400));

    if ($latestTok && strtotime((string)$latestTok['expires_at']) > time()) {
        $plain = StudentPortalHelper::decryptToken($latestTok['token_encrypted'] ?? null);
        if ($plain !== null) {
            $pdo->prepare("UPDATE crm_student_registration_tokens SET status = 'Active' WHERE id = :id")
                ->execute([':id' => (int)$latestTok['id']]);
            $portalUrl = StudentPortalHelper::buildPortalUrl($plain);
            $expiresAt = (string)$latestTok['expires_at'];
        }
    }
    if ($portalUrl === null) {
        $rawToken = bin2hex(random_bytes(32));
        $pdo->prepare(
            "INSERT INTO crm_student_registration_tokens (
                enrolment_id, token_hash, token_encrypted, status, expires_at, sent_via, sent_at, created_by_admin_id
             ) VALUES (:enid, :th, :te, 'Active', :exp, 'Correction Request', NOW(), :aid)"
        )->execute([
            ':enid' => $enrolmentId,
            ':th' => StudentPortalHelper::hashToken($rawToken),
            ':te' => StudentPortalHelper::encryptToken($rawToken),
            ':exp' => $expiresAt,
            ':aid' => $adminId,
        ]);
        $portalUrl = StudentPortalHelper::buildPortalUrl($rawToken);
    }

    $pdo->prepare(
        "UPDATE crm_student_information_submissions
         SET status = 'Correction Required',
             correction_fields_json = :cf,
             correction_docs_json = :cd,
             correction_note = :cn,
             reviewed_at = NOW()
         WHERE enrolment_id = :enid"
    )->execute([
        ':cf' => json_encode($cFields, JSON_UNESCAPED_UNICODE),
        ':cd' => json_encode($cDocs, JSON_UNESCAPED_UNICODE),
        ':cn' => $note,
        ':enid' => $enrolmentId,
    ]);
    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Correction Required');

    // Archive correction request & optionally email student
    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'admin',
        $adminId,
        'correction_requested',
        'Requested student corrections: ' . mb_substr($note, 0, 350),
        null,
        ['fields' => $cFields, 'docs' => $cDocs]
    );
    Auth::auditLog($pdo, $adminId, 'enrolments', 'student_info_correction_requested', $enrolmentId, null, [
        'fields' => $cFields,
        'docs' => $cDocs,
        'note' => $note,
    ]);

    $emailSent = false;
    if (!empty($body['send_email']) && !empty($enrolment['email']) && Validator::isValidEmail((string)$enrolment['email'])) {
        $branding = Settings::getBranding($pdo);
        $general = Settings::getGroup($pdo, 'general', false);
        $inst = (string)($general['institute_name'] ?? $branding['crm_name'] ?: 'Admissions');
        $mailBody = StudentPortalHelper::renderTemplate($portalConfig['correction_request_template'], [
            '{Student Name}' => (string)$enrolment['full_name'],
            '{Admission Number}' => (string)$enrolment['admission_number'],
            '{Course Name}' => (string)$enrolment['course_name'],
            '{Institute Name}' => $inst,
            '{Correction Note}' => $note,
            '{Portal Link}' => $portalUrl,
            '{Expiry Date}' => date('d M Y, h:i A', strtotime($expiresAt) ?: time()),
        ]);
        $mailRes = Mailer::sendCustomEmail(
            $pdo,
            (string)$enrolment['email'],
            (string)$enrolment['full_name'],
            "Action Required: Update Your Student Information ({$enrolment['admission_number']})",
            $mailBody,
            !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
            'student_info_correction_request'
        );
        $emailSent = !empty($mailRes['sent']);
    }

    Response::ok([
        'status' => 'Correction Required',
        'portal_url' => $portalUrl,
        'email_sent' => $emailSent,
    ], 'Correction request saved and portal reopened for selected items.');
}

if ($action === 'reject_submission') {
    $remarks = Validator::cleanString($body['admin_remarks'] ?? $body['reason'] ?? '', 2000);
    if ($remarks === '') {
        Response::error('Please specify a reason when rejecting the submission.', 422);
    }
    $pdo->prepare(
        "UPDATE crm_student_information_submissions
         SET status = 'Rejected', admin_remarks = :rem, reviewed_at = NOW(), verified_by_admin_id = :aid
         WHERE enrolment_id = :enid"
    )->execute([':rem' => $remarks, ':aid' => $adminId, ':enid' => $enrolmentId]);

    $pdo->prepare(
        "UPDATE crm_student_registration_tokens SET status = 'Revoked', revoked_at = NOW(), revoked_by_admin_id = :aid
         WHERE enrolment_id = :enid AND status = 'Active'"
    )->execute([':aid' => $adminId, ':enid' => $enrolmentId]);

    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Rejected');
    StudentPortalHelper::logAudit($pdo, $enrolmentId, 'admin', $adminId, 'submission_rejected', 'Rejected student portal submission: ' . mb_substr($remarks, 0, 350));
    Auth::auditLog($pdo, $adminId, 'enrolments', 'student_info_rejected', $enrolmentId, null, ['reason' => $remarks]);

    Response::ok(['status' => 'Rejected'], 'Student submission rejected.');
}

Response::error('Unsupported student review action.', 422);
} catch (\PDOException $e) {
    Response::logException($e, 'ENROLMENTS_INFO_REVIEW_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error('Database schema or connection needs attention. Please run Database Diagnostics.', 503);
    }
    Response::error('Unable to process student information review due to a database error.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'ENROLMENTS_INFO_REVIEW');
    Response::error('An internal server error occurred while processing the request.', 500);
}
