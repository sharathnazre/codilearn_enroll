<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\EnquiryHelper;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'enquiries.edit');
$body = Security::getJsonBody();

$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
if ($id <= 0) {
    Response::error('Valid enquiry ID is required.', 422);
}

$check = $pdo->prepare("SELECT id, assigned_counsellor_id, enquiry_code FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$check->execute([':id' => $id]);
$existing = $check->fetch();
if (!$existing) {
    Response::error('Enquiry not found.', 404);
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
if (!$canViewAll && (int)$existing['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You cannot modify enquiries assigned to other counsellors.', 403);
}

$fullName = Validator::cleanString($body['full_name'] ?? '', 150);
$mobile = Validator::normalizeIndianMobile(Validator::cleanString($body['mobile_number'] ?? '', 25));
$email = strtolower(Validator::cleanString($body['email'] ?? '', 160));
if (mb_strlen($fullName) < 2 || !Validator::isValidIndianMobile($mobile)) {
    Response::error('Valid full name and 10-digit Indian mobile number are required.', 422);
}
if ($email !== '' && !Validator::isValidEmail($email)) {
    Response::error('Invalid email address.', 422);
}

$pdo->beginTransaction();
try {
    $upd = $pdo->prepare(
        "UPDATE crm_enquiries SET
            profile_type = :pt,
            profile_subtype = :ps,
            full_name = :fn,
            mobile_number = :mob,
            whatsapp_number = :wa,
            email = :em,
            education_level = :edu,
            college_institution = :col,
            department_stream = :dep,
            year_of_study = :yos,
            interested_in_internship = :intn,
            current_job_role = :job,
            industry = :ind,
            total_experience = :exp,
            current_skills = :skl,
            career_goal = :goal,
            preferred_training_mode = :mode,
            preferred_location = :loc,
            additional_message = :msg
         WHERE id = :id"
    );
    $upd->execute([
        ':pt' => ($body['profile_type'] ?? 'Student') === 'Working Professional' ? 'Working Professional' : 'Student',
        ':ps' => Validator::cleanString($body['profile_subtype'] ?? '', 100) ?: null,
        ':fn' => $fullName,
        ':mob' => $mobile,
        ':wa' => Validator::normalizeIndianMobile(Validator::cleanString($body['whatsapp_number'] ?? '', 25)) ?: null,
        ':em' => $email !== '' ? $email : null,
        ':edu' => Validator::cleanString($body['education_level'] ?? '', 120) ?: null,
        ':col' => Validator::cleanString($body['college_institution'] ?? '', 180) ?: null,
        ':dep' => Validator::cleanString($body['department_stream'] ?? '', 120) ?: null,
        ':yos' => Validator::cleanString($body['year_of_study'] ?? '', 60) ?: null,
        ':intn' => !empty($body['interested_in_internship']) ? 1 : 0,
        ':job' => Validator::cleanString($body['current_job_role'] ?? '', 140) ?: null,
        ':ind' => Validator::cleanString($body['industry'] ?? '', 120) ?: null,
        ':exp' => Validator::cleanString($body['total_experience'] ?? '', 60) ?: null,
        ':skl' => Validator::cleanString($body['current_skills'] ?? '', 1000) ?: null,
        ':goal' => Validator::cleanString($body['career_goal'] ?? '', 200) ?: null,
        ':mode' => Validator::cleanString($body['preferred_training_mode'] ?? '', 60) ?: null,
        ':loc' => Validator::cleanString($body['preferred_location'] ?? '', 120) ?: null,
        ':msg' => Validator::cleanString($body['additional_message'] ?? '', 2000) ?: null,
        ':id' => $id,
    ]);

    if (isset($body['interests']) && is_array($body['interests'])) {
        EnquiryHelper::syncInterests($pdo, $id, $body['interests']);
    }

    if (\App\SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority')) {
        $advSets = [];
        $advParams = [':id' => $id];

        if (isset($body['priority']) && in_array($body['priority'], ['High', 'Medium', 'Low'], true)) {
            $advSets[] = 'priority = :prio';
            $advParams[':prio'] = (string)$body['priority'];
        }
        if (array_key_exists('retention_keep_active', $body)) {
            $keep = !empty($body['retention_keep_active']) ? 1 : 0;
            $advSets[] = 'retention_keep_active = :ret';
            $advSets[] = 'retention_off_at = CASE WHEN :ret2 = 0 THEN COALESCE(retention_off_at, NOW()) ELSE NULL END';
            $advParams[':ret'] = $keep;
            $advParams[':ret2'] = $keep;
        }
        if (array_key_exists('lost_reason_id', $body)) {
            $advSets[] = 'lost_reason_id = :lrid';
            $advParams[':lrid'] = is_numeric($body['lost_reason_id']) && (int)$body['lost_reason_id'] > 0 ? (int)$body['lost_reason_id'] : null;
        }
        if (array_key_exists('lost_reason_note', $body)) {
            $advSets[] = 'lost_reason_note = :lrn';
            $advParams[':lrn'] = Validator::cleanString($body['lost_reason_note'] ?? '', 255) ?: null;
        }
        if (array_key_exists('next_followup_date', $body)) {
            $nfd = Validator::cleanString($body['next_followup_date'] ?? '', 20);
            $advSets[] = 'next_followup_date = :nfd';
            $advParams[':nfd'] = preg_match('/^\d{4}-\d{2}-\d{2}$/', $nfd) ? $nfd : null;
        }
        if (array_key_exists('next_followup_time', $body)) {
            $nft = Validator::cleanString($body['next_followup_time'] ?? '', 12);
            $advSets[] = 'next_followup_time = :nft';
            $advParams[':nft'] = preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $nft) ? $nft : null;
        }
        if (array_key_exists('custom_fields', $body) && is_array($body['custom_fields'])) {
            $advSets[] = 'custom_fields_json = :cfj';
            $advParams[':cfj'] = json_encode($body['custom_fields'], JSON_UNESCAPED_UNICODE);
        }
        if (!empty($advSets)) {
            $pdo->prepare('UPDATE crm_enquiries SET ' . implode(', ', $advSets) . ' WHERE id = :id')->execute($advParams);
        }
    }

    Auth::logActivity($pdo, $id, (int)$user['id'], 'enquiry_updated', "Enquiry {$existing['enquiry_code']} updated");
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

$score = \App\SchemaCompat::computeLeadScore($pdo, $id);
Response::ok(['id' => $id, 'lead_score' => $score], 'Enquiry updated successfully.');
