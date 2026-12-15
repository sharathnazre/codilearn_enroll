<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Database;
use App\Response;
use App\Security;
use App\Settings;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'settings.manage');

$allowedSlots = ['main_logo', 'footer_logo', 'admin_logo', 'favicon', 'mobile_logo'];

// Support removing a media slot via JSON body
if (empty($_FILES['file'])) {
    $body = Security::getJsonBody();
    $slot = Validator::cleanString($body['slot'] ?? '', 64);
    if (!in_array($slot, $allowedSlots, true)) {
        Response::error('Valid media slot is required.', 422);
    }
    if (!empty($body['remove'])) {
        $stmt = $pdo->prepare("SELECT stored_path FROM crm_media WHERE slot = :s LIMIT 1");
        $stmt->execute([':s' => $slot]);
        $existingPath = $stmt->fetchColumn();
        if ($existingPath) {
            $full = dirname(__DIR__, 2) . '/' . ltrim((string)$existingPath, '/');
            if (is_file($full)) {
                @unlink($full);
            }
            $pdo->prepare("DELETE FROM crm_media WHERE slot = :s")->execute([':s' => $slot]);
        }
        Auth::logActivity($pdo, null, (int)$user['id'], 'media_removed', "Removed media asset for {$slot}");
        Response::ok(['media' => Settings::getMedia($pdo)], 'Media removed.');
    }
    Response::error('No file uploaded.', 422);
}

$slot = Validator::cleanString($_POST['slot'] ?? '', 64);
if (!in_array($slot, $allowedSlots, true)) {
    Response::error('Invalid media slot.', 422);
}

$file = $_FILES['file'];
if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    Response::error('File upload failed with error code ' . (int)($file['error'] ?? -1), 422);
}

$maxBytes = 2 * 1024 * 1024; // 2 MB max
if ((int)$file['size'] > $maxBytes) {
    Response::error('File exceeds the 2 MB maximum upload limit.', 422);
}

$origName = basename((string)$file['name']);
$ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));
$allowedExt = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'ico'];
if (!in_array($ext, $allowedExt, true)) {
    Response::error('Allowed image types: PNG, JPG, JPEG, WebP, SVG, ICO.', 422);
}

$finfo = new finfo(FILEINFO_MIME_TYPE);
$mime = (string)$finfo->file($file['tmp_name']);
$allowedMimes = [
    'image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'text/plain', 'text/xml', 'image/x-icon', 'image/vnd.microsoft.icon',
];
if (!in_array($mime, $allowedMimes, true)) {
    Response::error('Uploaded file MIME type is not a valid image.', 422);
}

$uploadDir = (string)Database::getConfig()['paths']['uploads'] . '/logos';
if (!is_dir($uploadDir)) {
    @mkdir($uploadDir, 0755, true);
}

$safeFileName = $slot . '-' . bin2hex(random_bytes(8)) . '.' . $ext;
$destAbs = $uploadDir . '/' . $safeFileName;
$storedRel = 'storage/uploads/logos/' . $safeFileName;

if ($ext === 'svg') {
    $rawSvg = (string)file_get_contents($file['tmp_name']);
    $sanitizedSvg = Security::sanitizeSvg($rawSvg);
    file_put_contents($destAbs, $sanitizedSvg, LOCK_EX);
} else {
    if (!move_uploaded_file($file['tmp_name'], $destAbs)) {
        Response::error('Failed to store uploaded file securely on server.', 500);
    }
}

$width = null;
$height = null;
if (in_array($ext, ['png', 'jpg', 'jpeg', 'webp'], true)) {
    $dims = @getimagesize($destAbs);
    if (is_array($dims)) {
        $width = (int)$dims[0];
        $height = (int)$dims[1];
    }
}

// Delete previous file for this slot if present
$prev = $pdo->prepare("SELECT stored_path FROM crm_media WHERE slot = :s LIMIT 1");
$prev->execute([':s' => $slot]);
$prevPath = $prev->fetchColumn();
if ($prevPath) {
    $oldAbs = dirname(__DIR__, 2) . '/' . ltrim((string)$prevPath, '/');
    if (is_file($oldAbs)) {
        @unlink($oldAbs);
    }
}

$stmt = $pdo->prepare(
    "INSERT INTO crm_media (slot, original_name, stored_path, mime_type, file_size, width_px, height_px, alt_text, uploaded_by_admin_id)
     VALUES (:slot, :orig, :path, :mime, :sz, :w, :h, :alt, :aid)
     ON DUPLICATE KEY UPDATE
        original_name = VALUES(original_name),
        stored_path = VALUES(stored_path),
        mime_type = VALUES(mime_type),
        file_size = VALUES(file_size),
        width_px = VALUES(width_px),
        height_px = VALUES(height_px),
        alt_text = VALUES(alt_text),
        uploaded_by_admin_id = VALUES(uploaded_by_admin_id)"
);
$stmt->execute([
    ':slot' => $slot,
    ':orig' => Validator::cleanString($origName, 255),
    ':path' => $storedRel,
    ':mime' => $mime,
    ':sz' => (int)filesize($destAbs),
    ':w' => $width,
    ':h' => $height,
    ':alt' => Validator::cleanString($_POST['alt_text'] ?? $slot, 200),
    ':aid' => (int)$user['id'],
]);

Auth::logActivity($pdo, null, (int)$user['id'], 'media_uploaded', "Uploaded media asset for {$slot}");
Response::ok(['media' => Settings::getMedia($pdo)], 'Logo/media uploaded successfully.');
