<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\EnrolmentHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, ['enrolments.view', 'enrolments.view_assigned']);

if (!SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
    Response::ok([
        'migration_required' => true,
        'items' => [],
        'counts' => [
            'all' => 0,
            'active' => 0,
            'enrolled' => 0,
            'pending' => 0,
            'completed' => 0,
            'on_hold' => 0,
            'cancelled' => 0,
            'overdue_fee' => 0,
        ],
        'pagination' => ['total' => 0, 'page' => 1, 'per_page' => 20, 'total_pages' => 0],
    ]);
}

// Live duplicate check helper during enrolment/conversion form
if (!empty($_GET['check_duplicate'])) {
    $mob = Validator::cleanString($_GET['mobile'] ?? '', 30);
    $em = Validator::cleanString($_GET['email'] ?? '', 160);
    $exId = isset($_GET['exclude_id']) && is_numeric($_GET['exclude_id']) ? (int)$_GET['exclude_id'] : 0;
    Response::ok([
        'duplicates' => EnrolmentHelper::findDuplicateStudents($pdo, $mob, $em, $exId),
    ]);
}

$canViewAll = EnrolmentHelper::canViewAll($user);
$canViewFees = Auth::hasPermission($user, 'fees.view');
$isExportCsv = (($_GET['format'] ?? '') === 'csv');
if ($isExportCsv) {
    Auth::requireAnyPermission($pdo, ['reports.export', 'fees.reports']);
}

$page = Validator::clampInt($_GET['page'] ?? 1, 1, 10000, 1);
$perPage = $isExportCsv ? 2000 : Validator::clampInt($_GET['per_page'] ?? 20, 5, 100, 20);
$offset = ($page - 1) * $perPage;

$search = Validator::cleanString($_GET['search'] ?? '', 120);
$enrolStatus = Validator::cleanString($_GET['enrolment_status'] ?? '', 40);
$studentInfoStatus = Validator::cleanString($_GET['student_info_status'] ?? '', 40);
$payStatus = Validator::cleanString($_GET['payment_status'] ?? '', 40);
$courseId = isset($_GET['course_id']) && is_numeric($_GET['course_id']) ? (int)$_GET['course_id'] : null;
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;
$trainerId = isset($_GET['trainer_id']) && is_numeric($_GET['trainer_id']) ? (int)$_GET['trainer_id'] : null;
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$where = ['1=1'];
$params = [];

if (!$canViewAll) {
    $where[] = '(en.counsellor_admin_id = :my_u1 OR en.trainer_admin_id = :my_u2 OR en.created_by_admin_id = :my_u3)';
    $uid = (int)$user['id'];
    $params[':my_u1'] = $uid;
    $params[':my_u2'] = $uid;
    $params[':my_u3'] = $uid;
}

if ($search !== '') {
    $where[] = "(en.admission_number LIKE :q1 OR en.full_name LIKE :q2 OR en.mobile_number LIKE :q3 OR COALESCE(en.email, '') LIKE :q4 OR COALESCE(en.batch_name, '') LIKE :q5 OR en.course_name LIKE :q6)";
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
    $params[':q4'] = $like;
    $params[':q5'] = $like;
    $params[':q6'] = $like;
}

