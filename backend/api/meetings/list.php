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
$user = Auth::requireAnyPermission($pdo, ['meetings.manage', 'calendar.manage', 'enquiries.view', 'enquiries.view_assigned']);

if (!SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    Response::error(
        'Meetings table is unavailable. Run the additive database migration (v2026_12_15_0006) in Database Diagnostics.',
        503,
        ['code' => 'MEETINGS_TABLE_UNAVAILABLE']
    );
}

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$meetingId = isset($_GET['id']) && is_numeric($_GET['id']) ? (int)$_GET['id'] : null;
$status = Validator::cleanString($_GET['status'] ?? '', 32);
$dateFilter = Validator::cleanString($_GET['date'] ?? '', 20);
$dateFrom = Validator::cleanString($_GET['date_from'] ?? '', 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? '', 20);
$search = Validator::cleanString($_GET['search'] ?? '', 120);
$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;

$allowedStatuses = ['Scheduled', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled'];
if ($status !== '' && strcasecmp($status, 'all') !== 0 && !in_array($status, $allowedStatuses, true)) {
    Response::error('Invalid meeting status filter.', 422);
}

try {
    $where = ['(e.id IS NULL OR e.deleted_at IS NULL)'];
    $params = [];

    if (!$canViewAll) {
        $where[] = '(m.counsellor_admin_id = :uid OR e.assigned_counsellor_id = :uid2)';
        $params[':uid'] = (int)$user['id'];
        $params[':uid2'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $where[] = 'm.counsellor_admin_id = :cid';
        $params[':cid'] = $counsellorId;
    }

    if ($meetingId !== null && $meetingId > 0) {
        $where[] = 'm.id = :mid';
        $params[':mid'] = $meetingId;
    }

    if ($status !== '' && strcasecmp($status, 'all') !== 0) {
        $where[] = 'm.status = :st';
        $params[':st'] = $status;
    }

    if ($dateFilter !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFilter)) {
        $where[] = 'm.meeting_date = :mdate';
        $params[':mdate'] = $dateFilter;
    } else {
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $where[] = 'm.meeting_date >= :dfrom';
            $params[':dfrom'] = $dateFrom;
        }
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $where[] = 'm.meeting_date <= :dto';
            $params[':dto'] = $dateTo;
        }
    }

    if ($search !== '') {
        $where[] = "(
            m.learner_name LIKE :q1
            OR m.title LIKE :q2
            OR COALESCE(m.learner_phone, '') LIKE :q3
            OR COALESCE(m.learner_email, '') LIKE :q4
            OR COALESCE(e.enquiry_code, '') LIKE :q5
            OR COALESCE(e.full_name, '') LIKE :q6
            OR COALESCE(e.mobile_number, '') LIKE :q7
        )";
        $like = '%' . $search . '%';
        $params[':q1'] = $like;
        $params[':q2'] = $like;
        $params[':q3'] = $like;
        $params[':q4'] = $like;
        $params[':q5'] = $like;
        $params[':q6'] = $like;
        $params[':q7'] = $like;
    }

    $mStmt = $pdo->prepare(
        "SELECT m.*,
                e.enquiry_code,
                e.full_name AS enquiry_full_name,
                e.mobile_number AS enquiry_mobile,
                e.email AS enquiry_email,
                e.status_name AS lead_status,
                e.profile_type AS learner_profile_type,
                e.preferred_training_mode,
                c.name AS course_name,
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
    $rawMeetings = $mStmt->fetchAll();

    $meetings = array_map(static function (array $row): array {
        if (empty($row['learner_name']) && !empty($row['enquiry_full_name'])) {
            $row['learner_name'] = (string)$row['enquiry_full_name'];
        }
        if (empty($row['learner_phone']) && !empty($row['enquiry_mobile'])) {
            $row['learner_phone'] = (string)$row['enquiry_mobile'];
        }
        if (empty($row['learner_email']) && !empty($row['enquiry_email'])) {
            $row['learner_email'] = (string)$row['enquiry_email'];
        }
        return $row;
    }, $rawMeetings);

    if ($meetingId !== null && $meetingId > 0 && count($meetings) === 0) {
        Response::error('Meeting not found or access denied.', 404);
    }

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
             WHERE e.deleted_at IS NULL AND s.status = 'In Progress' AND {$sScope}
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
             WHERE e.deleted_at IS NULL AND s.status = 'Completed' AND {$sScope}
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
            $mins = (int)($s['duration_minutes'] ?? 0);
            $sDate = substr((string)($s['started_at'] ?? ''), 0, 10);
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
                    'full_name' => $s['learner_name'],
                    'learner_name' => $s['learner_name'],
                    'lead_status' => $s['lead_status'],
                    'course_name' => $s['course_name'] ?? null,
                    'last_session_at' => $s['started_at'],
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
                $byCounsellor[$cName] = [
                    'counsellor' => $cName,
                    'counsellor_name' => $cName,
                    'session_count' => 0,
                    'total_minutes' => 0,
                ];
            }
            $byCounsellor[$cName]['session_count']++;
            $byCounsellor[$cName]['total_minutes'] += $mins;
        }

        if ($sessionStats['total_sessions'] > 0) {
            $sessionStats['average_minutes'] = (int)round($sessionStats['total_minutes'] / $sessionStats['total_sessions']);
        }
        $learnerSummaries = array_values($byLearner);
        $counsellorStats = array_map(static function (array $row): array {
            $avg = $row['session_count'] > 0 ? (int)round($row['total_minutes'] / $row['session_count']) : 0;
            $row['average_minutes'] = $avg;
            $row['avg_minutes'] = $avg;
            return $row;
        }, array_values($byCounsellor));
    }

    $comm = SchemaCompat::hasTable($pdo, 'crm_settings')
        ? Settings::getGroup($pdo, 'communication')
        : [];

    Response::ok([
        'migration_required' => false,
        'meeting' => ($meetingId !== null && $meetingId > 0) ? ($meetings[0] ?? null) : null,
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
} catch (\PDOException $e) {
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    $driverCode = (int)($e->errorInfo[1] ?? 0);
    Response::log(sprintf('MEETINGS_LIST_DB_ERROR [%s/%d]: %s', $sqlState, $driverCode, $e->getMessage()));

    if ($sqlState === '42S02' || $driverCode === 1146) {
        Response::error('Meetings table is unavailable. Run the additive database migration in Database Diagnostics.', 503);
    }
    if (in_array($driverCode, [1044, 1045, 1142, 1143], true)) {
        Response::error('Insufficient database permissions to retrieve meetings.', 403);
    }
    if (in_array($driverCode, [2002, 2003, 2006, 1049], true)) {
        Response::error('Unable to connect to the database.', 503);
    }
    Response::error('Server error while retrieving meetings.', 500);
} catch (\Throwable $e) {
    Response::log('MEETINGS_LIST_ERROR: ' . $e->getMessage());
    Response::error('Server error while retrieving meetings.', 500);
}
