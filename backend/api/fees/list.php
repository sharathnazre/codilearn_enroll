<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['fees.view', 'fees.reports']);

if (!SchemaCompat::hasTable($pdo, 'crm_student_fees')) {
    Response::ok([
        'migration_required' => true,
        'items' => [],
        'summary' => [
            'total_expected' => 0,
            'total_collected' => 0,
            'total_refunded' => 0,
            'net_collected' => 0,
            'total_outstanding' => 0,
            'overdue_amount' => 0,
            'overdue_accounts' => 0,
            'today_collections' => 0,
            'month_collections' => 0,
            'pending_adjustments_count' => 0,
            'pending_refunds_count' => 0,
        ],
        'course_breakdown' => [],
        'upcoming_dues' => [],
        'pagination' => ['total' => 0, 'page' => 1, 'per_page' => 20, 'total_pages' => 0],
    ]);
}

$isExportCsv = (($_GET['format'] ?? '') === 'csv');
if ($isExportCsv) {
    Auth::requireAnyPermission($pdo, ['fees.reports', 'reports.export']);
}

$page = Validator::clampInt($_GET['page'] ?? 1, 1, 10000, 1);
$perPage = $isExportCsv ? 3000 : Validator::clampInt($_GET['per_page'] ?? 20, 5, 100, 20);
$offset = ($page - 1) * $perPage;

$search = Validator::cleanString($_GET['search'] ?? '', 120);
$feeStatus = Validator::cleanString($_GET['fee_status'] ?? '', 40);
$courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : null;
$overdueOnly = !empty($_GET['overdue_only']);
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$where = ['1=1'];
$params = [];

if (!Auth::hasPermission($user, 'enrolments.view') && !Auth::hasPermission($user, 'fees.reports')) {
    $where[] = '(en.counsellor_admin_id = :u1 OR en.created_by_admin_id = :u2)';
    $params[':u1'] = (int)$user['id'];
    $params[':u2'] = (int)$user['id'];
}

if ($search !== '') {
    $where[] = "(en.admission_number LIKE :q1 OR en.full_name LIKE :q2 OR en.mobile_number LIKE :q3 OR en.course_name LIKE :q4)";
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
    $params[':q4'] = $like;
}
if ($feeStatus !== '' && in_array($feeStatus, FeeHelper::VALID_FEE_STATUSES, true)) {
    $where[] = 'sf.fee_status = :fst';
    $params[':fst'] = $feeStatus;
}
if ($overdueOnly) {
    $where[] = "sf.fee_status = 'Overdue'";
}
if ($courseId !== null && $courseId > 0) {
    $where[] = 'en.course_id = :cid';
    $params[':cid'] = $courseId;
}
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $where[] = 'en.admission_date >= :df';
    $params[':df'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $where[] = 'en.admission_date <= :dt';
    $params[':dt'] = $dateTo;
}

$whereSql = implode(' AND ', $where);

$cntStmt = $pdo->prepare(
    "SELECT COUNT(*)
     FROM crm_student_fees sf
     INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
     WHERE {$whereSql}"
);
$cntStmt->execute($params);
$total = (int)$cntStmt->fetchColumn();

$sql = "SELECT sf.*,
               en.admission_number, en.full_name, en.mobile_number, en.email,
               en.course_id, en.course_name, en.batch_name, en.admission_date, en.enrolment_status,
               cns.full_name AS counsellor_name,
               (SELECT MIN(fi.due_date) FROM crm_fee_installments fi WHERE fi.student_fee_id = sf.id AND fi.status IN ('Pending','Partially Paid','Overdue')) AS next_due_date,
               (SELECT COUNT(*) FROM crm_fee_installments fi WHERE fi.student_fee_id = sf.id AND fi.status = 'Overdue') AS overdue_installments_count
        FROM crm_student_fees sf
        INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
        LEFT JOIN crm_admins cns ON cns.id = en.counsellor_admin_id
        WHERE {$whereSql}
        ORDER BY CASE WHEN sf.fee_status = 'Overdue' THEN 0 WHEN sf.fee_status IN ('Unpaid','Partially Paid') THEN 1 ELSE 2 END ASC,
                 sf.updated_at DESC, sf.id DESC
        LIMIT :lim OFFSET :off";

