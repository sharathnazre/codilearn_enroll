<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\StudentPortalHelper;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
StudentPortalHelper::enforcePublicRateLimit($pdo, 'save', 80, 10);
SchemaCompat::requireTable($pdo, 'crm_student_registration_tokens', 'Student Registration Portal', 'v2026_12_16_0011');

$body = Security::getJsonBody();
$rawToken = (string)($body['token'] ?? '');
$action = strtolower(Validator::cleanString($body['action'] ?? 'draft', 20));
if (!in_array($action, ['draft', 'submit'], true)) {
    Response::error('Invalid submission action.', 422);
}

try {
CouponHelper::ensureManualWorkflowSchema($pdo);
$resolved = StudentPortalHelper::resolveTokenSession($pdo, $rawToken);
if (empty($resolved['valid'])) {
    Response::error((string)($resolved['message'] ?? 'This registration link is invalid or expired.'), 403, [
        'reason' => $resolved['reason'] ?? 'invalid',
    ]);
}

$tokenRow = $resolved['token'];
$enrolmentId = (int)$tokenRow['enrolment_id'];
$tokenId = (int)$tokenRow['id'];
$portalConfig = $resolved['course_config'];

$submission = $resolved['submission'] ?: StudentPortalHelper::ensureSubmissionRecord($pdo, $enrolmentId, $tokenId, 'Opened');
$currentStatus = (string)($submission['status'] ?? 'Opened');

if (in_array($currentStatus, StudentPortalHelper::LOCKED_FOR_STUDENT_STATUSES, true)) {
    Response::error(
        'Your Student Information Form has already been submitted (' . $currentStatus . '). Duplicate submissions are locked.',
        409,
        ['status' => $currentStatus, 'is_locked' => true]
    );
}

$isCorrectionMode = ($currentStatus === 'Correction Required');
$correctionFields = json_decode((string)($submission['correction_fields_json'] ?? '[]'), true);
if (!is_array($correctionFields)) {
    $correctionFields = [];
}
$correctionDocs = json_decode((string)($submission['correction_docs_json'] ?? '[]'), true);
if (!is_array($correctionDocs)) {
    $correctionDocs = [];
}

// Determine which sections are editable when Correction Required mode is active
$canEditAll = !$isCorrectionMode || empty($correctionFields);
$hasSectionPerm = static function (string $sectionKey, array $fieldKeys = []) use ($canEditAll, $correctionFields): bool {
    if ($canEditAll) {
        return true;
    }
    if (in_array($sectionKey, $correctionFields, true)) {
        return true;
    }
    foreach ($fieldKeys as $fk) {
        if (in_array($fk, $correctionFields, true)) {
            return true;
        }
    }
    return false;
};
$canEditField = static function (string $sectionKey, string $fieldKey) use ($canEditAll, $correctionFields): bool {
    if ($canEditAll) {
        return true;
    }
    return in_array($sectionKey, $correctionFields, true) || in_array($fieldKey, $correctionFields, true);
};

$existingData = StudentPortalHelper::buildPrepopulatedStudentData($pdo, $enrolmentId, $tokenRow);
$prevPersonal = $existingData['personal'];
$prevEducation = $existingData['education'];
$prevEmployment = $existingData['employment'];
$prevEmergency = $existingData['emergency'];

$inPersonal = is_array($body['personal'] ?? null) ? $body['personal'] : [];
$inEducation = is_array($body['education'] ?? null) ? $body['education'] : null;
$inEmployment = is_array($body['employment'] ?? null) ? $body['employment'] : [];
$inEmergency = is_array($body['emergency'] ?? null) ? $body['emergency'] : [];
$currentStep = Validator::clampInt($body['current_step'] ?? $submission['current_step'] ?? 1, 1, 7, 1);
$consentAccepted = !empty($body['consent_accepted']);

// Merge Personal & Contact carefully respecting correction lock
$pickPersonal = static function (string $section, string $key, mixed $raw, int $maxLen = 255) use ($canEditField, $prevPersonal): string {
    if (!$canEditField($section, $key)) {
        return (string)($prevPersonal[$key] ?? '');
    }
    return Validator::cleanString($raw ?? '', $maxLen);
};

$personal = [
    'full_name' => $pickPersonal('personal', 'full_name', $inPersonal['full_name'] ?? $prevPersonal['full_name'], 150),
    'date_of_birth' => $pickPersonal('personal', 'date_of_birth', $inPersonal['date_of_birth'] ?? $prevPersonal['date_of_birth'], 20),
    'gender' => $pickPersonal('personal', 'gender', $inPersonal['gender'] ?? $prevPersonal['gender'], 30),
    'nationality' => $pickPersonal('personal', 'nationality', $inPersonal['nationality'] ?? $prevPersonal['nationality'], 80),
    'preferred_language' => $pickPersonal('personal', 'preferred_language', $inPersonal['preferred_language'] ?? $prevPersonal['preferred_language'], 80),
    'primary_mobile' => $pickPersonal('contact', 'primary_mobile', $inPersonal['primary_mobile'] ?? $prevPersonal['primary_mobile'], 20),
    'alternate_mobile' => $pickPersonal('contact', 'alternate_mobile', $inPersonal['alternate_mobile'] ?? $prevPersonal['alternate_mobile'], 20),
    'email' => $pickPersonal('contact', 'email', $inPersonal['email'] ?? $prevPersonal['email'], 160),
    'current_address' => $pickPersonal('contact', 'current_address', $inPersonal['current_address'] ?? $prevPersonal['current_address'], 1000),
    'permanent_address' => $pickPersonal('contact', 'permanent_address', $inPersonal['permanent_address'] ?? $prevPersonal['permanent_address'], 1000),
    'city' => $pickPersonal('contact', 'city', $inPersonal['city'] ?? $prevPersonal['city'], 100),
    'state' => $pickPersonal('contact', 'state', $inPersonal['state'] ?? $prevPersonal['state'], 100),
    'postal_code' => $pickPersonal('contact', 'postal_code', $inPersonal['postal_code'] ?? $prevPersonal['postal_code'], 20),
];

if ($personal['date_of_birth'] !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $personal['date_of_birth'])) {
    if ($action === 'submit') {
        Response::error('Date of Birth must be a valid calendar date (YYYY-MM-DD).', 422);
    }
    $personal['date_of_birth'] = '';
}
if ($personal['email'] !== '' && !filter_var($personal['email'], FILTER_VALIDATE_EMAIL)) {
    Response::error('Please provide a valid email address.', 422);
}

