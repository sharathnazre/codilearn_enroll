<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Settings;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
SchemaCompat::requireTable($pdo, 'crm_meetings', 'Google Meet Management');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save', 32);
$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

if ($action === 'delete') {
    if ($id <= 0) {
        Response::error('Valid meeting ID is required.', 422);
    }
    $chk = $pdo->prepare("SELECT id, enquiry_id, title, counsellor_admin_id FROM crm_meetings WHERE id = :id LIMIT 1");
    $chk->execute([':id' => $id]);
    $m = $chk->fetch();
    if (!$m) {
        Response::error('Meeting not found.', 404);
    }
    if (!$canViewAll && (int)$m['counsellor_admin_id'] !== (int)$user['id']) {
        Response::error('Not authorized to delete this meeting.', 403);
    }
    $pdo->prepare("DELETE FROM crm_meetings WHERE id = :id")->execute([':id' => $id]);
    Auth::logActivity($pdo, (int)$m['enquiry_id'], (int)$user['id'], 'meeting_deleted', "Deleted meeting: {$m['title']}");
    Response::ok(['id' => $id], 'Meeting deleted.');
}

if ($action === 'confirm') {
    if ($id <= 0) {
        Response::error('Valid meeting ID is required.', 422);
    }
    $chk = $pdo->prepare("SELECT * FROM crm_meetings WHERE id = :id LIMIT 1");
    $chk->execute([':id' => $id]);
    $m = $chk->fetch();
    if (!$m) {
        Response::error('Meeting not found.', 404);
    }
    $meetUrl = SchemaCompat::sanitizeHttpUrl((string)($body['meet_url'] ?? $m['meet_url'] ?? ''));
    if ($meetUrl === null) {
        $comm = Settings::getGroup($pdo, 'communication');
        $meetUrl = SchemaCompat::sanitizeHttpUrl((string)($comm['default_meet_url'] ?? ''));
    }
    $pdo->prepare("UPDATE crm_meetings SET confirmed_at = NOW(), meet_url = COALESCE(:url, meet_url) WHERE id = :id")
        ->execute([':url' => $meetUrl, ':id' => $id]);
    Auth::logActivity($pdo, (int)$m['enquiry_id'], (int)$user['id'], 'meeting_confirmed', "Confirmed Google Meet: {$m['title']}");
    Response::ok(['id' => $id, 'meet_url' => $meetUrl, 'confirmed_at' => date('Y-m-d H:i:s')], 'Meeting marked as confirmed.');
}

$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
if ($enquiryId <= 0) {
    Response::error('Please select a learner enquiry for this meeting.', 422);
}

$enqStmt = $pdo->prepare("SELECT id, full_name, email, mobile_number, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$enqStmt->execute([':id' => $enquiryId]);
$enq = $enqStmt->fetch();
if (!$enq) {
    Response::error('Selected enquiry was not found.', 404);
}
if (!$canViewAll && (int)$enq['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You can only schedule meetings for your assigned enquiries.', 403);
}

$meetingDate = Validator::cleanString($body['meeting_date'] ?? '', 20);
$meetingTime = Validator::cleanString($body['meeting_time'] ?? '', 10);
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $meetingDate) || !preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $meetingTime)) {
    Response::error('Valid meeting date (YYYY-MM-DD) and time (HH:MM) are required.', 422);
}
if (strlen($meetingTime) === 5) {
    $meetingTime .= ':00';
}

$title = Validator::cleanString($body['title'] ?? '', 180) ?: ('Google Meet — ' . $enq['full_name']);
$learnerName = Validator::cleanString($body['learner_name'] ?? $enq['full_name'], 150) ?: (string)$enq['full_name'];
$learnerEmail = strtolower(Validator::cleanString($body['learner_email'] ?? ($enq['email'] ?? ''), 160));
if ($learnerEmail !== '' && !Validator::isValidEmail($learnerEmail)) {
    Response::error('Invalid learner email address.', 422);
}
$learnerPhone = Validator::cleanString($body['learner_phone'] ?? ($enq['mobile_number'] ?? ''), 25);
$courseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0 ? (int)$body['course_id'] : null;
$counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id']) && (int)$body['counsellor_admin_id'] > 0
    ? (int)$body['counsellor_admin_id']
    : ($enq['assigned_counsellor_id'] ? (int)$enq['assigned_counsellor_id'] : (int)$user['id']);
