<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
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
            en.admission_number, en.full_name AS student_name, en.mobile_number AS student_mobile,
            en.email AS student_email, en.course_name, en.batch_name, en.admission_date,
            en.counsellor_admin_id, en.trainer_admin_id, en.created_by_admin_id,
            rec.full_name AS received_by_name
     FROM crm_payments p
     INNER JOIN crm_student_fees sf ON sf.id = p.student_fee_id
     INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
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

$general = Settings::getGroup($pdo, 'general');
$header = Settings::getGroup($pdo, 'header');

$logoUrl = '';
if (!empty($header['logo_media_id'])) {
    $mStmt = $pdo->prepare("SELECT file_url FROM crm_media WHERE id = :id LIMIT 1");
    $mStmt->execute([':id' => (int)$header['logo_media_id']]);
    $logoUrl = (string)($mStmt->fetchColumn() ?: '');
}

$institute = [
    'name' => (string)($general['institute_name'] ?? $header['website_name'] ?? 'CodiLearn Institute'),
    'email' => (string)($general['contact_email'] ?? ''),
    'phone' => (string)($general['contact_phone'] ?? ''),
    'address' => (string)($general['address'] ?? ''),
    'website_url' => (string)($general['website_url'] ?? 'https://enroll.codilearn.com'),
    'logo_url' => $logoUrl,
];

$receipt = [
    'payment_id' => (int)$row['id'],
    'receipt_number' => (string)$row['receipt_number'],
    'payment_date' => (string)$row['payment_date'],
    'payment_method' => (string)$row['payment_method'],
    'transaction_reference' => $row['transaction_reference'],
    'verification_status' => (string)$row['verification_status'],
    'is_reversed' => (int)$row['is_reversed'] === 1,
    'amount' => (float)$row['amount'],
    'notes' => $row['notes'],
    'received_by_name' => (string)($row['received_by_name'] ?? 'Accounts Desk'),
    'student' => [
        'enrolment_id' => (int)$row['enrolment_id'],
        'admission_number' => (string)$row['admission_number'],
        'full_name' => (string)$row['student_name'],
        'mobile_number' => (string)$row['student_mobile'],
        'email' => (string)$row['student_email'],
        'course_name' => (string)$row['course_name'],
        'batch_name' => (string)($row['batch_name'] ?? ''),
        'admission_date' => (string)$row['admission_date'],
    ],
    'fee_summary' => [
        'final_payable' => (float)$row['final_payable'],
        'total_paid' => (float)$row['total_paid'],
        'total_refunded' => (float)$row['total_refunded'],
        'outstanding_balance' => (float)$row['outstanding_balance'],
        'fee_status' => (string)$row['fee_status'],
    ],
    'institute' => $institute,
];

if (($_GET['format'] ?? '') === 'html') {
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $esc = static fn (mixed $s): string => htmlspecialchars((string)($s ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $amtFmt = number_format((float)$receipt['amount'], 2);
    $finalFmt = number_format((float)$receipt['fee_summary']['final_payable'], 2);
    $paidFmt = number_format((float)$receipt['fee_summary']['total_paid'], 2);
    $balFmt = number_format((float)$receipt['fee_summary']['outstanding_balance'], 2);

    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    echo '<!doctype html><html><head><meta charset="utf-8"><title>Fee Receipt ' . $esc($receipt['receipt_number']) . '</title>';
    echo '<style>body{font-family:Inter,system-ui,Arial,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;}';
    echo '.card{max-width:760px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:32px;box-shadow:0 4px 20px rgba(15,23,42,.05);}';
    echo '.row{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;} .muted{color:#64748b;font-size:13px;}';
    echo 'table{width:100%;border-collapse:collapse;margin-top:20px;} th,td{padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:left;font-size:14px;}';
    echo '.right{text-align:right;} .badge{display:inline-block;padding:4px 10px;border-radius:6px;background:#ecfdf5;color:#047857;font-weight:600;font-size:12px;}';
    echo '@media print{body{background:#fff;padding:0;}.card{box-shadow:none;border:none;}.no-print{display:none;}}</style></head><body>';
    echo '<div class="card">';
    echo '<div class="row" style="border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px;">';
    echo '<div>';
    if ($institute['logo_url'] !== '') {
        echo '<img src="' . $esc($institute['logo_url']) . '" alt="Logo" style="max-height:44px;margin-bottom:8px;display:block;">';
    }
    echo '<h1 style="margin:0;font-size:20px;">' . $esc($institute['name']) . '</h1>';
    echo '<div class="muted">' . $esc($institute['address']) . '</div>';
    echo '<div class="muted">' . $esc(trim($institute['phone'] . ' • ' . $institute['email'], ' •')) . '</div>';
    echo '</div>';
    echo '<div style="text-align:right;">';
    echo '<div style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#64748b;">Official Fee Receipt</div>';
    echo '<div style="font-size:18px;font-weight:700;margin-top:4px;">' . $esc($receipt['receipt_number']) . '</div>';
    echo '<div class="muted">Date: ' . $esc($receipt['payment_date']) . '</div>';
    echo '<div style="margin-top:6px;"><span class="badge">' . $esc($receipt['verification_status']) . '</span></div>';
    echo '</div></div>';

    echo '<div class="row" style="margin-bottom:16px;">';
    echo '<div><div class="muted">Student Name</div><strong>' . $esc($receipt['student']['full_name']) . '</strong>';
    echo '<div class="muted">Admission ID: ' . $esc($receipt['student']['admission_number']) . '</div>';
    echo '<div class="muted">Phone: ' . $esc($receipt['student']['mobile_number']) . '</div></div>';
    echo '<div style="text-align:right;"><div class="muted">Program / Course</div><strong>' . $esc($receipt['student']['course_name']) . '</strong>';
    if ($receipt['student']['batch_name'] !== '') {
        echo '<div class="muted">Batch: ' . $esc($receipt['student']['batch_name']) . '</div>';
    }
    echo '<div class="muted">Received By: ' . $esc($receipt['received_by_name']) . '</div></div></div>';

    echo '<table><thead><tr><th>Description</th><th>Method / Reference</th><th class="right">Amount (INR)</th></tr></thead><tbody>';
    echo '<tr><td>Course Fee Installment / Payment</td><td>' . $esc($receipt['payment_method']) . ($receipt['transaction_reference'] ? ' (' . $esc($receipt['transaction_reference']) . ')' : '') . '</td><td class="right"><strong>₹ ' . $amtFmt . '</strong></td></tr>';
    echo '</tbody></table>';

    echo '<table style="margin-top:16px;">';
    echo '<tr><td class="muted">Total Final Course Fee</td><td class="right">₹ ' . $finalFmt . '</td></tr>';
    echo '<tr><td class="muted">Cumulative Verified Paid</td><td class="right">₹ ' . $paidFmt . '</td></tr>';
    echo '<tr><td><strong>Remaining Balance Due</strong></td><td class="right"><strong>₹ ' . $balFmt . '</strong></td></tr>';
    echo '</table>';

    if (!empty($receipt['notes'])) {
        echo '<p class="muted" style="margin-top:16px;">Remarks: ' . $esc($receipt['notes']) . '</p>';
    }
    echo '<div class="row no-print" style="margin-top:24px;justify-content:flex-end;">';
    echo '<button onclick="window.print()" style="padding:10px 18px;border-radius:8px;border:none;background:#0f172a;color:#fff;font-weight:600;cursor:pointer;">Print / Save PDF</button>';
    echo '</div></div></body></html>';
    exit;
}

Response::ok(['receipt' => $receipt]);
