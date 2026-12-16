<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();
$user = Auth::requireAuth($pdo);

SchemaCompat::requireTable($pdo, 'crm_enrolment_documents', 'Student Documents', 'v2026_12_16_0008');

$storageBase = dirname(__DIR__, 2) . '/storage/uploads/enrolments';

/**
 * Ensures private upload storage directory exists with Apache access denial.
 */
$ensurePrivateStorage = static function () use ($storageBase): string {
    if (!is_dir($storageBase)) {
        mkdir($storageBase, 0750, true);
    }
    $htaccessPath = dirname($storageBase) . '/.htaccess';
    if (!is_file($htaccessPath)) {
        file_put_contents(
            $htaccessPath,
            "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Deny from all\n</IfModule>\n"
        );
    }
    $subHtaccess = $storageBase . '/.htaccess';
    if (!is_file($subHtaccess)) {
        file_put_contents(
            $subHtaccess,
            "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Deny from all\n</IfModule>\n"
        );
    }
    $real = realpath($storageBase);
    if ($real === false) {
        Response::error('Document storage directory is unavailable.', 500);
    }
    return $real;
};

// GET: either list documents for an enrolment OR securely download/view a single document by ?id=...
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    if (isset($_GET['id']) && is_numeric($_GET['id'])) {
        $docId = (int)$_GET['id'];
        $stmt = $pdo->prepare(
            "SELECT d.*, en.counsellor_admin_id, en.trainer_admin_id, en.created_by_admin_id
             FROM crm_enrolment_documents d
             INNER JOIN crm_enrolments en ON en.id = d.enrolment_id
             WHERE d.id = :id
             LIMIT 1"
        );
        $stmt->execute([':id' => $docId]);
        $doc = $stmt->fetch();
        if (!$doc) {
            Response::error('Document not found.', 404);
        }

        if (!EnrolmentHelper::canAccessEnrolment($user, $doc, 'view') && !EnrolmentHelper::canAccessEnrolment($user, $doc, 'documents')) {
            Response::error('You are not authorized to access this document.', 403);
        }

        $baseReal = $ensurePrivateStorage();
        $candidate = $baseReal . DIRECTORY_SEPARATOR . basename((string)$doc['stored_path']);
        $fileReal = realpath($candidate);
        if ($fileReal === false || !str_starts_with($fileReal, $baseReal . DIRECTORY_SEPARATOR) || !is_file($fileReal)) {
            Response::error('Document file no longer exists on server.', 404);
        }

        while (ob_get_level() > 0) {
            ob_end_clean();
        }
        $inline = !empty($_GET['inline']);
        $safeFilename = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string)$doc['original_name']) ?: 'document';
        header('Content-Type: ' . (string)$doc['mime_type']);
        header('Content-Length: ' . (string)filesize($fileReal));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, no-store, max-age=0');
        header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . $safeFilename . '"');
        readfile($fileReal);
        exit;
    }

    $enrolId = isset($_GET['enrolment_id']) && is_numeric($_GET['enrolment_id']) ? (int)$_GET['enrolment_id'] : 0;
    if ($enrolId <= 0) {
        Response::error('Valid enrolment_id is required.', 422);
    }

    $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
    $enStmt->execute([':id' => $enrolId]);
    $enrolment = $enStmt->fetch();
    if (!$enrolment) {
        Response::error('Enrolment not found.', 404);
    }
    if (!EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'view')) {
        Response::error('You are not authorized to view documents for this enrolment.', 403);
    }

    $docsStmt = $pdo->prepare(
        "SELECT d.id, d.enrolment_id, d.document_type, d.title, d.original_name,
                d.mime_type, d.file_size, d.uploaded_by_admin_id, d.created_at,
                a.full_name AS uploaded_by_name
         FROM crm_enrolment_documents d
         LEFT JOIN crm_admins a ON a.id = d.uploaded_by_admin_id
         WHERE d.enrolment_id = :enid
         ORDER BY d.created_at DESC"
    );
    $docsStmt->execute([':enid' => $enrolId]);
    Response::ok(['documents' => $docsStmt->fetchAll()]);
}

// POST: Delete (JSON) OR Upload (multipart/form-data)
Security::verifyCsrfToken();
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot upload or delete documents.', 403);
}

$contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
if (str_contains($contentType, 'application/json')) {
    $body = Security::getJsonBody();
    $action = Validator::cleanString($body['action'] ?? '', 30);
    if ($action !== 'delete') {
        Response::error('Unsupported document action.', 422);
    }

    $docId = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($docId <= 0) {
        Response::error('Valid document id is required.', 422);
    }

    $stmt = $pdo->prepare(
        "SELECT d.*, en.counsellor_admin_id, en.trainer_admin_id, en.created_by_admin_id
         FROM crm_enrolment_documents d
         INNER JOIN crm_enrolments en ON en.id = d.enrolment_id
         WHERE d.id = :id
         LIMIT 1"
    );
    $stmt->execute([':id' => $docId]);
    $doc = $stmt->fetch();
    if (!$doc) {
        Response::error('Document not found.', 404);
    }
    if (!EnrolmentHelper::canAccessEnrolment($user, $doc, 'documents')) {
        Response::error('You do not have permission to delete this document.', 403);
    }

    $baseReal = $ensurePrivateStorage();
    $fileReal = realpath($baseReal . DIRECTORY_SEPARATOR . basename((string)$doc['stored_path']));
    if ($fileReal !== false && str_starts_with($fileReal, $baseReal . DIRECTORY_SEPARATOR) && is_file($fileReal)) {
        @unlink($fileReal);
    }

    $pdo->prepare("DELETE FROM crm_enrolment_documents WHERE id = :id")->execute([':id' => $docId]);
    Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'document_deleted', (int)$doc['enrolment_id'], [
        'document_id' => $docId,
        'title' => $doc['title'],
        'document_type' => $doc['document_type'],
    ], null);

    Response::ok(['deleted' => true], 'Document removed.');
}

// Multipart upload
$enrolId = isset($_POST['enrolment_id']) && is_numeric($_POST['enrolment_id']) ? (int)$_POST['enrolment_id'] : 0;
if ($enrolId <= 0) {
    Response::error('Valid enrolment_id is required.', 422);
}

$enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
$enStmt->execute([':id' => $enrolId]);
$enrolment = $enStmt->fetch();
if (!$enrolment) {
    Response::error('Student enrolment not found.', 404);
}
if (!EnrolmentHelper::canAccessEnrolment($user, $enrolment, 'documents')) {
    Response::error('You do not have permission to upload documents for this student.', 403);
}

if (empty($_FILES['file']) || !is_array($_FILES['file'])) {
    Response::error('Please choose a document file to upload.', 422);
}
$file = $_FILES['file'];
if ((int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    Response::error('File upload failed. Please try again.', 422);
}

$tmpPath = (string)($file['tmp_name'] ?? '');
if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
    Response::error('Invalid upload payload.', 422);
}
$fileSize = (int)($file['size'] ?? 0);
if ($fileSize <= 0 || $fileSize > 10 * 1024 * 1024) {
    Response::error('Document file must be between 1 byte and 10 MB.', 422);
}

$originalName = basename((string)($file['name'] ?? 'document'));
$ext = strtolower(pathinfo($originalName, PATHINFO_EXTENSION));
$allowedMap = [
    'pdf' => ['application/pdf'],
    'jpg' => ['image/jpeg'],
    'jpeg' => ['image/jpeg'],
    'png' => ['image/png'],
    'webp' => ['image/webp'],
];
if (!isset($allowedMap[$ext])) {
    Response::error('Only PDF, JPG, PNG, and WEBP files are permitted.', 422);
}

$finfo = finfo_open(FILEINFO_MIME_TYPE);
$detectedMime = $finfo !== false ? (string)finfo_file($finfo, $tmpPath) : '';
if ($finfo !== false) {
    finfo_close($finfo);
}
if (!in_array($detectedMime, $allowedMap[$ext], true)) {
    Response::error('Uploaded file content does not match the allowed document type.', 422);
}

$docType = Validator::cleanString($_POST['document_type'] ?? 'Other', 40);
if (!in_array($docType, EnrolmentHelper::VALID_DOC_TYPES, true)) {
    $docType = 'Other';
}
$title = Validator::cleanString($_POST['title'] ?? $docType, 180);
if ($title === '') {
    $title = $docType;
}

$baseReal = $ensurePrivateStorage();
$storedFilename = sprintf('enrol_%d_%s_%s.%s', $enrolId, date('YmdHis'), bin2hex(random_bytes(6)), $ext);
$destPath = $baseReal . DIRECTORY_SEPARATOR . $storedFilename;

if (!move_uploaded_file($tmpPath, $destPath)) {
    Response::error('Failed to save document on server.', 500);
}

$ins = $pdo->prepare(
    "INSERT INTO crm_enrolment_documents (enrolment_id, document_type, title, original_name, stored_path, mime_type, file_size, uploaded_by_admin_id)
     VALUES (:enid, :dtype, :title, :orig, :path, :mime, :sz, :aid)"
);
$ins->execute([
    ':enid' => $enrolId,
    ':dtype' => $docType,
    ':title' => $title,
    ':orig' => substr($originalName, 0, 255),
    ':path' => $storedFilename,
    ':mime' => $detectedMime,
    ':sz' => $fileSize,
    ':aid' => (int)$user['id'],
]);
$newDocId = (int)$pdo->lastInsertId();

Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'document_uploaded', $enrolId, null, [
    'document_id' => $newDocId,
    'document_type' => $docType,
    'title' => $title,
    'file_size' => $fileSize,
]);

Response::ok([
    'document' => [
        'id' => $newDocId,
        'enrolment_id' => $enrolId,
        'document_type' => $docType,
        'title' => $title,
        'original_name' => $originalName,
        'mime_type' => $detectedMime,
        'file_size' => $fileSize,
        'uploaded_by_name' => $user['full_name'],
        'created_at' => date('Y-m-d H:i:s'),
    ],
], 'Document uploaded securely.', 201);