$duration = Validator::clampInt($body['duration_minutes'] ?? 30, 5, 240, 30);
$rawUrl = trim((string)($body['meet_url'] ?? ''));
if ($rawUrl === '') {
    $comm = Settings::getGroup($pdo, 'communication');
    $rawUrl = trim((string)($comm['default_meet_url'] ?? ''));
}
$meetUrl = null;
if ($rawUrl !== '') {
    $meetUrl = SchemaCompat::sanitizeHttpUrl($rawUrl);
    if ($meetUrl === null) {
        Response::error('Google Meet URL must start with https:// or http://.', 422);
    }
}
$allowedStatuses = ['Scheduled', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled'];
$status = in_array($body['status'] ?? 'Scheduled', $allowedStatuses, true) ? (string)$body['status'] : 'Scheduled';
$outcome = Validator::cleanString($body['outcome'] ?? '', 100) ?: null;
$notes = Validator::cleanString($body['notes'] ?? '', 2000) ?: null;

// Prevent duplicate meeting at exact same date & time for same learner
if ($status !== 'Cancelled') {
    $dup = $pdo->prepare(
        "SELECT id FROM crm_meetings
         WHERE enquiry_id = :eid AND meeting_date = :dt AND meeting_time = :tm
           AND status <> 'Cancelled' AND id <> :id
         LIMIT 1"
    );
    $dup->execute([':eid' => $enquiryId, ':dt' => $meetingDate, ':tm' => $meetingTime, ':id' => $id]);
    if ($dup->fetchColumn()) {
        Response::error('This learner already has an active meeting scheduled at that exact date and time.', 409);
    }
}

if ($id > 0) {
    $curStmt = $pdo->prepare("SELECT meeting_date, meeting_time, status FROM crm_meetings WHERE id = :id LIMIT 1");
    $curStmt->execute([':id' => $id]);
    $cur = $curStmt->fetch();
    if (!$cur) {
        Response::error('Meeting not found.', 404);
    }
    $rescheduled = ($cur['meeting_date'] !== $meetingDate || $cur['meeting_time'] !== $meetingTime);
    if ($rescheduled && $status === 'Scheduled') {
        $status = 'Rescheduled';
    }
    $upd = $pdo->prepare(
        "UPDATE crm_meetings SET
            enquiry_id = :eid, course_id = :cid, counsellor_admin_id = :coid,
            title = :ttl, learner_name = :ln, learner_email = :le, learner_phone = :lp,
            meeting_date = :md, meeting_time = :mt, duration_minutes = :dur,
            meet_url = :url, status = :st, outcome = :out, notes = :nt,
            reminder_sent_at = CASE WHEN :resched = 1 THEN NULL ELSE reminder_sent_at END
         WHERE id = :id"
    );
    $upd->execute([
        ':eid' => $enquiryId, ':cid' => $courseId, ':coid' => $counsellorId,
        ':ttl' => $title, ':ln' => $learnerName, ':le' => $learnerEmail ?: null, ':lp' => $learnerPhone ?: null,
        ':md' => $meetingDate, ':mt' => $meetingTime, ':dur' => $duration,
        ':url' => $meetUrl, ':st' => $status, ':out' => $outcome, ':nt' => $notes,
        ':resched' => $rescheduled ? 1 : 0, ':id' => $id,
    ]);
    $desc = $status === 'Cancelled'
        ? "Cancelled Google Meet '{$title}'"
        : ($rescheduled ? "Rescheduled Google Meet '{$title}' to {$meetingDate} {$meetingTime}" : "Updated Google Meet '{$title}' ({$status})");
    Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'meeting_updated', $desc);
    Response::ok(['id' => $id, 'status' => $status], 'Meeting updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_meetings (
        enquiry_id, course_id, counsellor_admin_id, title, learner_name, learner_email, learner_phone,
        meeting_date, meeting_time, duration_minutes, meet_url, status, outcome, notes, created_by_admin_id
     ) VALUES (
        :eid, :cid, :coid, :ttl, :ln, :le, :lp,
        :md, :mt, :dur, :url, :st, :out, :nt, :aid
     )"
);
$ins->execute([
    ':eid' => $enquiryId, ':cid' => $courseId, ':coid' => $counsellorId,
    ':ttl' => $title, ':ln' => $learnerName, ':le' => $learnerEmail ?: null, ':lp' => $learnerPhone ?: null,
    ':md' => $meetingDate, ':mt' => $meetingTime, ':dur' => $duration,
    ':url' => $meetUrl, ':st' => $status, ':out' => $outcome, ':nt' => $notes,
    ':aid' => (int)$user['id'],
]);
$newId = (int)$pdo->lastInsertId();
Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'meeting_scheduled', "Scheduled Google Meet '{$title}' on {$meetingDate} at " . substr($meetingTime, 0, 5));
SchemaCompat::computeLeadScore($pdo, $enquiryId);

Response::ok(['id' => $newId, 'meet_url' => $meetUrl], 'Google Meet scheduled successfully.', 201);