// Merge Education records
$educationRows = $prevEducation;
if ($hasSectionPerm('education', ['education_records']) && $inEducation !== null) {
    $educationRows = [];
    foreach (array_slice($inEducation, 0, 12) as $idx => $row) {
        if (!is_array($row)) {
            continue;
        }
        $qual = Validator::cleanString($row['qualification'] ?? '', 120);
        $spec = Validator::cleanString($row['course_specialization'] ?? '', 160);
        $inst = Validator::cleanString($row['institution_college'] ?? '', 180);
        $board = Validator::cleanString($row['university_board'] ?? '', 180);
        $yearRaw = trim((string)($row['year_of_passing'] ?? ''));
        $yearVal = is_numeric($yearRaw) ? (int)$yearRaw : null;
        if ($yearVal !== null && ($yearVal < 1950 || $yearVal > (int)date('Y') + 6)) {
            if ($action === 'submit') {
                Response::error('Year of passing must be between 1950 and ' . ((int)date('Y') + 6) . '.', 422);
            }
            $yearVal = null;
        }
        $score = Validator::cleanString($row['score_percentage'] ?? '', 40);
        $certDocId = isset($row['certificate_doc_id']) && is_numeric($row['certificate_doc_id']) && (int)$row['certificate_doc_id'] > 0
            ? (int)$row['certificate_doc_id']
            : null;
        if ($qual === '' && $inst === '' && $board === '' && $spec === '') {
            continue;
        }
        $educationRows[] = [
            'qualification' => $qual,
            'course_specialization' => $spec,
            'institution_college' => $inst,
            'university_board' => $board,
            'year_of_passing' => $yearVal,
            'score_percentage' => $score,
            'certificate_doc_id' => $certDocId,
            'sort_order' => $idx + 1,
        ];
    }
}