if ($enrolStatus !== '' && in_array($enrolStatus, EnrolmentHelper::VALID_STATUSES, true)) {
    $where[] = 'en.enrolment_status = :est';
    $params[':est'] = $enrolStatus;
}
if ($studentInfoStatus !== '' && SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'student_info_status')) {
    $where[] = 'en.student_info_status = :sist';
    $params[':sist'] = $studentInfoStatus;
}
if ($canViewFees && $payStatus !== '') {
    $where[] = 'en.payment_status = :pst';
    $params[':pst'] = $payStatus;
}
if ($courseId !== null && $courseId > 0) {
    $where[] = 'en.course_id = :cid';
    $params[':cid'] = $courseId;
}
if ($counsellorId !== null && $counsellorId > 0 && $canViewAll) {
    $where[] = 'en.counsellor_admin_id = :cnsid';
    $params[':cnsid'] = $counsellorId;
}
if ($trainerId !== null && $trainerId > 0 && $canViewAll) {
    $where[] = 'en.trainer_admin_id = :trnid';
    $params[':trnid'] = $trainerId;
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

$cntStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_enrolments en WHERE {$whereSql}");
$cntStmt->execute($params);
$total = (int)$cntStmt->fetchColumn();

$sql = "SELECT en.*,
               eq.enquiry_code,
               cns.full_name AS counsellor_name,
               trn.full_name AS trainer_name,
               sf.id AS student_fee_id,
               sf.final_payable,
               sf.total_paid,
               sf.total_refunded,
               sf.outstanding_balance,
               sf.fee_status,
               sf.installment_plan
        FROM crm_enrolments en
        LEFT JOIN crm_enquiries eq ON eq.id = en.enquiry_id
        LEFT JOIN crm_admins cns ON cns.id = en.counsellor_admin_id
        LEFT JOIN crm_admins trn ON trn.id = en.trainer_admin_id
        LEFT JOIN crm_student_fees sf ON sf.enrolment_id = en.id
        WHERE {$whereSql}
        ORDER BY en.created_at DESC, en.id DESC
        LIMIT :lim OFFSET :off";

$stmt = $pdo->prepare($sql);
foreach ($params as $k => $v) {
    $stmt->bindValue($k, $v);
}
$stmt->bindValue(':lim', $perPage, PDO::PARAM_INT);
$stmt->bindValue(':off', $offset, PDO::PARAM_INT);
$stmt->execute();
$items = $stmt->fetchAll();

if (!$canViewFees) {
    foreach ($items as &$row) {
        $row['total_fee'] = null;
        $row['discount_amount'] = null;
        $row['final_fee'] = null;
        $row['final_payable'] = null;
        $row['total_paid'] = null;
        $row['total_refunded'] = null;
        $row['outstanding_balance'] = null;
        $row['payment_status'] = null;
        $row['fee_status'] = null;
        $row['student_fee_id'] = null;
    }
    unset($row);
}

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
    header('Content-Disposition: attachment; filename="student-enrolments-' . date('Ymd-His') . '.csv"');
    header('X-Content-Type-Options: nosniff');
    $out = fopen('php://output', 'w');
    if ($out !== false) {
        fprintf($out, "\xEF\xBB\xBF");
        $headers = ['Admission #', 'Student Name', 'Mobile', 'Email', 'Course', 'Batch', 'Mode', 'Admission Date', 'Status', 'Counsellor', 'Trainer'];
        if ($canViewFees) {
            $headers = array_merge($headers, ['Final Fee', 'Paid', 'Outstanding', 'Payment Status']);
        }
        fputcsv($out, $headers);
        foreach ($items as $r) {
            $rowOut = [
                $sanitizeCsv($r['admission_number']),
                $sanitizeCsv($r['full_name']),
                $sanitizeCsv($r['mobile_number']),
                $sanitizeCsv($r['email']),
                $sanitizeCsv($r['course_name']),
                $sanitizeCsv($r['batch_name']),
                $sanitizeCsv($r['training_mode']),
                $sanitizeCsv($r['admission_date']),
                $sanitizeCsv($r['enrolment_status']),
                $sanitizeCsv($r['counsellor_name']),
                $sanitizeCsv($r['trainer_name']),
            ];
            if ($canViewFees) {
                $rowOut[] = (string)($r['final_payable'] ?? $r['final_fee'] ?? '0.00');
                $rowOut[] = (string)($r['total_paid'] ?? '0.00');
                $rowOut[] = (string)($r['outstanding_balance'] ?? '0.00');
                $rowOut[] = $sanitizeCsv($r['fee_status'] ?? $r['payment_status']);
            }
            fputcsv($out, $rowOut);
        }
        fclose($out);
    }
    exit;
}

// Summary counts scoped by RBAC
$scopeSql = $canViewAll
    ? '1=1'
    : '(counsellor_admin_id = :sc1 OR trainer_admin_id = :sc2 OR created_by_admin_id = :sc3)';
$scopeParams = $canViewAll ? [] : [':sc1' => (int)$user['id'], ':sc2' => (int)$user['id'], ':sc3' => (int)$user['id']];
$sumStmt = $pdo->prepare(
    "SELECT
        COUNT(*) AS all_cnt,
        SUM(CASE WHEN enrolment_status IN ('Active','Enrolled') THEN 1 ELSE 0 END) AS active_cnt,
        SUM(CASE WHEN enrolment_status = 'Enrolled' THEN 1 ELSE 0 END) AS enrolled_cnt,
        SUM(CASE WHEN enrolment_status = 'Admission Pending' THEN 1 ELSE 0 END) AS pending_cnt,
        SUM(CASE WHEN enrolment_status = 'Completed' THEN 1 ELSE 0 END) AS completed_cnt,
        SUM(CASE WHEN enrolment_status = 'On Hold' THEN 1 ELSE 0 END) AS on_hold_cnt,
        SUM(CASE WHEN enrolment_status IN ('Cancelled','Dropped Out') THEN 1 ELSE 0 END) AS cancelled_cnt,
        SUM(CASE WHEN payment_status = 'Overdue' THEN 1 ELSE 0 END) AS overdue_fee_cnt
     FROM crm_enrolments
     WHERE {$scopeSql}"
);
$sumStmt->execute($scopeParams);
$sum = $sumStmt->fetch() ?: [];

Response::ok([
    'migration_required' => false,
    'items' => $items,
    'counts' => [
        'all' => (int)($sum['all_cnt'] ?? 0),
        'active' => (int)($sum['active_cnt'] ?? 0),
        'enrolled' => (int)($sum['enrolled_cnt'] ?? 0),
        'pending' => (int)($sum['pending_cnt'] ?? 0),
        'completed' => (int)($sum['completed_cnt'] ?? 0),
        'on_hold' => (int)($sum['on_hold_cnt'] ?? 0),
        'cancelled' => (int)($sum['cancelled_cnt'] ?? 0),
        'overdue_fee' => $canViewFees ? (int)($sum['overdue_fee_cnt'] ?? 0) : 0,
    ],
    'pagination' => [
        'total' => $total,
        'page' => $page,
        'per_page' => $perPage,
        'total_pages' => (int)ceil($total / $perPage),
    ],
]);
