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

$items = isset($body['items']) && is_array($body['items']) ? $body['items'] : null;
if ($items === null) {
    Response::error('Menu items array is required.', 422);
}

$menuId = (int)$pdo->query("SELECT id FROM crm_menus WHERE location = 'primary' LIMIT 1")->fetchColumn();
if ($menuId <= 0) {
    $pdo->exec("INSERT INTO crm_menus (location, name, is_active) VALUES ('primary', 'Primary Header Menu', 1)");
    $menuId = (int)$pdo->lastInsertId();
}

$pdo->beginTransaction();
try {
    $pdo->prepare("DELETE FROM crm_menu_items WHERE menu_id = :mid")->execute([':mid' => $menuId]);

    $ins = $pdo->prepare(
        "INSERT INTO crm_menu_items (menu_id, parent_id, label, url, link_type, open_new_tab, is_active, sort_order)
         VALUES (:mid, :pid, :lbl, :url, :ltype, :ntab, :act, :ord)"
    );

    foreach ($items as $idx => $item) {
        $label = Validator::cleanString($item['label'] ?? '', 100);
        $url = Validator::cleanString($item['url'] ?? '#', 300);
        if ($label === '' || !Validator::isSafeUrl($url)) {
            continue;
        }
        $linkType = ($item['link_type'] ?? 'internal') === 'external' ? 'external' : 'internal';
        $ins->execute([
            ':mid' => $menuId,
            ':pid' => null,
            ':lbl' => $label,
            ':url' => $url,
            ':ltype' => $linkType,
            ':ntab' => !empty($item['open_new_tab']) ? 1 : 0,
            ':act' => isset($item['is_active']) ? (!empty($item['is_active']) ? 1 : 0) : 1,
            ':ord' => $idx + 1,
        ]);
        $parentId = (int)$pdo->lastInsertId();

        if (!empty($item['children']) && is_array($item['children'])) {
            foreach ($item['children'] as $cIdx => $child) {
                $cLabel = Validator::cleanString($child['label'] ?? '', 100);
                $cUrl = Validator::cleanString($child['url'] ?? '#', 300);
                if ($cLabel === '' || !Validator::isSafeUrl($cUrl)) {
                    continue;
                }
                $ins->execute([
                    ':mid' => $menuId,
                    ':pid' => $parentId,
                    ':lbl' => $cLabel,
                    ':url' => $cUrl,
                    ':ltype' => ($child['link_type'] ?? 'internal') === 'external' ? 'external' : 'internal',
                    ':ntab' => !empty($child['open_new_tab']) ? 1 : 0,
                    ':act' => isset($child['is_active']) ? (!empty($child['is_active']) ? 1 : 0) : 1,
                    ':ord' => $cIdx + 1,
                ]);
            }
        }
    }

    Auth::logActivity($pdo, null, (int)$user['id'], 'menu_updated', 'Updated primary navigation menu items');
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['menus' => Settings::getMenus($pdo)], 'Menu saved successfully.');