// Merge Employment record
$employment = $prevEmployment;
if ($hasSectionPerm('employment', ['employment_status', 'company_name', 'job_designation', 'industry', 'total_experience', 'current_experience'])) {
    $empStatus = Validator::cleanString($inEmployment['employment_status'] ?? ($prevEmployment['employment_status'] ?? 'Currently Studying'), 40);
    if (!in_array($empStatus, StudentPortalHelper::VALID_EMPLOYMENT_STATUSES, true)) {
        $empStatus = 'Currently Studying';
    }
    $isEmployedType = in_array($empStatus, ['Employed', 'Self-employed'], true);
    $prevJobs = [];
    if ($isEmployedType && is_array($inEmployment['previous_employment'] ?? null)) {
        foreach (array_slice($inEmployment['previous_employment'], 0, 6) as $pj) {
            if (!is_array($pj)) {
                continue;
            }
            $comp = Validator::cleanString($pj['company_name'] ?? '', 140);
            $role = Validator::cleanString($pj['designation'] ?? '', 140);
            $dur = Validator::cleanString($pj['duration'] ?? '', 60);
            if ($comp !== '' || $role !== '') {
                $prevJobs[] = ['company_name' => $comp, 'designation' => $role, 'duration' => $dur];
            }
        }
    }
    $employment = [
        'employment_status' => $empStatus,
        'company_name' => $isEmployedType ? Validator::cleanString($inEmployment['company_name'] ?? '', 160) : '',
        'job_designation' => $isEmployedType ? Validator::cleanString($inEmployment['job_designation'] ?? '', 160) : '',
        'industry' => $isEmployedType ? Validator::cleanString($inEmployment['industry'] ?? '', 120) : '',
        'total_experience' => $isEmployedType ? Validator::cleanString($inEmployment['total_experience'] ?? '', 60) : '',
        'current_experience' => $isEmployedType ? Validator::cleanString($inEmployment['current_experience'] ?? '', 60) : '',
        'previous_employment' => $prevJobs,
    ];
}

// Merge Emergency Contact
$emergency = $prevEmergency;
if ($hasSectionPerm('emergency', ['emergency_contact_name', 'emergency_relationship', 'emergency_mobile', 'emergency_alternate'])) {
    $emergency = [
        'contact_name' => $canEditField('emergency', 'emergency_contact_name')
            ? Validator::cleanString($inEmergency['contact_name'] ?? '', 150)
            : (string)($prevEmergency['contact_name'] ?? ''),
        'relationship' => $canEditField('emergency', 'emergency_relationship')
            ? Validator::cleanString($inEmergency['relationship'] ?? '', 80)
            : (string)($prevEmergency['relationship'] ?? ''),
        'mobile_number' => $canEditField('emergency', 'emergency_mobile')
            ? Validator::cleanString($inEmergency['mobile_number'] ?? '', 20)
            : (string)($prevEmergency['mobile_number'] ?? ''),
        'alternate_contact' => $canEditField('emergency', 'emergency_alternate')
            ? Validator::cleanString($inEmergency['alternate_contact'] ?? '', 20)
            : (string)($prevEmergency['alternate_contact'] ?? ''),
    ];
}

