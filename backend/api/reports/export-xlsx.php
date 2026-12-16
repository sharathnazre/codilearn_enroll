<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/ReportQuery.php';

use App\Auth;
use App\ReportQuery;
use App\Response;
use App\Security;
use App\Settings;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.export');

$result = ReportQuery::fetchFilteredEnquiries($pdo, $user, $_GET);
$rows = $result['rows'];
$branding = Settings::getBranding($pdo);
$crmTitle = (string)($branding['crm_name'] ?: 'Student Enquiry CRM');

Auth::logActivity($pdo, null, (int)$user['id'], 'report_exported_xlsx', 'Exported ' . count($rows) . ' enquiries to XLSX');

$autoload = dirname(__DIR__, 2) . '/vendor/autoload.php';
if (is_file($autoload)) {
    require_once $autoload;
}

if (ob_get_level() > 0) {
    @ob_end_clean();
}

$filename = 'student-enquiries-' . date('Ymd-His') . '.xlsx';

if (class_exists(\PhpOffice\PhpSpreadsheet\Spreadsheet::class)) {
    $spreadsheet = new \PhpOffice\PhpSpreadsheet\Spreadsheet();

    // Sheet 1: Summary
    $summary = $spreadsheet->getActiveSheet();
    $summary->setTitle('Summary');
    $complete = 0;
    $converted = 0;
    foreach ($rows as $r) {
        if ($r['completion_status'] === 'Complete') {
            $complete++;
        }
        if ($r['status_name'] === 'Converted') {
            $converted++;
        }
    }
    $summary->fromArray([
        [$crmTitle . ' — Export Summary'],
        ['Generated At (IST)', date('Y-m-d H:i:s')],
        ['Total Enquiries', count($rows)],
        ['Complete Enquiries', $complete],
        ['Incomplete Enquiries', count($rows) - $complete],
        ['Converted Admissions', $converted],
        ['Filters Applied', !empty($result['filters']) ? implode(', ', $result['filters']) : 'None'],
    ]);
    $summary->getStyle('A1')->getFont()->setBold(true)->setSize(13);
    $summary->getColumnDimension('A')->setWidth(24);
    $summary->getColumnDimension('B')->setWidth(40);

    // Sheet 2: Enquiries Detail
    $detail = $spreadsheet->createSheet();
    $detail->setTitle('Enquiries');
    $headers = [
        'Enquiry ID', 'Full Name', 'Mobile', 'WhatsApp', 'Email',
        'Profile Type', 'Course Interests', 'Training Mode', 'Source',
        'Counsellor', 'Status', 'Completion', 'Created At',
    ];
    $detail->fromArray($headers, null, 'A1');
    $detail->getStyle('A1:M1')->getFont()->setBold(true);

    $rowIndex = 2;
    foreach ($rows as $r) {
        $detail->fromArray([
            ReportQuery::safeCsvCell($r['enquiry_code']),
            ReportQuery::safeCsvCell($r['full_name']),
            ReportQuery::safeCsvCell($r['mobile_number']),
            ReportQuery::safeCsvCell($r['whatsapp_number']),
            ReportQuery::safeCsvCell($r['email']),
            ReportQuery::safeCsvCell($r['profile_type']),
            ReportQuery::safeCsvCell($r['course_interests']),
            ReportQuery::safeCsvCell($r['preferred_training_mode']),
            ReportQuery::safeCsvCell($r['source_name']),
            ReportQuery::safeCsvCell($r['counsellor_name']),
            ReportQuery::safeCsvCell($r['status_name']),
            ReportQuery::safeCsvCell($r['completion_status']),
            ReportQuery::safeCsvCell($r['created_at']),
        ], null, 'A' . $rowIndex);
        $rowIndex++;
    }
    foreach (range('A', 'M') as $col) {
        $detail->getColumnDimension($col)->setAutoSize(true);
    }

    header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Cache-Control: no-store');

    $writer = new \PhpOffice\PhpSpreadsheet\Writer\Xlsx($spreadsheet);
    $writer->save('php://output');
    exit;
}

// Clear error if PhpSpreadsheet Composer package is not yet installed
Response::error('PhpSpreadsheet is not installed yet. Run "composer install" inside the backend/ directory or use CSV export.', 501);
