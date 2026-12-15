<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Settings;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'settings.manage');
$body = Security::getJsonBody();

$sections = isset($body['sections']) && is_array($body['sections']) ? $body['sections'] : null;
if ($sections === null) {
    Response::error('Footer sections array is required.', 422);
}

$pdo->beginTransaction();
try {
    $pdo->exec("DELETE FROM crm_footer_links");
    $pdo->exec("DELETE FROM crm_footer_sections");

    $secIns = $pdo->prepare("INSERT INTO crm_footer_sections (title, sort_order, is_active) VALUES (:t, :o, :a)");
    $lnkIns = $pdo->prepare("INSERT INTO crm_footer_links (section_id, label, url, open_new_tab, sort_order, is_active) VALUES (:sid, :l, :u, :nt, :o, :a)");

    foreach ($sections as $sIdx => $sec) {
        $title = Validator::cleanString($sec['title'] ?? '', 100);
        if ($title === '') {
            continue;
        }
        $secIns->execute([
            ':t' => $title,
            ':o' => $sIdx + 1,
            ':a' => isset($sec['is_active']) ? (!empty($sec['is_active']) ? 1 : 0) : 1,
        ]);
        $secId = (int)$pdo->lastInsertId();

        if (!empty($sec['links']) && is_array($sec['links'])) {
            foreach ($sec['links'] as $lIdx => $lnk) {
                $lbl = Validator::cleanString($lnk['label'] ?? '', 120);
                $url = Validator::cleanString($lnk['url'] ?? '#', 300);
                if ($lbl === '' || !Validator::isSafeUrl($url)) {
                    continue;
                }
                $lnkIns->execute([
                    ':sid' => $secId,
                    ':l' => $lbl,
                    ':u' => $url,
                    ':nt' => !empty($lnk['open_new_tab']) ? 1 : 0,
                    ':o' => $lIdx + 1,
                    ':a' => isset($lnk['is_active']) ? (!empty($lnk['is_active']) ? 1 : 0) : 1,
                ]);
            }
        }
    }

    Auth::logActivity($pdo, null, (int)$user['id'], 'footer_updated', 'Updated footer columns and links');
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['footer_sections' => Settings::getFooter($pdo)], 'Footer columns saved.');
