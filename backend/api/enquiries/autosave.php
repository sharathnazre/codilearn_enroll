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

$pdo = crm_db();
\App\CouponHelper::ensureManualWorkflowSchema($pdo);
$body = Security::getJsonBody();

$fullName = Validator::cleanString($body['full_name'] ?? '', 150);
$rawMobile = Validator::cleanString($body['mobile_number'] ?? '', 25);
$mobile = Validator::normalizeIndianMobile($rawMobile);

// Autosave requires BOTH valid Full Name and valid Indian Mobile Number
if (mb_strlen($fullName) < 2 || !Validator::isValidIndianMobile($mobile)) {
    Response::error('Valid full name and 10-digit Indian mobile number are required for autosave.', 422);
}

$profileType = ($body['profile_type'] ?? 'Student') === 'Working Professional' ? 'Working Professional' : 'Student';
$profileSubtype = Validator::cleanString($body['profile_subtype'] ?? '', 100);
$whatsappRaw = Validator::cleanString($body['whatsapp_number'] ?? '', 25);
$whatsapp = $whatsappRaw !== '' ? Validator::normalizeIndianMobile($whatsappRaw) : null;
$email = strtolower(Validator::cleanString($body['email'] ?? '', 160));
if ($email !== '' && !Validator::isValidEmail($email)) {
    $email = '';
}

$enquiryCode = Validator::cleanString($body['enquiry_code'] ?? '', 40);
$autosaveToken = Validator::cleanString($body['autosave_token'] ?? '', 128);

$pdo->beginTransaction();
try {
    $existing = null;
    if ($enquiryCode !== '' && $autosaveToken !== '') {
        $stmt = $pdo->prepare(
            "SELECT * FROM crm_enquiries
             WHERE enquiry_code = :code AND deleted_at IS NULL
             LIMIT 1 FOR UPDATE"
        );
        $stmt->execute([':code' => $enquiryCode]);
        $candidate = $stmt->fetch();

        if ($candidate) {
            if (!Security::verifyAutosaveToken($autosaveToken, (string)$candidate['autosave_token_hash'])) {
                $pdo->rollBack();
                Response::error('Invalid autosave session token.', 403);
            }
            // Never overwrite an already completed enquiry via autosave
            if ($candidate['completion_status'] === 'Complete') {
                $pdo->rollBack();
                Response::error('This enquiry has already been completed and cannot be modified by autosave.', 409);
            }
            $existing = $candidate;
        }
    }

    if ($existing !== null) {
        // Update the same partial enquiry record while preserving original source & UTM data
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
            ':id' => (int)$existing['id'],
        ]);

        if (isset($body['interests']) && is_array($body['interests'])) {
            EnquiryHelper::syncInterests($pdo, (int)$existing['id'], $body['interests']);
        }
        if (!empty($body['referral_code']) && empty($existing['referral_code'])) {
            \App\CouponHelper::recordReferralAttribution(
                $pdo,
                (string)$body['referral_code'],
                (int)$existing['id'],
                null,
                isset($body['landing_page']) ? (string)$body['landing_page'] : null,
                isset($body['referring_url']) ? (string)$body['referring_url'] : null,
                'Enquired'
            );
        }

        $pdo->commit();
        Response::ok([
            'enquiry_id' => (int)$existing['id'],
            'enquiry_code' => (string)$existing['enquiry_code'],
            'autosave_token' => $autosaveToken,
            'completion_status' => 'Partial',
            'saved_at' => date('Y-m-d H:i:s'),
        ], 'Partial enquiry updated.');
    }

    // Create ONE new partial enquiry record with server-generated secure token (stored hashed)
    $newCode = EnquiryHelper::generateUniqueCode($pdo);
    $tokenPair = Security::generateAutosaveToken();
    $source = EnquiryHelper::resolveSource($pdo, $body);
    $status = EnquiryHelper::resolveStatusBySlug($pdo, 'new-incomplete', 'New - Incomplete');

    $ins = $pdo->prepare(
        "INSERT INTO crm_enquiries (
            enquiry_code, autosave_token_hash, profile_type, profile_subtype,
            full_name, mobile_number, whatsapp_number, email,
            education_level, college_institution, department_stream, year_of_study, interested_in_internship,
            current_job_role, industry, total_experience, current_skills, career_goal,
            preferred_training_mode, preferred_location, additional_message,
            source_id, source_name, landing_page, referring_url,
            utm_source, utm_medium, utm_campaign, utm_term, utm_content,
            status_id, status_name, completion_status, ip_address, user_agent
        ) VALUES (
            :code, :thash, :pt, :ps,
            :fn, :mob, :wa, :em,
            :edu, :col, :dep, :yos, :intn,
            :job, :ind, :exp, :skl, :goal,
            :mode, :loc, :msg,
            :sid, :sname, :lp, :ref,
            :us, :um, :uc, :ut, :uco,
            :stid, :stname, 'Partial', :ip, :ua
        )"
    );
    $ins->execute([
        ':code' => $newCode,
        ':thash' => $tokenPair['hash'],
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
        ':stid' => $status['status_id'],
        ':stname' => $status['status_name'],
        ':ip' => Security::clientIp(),
        ':ua' => substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255),
    ]);

    $enquiryId = (int)$pdo->lastInsertId();
    if (isset($body['interests']) && is_array($body['interests'])) {
        EnquiryHelper::syncInterests($pdo, $enquiryId, $body['interests']);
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

    Auth::logActivity($pdo, $enquiryId, null, 'enquiry_autosaved', "Partial enquiry {$newCode} autosaved (source: {$source['source_name']})");
    $pdo->commit();

    Response::ok([
        'enquiry_id' => $enquiryId,
        'enquiry_code' => $newCode,
        'autosave_token' => $tokenPair['token'],
        'completion_status' => 'Partial',
        'saved_at' => date('Y-m-d H:i:s'),
    ], 'Partial enquiry created.', 201);
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}