// Full strict validation on Final Submit
if ($action === 'submit') {
    $mandatoryFields = $portalConfig['mandatory_fields'];
    $fieldErrors = [];

    $reqCheck = static function (string $key, string $val, string $label) use ($mandatoryFields, &$fieldErrors): void {
        if (in_array($key, $mandatoryFields, true) && trim($val) === '') {
            $fieldErrors[] = "{$label} is required.";
        }
    };

    $reqCheck('full_name', $personal['full_name'], 'Full Name');
    $reqCheck('date_of_birth', $personal['date_of_birth'], 'Date of Birth');
    if ($portalConfig['show_gender_field']) {
        $reqCheck('gender', $personal['gender'], 'Gender');
    }
    $reqCheck('nationality', $personal['nationality'], 'Nationality');
    $reqCheck('preferred_language', $personal['preferred_language'], 'Preferred Language');
    $reqCheck('primary_mobile', $personal['primary_mobile'], 'Primary Mobile Number');
    $reqCheck('alternate_mobile', $personal['alternate_mobile'], 'Alternate Mobile Number');
    $reqCheck('email', $personal['email'], 'Email Address');
    $reqCheck('current_address', $personal['current_address'], 'Current Address');
    $reqCheck('permanent_address', $personal['permanent_address'], 'Permanent Address');
    $reqCheck('city', $personal['city'], 'City');
    $reqCheck('state', $personal['state'], 'State');
    $reqCheck('postal_code', $personal['postal_code'], 'Postal Code');

    if (strlen(preg_replace('/\D+/', '', $personal['primary_mobile']) ?? '') < 7) {
        $fieldErrors[] = 'Primary Mobile Number must contain at least 7 digits.';
    }

    if (in_array('education_records', $mandatoryFields, true) && empty($educationRows)) {
        $fieldErrors[] = 'Please add at least one Education / Academic qualification record.';
    }
    foreach ($educationRows as $idx => $ed) {
        if ($ed['qualification'] === '' || $ed['institution_college'] === '' || $ed['university_board'] === '') {
            $fieldErrors[] = 'Education record #' . ($idx + 1) . ' requires Qualification, Institution/College, and University/Board.';
        }
    }

    if (in_array('employment_status', $mandatoryFields, true) && empty($employment['employment_status'])) {
        $fieldErrors[] = 'Employment status is required.';
    }
    if (in_array($employment['employment_status'], ['Employed', 'Self-employed'], true)) {
        if (trim((string)$employment['company_name']) === '' || trim((string)$employment['job_designation']) === '') {
            $fieldErrors[] = 'Company Name and Job Designation are required for Employed or Self-employed applicants.';
        }
    }

    $reqCheck('emergency_contact_name', $emergency['contact_name'], 'Emergency Contact Person Name');
    $reqCheck('emergency_relationship', $emergency['relationship'], 'Emergency Contact Relationship');
    $reqCheck('emergency_mobile', $emergency['mobile_number'], 'Emergency Contact Mobile Number');
    if ($emergency['mobile_number'] !== '' && strlen(preg_replace('/\D+/', '', $emergency['mobile_number']) ?? '') < 7) {
        $fieldErrors[] = 'Emergency Contact Mobile Number must be valid.';
    }

    // Mandatory Document Upload check (must have at least 1 non-rejected upload per mandatory category)
    $docCounts = [];
    foreach ($existingData['documents'] as $d) {
        if (($d['verification_status'] ?? 'Pending') !== 'Rejected') {
            $cat = (string)$d['doc_category'];
            $docCounts[$cat] = ($docCounts[$cat] ?? 0) + 1;
        }
    }
    foreach ($portalConfig['effective_mandatory_docs'] as $reqCat) {
        if (empty($docCounts[$reqCat])) {
            $fieldErrors[] = "Mandatory document missing (or requires replacement): {$reqCat}.";
        }
    }

    if (!$consentAccepted) {
        $fieldErrors[] = 'Please review and accept the Student Declaration & Privacy Consent before submitting.';
    }

    if (!empty($fieldErrors)) {
        Response::error($fieldErrors[0], 422, ['validation_errors' => $fieldErrors]);
    }
}

$newStatus = $action === 'submit'
    ? 'Submitted'
    : ($isCorrectionMode ? 'Correction Required' : 'Draft');

