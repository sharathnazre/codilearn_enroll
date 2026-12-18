<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['fees.view', 'fees.reports']);

SchemaCompat::requireTable($pdo, 'crm_payments', 'Fee Receipts', 'v2026_12_16_0008');

$paymentId = isset($_GET['payment_id']) && is_numeric($_GET['payment_id']) ? (int)$_GET['payment_id'] : 0;
if ($paymentId <= 0) {
    Response::error('Valid payment_id is required.', 422);
}

$stmt = $pdo->prepare(
    "SELECT p.*,
            sf.course_fee, sf.registration_fee, sf.admission_fee, sf.additional_charges,
            sf.discount_amount, sf.tax_percent, sf.tax_amount, sf.final_payable,
            sf.total_paid, sf.total_refunded, sf.outstanding_balance, sf.fee_status,
            en.admission_number, en.enquiry_id, en.full_name AS student_name, en.mobile_number AS student_mobile,
            en.email AS student_email, en.course_name, en.batch_name, en.admission_date, en.enrolment_status,
            en.counsellor_admin_id, en.trainer_admin_id, en.created_by_admin_id,
            eq.enquiry_code,
            fi.title AS installment_title, fi.installment_number,
            rec.full_name AS received_by_name
     FROM crm_payments p
     INNER JOIN crm_student_fees sf ON sf.id = p.student_fee_id
     INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
     LEFT JOIN crm_enquiries eq ON eq.id = en.enquiry_id
     LEFT JOIN crm_fee_installments fi ON fi.id = p.installment_id
     LEFT JOIN crm_admins rec ON rec.id = p.received_by_admin_id
     WHERE p.id = :pid
     LIMIT 1"
);
$stmt->execute([':pid' => $paymentId]);
$row = $stmt->fetch();

if (!$row) {
    Response::error('Payment receipt not found.', 404);
}

if (!Auth::hasPermission($user, 'enrolments.view') && !Auth::hasPermission($user, 'fees.reports')) {
    if (!EnrolmentHelper::isAssignedToUser($user, $row)) {
        Response::error('You are not authorized to view this receipt.', 403);
    }
}

$hasPaymentType = SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
$totalAdvancePaid = 0.0;
if ($hasPaymentType) {
    $advStmt = $pdo->prepare(
        "SELECT COALESCE(SUM(amount), 0) FROM crm_payments
         WHERE student_fee_id = :sfid AND verification_status = 'Verified' AND is_reversed = 0 AND payment_type = 'Advance'"
    );
    $advStmt->execute([':sfid' => (int)$row['student_fee_id']]);
    $totalAdvancePaid = FeeHelper::roundMoney((float)$advStmt->fetchColumn());
}

$totalPaid = FeeHelper::roundMoney((float)$row['total_paid']);
$subsequentPaid = max(0.0, FeeHelper::roundMoney($totalPaid - $totalAdvancePaid));
$grossFee = FeeHelper::roundMoney(
    (float)$row['course_fee']
    + (float)$row['registration_fee']
    + (float)$row['admission_fee']
    + (float)$row['additional_charges']
);

$general = Settings::getGroup($pdo, 'general');
$header = Settings::getGroup($pdo, 'header');
$branding = Settings::getBranding($pdo);

$logoUrl = '';
if (!empty($header['logo_media_id'])) {
    $mStmt = $pdo->prepare("SELECT stored_path FROM crm_media WHERE id = :id LIMIT 1");
    $mStmt->execute([':id' => (int)$header['logo_media_id']]);
    $storedPath = (string)($mStmt->fetchColumn() ?: '');
    if ($storedPath !== '') {
        $logoUrl = Security::appUrl($storedPath);
    }
}
if ($logoUrl === '') {
    $logoUrl = (string)($branding['main_logo_url'] ?: $branding['admin_logo_url'] ?: '');
}

