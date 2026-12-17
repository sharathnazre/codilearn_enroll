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
$user = Auth::requireAnyPermission($pdo, ['tasks.manage', 'calendar.manage']);
if (Auth::isReadOnlyRole($user)) {
    Response::error('Read-only accounts cannot modify tasks.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_tasks', 'Tasks & Reminders');

$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);
$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'save', 32);
$id = isset($body['id']) && is_numeric($body['id']) ? (int)$body['id'] : 0;

if ($id > 0) {
    $curStmt = $pdo->prepare("SELECT * FROM crm_tasks WHERE id = :id LIMIT 1");
    $curStmt->execute([':id' => $id]);
    $existing = $curStmt->fetch();
    if (!$existing) {
        Response::error('Task not found.', 404);
    }
    if (
        !$canViewAll
        && (int)$existing['counsellor_admin_id'] !== (int)$user['id']
        && (int)$existing['created_by_admin_id'] !== (int)$user['id']
    ) {
        Response::error('You are not authorized to modify this task.', 403);
    }
} else {
    $existing = null;
}

if ($action === 'delete') {
    if (!$existing) {
        Response::error('Valid task ID is required.', 422);
    }
    $pdo->prepare("DELETE FROM crm_tasks WHERE id = :id")->execute([':id' => $id]);
    Auth::logActivity(
        $pdo,
        !empty($existing['enquiry_id']) ? (int)$existing['enquiry_id'] : null,
        (int)$user['id'],
        'task_deleted',
        "Deleted {$existing['task_type']}: {$existing['title']}"
    );
    Response::ok(['id' => $id], 'Task deleted.');
}

if ($action === 'status' || $action === 'complete') {
    if (!$existing) {
        Response::error('Valid task ID is required.', 422);
    }
    $newStatus = $action === 'complete'
        ? 'Completed'
        : Validator::cleanString($body['status'] ?? 'Completed', 32);
    if (!in_array($newStatus, ['Pending', 'In Progress', 'Completed', 'Rescheduled', 'Cancelled'], true)) {
        Response::error('Invalid task status.', 422);
    }
    $dueDate = Validator::cleanString($body['due_date'] ?? '', 20);
    $dueTime = Validator::cleanString($body['due_time'] ?? '', 12);
    $notes = array_key_exists('notes', $body) ? Validator::cleanString($body['notes'] ?? '', 2000) : (string)($existing['notes'] ?? '');

    if ($newStatus === 'Rescheduled' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dueDate)) {
        $upd = $pdo->prepare(
            "UPDATE crm_tasks
             SET status = :st, due_date = :dd, due_time = :dt, notes = :n, reminder_sent_at = NULL, completed_at = NULL
             WHERE id = :id"
        );
        $upd->execute([
            ':st' => 'Rescheduled',
            ':dd' => $dueDate,
            ':dt' => preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $dueTime) ? $dueTime : $existing['due_time'],
            ':n' => $notes !== '' ? $notes : null,
            ':id' => $id,
        ]);
    } else {
        $upd = $pdo->prepare(
            "UPDATE crm_tasks
             SET status = :st, notes = :n, completed_at = CASE WHEN :st2 = 'Completed' THEN NOW() ELSE NULL END
             WHERE id = :id"
        );
        $upd->execute([
            ':st' => $newStatus,
            ':st2' => $newStatus,
            ':n' => $notes !== '' ? $notes : null,
            ':id' => $id,
        ]);
    }

    Auth::logActivity(
        $pdo,
        !empty($existing['enquiry_id']) ? (int)$existing['enquiry_id'] : null,
        (int)$user['id'],
        'task_status_changed',
        "{$existing['task_type']} '{$existing['title']}' marked {$newStatus}"
    );
    Response::ok(['id' => $id, 'status' => $newStatus], "Task updated to {$newStatus}.");
}

// Create or update task
$title = Validator::cleanString($body['title'] ?? '', 180);
$dueDate = Validator::cleanString($body['due_date'] ?? '', 20);
$dueTime = Validator::cleanString($body['due_time'] ?? '', 12);
$taskType = ($body['task_type'] ?? 'Task') === 'Reminder' ? 'Reminder' : 'Task';
$priority = in_array($body['priority'] ?? 'Medium', ['High', 'Medium', 'Low'], true)
    ? (string)$body['priority']
    : 'Medium';