$stmt = $pdo->prepare($sql);
foreach ($params as $k => $v) {
    $stmt->bindValue($k, $v);
}
$stmt->bindValue(':lim', $perPage, PDO::PARAM_INT);
$stmt->bindValue(':off', $offset, PDO::PARAM_INT);
$stmt->execute();
$items = $stmt->fetchAll();

foreach ($items as &$itemRow) {
    $itemRow['scholarship_discount'] = round((float)($itemRow['scholarship_discount'] ?? 0), 2);
    $itemRow['coupon_discount'] = round((float)($itemRow['coupon_discount'] ?? 0), 2);
    $itemRow['other_discount'] = round((float)($itemRow['other_discount'] ?? 0), 2);
}
unset($itemRow);

if ($isExportCsv) {
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $sanitizeCsv = static function (mixed $v): string {
        $s = str_replace(["\r", "\n"], ' ', (string)($v ?? ''));
        if ($s !== '' && in_array($s[0], ['=', '+', '-', '@', "\t"], true)) {
            $s = "'" . $s;
        }
        return $s;
    };

    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="student-fees-report-' . date('Ymd-His') . '.csv"');
    header('X-Content-Type-Options: nosniff');
    $out = fopen('php://output', 'w');
    if ($out !== false) {
        fprintf($out, "\xEF\xBB\xBF");
        fputcsv($out, [
            'Admission #', 'Student Name', 'Mobile', 'Course', 'Admission Date',
            'Course Fee', 'Reg + Adm + Addl', 'Total Discount', 'Scholarship', 'Coupon Discount', 'Tax', 'Final Payable',
            'Total Paid', 'Refunded', 'Outstanding', 'Fee Status', 'Installment Plan', 'Next Due Date'
        ]);
        foreach ($items as $r) {
            $extras = (float)$r['registration_fee'] + (float)$r['admission_fee'] + (float)$r['additional_charges'];
            fputcsv($out, [
                $sanitizeCsv($r['admission_number']),
                $sanitizeCsv($r['full_name']),
                $sanitizeCsv($r['mobile_number']),
                $sanitizeCsv($r['course_name']),
                $sanitizeCsv($r['admission_date']),
                (string)$r['course_fee'],
                number_format($extras, 2, '.', ''),
                (string)$r['discount_amount'],
                number_format((float)($r['scholarship_discount'] ?? 0), 2, '.', ''),
                number_format((float)($r['coupon_discount'] ?? 0), 2, '.', ''),
                (string)$r['tax_amount'],
                (string)$r['final_payable'],
                (string)$r['total_paid'],
                (string)$r['total_refunded'],
                (string)$r['outstanding_balance'],
                $sanitizeCsv($r['fee_status']),
                $sanitizeCsv($r['installment_plan']),
                $sanitizeCsv($r['next_due_date']),
            ]);
        }
        fclose($out);
    }
    exit;
}

// Financial KPIs & Summaries
$kpiRow = $pdo->query(
    "SELECT
        COALESCE(SUM(CASE WHEN fee_status <> 'Cancelled' THEN final_payable ELSE 0 END), 0) AS total_expected,
        COALESCE(SUM(total_paid), 0) AS total_collected,
        COALESCE(SUM(total_refunded), 0) AS total_refunded,
        COALESCE(SUM(CASE WHEN fee_status <> 'Cancelled' THEN outstanding_balance ELSE 0 END), 0) AS total_outstanding,
        COALESCE(SUM(CASE WHEN fee_status = 'Overdue' THEN outstanding_balance ELSE 0 END), 0) AS overdue_amount,
        SUM(CASE WHEN fee_status = 'Overdue' THEN 1 ELSE 0 END) AS overdue_accounts
     FROM crm_student_fees"
)->fetch() ?: [];

