<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('GET');
$pdo = crm_db();
$user = Auth::requireAnyPermission($pdo, [
    'calendar.manage',
    'meetings.manage',
    'tasks.manage',
    'followups.manage',
    'enquiries.view',
    'enquiries.view_assigned',
]);

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$dateFrom = Validator::cleanString($_GET['date_from'] ?? date('Y-m-01'), 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? date('Y-m-t'), 20);
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $dateFrom = date('Y-m-01');
}
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $dateTo = date('Y-m-t');
}

$today = date('Y-m-d');
$nowStr = date('Y-m-d H:i:s');

$slotDay = Validator::cleanString($_GET['day'] ?? '', 20);
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $slotDay)) {
    $slotDay = ($dateFrom === $dateTo) ? $dateFrom : $today;
}

$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) && (int)$_GET['counsellor_id'] > 0
    ? (int)$_GET['counsellor_id']
    : null;

// Support both `event_type` and `type` query parameters; normalize `all` -> ''
$rawType = $_GET['event_type'] ?? ($_GET['type'] ?? '');
$eventType = strtolower(Validator::cleanString((string)$rawType, 32));
if ($eventType === 'all') {
    $eventType = '';
}

// Normalize `status`: `all` or empty string means no status filter
$statusFilter = Validator::cleanString((string)($_GET['status'] ?? ''), 32);
if (strcasecmp($statusFilter, 'all') === 0) {
    $statusFilter = '';
}

$exportIcs = !empty($_GET['format']) && $_GET['format'] === 'ics';

$hasFuPriority = SchemaCompat::hasColumn($pdo, 'crm_followups', 'priority');
$hasCourseInterests = SchemaCompat::hasTable($pdo, 'crm_enquiry_interests');

$matchesStatusFilter = static function (
    string $filter,
    string $rawStatus,
    bool $isOverdue,
    bool $isConfirmed = false
): bool {
    if ($filter === '') {
        return true;
    }
    if (strcasecmp($filter, 'Overdue') === 0) {
        return $isOverdue;
    }
    if (strcasecmp($filter, 'Pending') === 0) {
        // Pending filter includes open/non-terminal items across follow-ups, meetings, and tasks
        return in_array($rawStatus, ['Pending', 'Scheduled', 'In Progress', 'Rescheduled'], true);
    }
    if (strcasecmp($filter, 'Confirmed') === 0) {
        return $isConfirmed || strcasecmp($rawStatus, 'Confirmed') === 0;
    }
    return strcasecmp($rawStatus, $filter) === 0;
};

$computeEndTime = static function (string $hhmm, int $durationMinutes): string {
    if ($hhmm === '' || !preg_match('/^(\d{2}):(\d{2})/', $hhmm, $m)) {
        return '';
    }
    $total = ((int)$m[1]) * 60 + ((int)$m[2]) + max(5, $durationMinutes);
    $endH = intdiv($total, 60) % 24;
    $endM = $total % 60;
    return sprintf('%02d:%02d', $endH, $endM);
};

$events = [];