$status = in_array($body['status'] ?? 'Pending', ['Pending', 'In Progress', 'Completed', 'Rescheduled', 'Cancelled'], true)
    ? (string)$body['status']
    : 'Pending';
$duration = Validator::clampInt($body['duration_minutes'] ?? 30, 5, 480, 30);
$reminderMins = Validator::clampInt($body['reminder_minutes_before'] ?? 10, 0, 1440, 10);
$notes = Validator::cleanString($body['notes'] ?? '', 2000);
$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) && (int)$body['enquiry_id'] > 0
    ? (int)$body['enquiry_id']
    : null;
$counsellorId = isset($body['counsellor_admin_id']) && is_numeric($body['counsellor_admin_id']) && (int)$body['counsellor_admin_id'] > 0
    ? (int)$body['counsellor_admin_id']
    : (int)$user['id'];

if (!$canViewAll) {
    $counsellorId = (int)$user['id'];
}

if (mb_strlen($title) < 2) {
    Response::error('Task title is required (minimum 2 characters).', 422);
}
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dueDate)) {
    Response::error('Valid due date (YYYY-MM-DD) is required.', 422);
}
$dueTimeNorm = preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $dueTime)
    ? (strlen($dueTime) === 5 ? $dueTime . ':00' : $dueTime)
    : null;

if ($enquiryId !== null) {
    $eqStmt = $pdo->prepare("SELECT id, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
    $eqStmt->execute([':id' => $enquiryId]);
    $eq = $eqStmt->fetch();
    if (!$eq) {
        Response::error('Linked enquiry not found.', 404);
    }
    if (!$canViewAll && (int)$eq['assigned_counsellor_id'] !== (int)$user['id']) {
        Response::error('You are not authorized to link tasks to this enquiry.', 403);
    }
}

if ($existing) {
    $upd = $pdo->prepare(
        "UPDATE crm_tasks SET
            enquiry_id = :eid,
            counsellor_admin_id = :cid,
            task_type = :ttype,
            title = :title,
            due_date = :dd,
            due_time = :dt,
            duration_minutes = :dur,
            priority = :prio,
            status = :st,
            notes = :notes,
            reminder_minutes_before = :rmb,
            reminder_sent_at = CASE WHEN due_date <> :dd2 OR COALESCE(due_time,'') <> COALESCE(:dt2,'') THEN NULL ELSE reminder_sent_at END,
            completed_at = CASE WHEN :st2 = 'Completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END
         WHERE id = :id"
    );
    $upd->execute([
        ':eid' => $enquiryId,
        ':cid' => $counsellorId,
        ':ttype' => $taskType,
        ':title' => $title,
        ':dd' => $dueDate,
        ':dd2' => $dueDate,
        ':dt' => $dueTimeNorm,
        ':dt2' => $dueTimeNorm,
        ':dur' => $duration,
        ':prio' => $priority,
        ':st' => $status,
        ':st2' => $status,
        ':notes' => $notes !== '' ? $notes : null,
        ':rmb' => $reminderMins,
        ':id' => $id,
    ]);
    Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'task_updated', "Updated {$taskType}: {$title} ({$dueDate})");
    Response::ok(['id' => $id], 'Task updated successfully.');
}

$ins = $pdo->prepare(
    "INSERT INTO crm_tasks (
        enquiry_id, counsellor_admin_id, task_type, title, due_date, due_time,
        duration_minutes, priority, status, notes, reminder_minutes_before,
        completed_at, created_by_admin_id
     ) VALUES (
        :eid, :cid, :ttype, :title, :dd, :dt,
        :dur, :prio, :st, :notes, :rmb,
        CASE WHEN :st2 = 'Completed' THEN NOW() ELSE NULL END, :creator
     )"
);
$ins->execute([
    ':eid' => $enquiryId,
    ':cid' => $counsellorId,
    ':ttype' => $taskType,
    ':title' => $title,
    ':dd' => $dueDate,
    ':dt' => $dueTimeNorm,
    ':dur' => $duration,
    ':prio' => $priority,
    ':st' => $status,
    ':st2' => $status,
    ':notes' => $notes !== '' ? $notes : null,
    ':rmb' => $reminderMins,
    ':creator' => (int)$user['id'],
]);
$newId = (int)$pdo->lastInsertId();

Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'task_created', "Created {$taskType}: {$title} due {$dueDate}");
Response::ok(['id' => $newId], "{$taskType} created successfully.", 201);
