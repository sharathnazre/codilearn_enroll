<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\EnquiryHelper;
use App\Mailer;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');

$pdo = crm_db();
$body = Security::getJsonBody();
$currentAdmin = Auth::currentUser($pdo);
$isAdminCreated = !empty($body['admin_created']) && $currentAdmin !== null;
if ($isAdminCreated) {
    Security::verifyCsrfToken();
    Auth::requirePermission($pdo, 'enquiries.create');
}

$fullName = Validator::cleanString($body['full_name'] ?? '', 150);
$mobile = Validator::normalizeIndianMobile(Validator::cleanString($body['mobile_number'] ?? '', 25));
$whatsappRaw = Validator::cleanString($body['whatsapp_number'] ?? '', 25);
$whatsapp = $whatsappRaw !== '' ? Validator::normalizeIndianMobile($whatsappRaw) : $mobile;
$email = strtolower(Validator::cleanString($body['email'] ?? '', 160));
$profileType = ($body['profile_type'] ?? 'Student') === 'Working Professional' ? 'Working Professional' : 'Student';
$profileSubtype = Validator::cleanString($body['profile_subtype'] ?? '', 100);
$interests = isset($body['interests']) && is_array($body['interests']) ? $body['interests'] : [];

$errors = [];
if (mb_strlen($fullName) < 2) {
    $errors['full_name'] = 'Full name must be at least 2 characters.';
}
if (!Validator::isValidIndianMobile($mobile)) {
    $errors['mobile_number'] = 'Please enter a valid 10-digit Indian mobile number.';
}
if ($email !== '' && !Validator::isValidEmail($email)) {
    $errors['email'] = 'Please enter a valid email address.';
}
if (!$isAdminCreated && count($interests) === 0) {
    $errors['interests'] = 'Please select at least one course interest.';
}
if (!empty($errors)) {
    Response::error('Please fix the highlighted validation errors.', 422, $errors);
}

$enquiryCode = Validator::cleanString($body['enquiry_code'] ?? '', 40);
$autosaveToken = Validator::cleanString($body['autosave_token'] ?? '', 128);
$newStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'new', 'New');

$pdo->beginTransaction();
try {
    $existing = null;
    if (!$isAdminCreated && $enquiryCode !== '' && $autosaveToken !== '') {
        $stmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE enquiry_code = :code AND deleted_at IS NULL LIMIT 1 FOR UPDATE");
        $stmt->execute([':code' => $enquiryCode]);
        $candidate = $stmt->fetch();
        if ($candidate) {
            if (!Security::verifyAutosaveToken($autosaveToken, (string)$candidate['autosave_token_hash'])) {
                $pdo->rollBack();
                Response::error('Invalid enquiry session token.', 403);
            }
            if ($candidate['completion_status'] === 'Complete') {
                // Idempotent protection against double-click duplicate submissions
                $pdo->commit();
                Response::ok([
                    'enquiry_id' => (int)$candidate['id'],
                    'enquiry_code' => (string)$candidate['enquiry_code'],
                    'completion_status' => 'Complete',
                    'already_submitted' => true,
                ], 'Your enquiry has already been submitted.');
            }
            $existing = $candidate;
        }
    }

    if ($existing !== null) {
        $enquiryId = (int)$existing['id'];
        $finalCode = (string)$existing['enquiry_code'];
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
                additional_message = :msg,
                status_id = :stid,
                status_name = :stname,
                completion_status = 'Complete',
                completed_at = NOW(),
                autosave_token_hash = NULL
             WHERE id = :id"
        );
        $upd->execute([
            ':pt' => $profileType,
            ':ps' => $profileSubtype !== '' ? $profileSubtype : null,
            ':fn' => $fullName,
            ':mob' => $mobile,
            ':wa' => $whatsapp,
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
            ':stid' => $newStatus['status_id'],
            ':stname' => $newStatus['status_name'],
            ':id' => $enquiryId,
        ]);
        $savedCourses = EnquiryHelper::syncInterests($pdo, $enquiryId, $interests);
        Auth::logActivity($pdo, $enquiryId, null, 'enquiry_completed', "Partial enquiry {$finalCode} completed by visitor");
    } else {
        $finalCode = EnquiryHelper::generateUniqueCode($pdo);
        $source = EnquiryHelper::resolveSource($pdo, $body);
        $ins = $pdo->prepare(
            "INSERT INTO crm_enquiries (
                enquiry_code, profile_type, profile_subtype,
                full_name, mobile_number, whatsapp_number, email,
                education_level, college_institution, department_stream, year_of_study, interested_in_internship,
                current_job_role, industry, total_experience, current_skills, career_goal,
                preferred_training_mode, preferred_location, additional_message,
                source_id, source_name, landing_page, referring_url,
                utm_source, utm_medium, utm_campaign, utm_term, utm_content,
                status_id, status_name, completion_status, completed_at,
                ip_address, user_agent, created_by_admin_id
            ) VALUES (
                :code, :pt, :ps,
                :fn, :mob, :wa, :em,
                :edu, :col, :dep, :yos, :intn,
                :job, :ind, :exp, :skl, :goal,
                :mode, :loc, :msg,
                :sid, :sname, :lp, :ref,
                :us, :um, :uc, :ut, :uco,
                :stid, :stname, 'Complete', NOW(),
                :ip, :ua, :admin_id
            )"
        );
        $ins->execute([
            ':code' => $finalCode,
            ':pt' => $profileType,
            ':ps' => $profileSubtype !== '' ? $profileSubtype : null,
            ':fn' => $fullName,
            ':mob' => $mobile,
            ':wa' => $whatsapp,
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
            ':sid' => $source['source_id'],
            ':sname' => $source['source_name'],
            ':lp' => Validator::cleanString($body['landing_page'] ?? '', 500) ?: null,
            ':ref' => Validator::cleanString($body['referring_url'] ?? '', 500) ?: null,
            ':us' => Validator::cleanString($body['utm_source'] ?? '', 120) ?: null,
            ':um' => Validator::cleanString($body['utm_medium'] ?? '', 120) ?: null,
            ':uc' => Validator::cleanString($body['utm_campaign'] ?? '', 160) ?: null,
            ':ut' => Validator::cleanString($body['utm_term'] ?? '', 160) ?: null,
            ':uco' => Validator::cleanString($body['utm_content'] ?? '', 160) ?: null,
            ':stid' => $newStatus['status_id'],
            ':stname' => $newStatus['status_name'],
            ':ip' => Security::clientIp(),
            ':ua' => substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
            ':admin_id' => $isAdminCreated ? (int)$currentAdmin['id'] : null,
        ]);
        $enquiryId = (int)$pdo->lastInsertId();
        $savedCourses = EnquiryHelper::syncInterests($pdo, $enquiryId, $interests);
        Auth::logActivity(
            $pdo,
            $enquiryId,
            $isAdminCreated ? (int)$currentAdmin['id'] : null,
            'enquiry_created',
            "Complete enquiry {$finalCode} created" . ($isAdminCreated ? ' by administrator' : '')
        );
    }

    if (!empty($body['referral_code'])) {
        \App\CouponHelper::recordReferralAttribution(
            $pdo,
            (string)$body['referral_code'],
            $enquiryId,
            null,
            isset($body['landing_page']) ? (string)$body['landing_page'] : null,
            isset($body['referring_url']) ? (string)$body['referring_url'] : null,
            'Enquired'
        );
    }

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

