<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\Mailer;
use App\Response;
use App\SchemaCompat;
use App\Security;
use App\Validator;

$pdo = crm_db();
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$user = Auth::requireAuth($pdo);
$canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

if ($method === 'GET') {
    $enquiryId = isset($_GET['enquiry_id']) && is_numeric($_GET['enquiry_id']) ? (int)$_GET['enquiry_id'] : 0;
    if ($enquiryId <= 0) {
        Response::error('Valid enquiry_id is required.', 422);
    }

    $eqStmt = $pdo->prepare("SELECT id, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
    $eqStmt->execute([':id' => $enquiryId]);
    $eq = $eqStmt->fetch();
    if (!$eq) {
        Response::error('Enquiry not found.', 404);
    }
    if (!$canViewAll && (int)$eq['assigned_counsellor_id'] !== (int)$user['id']) {
        Response::error('You are not authorized to view communication history for this enquiry.', 403);
    }

    if (!SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
        Response::ok(['migration_required' => true, 'items' => []]);
    }

    $stmt = $pdo->prepare(
        "SELECT cl.*, a.full_name AS admin_name, t.name AS template_name
         FROM crm_communication_logs cl
         LEFT JOIN crm_admins a ON a.id = cl.admin_id
         LEFT JOIN crm_message_templates t ON t.id = cl.template_id
         WHERE cl.enquiry_id = :eid
         ORDER BY cl.created_at DESC
         LIMIT 100"
    );
    $stmt->execute([':eid' => $enquiryId]);

    Response::ok([
        'migration_required' => false,
        'items' => $stmt->fetchAll(),
    ]);
}

Security::requireMethod('POST');
Security::verifyCsrfToken();

$body = Security::getJsonBody();
$enquiryId = isset($body['enquiry_id']) && is_numeric($body['enquiry_id']) ? (int)$body['enquiry_id'] : 0;
$channel = in_array($body['channel'] ?? 'WhatsApp', ['WhatsApp', 'Email', 'Call', 'SMS'], true)
    ? (string)$body['channel']
    : 'WhatsApp';
$sendViaSmtp = !empty($body['send_via_smtp']) && $channel === 'Email';
$templateId = isset($body['template_id']) && is_numeric($body['template_id']) && (int)$body['template_id'] > 0
    ? (int)$body['template_id']
    : null;
$recipient = Validator::cleanString($body['recipient'] ?? '', 180);
$subject = Validator::cleanString($body['subject'] ?? '', 255);
$message = trim((string)($body['message'] ?? ''));

if ($enquiryId <= 0) {
    Response::error('Valid enquiry ID is required.', 422);
}
if ($message === '' && $channel !== 'Call') {
    Response::error('Message content is required.', 422);
}

$eqStmt = $pdo->prepare("SELECT id, enquiry_code, full_name, mobile_number, whatsapp_number, email, assigned_counsellor_id FROM crm_enquiries WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$eqStmt->execute([':id' => $enquiryId]);
$enquiry = $eqStmt->fetch();
if (!$enquiry) {
    Response::error('Enquiry not found.', 404);
}
if (!$canViewAll && (int)$enquiry['assigned_counsellor_id'] !== (int)$user['id']) {
    Response::error('You are not authorized to communicate with this enquiry.', 403);
}

if ($recipient === '') {
    $recipient = $channel === 'Email'
        ? (string)($enquiry['email'] ?? '')
        : (string)($enquiry['whatsapp_number'] ?: $enquiry['mobile_number']);
}
if ($recipient === '') {
    Response::error("Recipient contact for {$channel} is missing on this enquiry.", 422);
}

// Honest delivery tracking:
// - WhatsApp/mailto/tel links opened client-side are logged as 'Triggered' or 'Prepared' (NEVER falsely 'Delivered').
// - Only real SMTP delivery via PHPMailer sets 'Sent' (or 'Failed' on SMTP error).
$actionStatus = ($body['action_status'] ?? 'Triggered') === 'Prepared' ? 'Prepared' : 'Triggered';
$errorMessage = null;
$externalRef = null;
$smtpResult = null;

if ($sendViaSmtp) {
    if (!Validator::isValidEmail($recipient)) {
        Response::error('Please provide a valid email address for SMTP sending.', 422);
    }
    $smtpResult = Mailer::sendCustomEmail(
        $pdo,
        $recipient,
        (string)$enquiry['full_name'],
        $subject !== '' ? $subject : "Information regarding your enquiry ({$enquiry['enquiry_code']})",
        $message,
        $enquiryId,
        'crm_custom_email'
    );
    if (!empty($smtpResult['sent'])) {
        $actionStatus = 'Sent';
        $externalRef = 'email_log:' . ($smtpResult['log_id'] ?? '');
    } else {
        $actionStatus = 'Failed';
        $errorMessage = (string)($smtpResult['error'] ?? 'SMTP delivery failed.');
        $externalRef = isset($smtpResult['log_id']) ? ('email_log:' . $smtpResult['log_id']) : null;
    }
}

$logId = null;
if (SchemaCompat::hasTable($pdo, 'crm_communication_logs')) {
    $ins = $pdo->prepare(
        "INSERT INTO crm_communication_logs (
            enquiry_id, admin_id, template_id, channel, recipient, subject,
            message_preview, action_status, external_reference, error_message
         ) VALUES (
            :eid, :aid, :tid, :ch, :rec, :subj, :msg, :st, :ref, :err
         )"
    );
    $ins->execute([
        ':eid' => $enquiryId,
        ':aid' => (int)$user['id'],
        ':tid' => $templateId,
        ':ch' => $channel,
        ':rec' => $recipient,
        ':subj' => $subject !== '' ? $subject : null,
        ':msg' => mb_substr($message !== '' ? $message : "Phone call initiated to {$recipient}", 0, 4000),
        ':st' => $actionStatus,
        ':ref' => $externalRef,
        ':err' => $errorMessage,
    ]);
    $logId = (int)$pdo->lastInsertId();
}

$desc = match ($actionStatus) {
    'Sent' => "Sent {$channel} via SMTP to {$recipient}" . ($subject !== '' ? " — {$subject}" : ''),
    'Failed' => "Failed to send {$channel} via SMTP to {$recipient}: {$errorMessage}",
    'Prepared' => "Prepared {$channel} message for {$recipient}",
    default => "Opened {$channel} link for {$recipient} (delivery verified externally)",
};

Auth::logActivity($pdo, $enquiryId, (int)$user['id'], 'communication_' . strtolower($channel), $desc, [
    'channel' => $channel,
    'action_status' => $actionStatus,
    'recipient' => $recipient,
    'log_id' => $logId,
]);

if ($sendViaSmtp && $actionStatus === 'Failed') {
    Response::ok([
        'id' => $logId,
        'sent' => false,
        'action_status' => 'Failed',
        'error' => $errorMessage,
    ], 'Email could not be delivered via SMTP: ' . $errorMessage);
}

Response::ok([
    'id' => $logId,
    'sent' => $actionStatus === 'Sent',
    'action_status' => $actionStatus,
], $actionStatus === 'Sent' ? 'Email sent via SMTP and logged.' : "{$channel} action logged ({$actionStatus}).");
