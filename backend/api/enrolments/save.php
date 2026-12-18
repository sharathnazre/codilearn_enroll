<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\CouponHelper;
use App\EnquiryHelper;
use App\EnrolmentHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-Only accounts cannot create or modify enrolments.', 403);
}

SchemaCompat::requireTable($pdo, 'crm_enrolments', 'Student Enrolment', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'create', 30);

// 1. Create Direct Enrolment OR Convert Existing Enquiry
if ($action === 'create' || $action === 'convert') {
    $enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : null;
    if ($enquiryId !== null && $enquiryId > 0) {
        Auth::requireAnyPermission($pdo, ['enrolments.create', 'enquiries.convert']);
    } else {
        Auth::requirePermission($pdo, 'enrolments.create');
        $enquiryId = null;
    }

    $enquiry = null;
    if ($enquiryId !== null) {
        $eqStmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
        $eqStmt->execute([':id' => $enquiryId]);
        $enquiry = $eqStmt->fetch();
        if (!$enquiry) {
            Response::error('Linked enquiry not found or archived.', 404);
        }

        // Record-level permission check when converting an enquiry
        if (!Auth::hasPermission($user, 'enquiries.view') && !Auth::hasPermission($user, 'enrolments.view')) {
            if ((int)$enquiry['assigned_counsellor_id'] !== (int)$user['id']) {
                Response::error('You are not authorized to convert this enquiry.', 403);
            }
        }

        $dupConv = $pdo->prepare("SELECT id, admission_number FROM crm_enrolments WHERE enquiry_id = :eid LIMIT 1");
        $dupConv->execute([':eid' => $enquiryId]);
        $existingEnrol = $dupConv->fetch();
        if ($existingEnrol) {
            Response::error(
                'This enquiry is already converted/enrolled under Admission #' . $existingEnrol['admission_number'] . '.',
                409,
                ['enrolment_id' => (int)$existingEnrol['id']]
            );
        }
    }

    $fullName = Validator::cleanString($body['full_name'] ?? ($enquiry['full_name'] ?? ''), 150);
    $mobile = Validator::cleanString($body['mobile_number'] ?? ($enquiry['mobile_number'] ?? ''), 20);
    $email = Validator::cleanString($body['email'] ?? ($enquiry['email'] ?? ''), 160);
    $altPhone = Validator::cleanString($body['alternate_phone'] ?? ($enquiry['alternate_phone'] ?? ''), 20);
    $address = Validator::cleanString($body['address'] ?? '', 1000);

    if ($fullName === '' || $mobile === '') {
        Response::error('Student full name and mobile number are required.', 422);
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        Response::error('Invalid email address format.', 422);
    }

    $courseId = isset($body['course_id']) && is_numeric($body['course_id']) ? (int)$body['course_id'] : null;
    $courseName = Validator::cleanString($body['course_name'] ?? '', 160);
    $durationLabel = Validator::cleanString($body['duration_label'] ?? '', 80);
    $trainingMode = Validator::cleanString($body['training_mode'] ?? ($enquiry['preferred_training_mode'] ?? 'Hybrid'), 20);

    if ($courseId !== null && $courseId > 0) {
        $cStmt = $pdo->prepare("SELECT id, name, duration, training_mode FROM crm_courses WHERE id = :cid AND deleted_at IS NULL LIMIT 1");
        $cStmt->execute([':cid' => $courseId]);
        $courseRow = $cStmt->fetch();
        if (!$courseRow) {
            Response::error('Selected course was not found.', 422);
        }
        $courseName = (string)$courseRow['name'];
        if ($durationLabel === '' && !empty($courseRow['duration'])) {
            $durationLabel = (string)$courseRow['duration'];
        }
        if (empty($body['training_mode']) && !empty($courseRow['training_mode'])) {
            $trainingMode = (string)$courseRow['training_mode'];
        }
    }
    if ($courseName === '') {
        Response::error('Please select a course for enrolment.', 422);
    }
    if (!in_array($trainingMode, ['Online', 'Offline', 'Hybrid'], true)) {
        $trainingMode = 'Hybrid';
    }

    $batchName = Validator::cleanString($body['batch_name'] ?? '', 120);
    $admissionDate = Validator::cleanString($body['admission_date'] ?? date('Y-m-d'), 20);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $admissionDate)) {
        Response::error('Admission date must be in YYYY-MM-DD format.', 422);
    }
    $startDate = Validator::cleanString($body['start_date'] ?? '', 20);
    $endDate = Validator::cleanString($body['end_date'] ?? '', 20);
    $startDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate) ? $startDate : null;
    $endDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $endDate) ? $endDate : null;

    $counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id'])
        ? (int)$body['counsellor_admin_id']
        : (!empty($enquiry['assigned_counsellor_id']) ? (int)$enquiry['assigned_counsellor_id'] : (int)$user['id']);
    $trainerId = isset($body['trainer_admin_id']) && is_numeric($body['trainer_admin_id']) && (int)$body['trainer_admin_id'] > 0
        ? (int)$body['trainer_admin_id']
        : null;

    $enrolStatus = Validator::cleanString($body['enrolment_status'] ?? 'Enrolled', 40);
    if (!in_array($enrolStatus, EnrolmentHelper::VALID_STATUSES, true)) {
        $enrolStatus = 'Enrolled';
    }
    $remarks = Validator::cleanString($body['remarks'] ?? '', 1500);

    // Duplicate mobile/email warning check unless explicitly confirmed
    $confirmDuplicate = !empty($body['confirm_duplicate']);
    if (!$confirmDuplicate) {
        $dups = EnrolmentHelper::findDuplicateStudents($pdo, $mobile, $email);
        if (!empty($dups)) {
            Response::error(
                'A student with this mobile number or email already exists in enrolments. Confirm to proceed anyway.',
                409,
                ['requires_confirmation' => true, 'duplicates' => $dups]
            );
        }
    }

    $admissionNumber = Validator::cleanString($body['admission_number'] ?? '', 64);
    if ($admissionNumber === '') {
        $admissionNumber = EnrolmentHelper::generateAdmissionNumber($pdo);
    } else {
        $numChk = $pdo->prepare("SELECT COUNT(*) FROM crm_enrolments WHERE admission_number = :num");
        $numChk->execute([':num' => $admissionNumber]);
        if ((int)$numChk->fetchColumn() > 0) {
            Response::error('Admission number already exists. Leave blank to auto-generate.', 409);
        }
    }

    // Enforce RBAC permissions for editing fee amounts, discounts, and custom installment schedules
    $canConfigureFees = Auth::hasPermission($user, 'fees.configure');
    $canApplyDiscount = Auth::hasAnyPermission($user, ['fees.discounts', 'fees.configure']);
    $canCustomizeSchedule = Auth::hasAnyPermission($user, ['fees.configure', 'fees.collect']);

    $feeOverrideFields = ['course_fee', 'registration_fee', 'admission_fee', 'additional_charges', 'tax_percent'];
    if (!$canConfigureFees) {
        foreach ($feeOverrideFields as $fk) {
            if (array_key_exists($fk, $body) && $body[$fk] !== null && $body[$fk] !== '') {
                Response::error('You do not have permission to edit fee structure amounts.', 403);
            }
        }
    }

    $requestedDiscount = isset($body['discount_amount']) && is_numeric($body['discount_amount']) ? (float)$body['discount_amount'] : 0.0;
    if ($requestedDiscount > 0 && !$canApplyDiscount) {
        Response::error('You do not have permission to apply fee discounts.', 403);
    }

    $requestedInstallments = isset($body['installments']) && is_array($body['installments']) ? $body['installments'] : [];
    if (!empty($requestedInstallments) && !$canCustomizeSchedule) {
        Response::error('You do not have permission to customize installment schedules.', 403);
    }

    $requestedPlan = Validator::cleanString($body['installment_plan'] ?? 'Full Payment', 40);
    if (!FeeHelper::isValidInstallmentPlan($requestedPlan)) {
        Response::error('Invalid installment plan selected.', 422);
    }

    $structure = FeeHelper::resolveCourseStructure($pdo, $courseId);
    if ($structure && empty($structure['installments_allowed']) && !$canConfigureFees) {
        $planCount = FeeHelper::parseInstallmentPlanCount($requestedPlan) ?? count($requestedInstallments);
        if ($planCount > 1) {
            Response::error('Installment plans are disabled for the selected course.', 422);
        }
    }

    // Validate discount rules if user specified a discount
    if ($requestedDiscount > 0) {
        if ($structure && (int)($structure['discount_eligible'] ?? 1) === 0 && ($user['role_slug'] ?? '') !== 'super_admin') {
            Response::error('Discounts are disabled for the selected course fee structure.', 422);
        }
        $grossEst = (float)($body['course_fee'] ?? ($structure['standard_fee'] ?? 0))
            + (float)($body['registration_fee'] ?? ($structure['registration_fee'] ?? 0))
            + (float)($body['admission_fee'] ?? ($structure['admission_fee'] ?? 0))
            + (float)($body['additional_charges'] ?? ($structure['additional_charges'] ?? 0));
        $maxPct = (float)($structure['max_discount_percent'] ?? 100);
        if ($grossEst > 0 && ($requestedDiscount / $grossEst) * 100 > $maxPct + 0.01 && ($user['role_slug'] ?? '') !== 'super_admin') {
            Response::error(sprintf('Discount exceeds maximum allowed limit of %.1f%% for this course.', $maxPct), 422);
        }
    }

    // Extract & validate optional Advance Payment Before Enrolment
    $advRaw = isset($body['advance_payment']) && is_array($body['advance_payment']) ? $body['advance_payment'] : [];
    $advAmountRaw = $advRaw['amount'] ?? ($body['advance_amount'] ?? 0);
    $advAmount = is_numeric($advAmountRaw) ? FeeHelper::roundMoney((float)$advAmountRaw) : 0.0;
    $advMethod = Validator::cleanString((string)($advRaw['payment_method'] ?? ($body['advance_payment_method'] ?? 'UPI')), 40);
    $advDate = Validator::cleanString((string)($advRaw['payment_date'] ?? ($body['advance_payment_date'] ?? $admissionDate)), 20);
    $advTxRef = Validator::cleanString((string)($advRaw['transaction_reference'] ?? ($body['advance_transaction_reference'] ?? '')), 120);
    $advNotes = Validator::cleanString((string)($advRaw['notes'] ?? ($body['advance_notes'] ?? '')), 500);
    $advReceivedById = isset($advRaw['received_by_admin_id']) && is_numeric($advRaw['received_by_admin_id'])
        ? (int)$advRaw['received_by_admin_id']
        : (isset($body['advance_received_by_admin_id']) && is_numeric($body['advance_received_by_admin_id']) ? (int)$body['advance_received_by_admin_id'] : (int)$user['id']);
    $advGatewayVerified = !empty($advRaw['gateway_verified']) || !empty($body['advance_gateway_verified']);
    $advIdempotencyKey = Validator::cleanString((string)($advRaw['idempotency_key'] ?? ($body['advance_idempotency_key'] ?? '')), 80);

    if ($advAmount < 0) {
        Response::error('Advance payment amount cannot be negative.', 422);
    }

    // Prevent duplicate enrolment + advance creation on retry
    if ($advIdempotencyKey !== '' && SchemaCompat::hasTable($pdo, 'crm_payments')) {
        $idemChk = $pdo->prepare(
            "SELECT p.id, p.student_fee_id, p.enrolment_id, p.receipt_number, p.verification_status, p.amount,
                    en.admission_number, en.enrolment_status, sf.final_payable, sf.outstanding_balance
             FROM crm_payments p
             INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
             INNER JOIN crm_student_fees sf ON sf.id = p.student_fee_id
             WHERE p.idempotency_key = :ik
             LIMIT 1"
        );
        $idemChk->execute([':ik' => $advIdempotencyKey]);
        if ($dupAdv = $idemChk->fetch()) {
            Response::ok([
                'id' => (int)$dupAdv['enrolment_id'],
                'admission_number' => (string)$dupAdv['admission_number'],
                'enrolment_status' => (string)$dupAdv['enrolment_status'],
                'student_fee_id' => (int)$dupAdv['student_fee_id'],
                'final_payable' => (float)$dupAdv['final_payable'],
                'verified_advance_paid' => $dupAdv['verification_status'] === 'Verified' ? (float)$dupAdv['amount'] : 0.0,
                'remaining_balance' => (float)$dupAdv['outstanding_balance'],
                'advance_payment_id' => (int)$dupAdv['id'],
                'advance_receipt_number' => (string)$dupAdv['receipt_number'],
                'advance_verification_status' => (string)$dupAdv['verification_status'],
                'duplicate_prevented' => true,
            ], 'Enrolment and advance payment already recorded.');
        }
    }

    if ($advAmount > 0 && !Auth::hasPermission($user, 'fees.collect')) {
        Response::error('You do not have permission (fees.collect) to collect advance payments.', 403);
    }

    $effCourseFee = $canConfigureFees && isset($body['course_fee']) && is_numeric($body['course_fee'])
        ? (float)$body['course_fee']
        : (float)($structure['standard_fee'] ?? 0.0);
    $effRegFee = $canConfigureFees && isset($body['registration_fee']) && is_numeric($body['registration_fee'])
        ? (float)$body['registration_fee']
        : (float)($structure['registration_fee'] ?? 0.0);
    $effAdmFee = $canConfigureFees && isset($body['admission_fee']) && is_numeric($body['admission_fee'])
        ? (float)$body['admission_fee']
        : (float)($structure['admission_fee'] ?? 0.0);
    $effAddFee = $canConfigureFees && isset($body['additional_charges']) && is_numeric($body['additional_charges'])
        ? (float)$body['additional_charges']
        : (float)($structure['additional_charges'] ?? 0.0);
    $manualDiscount = $canApplyDiscount ? max(0.0, $requestedDiscount) : 0.0;
    $effTaxPct = $canConfigureFees && isset($body['tax_percent']) && is_numeric($body['tax_percent'])
        ? (float)$body['tax_percent']
        : (float)($structure['tax_percent'] ?? 0.0);

    $grossFeeEst = FeeHelper::roundMoney($effCourseFee + $effRegFee + $effAdmFee + $effAddFee);

    // Optional Coupon / Special Offer validation (strictly gated by coupons.assign)
    $selectedCouponId = isset($body['coupon_id']) && is_numeric($body['coupon_id']) && (int)$body['coupon_id'] > 0
        ? (int)$body['coupon_id']
        : null;
    $requestedCouponCode = $selectedCouponId === null && !empty($body['coupon_code'])
        ? CouponHelper::normalizeCode((string)$body['coupon_code'])
        : '';
    $inlineIndividual = isset($body['inline_individual_coupon']) && is_array($body['inline_individual_coupon'])
        ? $body['inline_individual_coupon']
        : null;
    $assignCouponOnly = !empty($body['assign_coupon_only']) || !empty($body['assign_only']);
    $couponDiscount = 0.0;
    $selectedCouponRow = null;
    $validatedInlineCoupon = null;
    $appliedCouponMeta = null;
    $couponTermsOverride = Validator::cleanString((string)($body['coupon_terms'] ?? ''), 1500);
    $sendOfferEmail = !empty($body['send_offer_email']);

    if ($selectedCouponId !== null || $requestedCouponCode !== '' || $inlineIndividual !== null) {
        if (!Auth::hasPermission($user, 'coupons.assign')) {
            Response::error('You do not have permission (coupons.assign) to apply or assign coupons or scholarship offers.', 403);
        }
        if (!CouponHelper::tablesReady($pdo)) {
            Response::error('Coupon & Referral tables are not initialized yet. Run Database Diagnostics migrations first.', 503);
        }
        CouponHelper::ensureManualWorkflowSchema($pdo);
        if ($selectedCouponId !== null || $requestedCouponCode !== '') {
            if ($selectedCouponId !== null) {
                $cpStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE id = :id LIMIT 1");
                $cpStmt->execute([':id' => $selectedCouponId]);
            } else {
                $cpStmt = $pdo->prepare("SELECT * FROM crm_coupons WHERE coupon_code = :cc LIMIT 1");
                $cpStmt->execute([':cc' => $requestedCouponCode]);
            }
            $selectedCouponRow = $cpStmt->fetch() ?: null;
            if (!$selectedCouponRow) {
                Response::error('Selected coupon or offer was not found.', 404);
            }
            $selectedCouponId = (int)$selectedCouponRow['id'];
            $discountBaseEst = max(0.0, FeeHelper::roundMoney($grossFeeEst - $manualDiscount));
            $cpCheck = CouponHelper::validateCouponForEnrolment($pdo, $selectedCouponRow, [
                'course_id' => $courseId,
                'mobile_number' => $mobile,
                'email' => $email,
                'enquiry_id' => $enquiryId,
                'gross_fee' => $discountBaseEst,
                'manual_discount_amount' => $manualDiscount,
                'other_discount_amount' => $manualDiscount,
            ]);
            if (empty($cpCheck['ok'])) {
                Response::error((string)($cpCheck['error'] ?? 'Selected coupon is not eligible for this enrolment.'), 422);
            }
            $couponDiscount = min($discountBaseEst, FeeHelper::roundMoney((float)$cpCheck['discount_amount']));
            $appliedCouponMeta = [
                'coupon_code' => (string)$selectedCouponRow['coupon_code'],
                'coupon_name' => (string)$selectedCouponRow['coupon_name'],
                'discount_type' => (string)$selectedCouponRow['discount_type'],
                'discount_value' => (float)$selectedCouponRow['discount_value'],
                'discount_amount' => $couponDiscount,
            ];
        } else {
            if (!Auth::hasPermission($user, 'coupons.create')) {
                Response::error('You do not have permission (coupons.create) to create custom individual student coupons.', 403);
            }
            $inName = Validator::cleanString((string)($inlineIndividual['coupon_name'] ?? 'Individual Admission Offer'), 140);
            $inType = Validator::cleanString((string)($inlineIndividual['discount_type'] ?? 'Fixed Amount'), 20);
            $inVal = isset($inlineIndividual['discount_value']) && is_numeric($inlineIndividual['discount_value'])
                ? (float)$inlineIndividual['discount_value']
                : 0.0;
            $inMaxCap = isset($inlineIndividual['max_discount_amount']) && is_numeric($inlineIndividual['max_discount_amount']) && (float)$inlineIndividual['max_discount_amount'] > 0
                ? (float)$inlineIndividual['max_discount_amount']
                : null;
            $inValidUntil = Validator::cleanString((string)($inlineIndividual['valid_until'] ?? ''), 20);
            $inValidUntil = preg_match('/^\d{4}-\d{2}-\d{2}$/', $inValidUntil) ? $inValidUntil : null;
            $inCombinable = !empty($inlineIndividual['combinable_with_other_discounts']) ? 1 : 0;
            $inTerms = Validator::cleanString((string)($inlineIndividual['terms_conditions'] ?? $couponTermsOverride), 1500);
            $inCode = CouponHelper::normalizeCode((string)($inlineIndividual['coupon_code'] ?? ''));

            if (!in_array($inType, CouponHelper::DISCOUNT_TYPES, true) || $inVal <= 0) {
                Response::error('Individual student coupon requires a valid discount_type and positive discount_value.', 422);
            }
            if ($inType === 'Percentage' && $inVal > 100) {
                Response::error('Percentage coupon discount cannot exceed 100%.', 422);
            }
            if ($manualDiscount > 0.009 && $inCombinable === 0) {
                Response::error('This individual coupon is configured not to combine with additional manual discounts.', 422);
            }
            if ($inCode !== '') {
                $dupCodeStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_coupons WHERE coupon_code = :c");
                $dupCodeStmt->execute([':c' => $inCode]);
                if ((int)$dupCodeStmt->fetchColumn() > 0) {
                    Response::error("Coupon code {$inCode} already exists.", 409);
                }
            }
            $discountBaseEst = max(0.0, FeeHelper::roundMoney($grossFeeEst - $manualDiscount));
            $tmpCoupon = [
                'discount_type' => $inType,
                'discount_value' => $inVal,
                'max_discount_amount' => $inMaxCap,
                'min_eligible_fee' => 0,
            ];
            $inCalc = CouponHelper::calculateDiscountForFee($tmpCoupon, $discountBaseEst);
            if (empty($inCalc['ok'])) {
                Response::error((string)($inCalc['error'] ?? 'Unable to compute individual coupon discount.'), 422);
            }
            $couponDiscount = min($discountBaseEst, FeeHelper::roundMoney((float)$inCalc['discount_amount']));
            $validatedInlineCoupon = [
                'coupon_code' => $inCode,
                'coupon_name' => $inName !== '' ? $inName : 'Individual Admission Offer',
                'discount_type' => $inType,
                'discount_value' => $inVal,
                'max_discount_amount' => $inMaxCap,
                'valid_until' => $inValidUntil,
                'combinable_with_other_discounts' => $inCombinable,
                'terms_conditions' => $inTerms,
            ];
            $appliedCouponMeta = [
                'coupon_code' => $inCode !== '' ? $inCode : 'INDIVIDUAL',
                'coupon_name' => $validatedInlineCoupon['coupon_name'],
                'discount_type' => $inType,
                'discount_value' => $inVal,
                'discount_amount' => $couponDiscount,
            ];
        }
    }

    // Apply coupon discount during enrolment creation unless caller explicitly requested assign_coupon_only
    $applyCouponInEnrolment = !$assignCouponOnly && $couponDiscount > 0.009;
    $appliedCouponDiscount = $applyCouponInEnrolment ? $couponDiscount : 0.0;
    $effDiscount = min($grossFeeEst, FeeHelper::roundMoney($manualDiscount + $appliedCouponDiscount));
    $estBreakdown = FeeHelper::computeBreakdown($effCourseFee, $effRegFee, $effAdmFee, $effAddFee, $effDiscount, $effTaxPct);
    $preCouponEst = FeeHelper::computeBreakdown($effCourseFee, $effRegFee, $effAdmFee, $effAddFee, $manualDiscount, $effTaxPct);
    $estBreakdown['manual_discount'] = $manualDiscount;
    $estBreakdown['original_total_fee'] = $preCouponEst['final_payable'];
    if ($advAmount > $estBreakdown['final_payable'] + 0.01) {
        Response::error(
            sprintf('Advance payment (%.2f) cannot exceed Final Payable fee (%.2f).', $advAmount, $estBreakdown['final_payable']),
            422
        );
    }

    $rules = FeeHelper::getAdmissionRules($pdo);
    $saveAsPending = !empty($body['save_as_pending']);
    $advWillBePending = ($advAmount > 0 && $advMethod === 'Payment Gateway' && (!$advGatewayVerified || $advTxRef === ''));

    if ($saveAsPending || $advWillBePending) {
        $enrolStatus = 'Admission Pending';
    } elseif (!empty($rules['require_advance_for_enrolment']) && $estBreakdown['final_payable'] > 0 && $advAmount <= 0 && $enrolStatus !== 'Admission Pending') {
        Response::error(
            'Advance payment is required to confirm enrolment under Admissions Rules. Collect an advance payment or choose "Save as Pending Admission".',
            422
        );
    } elseif ($advAmount > 0 && !$advWillBePending && $enrolStatus === 'Admission Pending' && !empty($rules['auto_confirm_on_advance_payment'])) {
        $enrolStatus = 'Enrolled';
    }

    $assignedCouponResult = null;
    $finalEnrolStatus = $enrolStatus;
    $explicitReferralCode = isset($body['referral_code']) ? Validator::cleanString((string)$body['referral_code'], 64) : null;

    $pdo->beginTransaction();
    try {
        $admissionId = null;
        if ($enquiryId !== null) {
            $admCheck = $pdo->prepare("SELECT id FROM crm_admissions WHERE enquiry_id = :eid LIMIT 1");
            $admCheck->execute([':eid' => $enquiryId]);
            $existingAdmId = $admCheck->fetchColumn();
            if ($existingAdmId) {
                $admissionId = (int)$existingAdmId;
            } else {
                $admIns = $pdo->prepare(
                    "INSERT INTO crm_admissions (enquiry_id, admission_reference, selected_course_id, selected_course_name, fee_quoted, converted_by_admin_id, remarks)
                     VALUES (:eid, :ref, :cid, :cname, :fee, :aid, :rem)"
                );
                $admIns->execute([
                    ':eid' => $enquiryId,
                    ':ref' => $admissionNumber,
                    ':cid' => $courseId,
                    ':cname' => $courseName,
                    ':fee' => isset($body['course_fee']) && is_numeric($body['course_fee']) ? (float)$body['course_fee'] : null,
                    ':aid' => (int)$user['id'],
                    ':rem' => $remarks !== '' ? $remarks : null,
                ]);
                $admissionId = (int)$pdo->lastInsertId();
            }

            $convertedStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'converted', 'Converted');
            $pdo->prepare("UPDATE crm_enquiries SET status_id = :sid, status_name = :sname WHERE id = :eid")
                ->execute([
                    ':sid' => $convertedStatus['status_id'],
                    ':sname' => $convertedStatus['status_name'],
                    ':eid' => $enquiryId,
                ]);
        }

        $ins = $pdo->prepare(
            "INSERT INTO crm_enrolments (
                admission_number, enquiry_id, admission_id, full_name, email, mobile_number,
                alternate_phone, address, course_id, course_name, batch_name, training_mode,
                admission_date, start_date, end_date, duration_label,
                counsellor_admin_id, trainer_admin_id, enrolment_status, remarks, created_by_admin_id
             ) VALUES (
                :adm_num, :eid, :aid, :fn, :em, :mob,
                :alt, :addr, :cid, :cname, :batch, :mode,
                :adate, :sdate, :edate, :dur,
                :cns, :trn, :est, :rem, :by_id
             )"
        );
        $ins->execute([
            ':adm_num' => $admissionNumber,
            ':eid' => $enquiryId,
            ':aid' => $admissionId,
            ':fn' => $fullName,
            ':em' => $email !== '' ? $email : null,
            ':mob' => $mobile,
            ':alt' => $altPhone !== '' ? $altPhone : null,
            ':addr' => $address !== '' ? $address : null,
            ':cid' => $courseId,
            ':cname' => $courseName,
            ':batch' => $batchName !== '' ? $batchName : null,
            ':mode' => $trainingMode,
            ':adate' => $admissionDate,
            ':sdate' => $startDate,
            ':edate' => $endDate,
            ':dur' => $durationLabel !== '' ? $durationLabel : null,
            ':cns' => $counsellorId > 0 ? $counsellorId : null,
            ':trn' => $trainerId,
            ':est' => $enrolStatus,
            ':rem' => $remarks !== '' ? $remarks : null,
            ':by_id' => (int)$user['id'],
        ]);
        $enrolmentId = (int)$pdo->lastInsertId();

        $feeMeta = [];
        $studentFeeId = FeeHelper::createStudentFeeAccount($pdo, $enrolmentId, [
            'course_id' => $courseId,
            'course_fee' => $canConfigureFees ? ($body['course_fee'] ?? null) : null,
            'registration_fee' => $canConfigureFees ? ($body['registration_fee'] ?? null) : null,
            'admission_fee' => $canConfigureFees ? ($body['admission_fee'] ?? null) : null,
            'additional_charges' => $canConfigureFees ? ($body['additional_charges'] ?? null) : null,
            'discount_amount' => $effDiscount,
            'coupon_adjustment' => $applyCouponInEnrolment ? $appliedCouponMeta : null,
            'tax_percent' => $canConfigureFees ? ($body['tax_percent'] ?? null) : null,
            'installment_plan' => $requestedPlan,
            'installments' => $canCustomizeSchedule ? $requestedInstallments : [],
            'installment_start_date' => $canCustomizeSchedule ? ($body['installment_start_date'] ?? null) : null,
            'interval_days' => $canCustomizeSchedule ? ($body['interval_days'] ?? 0) : 0,
            'admission_date' => $admissionDate,
            'fee_notes' => $body['fee_notes'] ?? '',
            'advance_payment' => $advAmount > 0 ? [
                'amount' => $advAmount,
                'payment_date' => $advDate,
                'payment_method' => $advMethod,
                'transaction_reference' => $advTxRef,
                'notes' => $advNotes,
                'received_by_admin_id' => $advReceivedById,
                'gateway_verified' => $advGatewayVerified,
                'idempotency_key' => $advIdempotencyKey,
            ] : null,
        ], (int)$user['id'], $feeMeta);

        // Read authoritative post-payment enrolment status (advance payment may have auto-confirmed Pending -> Enrolled)
        $statusChkStmt = $pdo->prepare("SELECT enrolment_status FROM crm_enrolments WHERE id = :id LIMIT 1");
        $statusChkStmt->execute([':id' => $enrolmentId]);
        $finalEnrolStatus = (string)($statusChkStmt->fetchColumn() ?: $enrolStatus);

        // Persist inline individual student coupon if requested, then assign/apply coupon snapshot
        if ($validatedInlineCoupon !== null) {
            $genCode = $validatedInlineCoupon['coupon_code'] !== ''
                ? $validatedInlineCoupon['coupon_code']
                : CouponHelper::generateUniqueCouponCode($pdo, 'IND');
            $cIns = $pdo->prepare(
                "INSERT INTO crm_coupons (
                    coupon_code, coupon_name, category, discount_type, discount_value,
                    max_discount_amount, min_eligible_fee, applicable_course_ids_json,
                    target_enquiry_id, target_student_mobile, target_student_email,
                    valid_from, valid_until, usage_limit, used_count,
                    combinable_with_other_discounts, status, terms_conditions, created_by_admin_id
                 ) VALUES (
                    :code, :name, 'Individual', :dtype, :dval,
                    :mcap, 0.00, :courses,
                    :teid, :tmob, :temail,
                    CURDATE(), :vuntil, 1, 0,
                    :comb, 'Active', :terms, :by_id
                 )"
            );
            $cIns->execute([
                ':code' => $genCode,
                ':name' => $validatedInlineCoupon['coupon_name'],
                ':dtype' => $validatedInlineCoupon['discount_type'],
                ':dval' => $validatedInlineCoupon['discount_value'],
                ':mcap' => $validatedInlineCoupon['max_discount_amount'],
                ':courses' => $courseId ? json_encode([$courseId]) : null,
                ':teid' => $enquiryId,
                ':tmob' => Validator::normalizeIndianMobile($mobile) ?: $mobile,
                ':temail' => $email !== '' ? strtolower($email) : null,
                ':vuntil' => $validatedInlineCoupon['valid_until'],
                ':comb' => $validatedInlineCoupon['combinable_with_other_discounts'],
                ':terms' => $validatedInlineCoupon['terms_conditions'] !== '' ? $validatedInlineCoupon['terms_conditions'] : null,
                ':by_id' => (int)$user['id'],
            ]);
            $selectedCouponId = (int)$pdo->lastInsertId();
            if ($applyCouponInEnrolment && SchemaCompat::hasTable($pdo, 'crm_fee_adjustments')) {
                $pdo->prepare(
                    "UPDATE crm_fee_adjustments
                     SET reason = :rsn
                     WHERE student_fee_id = :sfid AND reason LIKE '[Coupon Applied: INDIVIDUAL]%'"
                )->execute([
                    ':rsn' => substr(sprintf('[Coupon Applied: %s] %s', $genCode, $validatedInlineCoupon['coupon_name']), 0, 500),
                    ':sfid' => $studentFeeId,
                ]);
            }
            CouponHelper::logAudit(
                $pdo,
                $selectedCouponId,
                null,
                null,
                $enrolmentId,
                'admin',
                (int)$user['id'],
                'individual_coupon_created',
                "Created single-use individual coupon {$genCode} during enrolment."
            );
        }

        if ($selectedCouponId !== null && $couponDiscount > 0) {
            $assignedCouponResult = CouponHelper::assignCouponInTx(
                $pdo,
                $selectedCouponId,
                $enrolmentId,
                $studentFeeId,
                $enquiryId,
                $estBreakdown,
                $couponDiscount,
                (int)$user['id'],
                $applyCouponInEnrolment,
                $couponTermsOverride !== '' ? $couponTermsOverride : null
            );
        }

        if (in_array($finalEnrolStatus, CouponHelper::CONFIRMED_ENROLMENT_STATUSES, true)) {
            CouponHelper::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);
            CouponHelper::onEnrolmentConfirmedInTx($pdo, $enrolmentId, (int)$user['id']);
        } elseif ($enquiryId !== null && SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
            $pdo->prepare(
                "UPDATE crm_coupon_invitations
                 SET enrolment_id = COALESCE(enrolment_id, :enid),
                     assignment_id = COALESCE(assignment_id, :aid)
                 WHERE enquiry_id = :eid AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Removed','Accepted','Pending Enrolment','Reserved')"
            )->execute([
                ':enid' => $enrolmentId,
                ':aid' => $assignedCouponResult ? (int)$assignedCouponResult['assignment_id'] : null,
                ':eid' => $enquiryId,
            ]);
            if ($assignedCouponResult === null) {
                CouponHelper::syncLinkedInvitationToAssignmentInTx($pdo, $enrolmentId);
            }
        }

        // Sync referral attribution from enquiry or explicit referral code (NEVER grants discount)
        CouponHelper::syncReferralFromEnquiryOnEnrol(
            $pdo,
            (int)($enquiryId ?? 0),
            $enrolmentId,
            $finalEnrolStatus,
            $explicitReferralCode
        );

        if ($enquiryId !== null) {
            Auth::logActivity(
                $pdo,
                $enquiryId,
                (int)$user['id'],
                $finalEnrolStatus === 'Admission Pending' ? 'admission_pending_created' : 'converted_to_enrolment',
                $finalEnrolStatus === 'Admission Pending'
                    ? "Saved pending admission {$admissionNumber} for {$courseName}"
                    : "Enrolled as {$admissionNumber} in {$courseName}"
            );
        }

        Auth::auditLog($pdo, (int)$user['id'], 'enrolments', $enquiryId ? 'converted_from_enquiry' : 'created_direct', $enrolmentId, null, [
            'admission_number' => $admissionNumber,
            'enquiry_id' => $enquiryId,
            'course_name' => $courseName,
            'enrolment_status' => $finalEnrolStatus,
            'student_fee_id' => $studentFeeId,
            'advance_amount' => $advAmount,
            'advance_receipt_number' => $feeMeta['advance_receipt_number'] ?? null,
            'assigned_coupon' => $assignedCouponResult,
        ]);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    if ($assignedCouponResult !== null && $sendOfferEmail && SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
        try {
            $enRowStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
            $enRowStmt->execute([':id' => $enrolmentId]);
            $enRowData = $enRowStmt->fetch();
            $asRowStmt = $pdo->prepare("SELECT * FROM crm_coupon_assignments WHERE id = :id LIMIT 1");
            $asRowStmt->execute([':id' => (int)$assignedCouponResult['assignment_id']]);
            $asRowData = $asRowStmt->fetch();
            if ($enRowData && $asRowData) {
                CouponHelper::notifyStudentOfferEmail($pdo, $enRowData, $asRowData, null);
            }
        } catch (\Throwable $ignored) {
        }
    }

    $msg = 'Student enrolment created successfully.';
    if ($advWillBePending) {
        $msg = 'Student saved as Admission Pending until Gateway advance payment reference is verified.';
    } elseif (!empty($feeMeta['advance_receipt_number'])) {
        $msg = sprintf('Student enrolled and advance receipt #%s generated.', $feeMeta['advance_receipt_number']);
    } elseif ($finalEnrolStatus === 'Admission Pending') {
        $msg = 'Student saved as Admission Pending. Collect advance payment anytime to confirm enrolment.';
    }

    Response::ok([
        'id' => $enrolmentId,
        'admission_number' => $admissionNumber,
        'enrolment_status' => $finalEnrolStatus,
        'student_fee_id' => $studentFeeId,
        'final_payable' => $feeMeta['final_payable'] ?? $estBreakdown['final_payable'],
        'verified_advance_paid' => $feeMeta['verified_advance_paid'] ?? 0.0,
        'remaining_balance' => $feeMeta['remaining_balance'] ?? $estBreakdown['final_payable'],
        'advance_payment_id' => $feeMeta['advance_payment_id'] ?? null,
        'advance_receipt_number' => $feeMeta['advance_receipt_number'] ?? null,
        'advance_verification_status' => $feeMeta['advance_verification_status'] ?? null,
        'assigned_coupon' => $assignedCouponResult,
    ], $msg, 201);
}

