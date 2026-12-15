<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/ReportQuery.php';

use App\Auth;
use App\ReportQuery;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.export');

$result = ReportQuery::fetchFilteredEnquiries($pdo, $user, $_GET);
$rows = $result['rows'];

Auth::logActivity($pdo, null, (int)$user['id'], 'report_exported_csv', 'Exported ' . count($rows) . ' enquiries to CSV');

if (ob_get_level() > 0) {
    @ob_end_clean();
}

$filename = 'student-enquiries-' . date('Ymd-His') . '.csv';
header('Content-Type: text/csv; charset=utf-8');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store');

$out = fopen('php://output', 'w');
// UTF-8 BOM for Microsoft Excel compatibility
fwrite($out, "\xEF\xBB\xBF");

fputcsv($out, [
    'Enquiry ID', 'Full Name', 'Mobile', 'WhatsApp', 'Email',
    'Profile Type', 'Subtype', 'Course Interests', 'Training Mode',
    'Location', 'Source', 'UTM Source', 'UTM Campaign',
    'Counsellor', 'Status', 'Completion', 'Created At', 'Completed At',
]);

foreach ($rows as $r) {
    fputcsv($out, [
        ReportQuery::safeCsvCell($r['enquiry_code']),
        ReportQuery::safeCsvCell($r['full_name']),
        ReportQuery::safeCsvCell($r['mobile_number']),
        ReportQuery::safeCsvCell($r['whatsapp_number']),
        ReportQuery::safeCsvCell($r['email']),
        ReportQuery::safeCsvCell($r['profile_type']),
        ReportQuery::safeCsvCell($r['profile_subtype']),
        ReportQuery::safeCsvCell($r['course_interests']),
        ReportQuery::safeCsvCell($r['preferred_training_mode']),
        ReportQuery::safeCsvCell($r['preferred_location']),
        ReportQuery::safeCsvCell($r['source_name']),
        ReportQuery::safeCsvCell($r['utm_source']),
        ReportQuery::safeCsvCell($r['utm_campaign']),
        ReportQuery::safeCsvCell($r['counsellor_name']),
        ReportQuery::safeCsvCell($r['status_name']),
        ReportQuery::safeCsvCell($r['completion_status']),
        ReportQuery::safeCsvCell($r['created_at']),
        ReportQuery::safeCsvCell($r['completed_at']),
    ]);
}
fclose($out);
exit;
