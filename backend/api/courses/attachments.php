<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

$pdo = crm_db();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

if ($method === 'GET') {
    Auth::requireAuth($pdo);
    if (!SchemaCompat::hasTable($pdo, 'crm_attachments')) {
        Response::ok(['migration_required' => true, 'items' => []]);
    }
    $courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : 0;
    if ($courseId > 0) {
        $stmt = $pdo->prepare(
            "SELECT a.*, adm.full_name AS uploaded_by_name
             FROM crm_attachments a
             LEFT JOIN crm_admins adm ON adm.id = a.uploaded_by_admin_id
             WHERE a.course_id = :cid
             ORDER BY a.sort_order ASC, a.id DESC"
        );
        $stmt->execute([':cid' => $courseId]);
    } else {
        $stmt = $pdo->query(
            "SELECT a.*, adm.full_name AS uploaded_by_name
             FROM crm_attachments a
             LEFT JOIN crm_admins adm ON adm.id = a.uploaded_by_admin_id
             ORDER BY a.course_id ASC, a.sort_order ASC, a.id DESC"
        );
    }
    Response::ok(['migration_required' => false, 'items' => $stmt->fetchAll()]);
}

Security::requireMethod('POST');
Security::verifyCsrfToken();
$user = Auth::requirePermission($pdo, 'courses.manage');
SchemaCompat::requireTable($pdo, 'crm_attachments', 'Course Attachments');

$uploadRoot = dirname(__DIR__, 2) . '/storage/uploads/courses';
$contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));

// Handle multipart file upload (PDF, images, videos up to 10 MB)
if (str_contains($contentType, 'multipart/form-data')) {
    $courseId = isset($_POST['course_id']) && is_numeric($_POST['course_id']) ? (int)$_POST['course_id'] : 0;
    $title = Validator::cleanString($_POST['title'] ?? '', 180);
    if ($courseId <= 0) {
        Response::error('Valid course_id is required.', 422);
    }
    $cStmt = $pdo->prepare("SELECT id, name FROM crm_courses WHERE id = :id AND deleted_at IS NULL LIMIT 1");
    $cStmt->execute([':id' => $courseId]);
    $course = $cStmt->fetch();
    if (!$course) {
        Response::error('Course not found.', 404);
    }

    if (empty($_FILES['file']) || !is_uploaded_file($_FILES['file']['tmp_name'])) {
        Response::error('Please choose a valid file to upload.', 422);
    }
    $file = $_FILES['file'];
    if ((int)$file['error'] !== UPLOAD_ERR_OK) {
        Response::error('File upload failed with server error code ' . (int)$file['error'] . '.', 422);
    }
    $maxBytes = 10 * 1024 * 1024; // 10 MB
    if ((int)$file['size'] <= 0 || (int)$file['size'] > $maxBytes) {
        Response::error('File size must be between 1 byte and 10 MB.', 422);
    }

    $finfo = new finfo(FILEINFO_MIME_TYPE);
    $detectedMime = (string)$finfo->file($file['tmp_name']);
    $allowed = [
        'application/pdf' => ['ext' => 'pdf', 'type' => 'pdf'],
        'image/jpeg' => ['ext' => 'jpg', 'type' => 'image'],
        'image/png' => ['ext' => 'png', 'type' => 'image'],
        'image/webp' => ['ext' => 'webp', 'type' => 'image'],
        'image/gif' => ['ext' => 'gif', 'type' => 'image'],
        'video/mp4' => ['ext' => 'mp4', 'type' => 'video'],
        'video/webm' => ['ext' => 'webm', 'type' => 'video'],
    ];
    if (!isset($allowed[$detectedMime])) {
        Response::error('Unsupported file type. Allowed formats: PDF, JPG, PNG, WebP, GIF, MP4, WebM.', 422);
    }

    if (!is_dir($uploadRoot) && !mkdir($uploadRoot, 0755, true) && !is_dir($uploadRoot)) {
        Response::error('Unable to initialize course uploads directory.', 500);
    }
    // Ensure PHP execution is disabled inside the uploads directory
    $htPath = $uploadRoot . '/.htaccess';
    if (!is_file($htPath)) {
        @file_put_contents($htPath, "Options -Indexes\n<FilesMatch \"\\.ph(p[0-9]?|tml)$\">\n  Require all denied\n</FilesMatch>\n");
    }

    $ext = $allowed[$detectedMime]['ext'];
    $fileType = $allowed[$detectedMime]['type'];
    $safeName = 'course_' . $courseId . '_' . date('Ymd_His') . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
    $destPath = $uploadRoot . '/' . $safeName;

    if (!move_uploaded_file($file['tmp_name'], $destPath)) {
        Response::error('Failed to persist uploaded file on server.', 500);
    }

    $origName = Validator::cleanString((string)($file['name'] ?? $safeName), 255);
    $finalTitle = $title !== '' ? $title : pathinfo($origName, PATHINFO_FILENAME);
    $relativeUrl = 'backend/storage/uploads/courses/' . $safeName;

    $ins = $pdo->prepare(
        "INSERT INTO crm_attachments (
            course_id, title, original_name, stored_path, mime_type, file_type, file_size, uploaded_by_admin_id
         ) VALUES (
            :cid, :title, :orig, :path, :mime, :ftype, :fsize, :aid
         )"
    );
    $ins->execute([
        ':cid' => $courseId,
        ':title' => $finalTitle,
        ':orig' => $origName,
        ':path' => $relativeUrl,
        ':mime' => $detectedMime,
        ':ftype' => $fileType,
        ':fsize' => (int)$file['size'],
        ':aid' => (int)$user['id'],
    ]);
    $newId = (int)$pdo->lastInsertId();

    Auth::logActivity($pdo, null, (int)$user['id'], 'course_attachment_added', "Uploaded '{$finalTitle}' ({$fileType}) to course {$course['name']}");
    Response::ok([
        'id' => $newId,
        'course_id' => $courseId,
        'title' => $finalTitle,
        'stored_path' => $relativeUrl,
        'file_type' => $fileType,
        'file_size' => (int)$file['size'],
    ], 'Attachment uploaded successfully.', 201);
}

