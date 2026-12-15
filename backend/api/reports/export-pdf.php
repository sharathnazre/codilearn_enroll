<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/ReportQuery.php';

use App\Auth;
use App\ReportQuery;
use App\Security;
use App\Settings;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.export');

$result = ReportQuery::fetchFilteredEnquiries($pdo, $user, $_GET);
$rows = $result['rows'];
$allSettings = Settings::getAll($pdo, false);
$institute = (string)($allSettings['general']['institute_name'] ?? 'Student Enquiry CRM');
$dateRange = ($result['date_from'] || $result['date_to'])
    ? (($result['date_from'] ?: 'Start') . ' to ' . ($result['date_to'] ?: 'Today'))
    : 'All Dates';
$filterText = !empty($result['filters']) ? implode(' · ', $result['filters']) : 'None';

$tableRowsHtml = '';
foreach ($rows as $r) {
    $tableRowsHtml .= '<tr>'
        . '<td>' . Security::e((string)$r['enquiry_code']) . '</td>'
        . '<td>' . Security::e((string)$r['full_name']) . '</td>'
        . '<td>' . Security::e((string)$r['mobile_number']) . '</td>'
        . '<td>' . Security::e((string)$r['profile_type']) . '</td>'
        . '<td>' . Security::e((string)$r['course_interests']) . '</td>'
        . '<td>' . Security::e((string)$r['source_name']) . '</td>'
        . '<td>' . Security::e((string)$r['status_name']) . '</td>'
        . '<td>' . Security::e((string)$r['completion_status']) . '</td>'
        . '<td>' . Security::e((string)$r['created_at']) . '</td>'
        . '</tr>';
}

$html = '<!doctype html><html><head><meta charset="utf-8"><style>'
    . 'body{font-family:DejaVu Sans,Arial,sans-serif;font-size:10px;color:#0f172a;margin:20px}'
    . 'header{border-bottom:2px solid #1d4ed8;padding-bottom:10px;margin-bottom:14px}'
    . 'h1{margin:0;font-size:16px;color:#0f172a}'
    . '.meta{color:#475569;font-size:9px;margin-top:4px}'
    . 'table{width:100%;border-collapse:collapse;margin-top:10px}'
    . 'th{background:#f1f5f9;color:#0f172a;text-align:left;padding:6px;border:1px solid #cbd5e1;font-size:9px}'
    . 'td{padding:5px 6px;border:1px solid #e2e8f0;font-size:9px;vertical-align:top}'
    . 'footer{position:fixed;bottom:-10px;left:0;right:0;font-size:8px;color:#64748b;text-align:right}'
    . '</style></head><body>'
    . '<header><h1>' . Security::e($institute) . ' — Student Enquiries Report</h1>'
    . '<div class="meta">Date Range: ' . Security::e($dateRange) . ' | Filters: ' . Security::e($filterText) . ' | Total Records: ' . count($rows) . ' | Generated: ' . date('Y-m-d H:i') . ' IST</div>'
    . '</header>'
    . '<table><thead><tr><th>Enquiry ID</th><th>Name</th><th>Mobile</th><th>Profile</th><th>Courses</th><th>Source</th><th>Status</th><th>Completion</th><th>Date</th></tr></thead>'
    . '<tbody>' . ($tableRowsHtml ?: '<tr><td colspan="9">No matching enquiries found.</td></tr>') . '</tbody></table>'
    . '</body></html>';

Auth::logActivity($pdo, null, (int)$user['id'], 'report_exported_pdf', 'Exported ' . count($rows) . ' enquiries to PDF');

$autoload = dirname(__DIR__, 2) . '/vendor/autoload.php';
if (is_file($autoload)) {
    require_once $autoload;
}

if (ob_get_level() > 0) {
    @ob_end_clean();
}

if (class_exists(\Dompdf\Dompdf::class)) {
    $dompdf = new \Dompdf\Dompdf(['isRemoteEnabled' => false]);
    $dompdf->loadHtml($html);
    $dompdf->setPaper('A4', 'landscape');
    $dompdf->render();
    $canvas = $dompdf->getCanvas();
    $canvas->page_text(740, 565, 'Page {PAGE_NUM} of {PAGE_COUNT}', null, 8, [0.4, 0.45, 0.5]);
    $dompdf->stream('student-enquiries-' . date('Ymd-His') . '.pdf', ['Attachment' => true]);
    exit;
}

// Graceful print-to-PDF HTML fallback if Composer Dompdf vendor is not yet installed
header('Content-Type: text/html; charset=utf-8');
echo $html . '<script>window.print();</script>';
exit;
