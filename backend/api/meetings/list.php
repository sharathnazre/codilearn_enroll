<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAuth($pdo);
SchemaCompat::requireTable($pdo, 'crm_meetings', 'Google Meet & Session Management');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$status = Validator::cleanString($_GET['status'] ?? '', 32);
$search = Validator::cleanString($_GET['search'] ?? '', 120);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;

$where = ['1=1'];
$params = [];
if (!$canViewAll) {
    $where[] = 'm.counsellor_admin_id = :uid';
    $params[':uid'] = (int)$user['id'];
} elseif ($counsellorId !== null) {
    $where[] = 'm.counsellor_admin_id = :cid';
    $params[':cid'] = $counsellorId;
}
if ($status !== '') {
    $where[] = 'm.status = :st';
    $params[':st'] = $status;
}
if ($search !== '') {
    $where[] = '(m.learner_name LIKE :q1 OR m.title LIKE :q2 OR m.learner_phone LIKE :q3)';
    $like = '%' . $search . '%';
    $params[':q1'] = $like;
    $params[':q2'] = $like;
    $params[':q3'] = $like;
}

$mStmt = $pdo->prepare(
    "SELECT m.*, e.enquiry_code, e.status_name AS lead_status, c.name AS course_name,
            a.full_name AS counsellor_name
     FROM crm_meetings m
     LEFT JOIN crm_enquiries e ON e.id = m.enquiry_id
     LEFT JOIN crm_courses c ON c.id = m.course_id
     LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
     WHERE " . implode(' AND ', $where) . "
     ORDER BY m.meeting_date DESC, m.meeting_time DESC
     LIMIT 250"
);
$mStmt->execute($params);
$meetings = $mStmt->fetchAll();

// Active session + session history + stats
$activeSession = null;
$sessions = [];
$learnerSummaries = [];
$counsellorStats = [];
$sessionStats = [
    'total_sessions' => 0,
    'total_minutes' => 0,
    'average_minutes' => 0,
    'today_sessions' => 0,
    'week_sessions' => 0,
    'month_sessions' => 0,
];

if (SchemaCompat::hasTable($pdo, 'crm_sessions')) {
    $sScope = $canViewAll ? '1=1' : 's.counsellor_admin_id = :suid';
    $sParams = $canViewAll ? [] : [':suid' => (int)$user['id']];

    $actStmt = $pdo->prepare(
        "SELECT s.*, e.enquiry_code, e.full_name AS learner_name, e.mobile_number AS learner_phone,
                a.full_name AS counsellor_name
         FROM crm_sessions s
         INNER JOIN crm_enquiries e ON e.id = s.enquiry_id
         LEFT JOIN crm_admins a ON a.id = s.counsellor_admin_id
         WHERE s.status = 'In Progress' AND {$sScope}
         ORDER BY s.started_at DESC
         LIMIT 1"
    );
    $actStmt->execute($sParams);
    $activeSession = $actStmt->fetch() ?: null;

    $sStmt = $pdo->prepare(
        "SELECT s.*, e.enquiry_code, e.full_name AS learner_name, e.status_name AS lead_status,
                a.full_name AS counsellor_name
         FROM crm_sessions s
         INNER JOIN crm_enquiries e ON e.id = s.enquiry_id
         LEFT JOIN crm_admins a ON a.id = s.counsellor_admin_id
         WHERE s.status = 'Completed' AND {$sScope}
         ORDER BY s.started_at DESC
         LIMIT 250"
    );
    $sStmt->execute($sParams);
    $sessions = $sStmt->fetchAll();

    $today = date('Y-m-d');
    $weekStart = date('Y-m-d', strtotime('monday this week'));
    $monthPrefix = date('Y-m');
    $byLearner = [];
    $byCounsellor = [];

    foreach ($sessions as $s) {
        $mins = (int)$s['duration_minutes'];
        $sDate = substr((string)$s['started_at'], 0, 10);
        $sessionStats['total_sessions']++;
        $sessionStats['total_minutes'] += $mins;
        if ($sDate === $today) {
            $sessionStats['today_sessions']++;
        }
        if ($sDate >= $weekStart) {
            $sessionStats['week_sessions']++;
        }
        if (str_starts_with($sDate, $monthPrefix)) {
            $sessionStats['month_sessions']++;
        }

        $eid = (int)$s['enquiry_id'];
        if (!isset($byLearner[$eid])) {
            $byLearner[$eid] = [
                'enquiry_id' => $eid,
                'enquiry_code' => $s['enquiry_code'],
                'learner_name' => $s['learner_name'],
                'lead_status' => $s['lead_status'],
                'course_name' => $s['course_name'],
                'session_count' => 0,
                'total_minutes' => 0,
                'sessions' => [],
            ];
        }
        $byLearner[$eid]['session_count']++;
        $byLearner[$eid]['total_minutes'] += $mins;
        $byLearner[$eid]['sessions'][] = $s;

        $cName = (string)($s['counsellor_name'] ?: 'Unassigned');
        if (!isset($byCounsellor[$cName])) {
            $byCounsellor[$cName] = ['counsellor' => $cName, 'session_count' => 0, 'total_minutes' => 0];
        }
        $byCounsellor[$cName]['session_count']++;
        $byCounsellor[$cName]['total_minutes'] += $mins;
    }

    if ($sessionStats['total_sessions'] > 0) {
        $sessionStats['average_minutes'] = (int)round($sessionStats['total_minutes'] / $sessionStats['total_sessions']);
    }
    $learnerSummaries = array_values($byLearner);
    $counsellorStats = array_map(static function (array $row): array {
        $row['average_minutes'] = $row['session_count'] > 0 ? (int)round($row['total_minutes'] / $row['session_count']) : 0;
        return $row;
    }, array_values($byCounsellor));
}

$comm = Settings::getGroup($pdo, 'communication');

Response::ok([
    'meetings' => $meetings,
    'active_session' => $activeSession,
    'sessions' => $sessions,
    'learner_summaries' => $learnerSummaries,
    'counsellor_stats' => $counsellorStats,
    'session_stats' => $sessionStats,
    'defaults' => [
        'default_meet_url' => (string)($comm['default_meet_url'] ?? ''),
        'default_meet_message' => (string)($comm['default_meet_message'] ?? 'Hi {Learner Name}, kindly join the Google Meet link for {Course Name} on {Date} at {Time}:\n{Meeting Link}'),
    ],
]);