$institute = [
    'name' => (string)($general['institute_name'] ?: $branding['crm_name'] ?: $header['website_name'] ?: 'Student Enquiry CRM'),
    'crm_name' => (string)$branding['crm_name'],
    'email' => (string)($general['contact_email'] ?? ''),
    'phone' => (string)($general['contact_phone'] ?? ''),
    'address' => (string)($general['address'] ?? ''),
    'website_url' => (string)($general['website_url'] ?? 'https://enroll.codilearn.com'),
    'logo_url' => $logoUrl,
    'logo_max_width' => (int)($branding['logo_max_width'] ?? 180),
    'logo_max_height' => (int)($branding['logo_max_height'] ?? 44),
    'logo_display_mode' => (string)($branding['logo_display_mode'] ?? 'contain'),
];

$paymentType = (string)($row['payment_type'] ?? 'Installment');
$receiptTypeLabel = match ($paymentType) {
    'Advance' => 'Advance Payment Receipt',
    'Full' => 'Full Fee Payment Receipt',
    'Installment' => 'Installment / Fee Payment Receipt',
    default => 'Fee Payment Receipt',
};

$isOfficialEligible = ((string)$row['verification_status'] === 'Verified') && ((int)$row['is_reversed'] === 0);

$appliedCoupon = null;
if (SchemaCompat::hasTable($pdo, 'crm_coupon_assignments')) {
    $caStmt = $pdo->prepare(
        "SELECT coupon_code_snapshot, coupon_name_snapshot, discount_amount, status
         FROM crm_coupon_assignments
         WHERE enrolment_id = :enid
           AND status IN ('Redeemed','Accepted','Pending Enrolment','Applied')
           AND fee_adjustment_applied = 1
           AND discount_amount > 0
         ORDER BY id DESC
         LIMIT 1"
    );
    $caStmt->execute([':enid' => (int)$row['enrolment_id']]);
    if ($caRow = $caStmt->fetch()) {
        $appliedCoupon = [
            'coupon_code' => (string)$caRow['coupon_code_snapshot'],
            'coupon_name' => (string)$caRow['coupon_name_snapshot'],
            'discount_amount' => (float)$caRow['discount_amount'],
            'status' => (string)$caRow['status'],
        ];
    }
}

$feeBd = FeeHelper::resolveDiscountsBreakdownInTx($pdo, [
    'id' => (int)$row['student_fee_id'],
    'enrolment_id' => (int)$row['enrolment_id'],
    'course_fee' => (float)$row['course_fee'],
    'registration_fee' => (float)$row['registration_fee'],
    'admission_fee' => (float)$row['admission_fee'],
    'additional_charges' => (float)$row['additional_charges'],
    'discount_amount' => (float)$row['discount_amount'],
    'tax_percent' => (float)$row['tax_percent'],
]);

$receipt = [
    'payment_id' => (int)$row['id'],
    'receipt_number' => (string)$row['receipt_number'],
    'payment_type' => $paymentType,
    'receipt_type_label' => $receiptTypeLabel,
    'payment_date' => (string)$row['payment_date'],
    'generated_at' => (string)$row['created_at'],
    'payment_method' => (string)$row['payment_method'],
    'transaction_reference' => $row['transaction_reference'],
    'verification_status' => (string)$row['verification_status'],
    'is_reversed' => (int)$row['is_reversed'] === 1,
    'is_official_receipt' => $isOfficialEligible,
    'amount' => (float)$row['amount'],
    'installment_id' => $row['installment_id'] !== null ? (int)$row['installment_id'] : null,
    'installment_title' => $row['installment_title'] ?? null,
    'notes' => $row['notes'],
    'received_by_name' => (string)($row['received_by_name'] ?? 'Accounts Desk'),
    'student' => [
        'enrolment_id' => (int)$row['enrolment_id'],
        'admission_number' => (string)$row['admission_number'],
        'enquiry_code' => $row['enquiry_code'] ?? null,
        'full_name' => (string)$row['student_name'],
        'mobile_number' => (string)$row['student_mobile'],
        'email' => (string)$row['student_email'],
        'course_name' => (string)$row['course_name'],
        'batch_name' => (string)($row['batch_name'] ?? ''),
        'admission_date' => (string)$row['admission_date'],
        'enrolment_status' => (string)$row['enrolment_status'],
    ],
    'fee_summary' => [
        'course_fee' => (float)$row['course_fee'],
        'registration_fee' => (float)$row['registration_fee'],
        'admission_fee' => (float)$row['admission_fee'],
        'additional_charges' => (float)$row['additional_charges'],
        'gross_fee' => $grossFee,
        'discount_amount' => (float)$row['discount_amount'],
        'scholarship_discount' => (float)$feeBd['scholarship_discount'],
        'coupon_discount' => (float)$feeBd['coupon_discount'],
        'other_discount' => (float)$feeBd['other_discount'],
        'tax_percent' => (float)$row['tax_percent'],
        'tax_amount' => (float)$row['tax_amount'],
        'final_payable' => (float)$row['final_payable'],
        'total_advance_paid' => $totalAdvancePaid,
        'subsequent_paid' => $subsequentPaid,
        'total_paid' => $totalPaid,
        'total_refunded' => (float)$row['total_refunded'],
        'outstanding_balance' => (float)$row['outstanding_balance'],
        'fee_status' => (string)$row['fee_status'],
    ],
    'applied_coupon' => $appliedCoupon,
    'institute' => $institute,
];

