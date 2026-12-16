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
$user = Auth::requireAnyPermission($pdo, ['settings.manage', 'branding.manage']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot upload or delete brand logos.', 403);
}

$allowedSlots = ['main_logo', 'login_logo', 'footer_logo', 'admin_logo', 'favicon', 'mobile_logo'];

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
if ((int)$file['size'] <= 0 || (int)$file['size'] > $maxBytes) {
    Response::error('File must be non-empty and under the 2 MB maximum upload limit.', 422);
}

$origName = basename((string)$file['name']);
$ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));
$mimeByExt = [
    'png' => ['image/png'],
    'jpg' => ['image/jpeg'],
    'jpeg' => ['image/jpeg'],
    'webp' => ['image/webp'],
    'svg' => ['image/svg+xml', 'text/xml', 'application/xml', 'text/plain'],
    'ico' => ['image/x-icon', 'image/vnd.microsoft.icon', 'image/ico'],
];
if (!isset($mimeByExt[$ext])) {
    Response::error('Allowed image types: PNG, JPG, JPEG, WebP, SVG, ICO.', 422);
}
if ($ext === 'ico' && $slot !== 'favicon') {
    Response::error('ICO format is only supported for the Browser Favicon slot.', 422);
}

$finfo = new finfo(FILEINFO_MIME_TYPE);
$mime = (string)$finfo->file($file['tmp_name']);
if (!in_array($mime, $mimeByExt[$ext], true)) {
    Response::error('Uploaded file content does not match the allowed image MIME type for .' . $ext . '.', 422);
}

$width = null;
$height = null;
$sanitizedSvg = null;

if ($ext === 'svg') {
    $rawSvg = (string)file_get_contents($file['tmp_name']);
    if (stripos($rawSvg, '<svg') === false) {
        Response::error('Invalid SVG file: missing root <svg> element.', 422);
    }
    $sanitizedSvg = Security::sanitizeSvg($rawSvg);
    if ($sanitizedSvg === '' || stripos($sanitizedSvg, '<svg') === false) {
        Response::error('SVG file rejected during security sanitization.', 422);
    }
    $mime = 'image/svg+xml';
} elseif (in_array($ext, ['png', 'jpg', 'jpeg', 'webp'], true)) {
    $dims = @getimagesize($file['tmp_name']);
    if (!is_array($dims) || (int)$dims[0] <= 0 || (int)$dims[1] <= 0) {
        Response::error('Uploaded image file appears corrupted or invalid.', 422);
    }
    $expectedImgType = match ($ext) {
        'png' => IMAGETYPE_PNG,
        'jpg', 'jpeg' => IMAGETYPE_JPEG,
        'webp' => IMAGETYPE_WEBP,
        default => 0,
    };
    if ((int)$dims[2] !== $expectedImgType) {
        Response::error('Image binary header does not match file extension.', 422);
    }
    $width = (int)$dims[0];
    $height = (int)$dims[1];
    if ($width > 4096 || $height > 4096) {
        Response::error('Image dimensions exceed the maximum allowed 4096x4096 px.', 422);
    }
}

$uploadDir = (string)Database::getConfig()['paths']['uploads'] . '/logos';
if (!is_dir($uploadDir)) {
    @mkdir($uploadDir, 0755, true);
}

$safeFileName = $slot . '-' . bin2hex(random_bytes(8)) . '.' . $ext;
$destAbs = $uploadDir . '/' . $safeFileName;
$storedRel = 'storage/uploads/logos/' . $safeFileName;

if ($ext === 'svg') {
    if (file_put_contents($destAbs, (string)$sanitizedSvg, LOCK_EX) === false) {
        Response::error('Failed to write sanitized SVG asset securely on server.', 500);
    }
} else {
    if (!move_uploaded_file($file['tmp_name'], $destAbs)) {
        Response::error('Failed to store uploaded file securely on server.', 500);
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
