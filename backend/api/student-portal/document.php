<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
SchemaCompat::requireTable($pdo, 'crm_student_documents', 'Student Portal Documents', 'v2026_12_16_0011');

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

try {
// 1. GET: Download or preview a document (scoped strictly by valid student token OR authenticated RBAC staff)
if ($method === 'GET') {
    $docId = isset($_GET['doc_id']) && is_numeric($_GET['doc_id']) ? (int)$_GET['doc_id'] : 0;
    if ($docId <= 0) {
        Response::error('Valid doc_id is required.', 422);
    }

    $rawToken = trim((string)($_GET['token'] ?? ''));
    if ($rawToken !== '') {
        StudentPortalHelper::enforcePublicRateLimit($pdo, 'doc_download', 120, 10);
        $resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);
        if (empty($resolved['valid'])) {
            Response::error((string)($resolved['message'] ?? 'Invalid or expired registration link.'), 403);
        }
        $enrolmentId = (int)$resolved['token']['enrolment_id'];
        $stmt = $pdo->prepare(
            "SELECT * FROM crm_student_documents WHERE id = :id AND enrolment_id = :enid LIMIT 1"
        );
        $stmt->execute([':id' => $docId, ':enid' => $enrolmentId]);
        $doc = $stmt->fetch();
        if (!$doc) {
            Response::error('Document not found for this registration link.', 404);
        }
    } else {
        $user = Auth::requireAuth($pdo);
        $stmt = $pdo->prepare(
            "SELECT d.*, en.counsellor_admin_id, en.trainer_admin_id, en.created_by_admin_id
             FROM crm_student_documents d
             INNER JOIN crm_enrolments en ON en.id = d.enrolment_id
             WHERE d.id = :id
             LIMIT 1"
        );
        $stmt->execute([':id' => $docId]);
        $doc = $stmt->fetch();
        if (!$doc) {
            Response::error('Document not found.', 404);
        }
        if (
            !Auth::hasPermission($user, 'student_info.view')
            && !EnrolmentHelper::canAccessEnrolment($user, $doc, 'view')
            && !EnrolmentHelper::canAccessEnrolment($user, $doc, 'documents')
        ) {
            Response::error('You are not authorized to access this student document.', 403);
        }
        if (!EnrolmentHelper::canViewAll($user) && !EnrolmentHelper::isAssignedToUser($user, $doc) && !Auth::hasPermission($user, 'student_info.view')) {
            Response::error('You are not authorized to access this student document.', 403);
        }
    }

    $baseReal = StudentPortalHelper::ensurePrivateStorage();
    $candidate = $baseReal . DIRECTORY_SEPARATOR . basename((string)$doc['stored_path']);
    $fileReal = realpath($candidate);
    if ($fileReal === false || !str_starts_with($fileReal, $baseReal . DIRECTORY_SEPARATOR) || !is_file($fileReal)) {
        Response::error('Uploaded file is no longer available on the server.', 404);
    }

    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $inline = !empty($_GET['inline']);
    $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string)$doc['original_name']) ?: 'document';
    header('Content-Type: ' . (string)$doc['mime_type']);
    header('Content-Length: ' . (string)filesize($fileReal));
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: private, no-store, max-age=0');
    header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $safeName . '"');
    readfile($fileReal);
    exit;
}

// 2. POST: Student upload or delete scoped by valid token + CSRF
Security::verifyCsrfToken();
StudentPortalHelper::enforcePublicRateLimit($pdo, 'doc_upload', 60, 10);

$contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));

