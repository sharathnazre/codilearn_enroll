<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;
use App\Settings;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['settings.manage', 'branding.manage']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot modify CRM settings.', 403);
}

$body = Security::getJsonBody();
$group = Validator::cleanString($body['group'] ?? '', 64);
$values = isset($body['values']) && is_array($body['values']) ? $body['values'] : null;

$allowedGroups = ['general', 'branding', 'header', 'footer', 'enquiry_form', 'autosave', 'email', 'social', 'admissions', 'student_portal'];
if (!in_array($group, $allowedGroups, true) || $values === null) {
    Response::error('Valid settings group and values object are required.', 422);
}

if (!Auth::hasPermission($user, 'settings.manage') && $group !== 'branding') {
    Response::error('You only have permission to update branding settings.', 403);
}

if ($group === 'branding') {
    $crmName = Validator::cleanString($values['crm_name'] ?? '', 120);
    if ($crmName === '') {
        Response::error('CRM / Website Name cannot be empty.', 422);
    }
    $logoWidth = max(20, min(400, (int)($values['logo_width'] ?? 140)));
    $logoHeight = max(16, min(200, (int)($values['logo_height'] ?? 36)));
    $logoMaxWidth = max($logoWidth, max(20, min(500, (int)($values['logo_max_width'] ?? 200))));
    $logoMaxHeight = max($logoHeight, max(16, min(240, (int)($values['logo_max_height'] ?? 48))));
    $displayMode = in_array((string)($values['logo_display_mode'] ?? 'contain'), ['contain', 'cover'], true)
        ? (string)$values['logo_display_mode']
        : 'contain';
    $alignment = in_array((string)($values['logo_alignment'] ?? 'left'), ['left', 'center', 'right'], true)
        ? (string)$values['logo_alignment']
        : 'left';

    $values = [
        'crm_name' => $crmName,
        'browser_tab_title' => Validator::cleanString($values['browser_tab_title'] ?? $crmName, 140) ?: $crmName,
        'default_page_title' => Validator::cleanString($values['default_page_title'] ?? ($crmName . ' — Student Enquiry & Admissions'), 160),
        'login_page_title' => Validator::cleanString($values['login_page_title'] ?? 'Administrator Sign In', 120) ?: 'Administrator Sign In',
        'tagline' => Validator::cleanString($values['tagline'] ?? '', 180),
        'logo_width' => $logoWidth,
        'logo_height' => $logoHeight,
        'logo_max_width' => $logoMaxWidth,
        'logo_max_height' => $logoMaxHeight,
        'logo_display_mode' => $displayMode,
        'logo_alignment' => $alignment,
    ];
}

if ($group === 'student_portal') {
    $validFieldKeys = array_keys(StudentPortalHelper::ALL_CONFIGURABLE_FIELDS);
    $mandatoryFields = is_array($values['mandatory_fields_json'] ?? null)
        ? array_values(array_intersect($values['mandatory_fields_json'], $validFieldKeys))
        : ['full_name', 'date_of_birth', 'primary_mobile', 'email', 'current_address', 'city', 'state', 'postal_code', 'education_records', 'employment_status', 'emergency_contact_name', 'emergency_relationship', 'emergency_mobile'];
    $mandatoryDocs = is_array($values['mandatory_docs_json'] ?? null)
        ? array_values(array_intersect($values['mandatory_docs_json'], StudentPortalHelper::DOC_CATEGORIES))
        : [];
    $rawCourseDocs = is_array($values['course_doc_requirements_json'] ?? null)
        ? $values['course_doc_requirements_json']
        : [];
    $cleanCourseDocs = [];
    foreach ($rawCourseDocs as $cid => $docCats) {
        if (is_numeric($cid) && (int)$cid > 0 && is_array($docCats)) {
            $filtered = array_values(array_intersect($docCats, StudentPortalHelper::DOC_CATEGORIES));
            if (!empty($filtered)) {
                $cleanCourseDocs[(string)(int)$cid] = $filtered;
            }
        }
    }
    $values = [
        'portal_enabled' => !empty($values['portal_enabled']),
        'link_validity_days' => Validator::clampInt($values['link_validity_days'] ?? 7, 1, 90, 7),
        'allow_doc_replace_before_submit' => !empty($values['allow_doc_replace_before_submit']),
        'show_gender_field' => !empty($values['show_gender_field']),
        'mandatory_fields_json' => $mandatoryFields,
        'mandatory_docs_json' => $mandatoryDocs,
        'course_doc_requirements_json' => $cleanCourseDocs,
        'instructions_text' => Validator::cleanString($values['instructions_text'] ?? '', 2500),
        'privacy_notice_text' => Validator::cleanString($values['privacy_notice_text'] ?? '', 2500),
        'whatsapp_invite_template' => trim((string)($values['whatsapp_invite_template'] ?? '')),
        'email_invite_subject' => Validator::cleanString($values['email_invite_subject'] ?? '', 240),
        'email_invite_template' => trim((string)($values['email_invite_template'] ?? '')),
        'correction_request_template' => trim((string)($values['correction_request_template'] ?? '')),
    ];
}

// Validate URL fields cleanly
foreach (['website_url', 'privacy_policy_url', 'terms_url', 'instagram_url', 'facebook_url', 'linkedin_url', 'youtube_url'] as $urlKey) {
    if (isset($values[$urlKey]) && is_string($values[$urlKey]) && $values[$urlKey] !== '' && !Validator::isSafeUrl($values[$urlKey])) {
        Response::error("Invalid URL provided for {$urlKey}.", 422);
    }
}

Settings::upsertMany($pdo, $group, $values, (int)$user['id']);
Auth::logActivity($pdo, null, (int)$user['id'], 'settings_updated', "Updated {$group} settings");

$allSettings = Settings::getAll($pdo, false);
if (!Auth::hasPermission($user, 'settings.manage')) {
    unset($allSettings['email']);
}

Response::ok([
    'settings' => $allSettings,
], 'Settings saved successfully.');
