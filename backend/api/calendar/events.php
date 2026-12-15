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
$user = Auth::requireAuth($pdo);

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

$dateFrom = Validator::cleanString($_GET['date_from'] ?? date('Y-m-01'), 20);
$dateTo = Validator::cleanString($_GET['date_to'] ?? date('Y-m-t'), 20);
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
    $dateFrom = date('Y-m-01');
}
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
    $dateTo = date('Y-m-t');
}

$counsellorId = isset($_GET['counsellor_id']) && is_numeric($_GET['counsellor_id']) ? (int)$_GET['counsellor_id'] : null;
$eventType = Validator::cleanString($_GET['event_type'] ?? '', 32); // followup | meeting | task | reminder
$statusFilter = Validator::cleanString($_GET['status'] ?? '', 32);
$exportIcs = !empty($_GET['format']) && $_GET['format'] === 'ics';

$events = [];
$today = date('Y-m-d');
$nowStr = date('Y-m-d H:i:s');

// 1. Follow-ups
if ($eventType === '' || $eventType === 'followup') {
    $w = ['e.deleted_at IS NULL', 'f.scheduled_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if (!$canViewAll) {
        $w[] = 'f.counsellor_admin_id = :uid';
        $p[':uid'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = 'f.counsellor_admin_id = :cid';
        $p[':cid'] = $counsellorId;
    }
    $stmt = $pdo->prepare(
        "SELECT f.id, f.enquiry_id, f.scheduled_date, f.scheduled_time, f.followup_type, f.notes, f.status,
                f.counsellor_admin_id, e.enquiry_code, e.full_name, e.mobile_number, e.status_name AS lead_stage,
                a.full_name AS counsellor_name
         FROM crm_followups f
         INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
         LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY f.scheduled_date ASC, f.scheduled_time ASC
         LIMIT 400"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $f) {
        $time = $f['scheduled_time'] ? substr((string)$f['scheduled_time'], 0, 5) : '';
        $isOverdue = $f['status'] === 'Pending' && (
            $f['scheduled_date'] < $today ||
            ($f['scheduled_date'] === $today && $time !== '' && ($f['scheduled_date'] . ' ' . $time . ':00') < $nowStr)
        );
        $displayStatus = $isOverdue ? 'Overdue' : (string)$f['status'];
        if ($statusFilter !== '' && strcasecmp($displayStatus, $statusFilter) !== 0) {
            continue;
        }
        $events[] = [
            'uid' => 'followup-' . $f['id'],
            'kind' => 'followup',
            'record_id' => (int)$f['id'],
            'enquiry_id' => (int)$f['enquiry_id'],
            'enquiry_code' => $f['enquiry_code'],
            'title' => ($f['followup_type'] ?: 'Follow-up') . ' · ' . $f['full_name'],
            'learner_name' => $f['full_name'],
            'learner_phone' => $f['mobile_number'],
            'lead_stage' => $f['lead_stage'],
            'counsellor_id' => $f['counsellor_admin_id'] ? (int)$f['counsellor_admin_id'] : null,
            'counsellor_name' => $f['counsellor_name'] ?: 'Unassigned',
            'date' => $f['scheduled_date'],
            'time' => $time,
            'duration_minutes' => 15,
            'status' => $displayStatus,
            'notes' => $f['notes'] ?? '',
            'meet_url' => null,
        ];
    }
}

// 2. Google Meets
if (($eventType === '' || $eventType === 'meeting') && SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    $w = ['m.meeting_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if (!$canViewAll) {
        $w[] = 'm.counsellor_admin_id = :uid';
        $p[':uid'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = 'm.counsellor_admin_id = :cid';
        $p[':cid'] = $counsellorId;
    }
    $stmt = $pdo->prepare(
        "SELECT m.*, e.enquiry_code, a.full_name AS counsellor_name
         FROM crm_meetings m
         LEFT JOIN crm_enquiries e ON e.id = m.enquiry_id
         LEFT JOIN crm_admins a ON a.id = m.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY m.meeting_date ASC, m.meeting_time ASC
         LIMIT 400"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $m) {
        $time = substr((string)$m['meeting_time'], 0, 5);
        $displayStatus = (string)$m['status'];
        if ($displayStatus === 'Scheduled' && !empty($m['confirmed_at'])) {
            $displayStatus = 'Confirmed';
        }
        if ($statusFilter !== '' && strcasecmp($displayStatus, $statusFilter) !== 0 && strcasecmp((string)$m['status'], $statusFilter) !== 0) {
            continue;
        }
        $events[] = [
            'uid' => 'meeting-' . $m['id'],
            'kind' => 'meeting',
            'record_id' => (int)$m['id'],
            'enquiry_id' => (int)$m['enquiry_id'],
            'enquiry_code' => $m['enquiry_code'],
            'title' => $m['title'],
            'learner_name' => $m['learner_name'],
            'learner_phone' => $m['learner_phone'],
            'lead_stage' => 'Google Meet',
            'counsellor_id' => $m['counsellor_admin_id'] ? (int)$m['counsellor_admin_id'] : null,
            'counsellor_name' => $m['counsellor_name'] ?: 'Unassigned',
            'date' => $m['meeting_date'],
            'time' => $time,
            'duration_minutes' => (int)$m['duration_minutes'],
            'status' => $displayStatus,
            'notes' => $m['notes'] ?? '',
            'meet_url' => $m['meet_url'],
        ];
    }
}

// 3. Tasks & Reminders
if (($eventType === '' || $eventType === 'task' || $eventType === 'reminder') && SchemaCompat::hasTable($pdo, 'crm_tasks')) {
    $w = ['t.due_date BETWEEN :df AND :dt'];
    $p = [':df' => $dateFrom, ':dt' => $dateTo];
    if ($eventType === 'task') {
        $w[] = "t.task_type = 'Task'";
    } elseif ($eventType === 'reminder') {
        $w[] = "t.task_type = 'Reminder'";
    }
    if (!$canViewAll) {
        $w[] = 't.counsellor_admin_id = :uid';
        $p[':uid'] = (int)$user['id'];
    } elseif ($counsellorId !== null) {
        $w[] = 't.counsellor_admin_id = :cid';
        $p[':cid'] = $counsellorId;
    }
    $stmt = $pdo->prepare(
        "SELECT t.*, e.enquiry_code, e.full_name AS learner_name, a.full_name AS counsellor_name
         FROM crm_tasks t
         LEFT JOIN crm_enquiries e ON e.id = t.enquiry_id
         LEFT JOIN crm_admins a ON a.id = t.counsellor_admin_id
         WHERE " . implode(' AND ', $w) . "
         ORDER BY t.due_date ASC, t.due_time ASC
         LIMIT 400"
    );
    $stmt->execute($p);
    foreach ($stmt->fetchAll() as $t) {
        $time = $t['due_time'] ? substr((string)$t['due_time'], 0, 5) : '';
        $isOpen = in_array($t['status'], ['Pending', 'In Progress', 'Rescheduled'], true);
        $isOverdue = $isOpen && ($t['due_date'] < $today || ($t['due_date'] === $today && $time !== '' && ($t['due_date'] . ' ' . $time . ':00') < $nowStr));
        $displayStatus = $isOverdue ? 'Overdue' : (string)$t['status'];
        if ($statusFilter !== '' && strcasecmp($displayStatus, $statusFilter) !== 0 && strcasecmp((string)$t['status'], $statusFilter) !== 0) {
            continue;
        }
        $events[] = [
            'uid' => 'task-' . $t['id'],
            'kind' => strtolower((string)$t['task_type']) === 'reminder' ? 'reminder' : 'task',
            'record_id' => (int)$t['id'],
            'enquiry_id' => $t['enquiry_id'] ? (int)$t['enquiry_id'] : null,
            'enquiry_code' => $t['enquiry_code'],
            'title' => $t['title'],
            'learner_name' => $t['learner_name'] ?? '',
            'learner_phone' => null,
            'lead_stage' => $t['task_type'],
            'counsellor_id' => $t['counsellor_admin_id'] ? (int)$t['counsellor_admin_id'] : null,
            'counsellor_name' => $t['counsellor_name'] ?: 'Unassigned',
            'date' => $t['due_date'],
            'time' => $time,
            'duration_minutes' => (int)$t['duration_minutes'],
            'status' => $displayStatus,
            'notes' => $t['notes'] ?? '',
            'meet_url' => null,
        ];
    }
}

usort($events, static fn (array $a, array $b): int => strcmp($a['date'] . ' ' . ($a['time'] ?: '00:00'), $b['date'] . ' ' . ($b['time'] ?: '00:00')));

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
        $alarm = $ev['kind'] === 'meeting' ? 15 : 10;
        $lines[] = 'BEGIN:VEVENT';
        $lines[] = 'UID:' . $ev['uid'] . '@enroll.codilearn.com';
        $lines[] = 'DTSTAMP:' . $stamp;
        $lines[] = 'DTSTART:' . gmdate('Ymd\THis\Z', $startTs);
        $lines[] = 'DTEND:' . gmdate('Ymd\THis\Z', $endTs);
        $lines[] = 'SUMMARY:' . $icsEsc($ev['title']);
        $lines[] = 'DESCRIPTION:' . $icsEsc(trim(($ev['learner_name'] ? "Learner: {$ev['learner_name']}\n" : '') . ($ev['notes'] ?? '') . ($ev['meet_url'] ? "\nMeet: {$ev['meet_url']}" : '')));
        if (!empty($ev['meet_url'])) {
            $lines[] = 'LOCATION:' . $icsEsc((string)$ev['meet_url']);
        }
        $lines[] = 'BEGIN:VALARM';
        $lines[] = 'ACTION:DISPLAY';
        $lines[] = 'DESCRIPTION:' . $icsEsc($ev['title']);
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

// Compute free 30+ minute slots (9 AM - 9 PM IST) for single-day queries
$freeSlots = [];
if ($dateFrom === $dateTo) {
    $busy = [];
    foreach ($events as $ev) {
        if ($ev['time'] === '' || $ev['status'] === 'Cancelled') {
            continue;
        }
        [$h, $m] = array_map('intval', explode(':', $ev['time']));
        $start = $h * 60 + $m;
        $busy[] = [$start, $start + max(15, (int)$ev['duration_minutes'])];
    }
    usort($busy, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
    $cursor = 9 * 60;
    $endDay = 21 * 60;
    if ($dateFrom === $today) {
        $nowMin = (int)date('G') * 60 + (int)date('i');
        $cursor = max($cursor, (int)(ceil($nowMin / 15) * 15));
    }
    foreach ($busy as [$s, $e]) {
        if ($s - $cursor >= 30) {
            $freeSlots[] = [
                'start' => sprintf('%02d:%02d', intdiv($cursor, 60), $cursor % 60),
                'end' => sprintf('%02d:%02d', intdiv($s, 60), $s % 60),
            ];
        }
        $cursor = max($cursor, $e);
    }
    if ($endDay - $cursor >= 30) {
        $freeSlots[] = [
            'start' => sprintf('%02d:%02d', intdiv($cursor, 60), $cursor % 60),
            'end' => sprintf('%02d:%02d', intdiv($endDay, 60), $endDay % 60),
        ];
    }
}

Response::ok([
    'date_from' => $dateFrom,
    'date_to' => $dateTo,
    'timezone' => 'Asia/Kolkata',
    'events' => $events,
    'free_slots' => $freeSlots,
]);