if (str_contains($contentType, 'application/json')) {
    $body = Security::getJsonBody();
    $rawToken = (string)($body['token'] ?? '');
    $action = Validator::cleanString($body['action'] ?? '', 30);
    $docId = isset($body['doc_id']) && is_numeric($body['doc_id']) ? (int)$body['doc_id'] : 0;

    if ($action !== 'delete' || $docId <= 0) {
        Response::error('Invalid document delete request.', 422);
    }

    $resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);
    if (empty($resolved['valid'])) {
        Response::error((string)($resolved['message'] ?? 'Invalid or expired registration link.'), 403);
    }

    $tokenRow = $resolved['token'];
    $enrolmentId = (int)$tokenRow['enrolment_id'];
    $portalConfig = $resolved['course_config'];
    $submission = $resolved['submission'];
    $status = (string)($submission['status'] ?? 'Opened');

    if (in_array($status, StudentPortalHelper::LOCKED_FOR_STUDENT_STATUSES, true)) {
        Response::error('Documents cannot be removed after final submission.', 409);
    }
    if (!$portalConfig['allow_doc_replace_before_submit'] && $status !== 'Correction Required') {
        Response::error('Document replacement/removal is disabled by administrator settings.', 403);
    }

    $stmt = $pdo->prepare("SELECT * FROM crm_student_documents WHERE id = :id AND enrolment_id = :enid LIMIT 1");
    $stmt->execute([':id' => $docId, ':enid' => $enrolmentId]);
    $doc = $stmt->fetch();
    if (!$doc) {
        Response::error('Document not found.', 404);
    }

    if ($status === 'Correction Required') {
        $corrDocs = json_decode((string)($submission['correction_docs_json'] ?? '[]'), true);
        $corrDocs = is_array($corrDocs) ? $corrDocs : [];
        if (
            !empty($corrDocs)
            && !in_array($doc['doc_category'], $corrDocs, true)
            && ($doc['verification_status'] ?? '') !== 'Rejected'
        ) {
            Response::error('Only documents marked for correction or rejected can be modified.', 403);
        }
    }

    $baseReal = StudentPortalHelper::ensurePrivateStorage();
    $fileReal = realpath($baseReal . DIRECTORY_SEPARATOR . basename((string)$doc['stored_path']));
    if ($fileReal !== false && str_starts_with($fileReal, $baseReal . DIRECTORY_SEPARATOR) && is_file($fileReal)) {
        @unlink($fileReal);
    }

    $pdo->prepare("DELETE FROM crm_student_documents WHERE id = :id AND enrolment_id = :enid")
        ->execute([':id' => $docId, ':enid' => $enrolmentId]);

    $pdo->prepare("UPDATE crm_student_personal_details SET profile_photo_doc_id = NULL WHERE enrolment_id = :enid AND profile_photo_doc_id = :did")
        ->execute([':enid' => $enrolmentId, ':did' => $docId]);
    $pdo->prepare("UPDATE crm_student_education_records SET certificate_doc_id = NULL WHERE enrolment_id = :enid AND certificate_doc_id = :did")
        ->execute([':enid' => $enrolmentId, ':did' => $docId]);

    StudentPortalHelper::logAudit(
        $pdo,
        $enrolmentId,
        'student',
        null,
        'document_deleted',
        "Student removed uploaded document ({$doc['doc_category']}: {$doc['original_name']})"
    );

    Response::ok(['deleted' => true], 'Document removed.');
}

// Multipart upload
$rawToken = (string)($_POST['token'] ?? '');
$resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);
if (empty($resolved['valid'])) {
    Response::error((string)($resolved['message'] ?? 'Invalid or expired registration link.'), 403);
}

$tokenRow = $resolved['token'];
$enrolmentId = (int)$tokenRow['enrolment_id'];
$tokenId = (int)$tokenRow['id'];
$portalConfig = $resolved['course_config'];
$submission = $resolved['submission'] ?: StudentPortalHelper::ensureSubmissionRecord($pdo, $enrolmentId, $tokenId, 'Opened');
$status = (string)($submission['status'] ?? 'Opened');

if (in_array($status, StudentPortalHelper::LOCKED_FOR_STUDENT_STATUSES, true)) {
    Response::error('Documents cannot be uploaded after final submission.', 409);
}

$docCategory = Validator::cleanString($_POST['doc_category'] ?? 'Other Supporting Documents', 60);
if (!in_array($docCategory, StudentPortalHelper::DOC_CATEGORIES, true)) {
    Response::error('Invalid document category specified.', 422);
}

$replaceDocId = isset($_POST['replace_doc_id']) && is_numeric($_POST['replace_doc_id']) ? (int)$_POST['replace_doc_id'] : 0;
if ($replaceDocId > 0 && !$portalConfig['allow_doc_replace_before_submit'] && $status !== 'Correction Required') {
    Response::error('Replacing uploaded documents is disabled by administrator configuration.', 403);
}

if ($status === 'Correction Required') {
    $corrDocs = json_decode((string)($submission['correction_docs_json'] ?? '[]'), true);
    $corrDocs = is_array($corrDocs) ? $corrDocs : [];
    if (!empty($corrDocs) && !in_array($docCategory, $corrDocs, true)) {
        Response::error("Only requested correction documents (" . implode(', ', $corrDocs) . ") can be uploaded right now.", 403);
    }
}

if (empty($_FILES['file']) || !is_array($_FILES['file'])) {
    Response::error('Please select a file to upload.', 422);
}
$file = $_FILES['file'];
if ((int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    Response::error('File upload failed. Please retry.', 422);
}
$tmpPath = (string)($file['tmp_name'] ?? '');
if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
    Response::error('Invalid uploaded file payload.', 422);
}
$fileSize = (int)($file['size'] ?? 0);
if ($fileSize <= 0 || $fileSize > 10 * 1024 * 1024) {
    Response::error('File size must be between 1 byte and 10 MB.', 422);
}