// JSON actions: add_link or delete
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? '', 32);

if ($action === 'delete') {
    $id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($id <= 0) {
        Response::error('Valid attachment ID is required.', 422);
    }
    $stmt = $pdo->prepare("SELECT * FROM crm_attachments WHERE id = :id LIMIT 1");
    $stmt->execute([':id' => $id]);
    $att = $stmt->fetch();
    if (!$att) {
        Response::error('Attachment not found.', 404);
    }

    if (!empty($att['stored_path'])) {
        $realBase = realpath($uploadRoot);
        $candidate = dirname(__DIR__, 3) . '/' . ltrim((string)$att['stored_path'], '/');
        $realFile = realpath($candidate);
        if ($realBase !== false && $realFile !== false && str_starts_with($realFile, $realBase . DIRECTORY_SEPARATOR)) {
            @unlink($realFile);
        }
    }

    $pdo->prepare("DELETE FROM crm_attachments WHERE id = :id")->execute([':id' => $id]);
    Auth::logActivity($pdo, null, (int)$user['id'], 'course_attachment_deleted', "Deleted course attachment: {$att['title']}");
    Response::ok(['id' => $id], 'Attachment removed.');
}

if ($action === 'add_link') {
    $courseId = isset($body['course_id']) && is_numeric($body['course_id']) ? (int)$body['course_id'] : 0;
    $title = Validator::cleanString($body['title'] ?? '', 180);
    $safeUrl = SchemaCompat::sanitizeHttpUrl((string)($body['external_url'] ?? ''), 500);
    if ($courseId <= 0 || mb_strlen($title) < 2 || $safeUrl === null) {
        Response::error('Valid course ID, title, and https:// or http:// link URL are required.', 422);
    }
    $ins = $pdo->prepare(
        "INSERT INTO crm_attachments (course_id, title, external_url, file_type, uploaded_by_admin_id)
         VALUES (:cid, :title, :url, 'link', :aid)"
    );
    $ins->execute([
        ':cid' => $courseId,
        ':title' => $title,
        ':url' => $safeUrl,
        ':aid' => (int)$user['id'],
    ]);
    $newId = (int)$pdo->lastInsertId();
    Auth::logActivity($pdo, null, (int)$user['id'], 'course_attachment_added', "Added external link '{$title}' to course #{$courseId}");
    Response::ok(['id' => $newId, 'external_url' => $safeUrl], 'External resource link added.', 201);
}

Response::error('Unsupported attachment action.', 422);