$finalizedOffer = null;
$pdo->beginTransaction();
try {
    // 1. Personal Details
    $pdo->prepare(
        "INSERT INTO crm_student_personal_details (
            enrolment_id, full_name, date_of_birth, gender, nationality, preferred_language,
            primary_mobile, alternate_mobile, email, current_address, permanent_address,
            city, state, postal_code
         ) VALUES (
            :enid, :fn, :dob, :gnd, :nat, :lang,
            :mob, :alt, :em, :caddr, :paddr,
            :city, :st, :zip
         ) ON DUPLICATE KEY UPDATE
            full_name = VALUES(full_name),
            date_of_birth = VALUES(date_of_birth),
            gender = VALUES(gender),
            nationality = VALUES(nationality),
            preferred_language = VALUES(preferred_language),
            primary_mobile = VALUES(primary_mobile),
            alternate_mobile = VALUES(alternate_mobile),
            email = VALUES(email),
            current_address = VALUES(current_address),
            permanent_address = VALUES(permanent_address),
            city = VALUES(city),
            state = VALUES(state),
            postal_code = VALUES(postal_code)"
    )->execute([
        ':enid' => $enrolmentId,
        ':fn' => $personal['full_name'],
        ':dob' => $personal['date_of_birth'] !== '' ? $personal['date_of_birth'] : null,
        ':gnd' => $personal['gender'] !== '' ? $personal['gender'] : null,
        ':nat' => $personal['nationality'] !== '' ? $personal['nationality'] : null,
        ':lang' => $personal['preferred_language'] !== '' ? $personal['preferred_language'] : null,
        ':mob' => $personal['primary_mobile'],
        ':alt' => $personal['alternate_mobile'] !== '' ? $personal['alternate_mobile'] : null,
        ':em' => $personal['email'] !== '' ? $personal['email'] : null,
        ':caddr' => $personal['current_address'] !== '' ? $personal['current_address'] : null,
        ':paddr' => $personal['permanent_address'] !== '' ? $personal['permanent_address'] : null,
        ':city' => $personal['city'] !== '' ? $personal['city'] : null,
        ':st' => $personal['state'] !== '' ? $personal['state'] : null,
        ':zip' => $personal['postal_code'] !== '' ? $personal['postal_code'] : null,
    ]);

    // 2. Education Records (only replace if editable)
    if ($hasSectionPerm('education', ['education_records']) && $inEducation !== null) {
        $pdo->prepare("DELETE FROM crm_student_education_records WHERE enrolment_id = :enid")
            ->execute([':enid' => $enrolmentId]);
        $edIns = $pdo->prepare(
            "INSERT INTO crm_student_education_records (
                enrolment_id, qualification, course_specialization, institution_college,
                university_board, year_of_passing, score_percentage, certificate_doc_id, sort_order
             ) VALUES (:enid, :qual, :spec, :inst, :brd, :yr, :scr, :cdoc, :ord)"
        );
        foreach ($educationRows as $idx => $ed) {
            $edIns->execute([
                ':enid' => $enrolmentId,
                ':qual' => $ed['qualification'],
                ':spec' => $ed['course_specialization'] !== '' ? $ed['course_specialization'] : null,
                ':inst' => $ed['institution_college'],
                ':brd' => $ed['university_board'],
                ':yr' => $ed['year_of_passing'],
                ':scr' => $ed['score_percentage'] !== '' ? $ed['score_percentage'] : null,
                ':cdoc' => $ed['certificate_doc_id'],
                ':ord' => $idx + 1,
            ]);
        }
    }

    // 3. Employment Details
    $pdo->prepare(
        "INSERT INTO crm_student_employment_records (
            enrolment_id, employment_status, company_name, job_designation, industry,
            total_experience, current_experience, previous_employment_json
         ) VALUES (
            :enid, :st, :comp, :desg, :ind, :texp, :cexp, :prev
         ) ON DUPLICATE KEY UPDATE
            employment_status = VALUES(employment_status),
            company_name = VALUES(company_name),
            job_designation = VALUES(job_designation),
            industry = VALUES(industry),
            total_experience = VALUES(total_experience),
            current_experience = VALUES(current_experience),
            previous_employment_json = VALUES(previous_employment_json)"
    )->execute([
        ':enid' => $enrolmentId,
        ':st' => $employment['employment_status'],
        ':comp' => $employment['company_name'] !== '' ? $employment['company_name'] : null,
        ':desg' => $employment['job_designation'] !== '' ? $employment['job_designation'] : null,
        ':ind' => $employment['industry'] !== '' ? $employment['industry'] : null,
        ':texp' => $employment['total_experience'] !== '' ? $employment['total_experience'] : null,
        ':cexp' => $employment['current_experience'] !== '' ? $employment['current_experience'] : null,
        ':prev' => !empty($employment['previous_employment'])
            ? json_encode($employment['previous_employment'], JSON_UNESCAPED_UNICODE)
            : null,
    ]);

    // 4. Emergency Contact
    $pdo->prepare(
        "INSERT INTO crm_student_emergency_contacts (
            enrolment_id, contact_name, relationship, mobile_number, alternate_contact
         ) VALUES (
            :enid, :nm, :rel, :mob, :alt
         ) ON DUPLICATE KEY UPDATE
            contact_name = VALUES(contact_name),
            relationship = VALUES(relationship),
            mobile_number = VALUES(mobile_number),
            alternate_contact = VALUES(alternate_contact)"
    )->execute([
        ':enid' => $enrolmentId,
        ':nm' => $emergency['contact_name'],
        ':rel' => $emergency['relationship'],
        ':mob' => $emergency['mobile_number'],
        ':alt' => $emergency['alternate_contact'] !== '' ? $emergency['alternate_contact'] : null,
    ]);

    // 5. Submission status & token lifecycle
    if ($action === 'submit') {
        $pdo->prepare(
            "UPDATE crm_student_information_submissions
             SET status = 'Submitted',
                 token_id = :tid,
                 current_step = 7,
                 consent_accepted = 1,
                 consent_accepted_at = COALESCE(consent_accepted_at, NOW()),
                 consent_ip = :cip,
                 submitted_at = NOW(),
                 draft_saved_at = NOW(),
                 correction_fields_json = NULL,
                 correction_docs_json = NULL
             WHERE enrolment_id = :enid"
        )->execute([
            ':tid' => $tokenId,
            ':cip' => Security::clientIp(),
            ':enid' => $enrolmentId,
        ]);

        $pdo->prepare("UPDATE crm_student_registration_tokens SET status = 'Submitted' WHERE id = :id")
            ->execute([':id' => $tokenId]);

        $finalizedOffer = CouponHelper::finalizePortalSubmissionCouponInTx(
            $pdo,
            $enrolmentId,
            $tokenRow,
            Security::clientIp(),
            substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255)
        );
    } else {
        $pdo->prepare(
            "UPDATE crm_student_information_submissions
             SET status = :st,
                 token_id = :tid,
                 current_step = :step,
                 consent_accepted = :cons,
                 draft_saved_at = NOW()
             WHERE enrolment_id = :enid"
        )->execute([
            ':st' => $newStatus,
            ':tid' => $tokenId,
            ':step' => $currentStep,
            ':cons' => $consentAccepted ? 1 : 0,
            ':enid' => $enrolmentId,
        ]);
    }

    StudentPortalHelper::setEnrolmentPortalStatus($pdo, $enrolmentId, $newStatus);

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    if ($e instanceof \RuntimeException) {
        Response::error($e->getMessage(), 422);
    }
    Response::logException($e, 'STUDENT_PORTAL_SAVE_TX');
    Response::error('Unable to save your student information right now. Please try again.', 500);
}