$originalName = basename((string)($file['name'] ?? 'document'));
$ext = strtolower(pathinfo($originalName, PATHINFO_EXTENSION));
if (!isset(StudentPortalHelper::ALLOWED_EXT_MIME[$ext])) {
    Response::error('Only JPG, JPEG, PNG, WebP, and PDF files are permitted.', 422);
}
if ($docCategory === 'Student Photograph' && $ext === 'pdf') {
    Response::error('Student Photograph must be a JPG, PNG, or WebP image.', 422);
}

$finfo = finfo_open(FILEINFO_MIME_TYPE);
$detectedMime = $finfo !== false ? (string)finfo_file($finfo, $tmpPath) : '';
if ($finfo !== false) {
    finfo_close($finfo);
}
if (!in_array($detectedMime, StudentPortalHelper::ALLOWED_EXT_MIME[$ext], true)) {
    Response::error('Uploaded file contents do not match an allowed image or PDF file.', 422);
}

$title = Validator::cleanString($_POST['title'] ?? $docCategory, 180) ?: $docCategory;
$baseReal = StudentPortalHelper::ensurePrivateStorage();
$storedFilename = sprintf('sp_%d_%s_%s.%s', $enrolmentId, date('YmdHis'), bin2hex(random_bytes(8)), $ext);
$destPath = $baseReal . DIRECTORY_SEPARATOR . $storedFilename;

if (!move_uploaded_file($tmpPath, $destPath)) {
    Response::error('Unable to store uploaded document on server.', 500);
}

// Single-slot replacement for Student Photograph or explicit replace_doc_id
if ($replaceDocId > 0 || $docCategory === 'Student Photograph') {
    $findOld = $replaceDocId > 0
        ? $pdo->prepare("SELECT * FROM crm_student_documents WHERE id = :did AND enrolment_id = :enid LIMIT 1")
        : $pdo->prepare("SELECT * FROM crm_student_documents WHERE enrolment_id = :enid AND doc_category = 'Student Photograph'");
    $findOld->execute($replaceDocId > 0 ? [':did' => $replaceDocId, ':enid' => $enrolmentId] : [':enid' => $enrolmentId]);
    foreach ($findOld->fetchAll() as $old) {
        $oldReal = realpath($baseReal . DIRECTORY_SEPARATOR . basename((string)$old['stored_path']));
        if ($oldReal !== false && str_starts_with($oldReal, $baseReal . DIRECTORY_SEPARATOR) && is_file($oldReal)) {
            @unlink($oldReal);
        }
        $pdo->prepare("DELETE FROM crm_student_documents WHERE id = :id")->execute([':id' => (int)$old['id']]);
    }
}

$ins = $pdo->prepare(
    "INSERT INTO crm_student_documents (
        enrolment_id, token_id, doc_category, title, original_name, stored_path,
        mime_type, file_size, verification_status, uploaded_by
     ) VALUES (
        :enid, :tid, :cat, :title, :orig, :path, :mime, :sz, 'Pending', 'student'
     )"
);
$ins->execute([
    ':enid' => $enrolmentId,
    ':tid' => $tokenId,
    ':cat' => $docCategory,
    ':title' => $title,
    ':orig' => substr($originalName, 0, 255),
    ':path' => $storedFilename,
    ':mime' => $detectedMime,
    ':sz' => $fileSize,
]);
$newDocId = (int)$pdo->lastInsertId();

if ($docCategory === 'Student Photograph') {
    $pdo->prepare(
        "INSERT INTO crm_student_personal_details (enrolment_id, profile_photo_doc_id)
         VALUES (:enid, :did)
         ON DUPLICATE KEY UPDATE profile_photo_doc_id = VALUES(profile_photo_doc_id)"
    )->execute([':enid' => $enrolmentId, ':did' => $newDocId]);
}

StudentPortalHelper::logAudit(
    $pdo,
    $enrolmentId,
    'student',
    null,
    'document_uploaded',
    "Student uploaded {$docCategory} ({$originalName})",
    null,
    ['doc_id' => $newDocId, 'category' => $docCategory, 'file_size' => $fileSize]
);

Response::ok([
    'document' => [
        'id' => $newDocId,
        'enrolment_id' => $enrolmentId,
        'doc_category' => $docCategory,
        'title' => $title,
        'original_name' => $originalName,
        'mime_type' => $detectedMime,
        'file_size' => $fileSize,
        'verification_status' => 'Pending',
        'rejection_reason' => null,
        'uploaded_by' => 'student',
        'created_at' => date('Y-m-d H:i:s'),
    ],
], 'Document uploaded securely.', 201);
} catch (\PDOException $e) {
    Response::logException($e, 'STUDENT_PORTAL_DOCUMENT_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error('Document service is temporarily unavailable. Please retry shortly.', 503);
    }
    Response::error('Unable to process document request due to a database error.', 500);
} catch (\Throwable $e) {
    Response::logException($e, 'STUDENT_PORTAL_DOCUMENT');
    Response::error('An internal server error occurred while processing the document.', 500);
}