// 1. Follow-ups
if ($eventType === '' || $eventType === 'followup') {
    $w = ['e.deleted_at IS NULL', 'f.scheduled_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if (!$canViewAll) {
        $w[] = '(f.counsellor_admin_id = :uid1 OR e.assigned_counsellor_id = :uid2 OR f.created_by_admin_id = :uid3)';
        $p[':uid1'] = (int)$user['id'];
        $p[':uid2'] = (int)$user['id'];
        $p[':uid3'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = '(f.counsellor_admin_id = :cid1 OR (f.counsellor_admin_id IS NULL AND e.assigned_counsellor_id = :cid2))';
        $p[':cid1'] = $counsellorId;
        $p[':cid2'] = $counsellorId;
    }

    $fuPrioritySelect = $hasFuPriority ? 'f.priority,' : "'Medium' AS priority,";
    $fuCourseSelect = $hasCourseInterests
        ? "(SELECT GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id ASC SEPARATOR ', ') FROM crm_enquiry_interests ei WHERE ei.enquiry_id = e.id) AS course_name,"
        : "NULL AS course_name,";

    $stmt = $pdo->prepare(
        "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.followup_type,
                {$fuPrioritySelect}
                {$fuCourseSelect}
                f.notes, f.outcome, f.status, f.counsellor_admin_id,
                e.enquiry_code, e.full_name, e.mobile_number, e.email AS learner_email, e.status_name AS lead_stage,
                a.full_name AS counsellor_name
         FROM crm_followups f
         INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
         LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY f.scheduled_date ASC, COALESCE(f.scheduled_time, '23:59:59') ASC
         LIMIT 500"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $f) {
        $time = !empty($f['scheduled_time']) ? substr((string)$f['scheduled_time'], 0, 5) : '';
        $rawStatus = (string)($f['status'] ?: 'Pending');
        $isOpen = in_array($rawStatus, ['Pending', 'Rescheduled'], true);
        $isOverdue = $isOpen && (
            $f['scheduled_date'] < $today ||
            ($f['scheduled_date'] === $today && $time !== '' && ($f['scheduled_date'] . ' ' . $time . ':00') < $nowStr)
        );
        if (!$matchesStatusFilter($statusFilter, $rawStatus, $isOverdue)) {
            continue;
        }
        $fuType = (string)($f['followup_type'] ?: 'Follow-up');
        $events[] = [
            'uid' => 'followup-' . $f['id'],
            'source_type' => 'followup',
            'kind' => 'followup',
            'source_id' => (int)$f['id'],
            'record_id' => (int)$f['id'],
            'enquiry_id' => (int)$f['enquiry_id'],
            'enquiry_code' => $f['enquiry_code'],
            'title' => $fuType . ' · ' . $f['full_name'],
            'followup_type' => $fuType,
            'learner_name' => $f['full_name'],
            'learner_phone' => $f['mobile_number'],
            'learner_email' => $f['learner_email'] ?? null,
            'course_name' => $f['course_name'] ?? null,
            'lead_stage' => $f['lead_stage'],
            'counsellor_id' => $f['counsellor_admin_id'] ? (int)$f['counsellor_admin_id'] : null,
            'counsellor_name' => $f['counsellor_name'] ?: 'Unassigned',
            'date' => $f['scheduled_date'],
            'time' => $time,
            'end_time' => $computeEndTime($time, 15),
            'is_all_day' => ($time === ''),
            'duration_minutes' => 15,
            'status' => $rawStatus,
            'display_status' => $isOverdue ? 'Overdue' : $rawStatus,
            'is_overdue' => $isOverdue,
            'is_confirmed' => false,
            'priority' => $f['priority'] ?? 'Medium',
            'outcome' => $f['outcome'] ?? '',
            'notes' => $f['notes'] ?? '',
            'meet_url' => null,
        ];
    }
}

// 2. Google Meets
if (($eventType === '' || $eventType === 'meeting') && SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $w = ['(e.id IS NULL OR e.deleted_at IS NULL)', 'm.meeting_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if (!$canViewAll) {
        $w[] = '(m.counsellor_admin_id = :uid1 OR e.assigned_counsellor_id = :uid2 OR m.created_by_admin_id = :uid3)';
        $p[':uid1'] = (int)$user['id'];
        $p[':uid2'] = (int)$user['id'];
        $p[':uid3'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = '(m.counsellor_admin_id = :cid1 OR (m.counsellor_admin_id IS NULL AND e.assigned_counsellor_id = :cid2))';
        $p[':cid1'] = $counsellorId;
        $p[':cid2'] = $counsellorId;
    }

    $meetCourseSelect = $hasCourseInterests
        ? "COALESCE(c.name, (SELECT GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id ASC SEPARATOR ', ') FROM crm_enquiry_interests ei WHERE ei.enquiry_id = m.enquiry_id)) AS course_name,"
        : "c.name AS course_name,";

    $stmt = $pdo->prepare(
        "SELECT m.*,
                e.enquiry_code,
                e.full_name AS enquiry_full_name,
                e.mobile_number AS enquiry_mobile,
                e.email AS enquiry_email,
                e.status_name AS lead_stage,
                {$meetCourseSelect}
                a.full_name AS counsellor_name
         FROM crm_meetings m
         LEFT JOIN crm_enquiries e ON e.id = m.enquiry_id
         LEFT JOIN crm_courses c ON c.id = m.course_id
         LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY m.meeting_date ASC, m.meeting_time ASC
         LIMIT 500"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $m) {
        $time = !empty($m['meeting_time']) ? substr((string)$m['meeting_time'], 0, 5) : '';
        $duration = max(5, (int)($m['duration_minutes'] ?: 30));
        $rawStatus = (string)($m['status'] ?: 'Scheduled');
        $isConfirmed = !empty($m['confirmed_at']);
        $isOpen = in_array($rawStatus, ['Scheduled', 'Rescheduled'], true);
        $isOverdue = $isOpen && (
            $m['meeting_date'] < $today ||
            ($m['meeting_date'] === $today && $time !== '' && ($m['meeting_date'] . ' ' . $time . ':00') < $nowStr)
        );
        if (!$matchesStatusFilter($statusFilter, $rawStatus, $isOverdue, $isConfirmed)) {
            continue;
        }
        $displayStatus = $isOverdue
            ? 'Overdue'
            : (($rawStatus === 'Scheduled' && $isConfirmed) ? 'Confirmed' : $rawStatus);
        $meetUrl = !empty($m['meet_url']) ? SchemaCompat::sanitizeHttpUrl((string)$m['meet_url']) : null;
        $learnerName = (string)($m['learner_name'] ?: ($m['enquiry_full_name'] ?? ''));
        $learnerPhone = (string)($m['learner_phone'] ?: ($m['enquiry_mobile'] ?? ''));
        $learnerEmail = (string)($m['learner_email'] ?: ($m['enquiry_email'] ?? ''));

        $events[] = [
            'uid' => 'meeting-' . $m['id'],
            'source_type' => 'meeting',
            'kind' => 'meeting',
            'source_id' => (int)$m['id'],
            'record_id' => (int)$m['id'],
            'enquiry_id' => $m['enquiry_id'] ? (int)$m['enquiry_id'] : null,
            'enquiry_code' => $m['enquiry_code'],
            'title' => $m['title'],
            'learner_name' => $learnerName,
            'learner_phone' => $learnerPhone !== '' ? $learnerPhone : null,
            'learner_email' => $learnerEmail !== '' ? $learnerEmail : null,
            'course_name' => $m['course_name'] ?? null,
            'lead_stage' => $m['lead_stage'] ?: 'Google Meet',
            'counsellor_id' => $m['counsellor_admin_id'] ? (int)$m['counsellor_admin_id'] : null,
            'counsellor_name' => $m['counsellor_name'] ?: 'Unassigned',
            'date' => $m['meeting_date'],
            'time' => $time,
            'end_time' => $computeEndTime($time, $duration),
            'is_all_day' => ($time === ''),
            'duration_minutes' => $duration,
            'status' => $rawStatus,
            'display_status' => $displayStatus,
            'is_overdue' => $isOverdue,
            'is_confirmed' => $isConfirmed,
            'outcome' => $m['outcome'] ?? '',
            'notes' => $m['notes'] ?? '',
            'meet_url' => $meetUrl,
        ];
    }
}

// 3. Tasks & Reminders
if (($eventType === '' || $eventType === 'task' || $eventType === 'task_only' || $eventType === 'reminder') && SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $w = ['(e.id IS NULL OR e.deleted_at IS NULL)', 't.due_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if ($eventType === 'task_only') {
        $w[] = "t.task_type = 'Task'";
    } elseif ($eventType === 'reminder') {
        $w[] = "t.task_type = 'Reminder'";
    }
    if (!$canViewAll) {
        $w[] = '(t.counsellor_admin_id = :uid1 OR t.created_by_admin_id = :uid2)';
        $p[':uid1'] = (int)$user['id'];
        $p[':uid2'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = 't.counsellor_admin_id = :cid1';
        $p[':cid1'] = $counsellorId;
    }

    $taskCourseSelect = $hasCourseInterests
        ? "(SELECT GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id ASC SEPARATOR ', ') FROM crm_enquiry_interests ei WHERE ei.enquiry_id = t.enquiry_id) AS course_name,"
        : "NULL AS course_name,";

    $stmt = $pdo->prepare(
        "SELECT t.*,
                e.enquiry_code,
                e.full_name AS learner_name,
                e.mobile_number AS learner_phone,
                e.email AS learner_email,
                {$taskCourseSelect}
                a.full_name AS counsellor_name
         FROM crm_tasks t
         LEFT JOIN crm_enquiries e ON e.id = t.enquiry_id
         LEFT JOIN crm_admins a ON a.id = t.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY t.due_date ASC, COALESCE(t.due_time, '23:59:59') ASC
         LIMIT 500"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $t) {
        $time = !empty($t['due_time']) ? substr((string)$t['due_time'], 0, 5) : '';
        $duration = max(5, (int)($t['duration_minutes'] ?: 30));
        $rawStatus = (string)($t['status'] ?: 'Pending');
        $isOpen = in_array($rawStatus, ['Pending', 'In Progress', 'Rescheduled'], true);
        $isOverdue = $isOpen && (
            $t['due_date'] < $today ||
            ($t['due_date'] === $today && $time !== '' && ($t['due_date'] . ' ' . $time . ':00') < $nowStr)
        );
        if (!$matchesStatusFilter($statusFilter, $rawStatus, $isOverdue)) {
            continue;
        }
        $taskType = (string)($t['task_type'] ?: 'Task');
        $events[] = [
            'uid' => 'task-' . $t['id'],
            'source_type' => 'task',
            'kind' => strtolower($taskType) === 'reminder' ? 'reminder' : 'task',
            'source_id' => (int)$t['id'],
            'record_id' => (int)$t['id'],
            'enquiry_id' => $t['enquiry_id'] ? (int)$t['enquiry_id'] : null,
            'enquiry_code' => $t['enquiry_code'],
            'title' => $t['title'],
            'task_type' => $taskType,
            'learner_name' => $t['learner_name'] ?? '',
            'learner_phone' => $t['learner_phone'] ?? null,
            'learner_email' => $t['learner_email'] ?? null,
            'course_name' => $t['course_name'] ?? null,
            'lead_stage' => $taskType,
            'counsellor_id' => $t['counsellor_admin_id'] ? (int)$t['counsellor_admin_id'] : null,
            'counsellor_name' => $t['counsellor_name'] ?: 'Unassigned',
            'date' => $t['due_date'],
            'time' => $time,
            'end_time' => $computeEndTime($time, $duration),
            'is_all_day' => ($time === ''),
            'duration_minutes' => $duration,
            'status' => $rawStatus,
            'display_status' => $isOverdue ? 'Overdue' : $rawStatus,
            'is_overdue' => $isOverdue,
            'is_confirmed' => false,
            'priority' => $t['priority'] ?? 'Medium',
            'notes' => $t['notes'] ?? '',
            'meet_url' => null,
        ];
    }
}

// Chronological sort: timed events first by HH:MM ASC, unscheduled (All Day) cleanly grouped at end of each day
usort($events, static function (array $a, array $b): int {
    $dateCmp = strcmp((string)$a['date'], (string)$b['date']);
    if ($dateCmp !== 0) {
        return $dateCmp;
    }
    $aUnscheduled = ($a['time'] === '');
    $bUnscheduled = ($b['time'] === '');
    if ($aUnscheduled !== $bUnscheduled) {
        return $aUnscheduled ? 1 : -1;
    }
    $timeCmp = strcmp((string)$a['time'], (string)$b['time']);
    if ($timeCmp !== 0) {
        return $timeCmp;
    }
    return strcmp((string)$a['uid'], (string)$b['uid']);
});

if ($exportIcs) {
    $icsEsc = static fn (string $s): string => str_replace(["\\", ";", ",", "\r\n", "\n"], ["\\\\", "\\;", "\\,", "\\n", "\\n"], $s);
    $lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//CodiLearn Student Enquiry CRM//EN',
        'X-WR-TIMEZONE:Asia/Kolkata',
    ];
    $stamp = gmdate('Ymd\THis\Z');
    foreach ($events as $ev) {
        if (in_array($ev['status'], ['Cancelled', 'Completed'], true)) {
            continue;
        }
        $startStr = $ev['date'] . ' ' . ($ev['time'] ?: '09:00') . ':00';
        $startTs = strtotime($startStr);
        $endTs = $startTs + max(15, (int)$ev['duration_minutes']) * 60;
        $alarm = $ev['source_type'] === 'meeting' ? 15 : 10;
        $lines[] = 'BEGIN:VEVENT';
        $lines[] = 'UID:' . $ev['uid'] . '@enroll.codilearn.com';
        $lines[] = 'DTSTAMP:' . $stamp;
        $lines[] = 'DTSTART:' . gmdate('Ymd\THis\Z', $startTs);
        $lines[] = 'DTEND:' . gmdate('Ymd\THis\Z', $endTs);
        $lines[] = 'SUMMARY:' . $icsEsc((string)$ev['title']);
        $lines[] = 'DESCRIPTION:' . $icsEsc(trim(($ev['learner_name'] ? "Learner: {$ev['learner_name']}\n" : '') . ($ev['notes'] ?? '') . ($ev['meet_url'] ? "\nMeet: {$ev['meet_url']}" : '')));
        if (!empty($ev['meet_url'])) {
            $lines[] = 'LOCATION:' . $icsEsc((string)$ev['meet_url']);
        }
        $lines[] = 'BEGIN:VALARM';
        $lines[] = 'ACTION:DISPLAY';
        $lines[] = 'DESCRIPTION:' . $icsEsc((string)$ev['title']);
        $lines[] = 'TRIGGER:-PT' . $alarm . 'M';
        $lines[] = 'END:VALARM';
        $lines[] = 'END:VEVENT';
    }
    $lines[] = 'END:VCALENDAR';

    if (ob_get_level() > 0) {
        ob_end_clean();
    }
    header('Content-Type: text/calendar; charset=utf-8');
    header('Content-Disposition: attachment; filename="crm-schedule-' . date('Ymd') . '.ics"');
    echo implode("\r\n", $lines);
    exit;
}

// Compute free 30+ minute slots (9 AM - 9 PM IST) for the selected day
$freeSlots = [];
$busy = [];
foreach ($events as $ev) {
    if ($ev['date'] !== $slotDay || $ev['time'] === '' || in_array($ev['status'], ['Cancelled', 'Completed'], true)) {
        continue;
    }
    [$h, $m] = array_map('intval', explode(':', $ev['time']));
    $start = $h * 60 + $m;
    $busy[] = [$start, $start + max(15, (int)$ev['duration_minutes'])];
}
usort($busy, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
$cursor = 9 * 60;
$endDay = 21 * 60;
if ($slotDay === $today) {
    $nowMin = (int)date('G') * 60 + (int)date('i');
    $cursor = max($cursor, (int)(ceil($nowMin / 15) * 15));
}
if ($slotDay >= $today) {
    foreach ($busy as [$s, $e]) {
        if ($s - $cursor >= 30) {
            $freeSlots[] = [
                'start' => sprintf('%02d:%02d', intdiv($cursor, 60), $cursor % 60),
                'end' => sprintf('%02d:%02d', intdiv($s, 60), $s % 60),
                'duration_minutes' => $s - $cursor,
            ];
        }
        $cursor = max($cursor, $e);
    }
    if ($endDay - $cursor >= 30) {
        $freeSlots[] = [
            'start' => sprintf('%02d:%02d', intdiv($cursor, 60), $cursor % 60),
            'end' => sprintf('%02d:%02d', intdiv($endDay, 60), $endDay % 60),
            'duration_minutes' => $endDay - $cursor,
        ];
    }
}

Response::ok([
    'date_from' => $dateFrom,
    'date_to' => $dateTo,
    'selected_day' => $slotDay,
    'timezone' => 'Asia/Kolkata',
    'events' => $events,
    'free_slots' => $freeSlots,
]);
