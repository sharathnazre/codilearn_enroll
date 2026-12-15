<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'dashboard.view');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$scopeSql = $canViewAll ? '1=1' : 'e.assigned_counsellor_id = :uid';
$scopeParams = $canViewAll ? [] : [':uid' => (int)$user['id']];

$recentStmt = $pdo->prepare(
    "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.profile_type,
            e.source_name, e.status_name, e.completion_status, e.created_at,
            GROUP_CONCAT(DISTINCT ei.interest_label SEPARATOR ', ') AS course_interests
     FROM crm_enquiries e
     LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
     WHERE e.deleted_at IS NULL AND {$scopeSql}
     GROUP BY e.id
     ORDER BY e.created_at DESC
     LIMIT 8"
);
$recentStmt->execute($scopeParams);
$recentEnquiries = $recentStmt->fetchAll();

$fuScope = $canViewAll ? '1=1' : 'f.counsellor_admin_id = :fuid';
$fuParams = $canViewAll ? [] : [':fuid' => (int)$user['id']];

$fuBase = "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.followup_type, f.notes, f.status,
                  e.enquiry_code, e.full_name, e.mobile_number, a.full_name AS counsellor_name
           FROM crm_followups f
           INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
           LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
           WHERE e.deleted_at IS NULL AND {$fuScope}";

$todayStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date = CURDATE() ORDER BY f.scheduled_time ASC LIMIT 10");
$todayStmt->execute($fuParams);

$overdueStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date < CURDATE() ORDER BY f.scheduled_date ASC LIMIT 10");
$overdueStmt->execute($fuParams);

$upcomingStmt = $pdo->prepare($fuBase . " AND f.status = 'Pending' AND f.scheduled_date > CURDATE() ORDER BY f.scheduled_date ASC LIMIT 10");
$upcomingStmt->execute($fuParams);

$actStmt = $pdo->prepare(
    "SELECT al.id, al.enquiry_id, al.action, al.description, al.created_at,
            a.full_name AS admin_name, e.enquiry_code
     FROM crm_activity_logs al
     LEFT JOIN crm_admins a ON a.id = al.admin_id
     LEFT JOIN crm_enquiries e ON e.id = al.enquiry_id
     ORDER BY al.created_at DESC
     LIMIT 12"
);
$actStmt->execute();

$upcomingMeetings = [];
if (\App\SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $mScope = $canViewAll ? '1=1' : 'm.counsellor_admin_id = :muid';
    $mStmt = $pdo->prepare(
        "SELECT m.id, m.enquiry_id, m.title, m.learner_name, m.learner_phone, m.meeting_date, m.meeting_time,
                m.duration_minutes, m.meet_url, m.status, m.confirmed_at, e.enquiry_code
         FROM crm_meetings m
         LEFT JOIN crm_enquiries e ON e.id = m.enquiry_id
         WHERE m.status IN ('Scheduled','Rescheduled') AND m.meeting_date >= CURDATE() AND {$mScope}
         ORDER BY m.meeting_date ASC, m.meeting_time ASC
         LIMIT 6"
    );
    $mStmt->execute($canViewAll ? [] : [':muid' => (int)$user['id']]);
    $upcomingMeetings = $mStmt->fetchAll();
}

$pendingTasks = [];
if (\App\SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $tScope = $canViewAll ? '1=1' : '(t.counsellor_admin_id = :tuid OR t.created_by_admin_id = :tuid2)';
    $tStmt = $pdo->prepare(
        "SELECT t.id, t.enquiry_id, t.task_type, t.title, t.due_date, t.due_time, t.priority, t.status,
                e.enquiry_code, e.full_name AS learner_name
         FROM crm_tasks t
         LEFT JOIN crm_enquiries e ON e.id = t.enquiry_id
         WHERE t.status IN ('Pending','In Progress','Rescheduled') AND {$tScope}
         ORDER BY t.due_date ASC, COALESCE(t.due_time, '23:59:59') ASC
         LIMIT 8"
    );
    $tStmt->execute($canViewAll ? [] : [':tuid' => (int)$user['id'], ':tuid2' => (int)$user['id']]);
    $pendingTasks = $tStmt->fetchAll();
}

$retentionWatch = [];
if (\App\SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'retention_keep_active')) {
    $rScope = $canViewAll ? '1=1' : 'e.assigned_counsellor_id = :ruid';
    $rStmt = $pdo->prepare(
        "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.status_name,
                e.retention_keep_active, e.retention_off_at, e.updated_at,
                DATEDIFF(CURDATE(), DATE(COALESCE(e.retention_off_at, e.updated_at))) AS days_elapsed
         FROM crm_enquiries e
         WHERE e.deleted_at IS NULL
           AND e.status_name NOT IN ('Converted','Lost','Not Interested')
           AND e.retention_keep_active = 0
           AND {$rScope}
         ORDER BY days_elapsed DESC
         LIMIT 8"
    );
    $rStmt->execute($canViewAll ? [] : [':ruid' => (int)$user['id']]);
    $retentionWatch = $rStmt->fetchAll();
}

Response::ok([
    'recent_enquiries' => $recentEnquiries,
    'followups_today' => $todayStmt->fetchAll(),
    'followups_overdue' => $overdueStmt->fetchAll(),
    'followups_upcoming' => $upcomingStmt->fetchAll(),
    'recent_activity' => $actStmt->fetchAll(),
    'upcoming_meetings_list' => $upcomingMeetings,
    'pending_tasks_list' => $pendingTasks,
    'retention_watch_list' => $retentionWatch,
]);