// Persist additive lead attributes if migration v2026_12_15_0006 is applied
if (\App\SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority')) {
    $prio = in_array($body['priority'] ?? 'Medium', ['High', 'Medium', 'Low'], true)
        ? (string)$body['priority']
        : 'Medium';
    $retActive = array_key_exists('retention_keep_active', $body) ? (!empty($body['retention_keep_active']) ? 1 : 0) : 1;
    $nfDate = Validator::cleanString($body['next_followup_date'] ?? '', 20);
    $nfTime = Validator::cleanString($body['next_followup_time'] ?? '', 12);
    $pdo->prepare(
        "UPDATE crm_enquiries
         SET priority = :prio,
             retention_keep_active = :ret,
             retention_off_at = CASE WHEN :ret2 = 0 THEN NOW() ELSE NULL END,
             next_followup_date = :nfd,
             next_followup_time = :nft
         WHERE id = :id"
    )->execute([
        ':prio' => $prio,
        ':ret' => $retActive,
        ':ret2' => $retActive,
        ':nfd' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $nfDate) ? $nfDate : null,
        ':nft' => preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $nfTime) ? $nfTime : null,
        ':id' => $enquiryId,
    ]);
}
\App\SchemaCompat::computeLeadScore($pdo, $enquiryId);

// Fetch persisted record and trigger emails ONCE (never fails the enquiry if SMTP fails)
$recStmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE id = :id LIMIT 1");
$recStmt->execute([':id' => $enquiryId]);
$persisted = $recStmt->fetch();

$emailResults = ['admin' => null, 'student' => null];
if ($persisted && empty($persisted['admin_notified_at']) && !$isAdminCreated) {
    $adminMail = Mailer::sendAdminEnquiryNotification($pdo, $persisted, $savedCourses);
    $emailResults['admin'] = $adminMail;
    if (!empty($adminMail['sent'])) {
        $pdo->prepare("UPDATE crm_enquiries SET admin_notified_at = NOW() WHERE id = :id")->execute([':id' => $enquiryId]);
    }
}
if ($persisted && empty($persisted['student_notified_at']) && !empty($persisted['email']) && !$isAdminCreated) {
    $stuMail = Mailer::sendStudentConfirmation($pdo, $persisted, $savedCourses);
    $emailResults['student'] = $stuMail;
    if (!empty($stuMail['sent'])) {
        $pdo->prepare("UPDATE crm_enquiries SET student_notified_at = NOW() WHERE id = :id")->execute([':id' => $enquiryId]);
    }
}

Response::ok([
    'enquiry_id' => $enquiryId,
    'enquiry_code' => $finalCode,
    'completion_status' => 'Complete',
    'courses' => $savedCourses,
    'notifications' => $emailResults,
], 'Enquiry submitted successfully.', 201);