// 2. Update Enrolment Details / Status / Trainer
if ($action === 'update') {
    $id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
    if ($id <= 0) {
        Response::error('Valid enrolment ID is required.', 422);
    }

    $curStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
    $curStmt->execute([':id' => $id]);
    $existing = $curStmt->fetch();
    if (!$existing) {
        Response::error('Student enrolment not found.', 404);
    }

    if (!EnrolmentHelper::canAccessEnrolment($user, $existing, 'edit')) {
        Response::error('You are not authorized to update this enrolment.', 403);
    }

    $isTrainer = (($user['role_slug'] ?? '') === 'trainer');
    $newStatus = isset($body['enrolment_status'])
        ? Validator::cleanString($body['enrolment_status'], 40)
        : (string)$existing['enrolment_status'];
    if (!in_array($newStatus, EnrolmentHelper::VALID_STATUSES, true)) {
        Response::error('Invalid enrolment status.', 422);
    }

    if ($newStatus === 'Cancelled' && !EnrolmentHelper::canAccessEnrolment($user, $existing, 'delete')) {
        Response::error('You do not have permission to cancel enrolments.', 403);
    }

    if ($isTrainer) {
        // Trainers can only update academic progress, batch, dates, and remarks
        $batchName = array_key_exists('batch_name', $body) ? Validator::cleanString($body['batch_name'], 120) : (string)($existing['batch_name'] ?? '');
        $remarks = array_key_exists('remarks', $body) ? Validator::cleanString($body['remarks'], 1500) : (string)($existing['remarks'] ?? '');
        $startDate = array_key_exists('start_date', $body) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['start_date'])
            ? (string)$body['start_date']
            : ($existing['start_date'] ?: null);
        $endDate = array_key_exists('end_date', $body) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['end_date'])
            ? (string)$body['end_date']
            : ($existing['end_date'] ?: null);

        $upd = $pdo->prepare(
            "UPDATE crm_enrolments
             SET enrolment_status = :est, batch_name = :batch, start_date = :sd, end_date = :ed, remarks = :rem
             WHERE id = :id"
        );
        $upd->execute([
            ':est' => $newStatus,
            ':batch' => $batchName !== '' ? $batchName : null,
            ':sd' => $startDate,
            ':ed' => $endDate,
            ':rem' => $remarks !== '' ? $remarks : null,
            ':id' => $id,
        ]);

        Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'trainer_progress_updated', $id, [
            'enrolment_status' => $existing['enrolment_status'],
            'batch_name' => $existing['batch_name'],
        ], [
            'enrolment_status' => $newStatus,
            'batch_name' => $batchName,
        ]);

        Response::ok(['id' => $id, 'enrolment_status' => $newStatus], 'Student training progress updated.');
    }

    // Full edit by Super Admin / Admin / Admission Officer / Authorized User
    $fullName = array_key_exists('full_name', $body) ? Validator::cleanString($body['full_name'], 150) : (string)$existing['full_name'];
    $mobile = array_key_exists('mobile_number', $body) ? Validator::cleanString($body['mobile_number'], 20) : (string)$existing['mobile_number'];
    $email = array_key_exists('email', $body) ? Validator::cleanString($body['email'], 160) : (string)($existing['email'] ?? '');
    $altPhone = array_key_exists('alternate_phone', $body) ? Validator::cleanString($body['alternate_phone'], 20) : (string)($existing['alternate_phone'] ?? '');
    $address = array_key_exists('address', $body) ? Validator::cleanString($body['address'], 1000) : (string)($existing['address'] ?? '');
    $batchName = array_key_exists('batch_name', $body) ? Validator::cleanString($body['batch_name'], 120) : (string)($existing['batch_name'] ?? '');
    $durationLabel = array_key_exists('duration_label', $body) ? Validator::cleanString($body['duration_label'], 80) : (string)($existing['duration_label'] ?? '');
    $trainingMode = array_key_exists('training_mode', $body) ? Validator::cleanString($body['training_mode'], 20) : (string)$existing['training_mode'];
    if (!in_array($trainingMode, ['Online', 'Offline', 'Hybrid'], true)) {
        $trainingMode = (string)$existing['training_mode'];
    }
    $remarks = array_key_exists('remarks', $body) ? Validator::cleanString($body['remarks'], 1500) : (string)($existing['remarks'] ?? '');

    $startDate = array_key_exists('start_date', $body)
        ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['start_date']) ? (string)$body['start_date'] : null)
        : ($existing['start_date'] ?: null);
    $endDate = array_key_exists('end_date', $body)
        ? (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$body['end_date']) ? (string)$body['end_date'] : null)
        : ($existing['end_date'] ?: null);

    $counsellorId = array_key_exists('counsellor_admin_id', $body)
        ? (is_numeric($body['counsellor_admin_id']) && (int)$body['counsellor_admin_id'] > 0 ? (int)$body['counsellor_admin_id'] : null)
        : ($existing['counsellor_admin_id'] ? (int)$existing['counsellor_admin_id'] : null);
    $trainerId = array_key_exists('trainer_admin_id', $body)
        ? (is_numeric($body['trainer_admin_id']) && (int)$body['trainer_admin_id'] > 0 ? (int)$body['trainer_admin_id'] : null)
        : ($existing['trainer_admin_id'] ? (int)$existing['trainer_admin_id'] : null);

    if ($fullName === '' || $mobile === '') {
        Response::error('Student name and mobile number cannot be empty.', 422);
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        Response::error('Invalid email address format.', 422);
    }

    $pdo->beginTransaction();
    try {
        $upd = $pdo->prepare(
            "UPDATE crm_enrolments
             SET full_name = :fn, email = :em, mobile_number = :mob, alternate_phone = :alt,
                 address = :addr, batch_name = :batch, training_mode = :mode,
                 start_date = :sd, end_date = :ed, duration_label = :dur,
                 counsellor_admin_id = :cns, trainer_admin_id = :trn,
                 enrolment_status = :est, remarks = :rem
             WHERE id = :id"
        );
        $upd->execute([
            ':fn' => $fullName,
            ':em' => $email !== '' ? $email : null,
            ':mob' => $mobile,
            ':alt' => $altPhone !== '' ? $altPhone : null,
            ':addr' => $address !== '' ? $address : null,
            ':batch' => $batchName !== '' ? $batchName : null,
            ':mode' => $trainingMode,
            ':sd' => $startDate,
            ':ed' => $endDate,
            ':dur' => $durationLabel !== '' ? $durationLabel : null,
            ':cns' => $counsellorId,
            ':trn' => $trainerId,
            ':est' => $newStatus,
            ':rem' => $remarks !== '' ? $remarks : null,
            ':id' => $id,
        ]);

        if ($newStatus !== $existing['enrolment_status']) {
            if (in_array($newStatus, CouponHelper::CONFIRMED_ENROLMENT_STATUSES, true)) {
                CouponHelper::onEnrolmentConfirmedInTx($pdo, $id, (int)$user['id']);
            } elseif (in_array($newStatus, ['Cancelled', 'Dropped Out'], true) && CouponHelper::tablesReady($pdo)) {
                $autoReason = "Enrolment marked {$newStatus}";
                $pendingAssStmt = $pdo->prepare(
                    "SELECT id FROM crm_coupon_assignments
                     WHERE enrolment_id = :enid AND status IN ('Assigned','Viewed','Applied','Accepted','Pending Enrolment')"
                );
                $pendingAssStmt->execute([':enid' => $id]);
                foreach ($pendingAssStmt->fetchAll(\PDO::FETCH_COLUMN) as $pendingAid) {
                    CouponHelper::revokeAssignmentInTx($pdo, (int)$pendingAid, (int)$user['id'], $autoReason, $id);
                }
                if (SchemaCompat::hasTable($pdo, 'crm_coupon_invitations')) {
                    $pdo->prepare(
                        "UPDATE crm_coupon_invitations
                         SET status = 'Revoked',
                             revoked_by_admin_id = :aid,
                             revoked_at = NOW(),
                             revoke_reason = :rsn,
                             discount_applied = 0,
                             discount_amount_snapshot = 0.00,
                             final_payable_snapshot = original_fee_snapshot
                         WHERE enrolment_id = :enid
                           AND status IN ('Assigned','Link Generated','Link Sent','Viewed','Pending Application','Applied','Accepted','Pending Enrolment','Reserved')"
                    )->execute([
                        ':aid' => (int)$user['id'],
                        ':rsn' => $autoReason,
                        ':enid' => $id,
                    ]);
                }
                if (SchemaCompat::hasTable($pdo, 'crm_referral_attributions')) {
                    $pdo->prepare(
                        "UPDATE crm_referral_attributions
                         SET status = 'Cancelled'
                         WHERE enrolment_id = :enid AND status <> 'Confirmed'"
                    )->execute([':enid' => $id]);
                }
            }

            if (SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
                $sfId = $pdo->prepare("SELECT id FROM crm_student_fees WHERE enrolment_id = :enid LIMIT 1");
                $sfId->execute([':enid' => $id]);
                $foundSfId = $sfId->fetchColumn();
                if ($foundSfId) {
                    FeeHelper::recalculateStudentFee($pdo, (int)$foundSfId);
                }
            }
        }

        if (!empty($existing['enquiry_id']) && $newStatus !== $existing['enrolment_status']) {
            Auth::logActivity(
                $pdo,
                (int)$existing['enquiry_id'],
                (int)$user['id'],
                'enrolment_status_updated',
                "Enrolment {$existing['admission_number']} status changed to {$newStatus}"
            );
        }

        Auth::auditLog($pdo, (int)$user['id'], 'enrolments', 'updated', $id, [
            'full_name' => $existing['full_name'],
            'enrolment_status' => $existing['enrolment_status'],
            'batch_name' => $existing['batch_name'],
            'trainer_admin_id' => $existing['trainer_admin_id'],
        ], [
            'full_name' => $fullName,
            'enrolment_status' => $newStatus,
            'batch_name' => $batchName,
            'trainer_admin_id' => $trainerId,
        ]);

        $pdo->commit();
    } catch (\Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    Response::ok(['id' => $id, 'enrolment_status' => $newStatus], 'Student enrolment updated successfully.');
}

Response::error('Unsupported action.', 422);
