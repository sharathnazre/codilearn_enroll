<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requireAuth($pdo);
SchemaCompat::requireTable($pdo, 'crm_sessions', 'Live Session Tracking');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? '', 32);

if ($action === 'start') {
    $enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
    $meetingId = isset($body['meeting_id']) && is_numeric($body['meeting_id']) && (int)$body['meeting_id'] > 0 ? (int)$body['meeting_id'] : null;
    if ($enquiryId <= 0) {
        Response::error('Valid enquiry ID is required to start a session.', 422);
    }

    // Prevent overlapping running sessions for the same counsellor
    $running = $pdo->prepare(
        "SELECT s.id, e.full_name FROM crm_sessions s INNER JOIN crm_enquiries e ON e.id = s.enquiry_id
         WHERE s.status = 'In Progress' AND s.counsellor_admin_id = :uid LIMIT 1"
    );
    $running->execute([':uid' => (int)$user['id']]);
    $active = $running->fetch();
    if ($active) {
        Response::error("A live session is already running with {$active['full_name']}. End it before starting another.", 409);
    }

    $enqStmt = $pdo->prepare(
        "SELECT e.id, e.full_name, GROUP_CONCAT(DISTINCT ei.interest_label SEPARATOR ', ') AS courses
         FROM crm_enquiries e
         LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
         WHERE e.id = :id AND e.deleted_at IS NULL
         GROUP BY e.id LIMIT 1"
    );
    $enqStmt->execute([':id' => $enquiryId]);
    $enq = $enqStmt->fetch();
    if (!$enq) {
        Response::error('Enquiry not found.', 404);
    }

    $courseName = Validator::cleanString($body['course_name'] ?? ($enq['courses'] ?? ''), 160) ?: null;
    $now = date('Y-m-d H:i:s');

    $ins = $pdo->prepare(
        "INSERT INTO crm_sessions (enquiry_id, meeting_id, counsellor_admin_id, course_name, started_at, status)
         VALUES (:eid, :mid, :uid, :crs, :st, 'In Progress')"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':mid' => $meetingId,
        ':uid' => (int)$user['id'],
        ':crs' => $courseName,
        ':st' => $now,
    ]);
    $sessionId = (int)$pdo->lastInsertId();

    if ($meetingId !== null && SchemaCompat::hasTable($pdo, 'crm_meetings')) {
        $pdo->prepare("UPDATE crm_meetings SET status = 'In Progress' WHERE id = :mid")->execute([':mid' => $meetingId]);
    }

    Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'session_started', "Started live counselling session with {$enq['full_name']}");

    Response::ok([
        'id' => $sessionId,
        'enquiry_id' => $enquiryId,
        'learner_name' => $enq['full_name'],
        'started_at' => $now,
        'status' => 'In Progress',
    ], 'Live session started.', 201);
}

if ($action === 'end') {
    $sessionId = isset($body['session_id']) && is_numeric($body['session_id']) ? (int)$body['session_id'] : 0;
    if ($sessionId > 0) {
        $stmt = $pdo->prepare("SELECT * FROM crm_sessions WHERE id = :id AND status = 'In Progress' LIMIT 1");
        $stmt->execute([':id' => $sessionId]);
    } else {
        $stmt = $pdo->prepare("SELECT * FROM crm_sessions WHERE counsellor_admin_id = :uid AND status = 'In Progress' ORDER BY started_at DESC LIMIT 1");
        $stmt->execute([':uid' => (int)$user['id']]);
    }
    $sess = $stmt->fetch();
    if (!$sess) {
        Response::error('No active session found to end.', 404);
    }

    $endedAt = date('Y-m-d H:i:s');
    $startTs = strtotime((string)$sess['started_at']);
    $endTs = strtotime($endedAt);
    $durationMinutes = max(1, (int)round(($endTs - $startTs) / 60));
    $outcome = Validator::cleanString($body['outcome'] ?? '', 100) ?: null;
    $notes = Validator::cleanString($body['notes'] ?? '', 2000) ?: null;

    $upd = $pdo->prepare(
        "UPDATE crm_sessions SET ended_at = :end, duration_minutes = :dur, status = 'Completed', outcome = :out, notes = :nt WHERE id = :id"
    );
    $upd->execute([
        ':end' => $endedAt,
        ':dur' => $durationMinutes,
        ':out' => $outcome,
        ':nt' => $notes,
        ':id' => (int)$sess['id'],
    ]);

    if (!empty($sess['meeting_id']) && SchemaCompat::hasTable($pdo, 'crm_meetings')) {
        $pdo->prepare("UPDATE crm_meetings SET status = 'Completed', duration_minutes = :dur, outcome = COALESCE(:out, outcome) WHERE id = :mid")
            ->execute([':dur' => $durationMinutes, ':out' => $outcome, ':mid' => (int)$sess['meeting_id']]);
    }

    Auth::logActivity(
        $pdo,
        (int)$sess['enquiry_id'],
        (int)$user['id'],
        'session_completed',
        "Completed counselling session ({$durationMinutes} min)" . ($outcome ? " — Outcome: {$outcome}" : '')
    );
    SchemaCompat::computeLeadScore($pdo, (int)$sess['enquiry_id']);

    Response::ok([
        'id' => (int)$sess['id'],
        'ended_at' => $endedAt,
        'duration_minutes' => $durationMinutes,
        'status' => 'Completed',
    ], "Session ended and recorded ({$durationMinutes} min).");
}

if ($action === 'delete') {
    $sessionId = isset($body['session_id']) && is_numeric($body['session_id']) ? (int)$body['session_id'] : 0;
    if ($sessionId <= 0) {
        Response::error('Valid session ID is required.', 422);
    }
    $chk = $pdo->prepare("SELECT id, enquiry_id, counsellor_admin_id FROM crm_sessions WHERE id = :id LIMIT 1");
    $chk->execute([':id' => $sessionId]);
    $sess = $chk->fetch();
    if (!$sess) {
        Response::error('Session not found.', 404);
    }
    $canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
    if (!$canViewAll && (int)$sess['counsellor_admin_id'] !== (int)$user['id']) {
        Response::error('Not authorized to delete this session.', 403);
    }
    $pdo->prepare("DELETE FROM crm_sessions WHERE id = :id")->execute([':id' => $sessionId]);
    Auth::logActivity($pdo, (int)$sess['enquiry_id'], (int)$user['id'], 'session_deleted', "Deleted session #{$sessionId}");
    Response::ok(['id' => $sessionId], 'Session deleted.');
}

Response::error('Unsupported session action.', 422);
