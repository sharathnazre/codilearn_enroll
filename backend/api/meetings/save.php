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
$user = Auth::requireAnyPermission($pdo, ['meetings.manage', 'calendar.manage']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot modify meetings.', 403);
}

if (!SchemaCompat::hasTable($pdo, 'crm_meetings')) {
    Response::error(
        'Meetings table is unavailable. Run the additive database migration (v2026_12_15_0006) in Database Diagnostics.',
        503
    );
}

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save', 32);
$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;
$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

try {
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
        if (!$canViewAll && (int)$m['counsellor_admin_id'] !== (int)$user['id']) {
            Response::error('Not authorized to update this meeting.', 403);
        }
        $meetUrl = SchemaCompat::sanitizeHttpUrl((string)($body['meet_url'] ?? $m['meet_url'] ?? ''));
        if ($meetUrl === null && SchemaCompat::hasTable($pdo, 'crm_settings')) {
            $comm = Settings::getGroup($pdo, 'communication');
            $meetUrl = SchemaCompat::sanitizeHttpUrl((string)($comm['default_meet_url'] ?? ''));
        }
        $pdo->prepare("UPDATE crm_meetings SET confirmed_at = NOW(), meet_url = COALESCE(:url, meet_url) WHERE id = :id")
            ->execute([':url' => $meetUrl, ':id' => $id]);
        Auth::logActivity($pdo, (int)$m['enquiry_id'], (int)$user['id'], 'meeting_confirmed', "Confirmed Google Meet: {$m['title']}");
        Response::ok(['id' => $id, 'meet_url' => $meetUrl, 'confirmed_at' => date('Y-m-d H:i:s')], 'Meeting marked as confirmed.');
    }

    if (in_array($action, ['cancel', 'complete', 'update_status'], true)) {
        if ($id <= 0) {
            Response::error('Valid meeting ID is required.', 422);
        }
        $chk = $pdo->prepare("SELECT id, enquiry_id, title, status, counsellor_admin_id FROM crm_meetings WHERE id = :id LIMIT 1");
        $chk->execute([':id' => $id]);
        $m = $chk->fetch();
        if (!$m) {
            Response::error('Meeting not found.', 404);
        }
        if (!$canViewAll && (int)$m['counsellor_admin_id'] !== (int)$user['id']) {
            Response::error('Not authorized to update this meeting.', 403);
        }

        $allowedStatuses = ['Scheduled', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled'];
        $targetStatus = match ($action) {
            'cancel' => 'Cancelled',
            'complete' => 'Completed',
            default => Validator::cleanString($body['status'] ?? '', 32),
        };
        if (!in_array($targetStatus, $allowedStatuses, true)) {
            Response::error('Invalid meeting status value.', 422);
        }

        $outcome = array_key_exists('outcome', $body)
            ? (Validator::cleanString($body['outcome'], 100) ?: null)
            : null;
        $notes = array_key_exists('notes', $body)
            ? (Validator::cleanString($body['notes'], 2000) ?: null)
            : null;

        $upd = $pdo->prepare(
            "UPDATE crm_meetings
             SET status = :st,
                 outcome = COALESCE(:out, outcome),
                 notes = COALESCE(:nt, notes)
             WHERE id = :id"
        );
        $upd->execute([
            ':st' => $targetStatus,
            ':out' => $outcome,
            ':nt' => $notes,
            ':id' => $id,
        ]);

        Auth::logActivity(
            $pdo,
            (int)$m['enquiry_id'],
            (int)$user['id'],
            'meeting_status_updated',
            "Changed Google Meet '{$m['title']}' status to {$targetStatus}"
        );
        if ($targetStatus === 'Completed') {
            SchemaCompat::computeLeadScore($pdo, (int)$m['enquiry_id']);
        }
        Response::ok(['id' => $id, 'status' => $targetStatus], "Meeting marked as {$targetStatus}.");
    }

    $enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
    if ($enquiryId <= 0) {
        Response::error('Please select a learner enquiry for this meeting.', 422);
    }

    $enqStmt = $pdo->prepare(
        "SELECT id, full_name, email, mobile_number, assigned_counsellor_id
         FROM crm_enquiries
         WHERE id = :id AND deleted_at IS NULL
         LIMIT 1"
    );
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

    $courseId = isset($body['course_id']) && is_numeric($body['course_id']) && (int)$body['course_id'] > 0
        ? (int)$body['course_id']
        : null;
    if ($courseId === null) {
        $cStmt = $pdo->prepare(
            "SELECT course_id FROM crm_enquiry_interests
             WHERE enquiry_id = :eid AND course_id IS NOT NULL
             ORDER BY id ASC LIMIT 1"
        );
        $cStmt->execute([':eid' => $enquiryId]);
        $foundCid = $cStmt->fetchColumn();
        if ($foundCid !== false && is_numeric($foundCid)) {
            $courseId = (int)$foundCid;
        }
    }

    $counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id']) && (int)$body['counsellor_admin_id'] > 0
        ? (int)$body['counsellor_admin_id']
        : ($enq['assigned_counsellor_id'] ? (int)$enq['assigned_counsellor_id'] : (int)$user['id']);
    $duration = Validator::clampInt($body['duration_minutes'] ?? 30, 5, 240, 30);

    $rawUrl = trim((string)($body['meet_url'] ?? ''));
    if ($rawUrl === '' && SchemaCompat::hasTable($pdo, 'crm_settings')) {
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
    $requestedStatus = isset($body['status']) && is_string($body['status']) ? trim($body['status']) : '';
    $status = in_array($requestedStatus, $allowedStatuses, true) ? $requestedStatus : 'Scheduled';
    $outcome = Validator::cleanString($body['outcome'] ?? '', 100) ?: null;
    $notes = Validator::cleanString($body['notes'] ?? '', 2000) ?: null;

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
        $curStmt = $pdo->prepare(
            "SELECT id, counsellor_admin_id, meeting_date, meeting_time, status
             FROM crm_meetings WHERE id = :id LIMIT 1"
        );
        $curStmt->execute([':id' => $id]);
        $cur = $curStmt->fetch();
        if (!$cur) {
            Response::error('Meeting not found.', 404);
        }
        if (!$canViewAll && (int)$cur['counsellor_admin_id'] !== (int)$user['id']) {
            Response::error('Not authorized to edit this meeting.', 403);
        }

        if ($requestedStatus === '') {
            $status = in_array($cur['status'], $allowedStatuses, true) ? (string)$cur['status'] : 'Scheduled';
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
        if ($status === 'Completed') {
            SchemaCompat::computeLeadScore($pdo, $enquiryId);
        }
        Response::ok(['id' => $id, 'status' => $status, 'meet_url' => $meetUrl], 'Meeting updated successfully.');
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

    Response::ok(['id' => $newId, 'status' => $status, 'meet_url' => $meetUrl], 'Google Meet scheduled successfully.', 201);
} catch (\PDOException $e) {
    $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
    $driverCode = (int)($e->errorInfo[1] ?? 0);
    Response::log(sprintf('MEETINGS_SAVE_DB_ERROR [%s/%d]: %s', $sqlState, $driverCode, $e->getMessage()));

    if ($sqlState === '42S02' || $driverCode === 1146) {
        Response::error('Meetings table is unavailable. Run the additive database migration in Database Diagnostics.', 503);
    }
    if (in_array($driverCode, [1044, 1045, 1142, 1143], true)) {
        Response::error('Insufficient database permissions to save meetings.', 403);
    }
    if (in_array($driverCode, [2002, 2003, 2006, 1049], true)) {
        Response::error('Unable to connect to the database.', 503);
    }
    Response::error('Server error while saving meeting.', 500);
} catch (\Throwable $e) {
    Response::log('MEETINGS_SAVE_ERROR: ' . $e->getMessage());
    Response::error('Server error while saving meeting.', 500);
}
