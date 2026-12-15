<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/ReportQuery.php';

use App\Auth;
use App\ReportQuery;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.export');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$entity = Validator::cleanString($_GET['entity'] ?? 'followups', 32);
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);

$headers = [];
$rows = [];
$filenamePrefix = 'crm-export';

if ($entity === 'followups') {
    $filenamePrefix = 'followups-report';
    $where = ['e.deleted_at IS NULL'];
    $params = [];
    if (!$canViewAll) {
        $where[] = 'f.counsellor_admin_id = :uid';
        $params[':uid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $where[] = 'f.scheduled_date >= :df';
        $params[':df'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $where[] = 'f.scheduled_date <= :dt';
        $params[':dt'] = $dateTo;
    }
    $stmt = $pdo->prepare(
        "SELECT f.id, e.enquiry_code, e.full_name, e.mobile_number, f.followup_type,
                f.scheduled_date, f.scheduled_time, f.status, a.full_name AS counsellor_name,
                f.notes, f.completed_at
         FROM crm_followups f
         INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
         LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY f.scheduled_date DESC, f.scheduled_time DESC
         LIMIT 5000"
    );
    $stmt->execute($params);
    $headers = ['Follow-up ID', 'Enquiry Code', 'Learner Name', 'Mobile', 'Type', 'Date', 'Time', 'Status', 'Counsellor', 'Notes', 'Completed At'];
    foreach ($stmt->fetchAll() as $r) {
        $rows[] = [$r['id'], $r['enquiry_code'], $r['full_name'], $r['mobile_number'], $r['followup_type'], $r['scheduled_date'], $r['scheduled_time'], $r['status'], $r['counsellor_name'] ?? 'Unassigned', $r['notes'] ?? '', $r['completed_at'] ?? ''];
    }
} elseif ($entity === 'meetings') {
    SchemaCompat::requireTable($pdo, 'crm_meetings', 'Meetings Export');
    $filenamePrefix = 'meetings-report';
    $where = ['1=1'];
    $params = [];
    if (!$canViewAll) {
        $where[] = 'm.counsellor_admin_id = :uid';
        $params[':uid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $where[] = 'm.meeting_date >= :df';
        $params[':df'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $where[] = 'm.meeting_date <= :dt';
        $params[':dt'] = $dateTo;
    }
    $stmt = $pdo->prepare(
        "SELECT m.id, e.enquiry_code, m.learner_name, m.learner_phone, m.learner_email,
                m.title, m.meeting_date, m.meeting_time, m.duration_minutes, m.status,
                m.confirmed_at, m.meet_url, a.full_name AS counsellor_name, m.outcome, m.notes
         FROM crm_meetings m
         LEFT JOIN crm_enquiries e ON e.id = m.enquiry_id
         LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY m.meeting_date DESC, m.meeting_time DESC
         LIMIT 5000"
    );
    $stmt->execute($params);
    $headers = ['Meeting ID', 'Enquiry Code', 'Learner Name', 'Phone', 'Email', 'Title', 'Date', 'Time', 'Duration (min)', 'Status', 'Confirmed At', 'Meet URL', 'Counsellor', 'Outcome', 'Notes'];
    foreach ($stmt->fetchAll() as $r) {
        $rows[] = [$r['id'], $r['enquiry_code'] ?? '', $r['learner_name'], $r['learner_phone'] ?? '', $r['learner_email'] ?? '', $r['title'], $r['meeting_date'], $r['meeting_time'], $r['duration_minutes'], $r['status'], $r['confirmed_at'] ?? '', $r['meet_url'] ?? '', $r['counsellor_name'] ?? 'Unassigned', $r['outcome'] ?? '', $r['notes'] ?? ''];
    }
} elseif ($entity === 'sessions') {
    SchemaCompat::requireTable($pdo, 'crm_sessions', 'Sessions Export');
    $filenamePrefix = 'sessions-duration-report';
    $where = ['1=1'];
    $params = [];
    if (!$canViewAll) {
        $where[] = 's.counsellor_admin_id = :uid';
        $params[':uid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $where[] = 'DATE(s.started_at) >= :df';
        $params[':df'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $where[] = 'DATE(s.started_at) <= :dt';
        $params[':dt'] = $dateTo;
    }
    $stmt = $pdo->prepare(
        "SELECT s.id, e.enquiry_code, e.full_name, e.mobile_number, s.course_name,
                s.started_at, s.ended_at, s.duration_minutes, s.status, s.outcome,
                a.full_name AS counsellor_name, s.notes
         FROM crm_sessions s
         INNER JOIN crm_enquiries e ON e.id = s.enquiry_id
         LEFT JOIN crm_admins a ON a.id = s.counsellor_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY s.started_at DESC
         LIMIT 5000"
    );
    $stmt->execute($params);
    $headers = ['Session ID', 'Enquiry Code', 'Learner Name', 'Mobile', 'Course', 'Started At', 'Ended At', 'Duration (min)', 'Status', 'Outcome', 'Counsellor', 'Notes'];
    foreach ($stmt->fetchAll() as $r) {
        $rows[] = [$r['id'], $r['enquiry_code'], $r['full_name'], $r['mobile_number'], $r['course_name'] ?? '', $r['started_at'], $r['ended_at'] ?? '', $r['duration_minutes'], $r['status'], $r['outcome'] ?? '', $r['counsellor_name'] ?? 'Unassigned', $r['notes'] ?? ''];
    }
} elseif ($entity === 'tasks') {
    SchemaCompat::requireTable($pdo, 'crm_tasks', 'Tasks Export');
    $filenamePrefix = 'tasks-report';
    $where = ['1=1'];
    $params = [];
    if (!$canViewAll) {
        $where[] = '(t.counsellor_admin_id = :uid OR t.created_by_admin_id = :uid2)';
        $params[':uid'] = (int)$user['id'];
        $params[':uid2'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $where[] = 't.due_date >= :df';
        $params[':df'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $where[] = 't.due_date <= :dt';
        $params[':dt'] = $dateTo;
    }
    $stmt = $pdo->prepare(
        "SELECT t.id, t.task_type, t.title, t.due_date, t.due_time, t.priority, t.status,
                e.enquiry_code, e.full_name AS learner_name, a.full_name AS counsellor_name,
                t.notes, t.completed_at
         FROM crm_tasks t
         LEFT JOIN crm_enquiries e ON e.id = t.enquiry_id
         LEFT JOIN crm_admins a ON a.id = t.counsellor_admin_id
         WHERE " . implode(' AND ', $where) . "
         ORDER BY t.due_date DESC
         LIMIT 5000"
    );
    $stmt->execute($params);
    $headers = ['Task ID', 'Type', 'Title', 'Due Date', 'Due Time', 'Priority', 'Status', 'Enquiry Code', 'Learner', 'Counsellor', 'Notes', 'Completed At'];
    foreach ($stmt->fetchAll() as $r) {
        $rows[] = [$r['id'], $r['task_type'], $r['title'], $r['due_date'], $r['due_time'] ?? '', $r['priority'], $r['status'], $r['enquiry_code'] ?? '', $r['learner_name'] ?? '', $r['counsellor_name'] ?? 'Unassigned', $r['notes'] ?? '', $r['completed_at'] ?? ''];
    }
} elseif ($entity === 'counsellors') {
    $filenamePrefix = 'counsellor-performance';
    $where = ['e.deleted_at IS NULL'];
    $params = [];
    if (!$canViewAll) {
        $where[] = 'e.assigned_counsellor_id = :uid';
        $params[':uid'] = (int)$user['id'];
    }
    if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
        $where[] = 'DATE(e.created_at) >= :df';
        $params[':df'] = $dateFrom;
    }
    if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
        $where[] = 'DATE(e.created_at) <= :dt';
        $params[':dt'] = $dateTo;
    }
    $stmt = $pdo->prepare(
        "SELECT COALESCE(a.full_name, 'Unassigned') AS counsellor,
                COUNT(e.id) AS total_assigned,
                SUM(CASE WHEN e.status_name = 'Converted' THEN 1 ELSE 0 END) AS converted,
                SUM(CASE WHEN e.status_name IN ('Lost','Not Interested') THEN 1 ELSE 0 END) AS lost,
                SUM(CASE WHEN e.status_name NOT IN ('Converted','Lost','Not Interested') THEN 1 ELSE 0 END) AS active_pipeline
         FROM crm_enquiries e
         LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
         WHERE " . implode(' AND ', $where) . "
         GROUP BY a.id, a.full_name
         ORDER BY total_assigned DESC"
    );
    $stmt->execute($params);
    $headers = ['Counsellor', 'Total Assigned', 'Active Pipeline', 'Converted', 'Lost', 'Conversion Rate (%)'];
    foreach ($stmt->fetchAll() as $r) {
        $tot = (int)$r['total_assigned'];
        $conv = (int)$r['converted'];
        $rate = $tot > 0 ? round(($conv / $tot) * 100, 1) : 0;
        $rows[] = [$r['counsellor'], $tot, (int)$r['active_pipeline'], $conv, (int)$r['lost'], $rate];
    }
} else {
    Response::error('Invalid export entity. Supported: followups, meetings, sessions, tasks, counsellors.', 422);
}

Auth::logActivity($pdo, null, (int)$user['id'], 'report_exported', "Exported {$entity} CSV report (" . count($rows) . " rows)");

$filename = $filenamePrefix . '-' . date('Y-m-d') . '.csv';
header('Content-Type: text/csv; charset=utf-8');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store, no-cache, must-revalidate');

$out = fopen('php://output', 'wb');
fwrite($out, "\xEF\xBB\xBF");
fputcsv($out, $headers);
foreach ($rows as $row) {
    fputcsv($out, array_map(static fn($cell) => ReportQuery::safeCsvCell($cell), $row));
}
fclose($out);
exit;
