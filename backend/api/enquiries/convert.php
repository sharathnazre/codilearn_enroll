<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\EnquiryHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'enquiries.convert');
$body = Security::getJsonBody();

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$selectedCourseId = isset($body['selected_course_id']) && is_numeric($body['selected_course_id']) ? (int)$body['selected_course_id'] : null;
$selectedCourseName = Validator::cleanString($body['selected_course_name'] ?? '', 160);
$admissionRef = Validator::cleanString($body['admission_reference'] ?? '', 64);
$feeQuoted = isset($body['fee_quoted']) && is_numeric($body['fee_quoted']) ? (float)$body['fee_quoted'] : null;
$remarks = Validator::cleanString($body['remarks'] ?? '', 1500);

if ($enquiryId <= 0 || $selectedCourseName === '') {
    Response::error('Enquiry ID and selected course name are required for admission conversion.', 422);
}

if ($admissionRef === '') {
    $admissionRef = 'ADM-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
}

$convertedStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'converted', 'Converted');

$enrolmentId = null;
$pdo->beginTransaction();
try {
    $exists = $pdo->prepare("SELECT id FROM crm_admissions WHERE enquiry_id = :eid LIMIT 1");
    $exists->execute([':eid' => $enquiryId]);
    if ($exists->fetchColumn()) {
        $pdo->rollBack();
        Response::error('This enquiry has already been converted into an admission.', 409);
    }

    $eqStmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE id = :eid AND deleted_at IS NULL LIMIT 1");
    $eqStmt->execute([':eid' => $enquiryId]);
    $enquiryRow = $eqStmt->fetch();
    if (!$enquiryRow) {
        $pdo->rollBack();
        Response::error('Enquiry record not found.', 404);
    }

    $ins = $pdo->prepare(
        "INSERT INTO crm_admissions (enquiry_id, admission_reference, selected_course_id, selected_course_name, fee_quoted, converted_by_admin_id, remarks)
         VALUES (:eid, :ref, :cid, :cname, :fee, :aid, :rem)"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':ref' => $admissionRef,
        ':cid' => $selectedCourseId,
        ':cname' => $selectedCourseName,
        ':fee' => $feeQuoted,
        ':aid' => (int)$user['id'],
        ':rem' => $remarks !== '' ? $remarks : null,
    ]);
    $admissionId = (int)$pdo->lastInsertId();

    $upd = $pdo->prepare(
        "UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id = :eid"
    );
    $upd->execute([
        ':sid' => $convertedStatus['status_id'],
        ':sname' => $convertedStatus['status_name'],
        ':eid' => $enquiryId,
    ]);

    if (SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
        $alreadyEnrol = $pdo->prepare("SELECT id FROM crm_enrolments WHERE enquiry_id = :eid LIMIT 1");
        $alreadyEnrol->execute([':eid' => $enquiryId]);
        $existingEnrolId = $alreadyEnrol->fetchColumn();
        if (!$existingEnrolId) {
            $mode = in_array($enquiryRow['preferred_training_mode'] ?? 'Hybrid', ['Online', 'Offline', 'Hybrid'], true)
                ? (string)$enquiryRow['preferred_training_mode']
                : 'Hybrid';
            $enIns = $pdo->prepare(
                "INSERT INTO crm_enrolments (
                    admission_number, enquiry_id, admission_id, full_name, email, mobile_number,
                    alternate_phone, course_id, course_name, training_mode, admission_date,
                    counsellor_admin_id, enrolment_status, remarks, created_by_admin_id
                 ) VALUES (
                    :adm_num, :eid, :aid, :fn, :em, :mob,
                    :alt, :cid, :cname, :mode, CURDATE(),
                    :cns, 'Enrolled', :rem, :by_id
                 )"
            );
            $enIns->execute([
                ':adm_num' => $admissionRef,
                ':eid' => $enquiryId,
                ':aid' => $admissionId,
                ':fn' => (string)$enquiryRow['full_name'],
                ':em' => $enquiryRow['email'] ?: null,
                ':mob' => (string)$enquiryRow['mobile_number'],
                ':alt' => !empty($enquiryRow['whatsapp_number']) ? (string)$enquiryRow['whatsapp_number'] : null,
                ':cid' => $selectedCourseId,
                ':cname' => $selectedCourseName,
                ':mode' => $mode,
                ':cns' => $enquiryRow['assigned_counsellor_id'] ?: (int)$user['id'],
                ':rem' => $remarks !== '' ? $remarks : null,
                ':by_id' => (int)$user['id'],
            ]);
            $enrolmentId = (int)$pdo->lastInsertId();

            if (SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
                FeeHelper::createStudentFeeAccount($pdo, $enrolmentId, [
                    'course_id' => $selectedCourseId,
                    'course_fee' => $feeQuoted,
                    'installment_plan' => 'Full Payment',
                    'admission_date' => date('Y-m-d'),
                ], (int)$user['id']);
            }
        } else {
            $enrolmentId = (int)$existingEnrolId;
        }
        if ($enrolmentId > 0) {
            \App\CouponHelper::syncReferralFromEnquiryOnEnrol($pdo, $enquiryId, $enrolmentId, 'Enrolled');
            \App\CouponHelper::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);
            \App\CouponHelper::onEnrolmentConfirmedInTx($pdo, $enrolmentId, (int)$user['id']);
        }
    }

    Auth::logActivity(
        $pdo,
        $enquiryId,
        (int)$user['id'],
        'converted_to_admission',
        "Converted to admission ({$admissionRef}) for {$selectedCourseName}"
    );
    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok([
    'enquiry_id' => $enquiryId,
    'enrolment_id' => $enrolmentId,
    'admission_reference' => $admissionRef,
    'selected_course_name' => $selectedCourseName,
], 'Enquiry converted into admission.', 201);