if (($_GET['format'] ?? '') === 'html') {
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $esc = static fn (mixed $s): string => htmlspecialchars((string)($s ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');

    if (!$isOfficialEligible) {
        http_response_code(422);
        echo '<!doctype html><html><head><meta charset="utf-8"><title>Receipt Unavailable</title>';
        echo '<style>body{font-family:Inter,system-ui,Arial,sans-serif;background:#f8fafc;color:#0f172a;padding:32px;}.box{max-width:540px;margin:40px auto;background:#fff;border:1px solid #fecaca;border-radius:12px;padding:24px;}</style></head><body>';
        echo '<div class="box"><h2 style="margin-top:0;color:#b91c1c;">Official Receipt Unavailable</h2>';
        echo '<p>Payment <strong>' . $esc($receipt['receipt_number']) . '</strong> currently has status <strong>' . $esc($receipt['is_reversed'] ? 'Reversed' : $receipt['verification_status']) . '</strong>.</p>';
        echo '<p>Official fee receipts can only be issued and printed after payment verification is completed and not reversed.</p></div></body></html>';
        exit;
    }

    $amtFmt = number_format((float)$receipt['amount'], 2);
    $courseFmt = number_format((float)$receipt['fee_summary']['course_fee'], 2);
    $regFmt = number_format((float)$receipt['fee_summary']['registration_fee'], 2);
    $admFmt = number_format((float)$receipt['fee_summary']['admission_fee'], 2);
    $addFmt = number_format((float)$receipt['fee_summary']['additional_charges'], 2);
    $discFmt = number_format((float)$receipt['fee_summary']['discount_amount'], 2);
    $taxFmt = number_format((float)$receipt['fee_summary']['tax_amount'], 2);
    $finalFmt = number_format((float)$receipt['fee_summary']['final_payable'], 2);
    $advFmt = number_format((float)$receipt['fee_summary']['total_advance_paid'], 2);
    $subFmt = number_format((float)$receipt['fee_summary']['subsequent_paid'], 2);
    $paidFmt = number_format((float)$receipt['fee_summary']['total_paid'], 2);
    $balFmt = number_format((float)$receipt['fee_summary']['outstanding_balance'], 2);

    $itemLabel = $paymentType === 'Advance'
        ? 'Advance Fee Payment (Initial Admission Collection)'
        : ($receipt['installment_title']
            ? 'Fee Payment — ' . $receipt['installment_title']
            : ($paymentType === 'Full' ? 'Full Course Fee Settlement' : 'Course Fee Installment / Payment'));

    echo '<!doctype html><html><head><meta charset="utf-8"><title>' . $esc($receiptTypeLabel) . ' ' . $esc($receipt['receipt_number']) . ' | ' . $esc($institute['crm_name']) . '</title>';
    echo '<style>body{font-family:Inter,system-ui,Arial,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;}';
    echo '.card{max-width:780px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:32px;box-shadow:0 4px 20px rgba(15,23,42,.05);}';
    echo '.row{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;} .muted{color:#64748b;font-size:13px;}';
    echo 'table{width:100%;border-collapse:collapse;margin-top:16px;} th,td{padding:9px 12px;border-bottom:1px solid #e2e8f0;text-align:left;font-size:13px;} th{background:#f8fafc;color:#475569;font-size:11px;text-transform:uppercase;letter-spacing:.04em;}';
    echo '.right{text-align:right;} .badge{display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#047857;font-weight:600;font-size:12px;}';
    echo '.type-pill{display:inline-block;padding:3px 9px;border-radius:6px;background:#eef2ff;color:#3730a3;font-weight:600;font-size:11px;margin-top:4px;}';
    echo '@media print{body{background:#fff;padding:0;}.card{box-shadow:none;border:none;}.no-print{display:none;}}</style></head><body>';
    echo '<div class="card">';
    echo '<div class="row" style="border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px;">';
    echo '<div>';
    if ($institute['logo_url'] !== '') {
        $fit = $institute['logo_display_mode'] === 'cover' ? 'cover' : 'contain';
        $mw = (int)$institute['logo_max_width'];
        $mh = (int)$institute['logo_max_height'];
        echo '<img src="' . $esc($institute['logo_url']) . '" alt="' . $esc($institute['name']) . '" style="max-width:' . $mw . 'px;max-height:' . $mh . 'px;width:auto;height:auto;object-fit:' . $fit . ';margin-bottom:8px;display:block;">';
    }
    echo '<h1 style="margin:0;font-size:20px;">' . $esc($institute['name']) . '</h1>';
    if ($institute['address'] !== '') {
        echo '<div class="muted">' . $esc($institute['address']) . '</div>';
    }
    echo '<div class="muted">' . $esc(trim($institute['phone'] . ' • ' . $institute['email'], ' •')) . '</div>';
    echo '</div>';
    echo '<div style="text-align:right;">';
    echo '<div style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#64748b;">' . $esc($receiptTypeLabel) . '</div>';
    echo '<div style="font-size:18px;font-weight:700;margin-top:4px;">' . $esc($receipt['receipt_number']) . '</div>';
    echo '<div class="muted">Payment Date: ' . $esc($receipt['payment_date']) . '</div>';
    echo '<div class="muted">Generated: ' . $esc($receipt['generated_at']) . '</div>';
    echo '<div style="margin-top:6px;"><span class="badge">' . $esc($receipt['verification_status']) . '</span> <span class="type-pill">' . $esc($paymentType) . '</span></div>';
    echo '</div></div>';

    echo '<div class="row" style="margin-bottom:16px;">';
    echo '<div><div class="muted">Student Name</div><strong>' . $esc($receipt['student']['full_name']) . '</strong>';
    echo '<div class="muted">Admission #: ' . $esc($receipt['student']['admission_number']) . ($receipt['student']['enquiry_code'] ? ' · Enquiry #: ' . $esc($receipt['student']['enquiry_code']) : '') . '</div>';
    echo '<div class="muted">Phone: ' . $esc($receipt['student']['mobile_number']) . '</div></div>';
    echo '<div style="text-align:right;"><div class="muted">Program / Course</div><strong>' . $esc($receipt['student']['course_name']) . '</strong>';
    if ($receipt['student']['batch_name'] !== '') {
        echo '<div class="muted">Batch: ' . $esc($receipt['student']['batch_name']) . '</div>';
    }
    echo '<div class="muted">Received By: ' . $esc($receipt['received_by_name']) . '</div></div></div>';

    echo '<table><thead><tr><th>Description</th><th>Method / Transaction Ref</th><th class="right">Amount Paid (INR)</th></tr></thead><tbody>';
    echo '<tr><td><strong>' . $esc($itemLabel) . '</strong></td><td>' . $esc($receipt['payment_method']) . ($receipt['transaction_reference'] ? ' (' . $esc($receipt['transaction_reference']) . ')' : '') . '</td><td class="right"><strong style="font-size:15px;">₹ ' . $amtFmt . '</strong></td></tr>';
    echo '</tbody></table>';

    echo '<table><thead><tr><th colspan="2">Course Fee &amp; Balance Summary</th></tr></thead><tbody>';
    echo '<tr><td class="muted">Standard Course Fee</td><td class="right">₹ ' . $courseFmt . '</td></tr>';
    if ((float)$receipt['fee_summary']['registration_fee'] > 0) {
        echo '<tr><td class="muted">Registration Fee</td><td class="right">₹ ' . $regFmt . '</td></tr>';
    }
    if ((float)$receipt['fee_summary']['admission_fee'] > 0) {
        echo '<tr><td class="muted">Admission Fee</td><td class="right">₹ ' . $admFmt . '</td></tr>';
    }
    if ((float)$receipt['fee_summary']['additional_charges'] > 0) {
        echo '<tr><td class="muted">Additional Charges</td><td class="right">₹ ' . $addFmt . '</td></tr>';
    }
    $schDiscVal = (float)($receipt['fee_summary']['scholarship_discount'] ?? 0);
    $cpnDiscVal = (float)($receipt['fee_summary']['coupon_discount'] ?? 0);
    $othDiscVal = (float)($receipt['fee_summary']['other_discount'] ?? 0);
    if ($schDiscVal > 0 || $cpnDiscVal > 0 || $othDiscVal > 0) {
        if ($schDiscVal > 0) {
            echo '<tr><td class="muted">Scholarship Discount</td><td class="right" style="color:#047857;">- ₹ ' . number_format($schDiscVal, 2) . '</td></tr>';
        }
        if ($cpnDiscVal > 0) {
            $cpnLbl = 'Applied Coupon Discount' . (!empty($receipt['applied_coupon']['coupon_code']) ? ' (' . $receipt['applied_coupon']['coupon_code'] . ')' : '');
            echo '<tr><td class="muted">' . $esc($cpnLbl) . '</td><td class="right" style="color:#047857;">- ₹ ' . number_format($cpnDiscVal, 2) . '</td></tr>';
        }
        if ($othDiscVal > 0) {
            echo '<tr><td class="muted">Other Authorized Discount</td><td class="right" style="color:#047857;">- ₹ ' . number_format($othDiscVal, 2) . '</td></tr>';
        }
    } elseif ((float)$receipt['fee_summary']['discount_amount'] > 0) {
        $discLabel = 'Discount';
        if (!empty($receipt['applied_coupon']['coupon_code'])) {
            $discLabel .= ' (Coupon: ' . $receipt['applied_coupon']['coupon_code'] . ')';
        }
        echo '<tr><td class="muted">' . $esc($discLabel) . '</td><td class="right" style="color:#047857;">- ₹ ' . $discFmt . '</td></tr>';
    }
    if ((float)$receipt['fee_summary']['tax_amount'] > 0) {
        echo '<tr><td class="muted">Tax (' . $esc($receipt['fee_summary']['tax_percent']) . '%)</td><td class="right">₹ ' . $taxFmt . '</td></tr>';
    }
    echo '<tr><td><strong>Final Payable Course Fee</strong></td><td class="right"><strong>₹ ' . $finalFmt . '</strong></td></tr>';
    if ($totalAdvancePaid > 0) {
        echo '<tr><td class="muted">Advance Collected</td><td class="right">₹ ' . $advFmt . '</td></tr>';
    }
    if ($subsequentPaid > 0) {
        echo '<tr><td class="muted">Installment / Subsequent Payments</td><td class="right">₹ ' . $subFmt . '</td></tr>';
    }
    echo '<tr><td class="muted">Cumulative Verified Paid</td><td class="right">₹ ' . $paidFmt . '</td></tr>';
    echo '<tr><td style="background:#f8fafc;"><strong>Remaining Balance Due</strong></td><td class="right" style="background:#f8fafc;"><strong>₹ ' . $balFmt . '</strong></td></tr>';
    echo '</tbody></table>';

    if (!empty($receipt['notes'])) {
        echo '<p class="muted" style="margin-top:16px;">Remarks: ' . $esc($receipt['notes']) . '</p>';
    }
    echo '<div class="row no-print" style="margin-top:24px;justify-content:flex-end;">';
    echo '<button onclick="window.print()" style="padding:10px 18px;border-radius:8px;border:none;background:#0f172a;color:#fff;font-weight:600;cursor:pointer;">Print / Save PDF</button>';
    echo '</div></div></body></html>';
    exit;
}

Response::ok(['receipt' => $receipt]);
