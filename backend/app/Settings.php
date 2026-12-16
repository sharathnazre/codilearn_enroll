<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Centralized MySQL-backed Website, Header, Menu, Footer, Theme, Media & SMTP Settings Manager.
 */
final class Settings
{
    public static function getAll(PDO $pdo, bool $includeSecrets = false): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_settings')) {
            return [];
        }
        $stmt = $pdo->query("SELECT setting_group, setting_key, setting_value, value_type FROM crm_settings");
        $rows = $stmt->fetchAll();

        $grouped = [];
        foreach ($rows as $row) {
            $group = (string)$row['setting_group'];
            $key = (string)$row['setting_key'];
            $val = $row['setting_value'];
            $type = (string)$row['value_type'];

            if ($type === 'secret' && !$includeSecrets) {
                $val = ($val !== null && $val !== '') ? '********' : '';
            } elseif ($type === 'boolean') {
                $val = ($val === '1' || $val === 'true' || $val === true);
            } elseif ($type === 'integer') {
                $val = (int)$val;
            } elseif ($type === 'json' && is_string($val)) {
                $decoded = json_decode($val, true);
                $val = is_array($decoded) ? $decoded : [];
            }

            $grouped[$group][$key] = $val;
        }
        return $grouped;
    }

    public static function getGroup(PDO $pdo, string $group, bool $includeSecrets = false): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_settings')) {
            return [];
        }
        $stmt = $pdo->prepare(
            "SELECT setting_key, setting_value, value_type
             FROM crm_settings
             WHERE setting_group = :grp"
        );
        $stmt->execute([':grp' => $group]);
        $rows = $stmt->fetchAll();

        $values = [];
        foreach ($rows as $row) {
            $key = (string)$row['setting_key'];
            $val = $row['setting_value'];
            $type = (string)$row['value_type'];

            if ($type === 'secret' && !$includeSecrets) {
                $val = ($val !== null && $val !== '') ? '********' : '';
            } elseif ($type === 'boolean') {
                $val = ($val === '1' || $val === 'true' || $val === true);
            } elseif ($type === 'integer') {
                $val = (int)$val;
            } elseif ($type === 'json' && is_string($val)) {
                $decoded = json_decode($val, true);
                $val = is_array($decoded) ? $decoded : [];
            }

            $values[$key] = $val;
        }
        return $values;
    }

    public static function getValue(PDO $pdo, string $key, mixed $default = null): mixed
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_settings')) {
            return $default;
        }
        $stmt = $pdo->prepare("SELECT setting_value, value_type FROM crm_settings WHERE setting_key = :k LIMIT 1");
        $stmt->execute([':k' => $key]);
        $row = $stmt->fetch();
        if (!$row) {
            return $default;
        }
        $val = $row['setting_value'];
        return match ($row['value_type']) {
            'boolean' => ($val === '1' || $val === 'true'),
            'integer' => (int)$val,
            'json' => json_decode((string)$val, true) ?? $default,
            default => $val ?? $default,
        };
    }

    public static function setMany(PDO $pdo, string $group, array $values, ?int $adminId = null): void
    {
        self::upsertMany($pdo, $group, $values, $adminId);
    }

    public static function upsertMany(PDO $pdo, string $group, array $values, ?int $adminId = null): void
    {
        $secretKeys = ['smtp_password'];
        $sql = "INSERT INTO crm_settings (setting_group, setting_key, setting_value, value_type, updated_by_admin_id)
                VALUES (:grp, :k, :val, :vtype, :aid)
                ON DUPLICATE KEY UPDATE
                    setting_group = VALUES(setting_group),
                    setting_value = VALUES(setting_value),
                    value_type = VALUES(value_type),
                    updated_by_admin_id = VALUES(updated_by_admin_id)";
        $stmt = $pdo->prepare($sql);

        foreach ($values as $key => $value) {
            $cleanKey = Validator::cleanString((string)$key, 120);
            if ($cleanKey === '') {
                continue;
            }
            $isSecret = in_array($cleanKey, $secretKeys, true);
            if ($isSecret && ($value === '********' || $value === null)) {
                // Keep existing stored SMTP password when masked placeholder is sent back
                continue;
            }

            if ($isSecret) {
                $vtype = 'secret';
                $serialized = (string)$value;
            } elseif (is_bool($value)) {
                $vtype = 'boolean';
                $serialized = $value ? '1' : '0';
            } elseif (is_int($value)) {
                $vtype = 'integer';
                $serialized = (string)$value;
            } elseif (is_array($value)) {
                $vtype = 'json';
                $serialized = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            } else {
                $vtype = 'string';
                $serialized = (string)($value ?? '');
            }

            $stmt->execute([
                ':grp' => $group,
                ':k' => $cleanKey,
                ':val' => $serialized,
                ':vtype' => $vtype,
                ':aid' => $adminId,
            ]);
        }
    }

    public static function getTheme(PDO $pdo): array
    {
        if (SchemaCompat::hasTable($pdo, 'crm_theme_settings')) {
            $stmt = $pdo->query("SELECT * FROM crm_theme_settings ORDER BY id ASC LIMIT 1");
            $theme = $stmt ? $stmt->fetch() : false;
            if ($theme) {
                return $theme;
            }
        }
        return [
            'mode' => 'light',
            'preset_name' => 'corporate-blue',
            'primary_color' => '#1d4ed8',
            'secondary_color' => '#0f172a',
            'accent_color' => '#0284c7',
            'background_color' => '#f8fafc',
            'card_background' => '#ffffff',
            'heading_color' => '#0f172a',
            'body_text_color' => '#334155',
            'button_background' => '#1d4ed8',
            'button_text_color' => '#ffffff',
            'hover_color' => '#1e40af',
            'input_border_color' => '#cbd5e1',
            'link_color' => '#1d4ed8',
            'success_color' => '#16a34a',
            'warning_color' => '#d97706',
            'error_color' => '#dc2626',
        ];
    }

    public static function getMenus(PDO $pdo): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_menus') || !SchemaCompat::hasTable($pdo, 'crm_menu_items')) {
            return [];
        }
        $menus = $pdo->query("SELECT * FROM crm_menus ORDER BY id ASC")->fetchAll();
        $items = $pdo->query("SELECT * FROM crm_menu_items ORDER BY sort_order ASC, id ASC")->fetchAll();

        $byMenu = [];
        foreach ($items as $item) {
            $item['id'] = (int)$item['id'];
            $item['menu_id'] = (int)$item['menu_id'];
            $item['parent_id'] = $item['parent_id'] !== null ? (int)$item['parent_id'] : null;
            $item['open_new_tab'] = (bool)$item['open_new_tab'];
            $item['is_active'] = (bool)$item['is_active'];
            $item['sort_order'] = (int)$item['sort_order'];
            $byMenu[$item['menu_id']][] = $item;
        }

        foreach ($menus as &$menu) {
            $menu['id'] = (int)$menu['id'];
            $menu['items'] = $byMenu[$menu['id']] ?? [];
        }
        return $menus;
    }

    public static function getFooter(PDO $pdo): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_footer_sections') || !SchemaCompat::hasTable($pdo, 'crm_footer_links')) {
            return [];
        }
        $sections = $pdo->query("SELECT * FROM crm_footer_sections ORDER BY sort_order ASC, id ASC")->fetchAll();
        $links = $pdo->query("SELECT * FROM crm_footer_links ORDER BY sort_order ASC, id ASC")->fetchAll();

        $bySection = [];
        foreach ($links as $link) {
            $link['id'] = (int)$link['id'];
            $link['section_id'] = (int)$link['section_id'];
            $link['open_new_tab'] = (bool)$link['open_new_tab'];
            $link['is_active'] = (bool)$link['is_active'];
            $link['sort_order'] = (int)$link['sort_order'];
            $bySection[$link['section_id']][] = $link;
        }

        foreach ($sections as &$sec) {
            $sec['id'] = (int)$sec['id'];
            $sec['is_active'] = (bool)$sec['is_active'];
            $sec['sort_order'] = (int)$sec['sort_order'];
            $sec['links'] = $bySection[$sec['id']] ?? [];
        }
        return $sections;
    }

    public static function getMedia(PDO $pdo): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_media')) {
            return [];
        }
        $rows = $pdo->query("SELECT * FROM crm_media ORDER BY id ASC")->fetchAll();
        $result = [];
        foreach ($rows as $row) {
            $row['url'] = Security::appUrl($row['stored_path']);
            $result[$row['slot']] = $row;
        }
        return $result;
    }

    public static function getBranding(PDO $pdo): array
    {
        $all = self::getAll($pdo, false);
        $branding = $all['branding'] ?? [];
        $general = $all['general'] ?? [];
        $header = $all['header'] ?? [];
        $media = self::getMedia($pdo);

        $crmName = trim((string)($branding['crm_name'] ?? ''));
        if ($crmName === '') {
            $crmName = trim((string)($general['institute_name'] ?? $header['website_name'] ?? 'Student Enquiry CRM'));
        }
        if ($crmName === '') {
            $crmName = 'Student Enquiry CRM';
        }

        $browserTabTitle = trim((string)($branding['browser_tab_title'] ?? ''));
        if ($browserTabTitle === '') {
            $browserTabTitle = $crmName;
        }

        $defaultPageTitle = trim((string)($branding['default_page_title'] ?? ''));
        if ($defaultPageTitle === '') {
            $defaultPageTitle = $crmName . ' — Student Enquiry & Admissions';
        }

        $loginPageTitle = trim((string)($branding['login_page_title'] ?? ''));
        if ($loginPageTitle === '') {
            $loginPageTitle = 'Administrator Sign In';
        }

        $mainLogoUrl = (string)($media['main_logo']['url'] ?? '');
        $adminLogoUrl = (string)($media['admin_logo']['url'] ?? $mainLogoUrl);
        $loginLogoUrl = (string)($media['login_logo']['url'] ?? $mainLogoUrl);
        $footerLogoUrl = (string)($media['footer_logo']['url'] ?? $mainLogoUrl);
        $faviconUrl = (string)($media['favicon']['url'] ?? '');

        return [
            'crm_name' => $crmName,
            'browser_tab_title' => $browserTabTitle,
            'default_page_title' => $defaultPageTitle,
            'login_page_title' => $loginPageTitle,
            'tagline' => trim((string)($branding['tagline'] ?? '')),
            'logo_width' => max(20, min(400, (int)($branding['logo_width'] ?? $header['logo_width'] ?? 140))),
            'logo_height' => max(16, min(200, (int)($branding['logo_height'] ?? $header['logo_height'] ?? 36))),
            'logo_max_width' => max(20, min(500, (int)($branding['logo_max_width'] ?? 200))),
            'logo_max_height' => max(16, min(240, (int)($branding['logo_max_height'] ?? 48))),
            'logo_display_mode' => in_array((string)($branding['logo_display_mode'] ?? 'contain'), ['contain', 'cover'], true)
                ? (string)$branding['logo_display_mode']
                : 'contain',
            'logo_alignment' => in_array((string)($branding['logo_alignment'] ?? 'left'), ['left', 'center', 'right'], true)
                ? (string)$branding['logo_alignment']
                : 'left',
            'main_logo_url' => $mainLogoUrl,
            'admin_logo_url' => $adminLogoUrl,
            'login_logo_url' => $loginLogoUrl,
            'footer_logo_url' => $footerLogoUrl,
            'favicon_url' => $faviconUrl,
        ];
    }

    public static function getPublicBundle(PDO $pdo): array
    {
        $all = self::getAll($pdo, false);
        // Expose ONLY public-safe settings (never SMTP/email credentials)
        $publicGroups = ['general', 'branding', 'header', 'footer', 'enquiry_form', 'autosave', 'social'];
        $safeSettings = [];
        foreach ($publicGroups as $grp) {
            $groupValues = $all[$grp] ?? [];
            $safeSettings[$grp] = empty($groupValues) ? (object)[] : $groupValues;
        }

        $categories = $pdo->query(
            "SELECT id, slug, name, description, sort_order FROM crm_course_categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC"
        )->fetchAll();

        $courses = $pdo->query(
            "SELECT c.id, c.category_id, c.code, c.slug, c.name, c.short_description, c.duration, c.training_mode, c.fee_amount,
                    cat.name AS category_name
             FROM crm_courses c
             INNER JOIN crm_course_categories cat ON cat.id = c.category_id
             WHERE c.is_active = 1 AND c.deleted_at IS NULL AND cat.is_active = 1
             ORDER BY c.sort_order ASC, c.name ASC"
        )->fetchAll();

        $media = self::getMedia($pdo);

        return [
            'settings' => $safeSettings,
            'theme' => self::getTheme($pdo),
            'menus' => self::getMenus($pdo),
            'footer_sections' => self::getFooter($pdo),
            'media' => empty($media) ? (object)[] : $media,
            'categories' => $categories,
            'courses' => $courses,
            'csrf_token' => Security::getCsrfToken(),
        ];
    }
}