StudentPortalHelper::logAudit(
    $pdo,
    $enrolmentId,
    'student',
    null,
    $action === 'submit' ? ($isCorrectionMode ? 'correction_resubmitted' : 'form_submitted') : 'draft_saved',
    $action === 'submit'
        ? ($isCorrectionMode
            ? 'Student submitted requested corrections and re-submitted form'
            : 'Student completed and submitted Student Information Form')
        : "Student saved draft at step {$currentStep}",
    ['personal' => $prevPersonal],
    ['personal' => $personal, 'status' => $newStatus]
);

if ($action === 'submit') {
    if (!empty($tokenRow['enquiry_id'])) {
        Auth::logActivity(
            $pdo,
            (int)$tokenRow['enquiry_id'],
            null,
            'student_info_submitted',
            "Student submitted Student Information Portal form for Admission #{$tokenRow['admission_number']}"
        );
    }
    StudentPortalHelper::sendAdminSubmissionAlert(
        $pdo,
        $tokenRow,
        $isCorrectionMode ? 'Corrections Re-Submitted' : 'Submitted'
    );
}

$resPayload = [
    'status' => $newStatus,
    'is_locked' => $action === 'submit',
    'draft_saved_at' => date('Y-m-d H:i:s'),
    'submitted_at' => $action === 'submit' ? date('Y-m-d H:i:s') : null,
];
if ($action === 'submit') {
    $resPayload['assigned_offer'] = $finalizedOffer;
    $resPayload['fee_summary'] = CouponHelper::getSafePortalFeeSummary($pdo, $enrolmentId, $finalizedOffer);
}

Response::ok($resPayload, $action === 'submit'
    ? 'Your student information has been submitted successfully.'
    : 'Progress saved as draft. You can safely close and resume later using this link.');
} catch (\PDOException $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    Response::logException($e, 'STUDENT_PORTAL_SAVE_DB');
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    if (in_array($sqlState, ['42S02', '42S22', 'HY000'], true)) {
        Response::error('The Student Information Portal is temporarily unavailable. Please retry shortly or contact admissions.', 503);
    }
    Response::error('Unable to save your student information right now. Please retry.', 500);
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    Response::logException($e, 'STUDENT_PORTAL_SAVE');
    Response::error('An internal server error occurred while saving your submission.', 500);
}