$payDateCond = ['p.verification_status = "Verified"', 'p.is_reversed = 0'];
$payDateParams = [];
if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $payDateCond[] = 'p.payment_date >= :pdf';
    $payDateParams[':pdf'] = $dateFrom;
}
if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $payDateCond[] = 'p.payment_date <= :pdt';
    $payDateParams[':pdt'] = $dateTo;
}

$todayCol = (float)$pdo->query(
    "SELECT COALESCE(SUM(amount), 0) FROM crm_payments WHERE verification_status = 'Verified' AND is_reversed = 0 AND payment_date = CURDATE()"
)->fetchColumn();
$monthCol = (float)$pdo->query(
    "SELECT COALESCE(SUM(amount), 0) FROM crm_payments WHERE verification_status = 'Verified' AND is_reversed = 0 AND YEAR(payment_date) = YEAR(CURDATE()) AND MONTH(payment_date) = MONTH(CURDATE())"
)->fetchColumn();

$pendingAdj = (int)$pdo->query("SELECT COUNT(*) FROM crm_fee_adjustments WHERE status = 'Pending'")->fetchColumn();
$pendingRef = (int)$pdo->query("SELECT COUNT(*) FROM crm_refunds WHERE status IN ('Requested','Approved')")->fetchColumn();

$courseBreakdown = $pdo->query(
    "SELECT en.course_name,
            COUNT(*) AS student_count,
            COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.final_payable ELSE 0 END), 0) AS expected_total,
            COALESCE(SUM(sf.total_paid - sf.total_refunded), 0) AS net_collected,
            COALESCE(SUM(CASE WHEN sf.fee_status <> 'Cancelled' THEN sf.outstanding_balance ELSE 0 END), 0) AS outstanding_total
     FROM crm_student_fees sf
     INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
     GROUP BY en.course_name
     ORDER BY net_collected DESC, expected_total DESC"
)->fetchAll();

$upcomingDues = $pdo->query(
    "SELECT fi.*, sf.enrolment_id, en.admission_number, en.full_name, en.mobile_number, en.course_name,
            GREATEST(0, (fi.amount_due - fi.amount_paid)) AS remaining_due
     FROM crm_fee_installments fi
     INNER JOIN crm_student_fees sf ON sf.id = fi.student_fee_id
     INNER JOIN crm_enrolments en ON en.id = sf.enrolment_id
     WHERE fi.status IN ('Pending','Partially Paid','Overdue')
       AND en.enrolment_status NOT IN ('Cancelled','Dropped Out')
       AND (fi.amount_due - fi.amount_paid) > 0.01
     ORDER BY CASE WHEN fi.status = 'Overdue' THEN 0 ELSE 1 END ASC, fi.due_date ASC
     LIMIT 60"
)->fetchAll();

$totalCollected = (float)($kpiRow['total_collected'] ?? 0);
$totalRefunded = (float)($kpiRow['total_refunded'] ?? 0);

Response::ok([
    'migration_required' => false,
    'items' => $items,
    'summary' => [
        'total_expected' => round((float)($kpiRow['total_expected'] ?? 0), 2),
        'total_collected' => round($totalCollected, 2),
        'total_refunded' => round($totalRefunded, 2),
        'net_collected' => round(max(0.0, $totalCollected - $totalRefunded), 2),
        'total_outstanding' => round((float)($kpiRow['total_outstanding'] ?? 0), 2),
        'overdue_amount' => round((float)($kpiRow['overdue_amount'] ?? 0), 2),
        'overdue_accounts' => (int)($kpiRow['overdue_accounts'] ?? 0),
        'today_collections' => round($todayCol, 2),
        'month_collections' => round($monthCol, 2),
        'pending_adjustments_count' => $pendingAdj,
        'pending_refunds_count' => $pendingRef,
    ],
    'course_breakdown' => $courseBreakdown,
    'upcoming_dues' => $upcomingDues,
    'pagination' => [
        'total' => $total,
        'page' => $page,
        'per_page' => $perPage,
        'total_pages' => (int)ceil($total / $perPage),
    ],
]);
