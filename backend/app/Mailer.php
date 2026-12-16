<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * SMTP Email Notification Manager using PHPMailer.
 * Logs every delivery attempt into crm_email_logs and never blocks enquiry persistence on mail failures.
 */
final class Mailer
{
    public static function sendAdminEnquiryNotification(PDO $pdo, array $enquiry, array $courses): array
    {
        $all = Settings::getAll($pdo, true);
        $emailCfg = $all['email'] ?? [];
        $general = $all['general'] ?? [];
        $adminEmail = trim((string)($emailCfg['admin_notification_email'] ?? ''));

        if ($adminEmail === '' || !Validator::isValidEmail($adminEmail)) {
            return ['sent' => false, 'reason' => 'Admin notification email is not configured.'];
        }

        $code = (string)$enquiry['enquiry_code'];
        $subject = "New Student Enquiry Received - {$code}";
        $courseList = !empty($courses) ? implode(', ', $courses) : 'Not specified';
        $dashboardLink = Security::appUrl('admin/enquiries/' . (int)$enquiry['id']);
        $branding = Settings::getBranding($pdo);
        $instituteName = Security::e((string)($general['institute_name'] ?: $branding['crm_name'] ?: 'Student Enquiry CRM'));

        $html = "
        <div style=\"font-family:Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden\">
            <div style=\"background:#0f172a;color:#ffffff;padding:20px 24px\">
                <h2 style=\"margin:0;font-size:18px\">{$instituteName} — New Student Enquiry</h2>
                <p style=\"margin:6px 0 0;font-size:13px;color:#cbd5e1\">Reference: <strong>" . Security::e($code) . "</strong></p>
            </div>
            <div style=\"padding:24px;color:#1e293b;font-size:14px;line-height:1.6\">
                <table style=\"width:100%;border-collapse:collapse\">
                    <tr><td style=\"padding:6px 0;color:#64748b;width:160px\">Enquiry ID</td><td style=\"padding:6px 0;font-weight:bold\">" . Security::e($code) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Student Name</td><td style=\"padding:6px 0\">" . Security::e((string)$enquiry['full_name']) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Mobile</td><td style=\"padding:6px 0\">" . Security::e((string)$enquiry['mobile_number']) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Email</td><td style=\"padding:6px 0\">" . Security::e((string)($enquiry['email'] ?: 'Not provided')) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Profile Type</td><td style=\"padding:6px 0\">" . Security::e((string)$enquiry['profile_type']) . " (" . Security::e((string)($enquiry['profile_subtype'] ?? '-')) . ")</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Course Interests</td><td style=\"padding:6px 0\">" . Security::e($courseList) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Source</td><td style=\"padding:6px 0\">" . Security::e((string)$enquiry['source_name']) . "</td></tr>
                    <tr><td style=\"padding:6px 0;color:#64748b\">Submitted At</td><td style=\"padding:6px 0\">" . Security::e((string)($enquiry['completed_at'] ?? $enquiry['created_at'])) . "</td></tr>
                </table>
                <div style=\"margin-top:20px\">
                    <a href=\"" . Security::e($dashboardLink) . "\" style=\"display:inline-block;background:#1d4ed8;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600\">View in Admin Dashboard</a>
                </div>
            </div>
        </div>";

        return self::deliver($pdo, $emailCfg, $adminEmail, 'Admissions Admin', $subject, $html, 'admin_enquiry_notification', (int)$enquiry['id']);
    }

    public static function sendStudentConfirmation(PDO $pdo, array $enquiry, array $courses): array
    {
        $studentEmail = trim((string)($enquiry['email'] ?? ''));
        if ($studentEmail === '' || !Validator::isValidEmail($studentEmail)) {
            return ['sent' => false, 'reason' => 'No valid student email address provided.'];
        }

        $all = Settings::getAll($pdo, true);
        $emailCfg = $all['email'] ?? [];
        $general = $all['general'] ?? [];
        $branding = Settings::getBranding($pdo);
        $instituteName = (string)($general['institute_name'] ?: $branding['crm_name'] ?: 'Student Enquiry CRM');
        $phone = (string)($general['contact_phone'] ?? '');
        $whatsapp = (string)($general['whatsapp_number'] ?? '');
        $code = (string)$enquiry['enquiry_code'];
        $courseList = !empty($courses) ? implode(', ', $courses) : 'General Enquiry';

        $subject = "We Received Your Enquiry ({$code}) - {$instituteName}";
        $html = "
        <div style=\"font-family:Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden\">
            <div style=\"background:#1d4ed8;color:#ffffff;padding:22px 24px\">
                <h2 style=\"margin:0;font-size:18px\">Thank You for Your Enquiry</h2>
                <p style=\"margin:6px 0 0;font-size:13px;opacity:0.9\">" . Security::e($instituteName) . "</p>
            </div>
            <div style=\"padding:24px;color:#1e293b;font-size:14px;line-height:1.6\">
                <p>Dear " . Security::e((string)$enquiry['full_name']) . ",</p>
                <p>Thank you for reaching out to us. Our admissions counsellor has received your enquiry and will contact you shortly with complete course details, schedules, and guidance.</p>
                <div style=\"background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:14px;margin:16px 0\">
                    <div><strong>Enquiry Reference:</strong> " . Security::e($code) . "</div>
                    <div style=\"margin-top:6px\"><strong>Selected Courses:</strong> " . Security::e($courseList) . "</div>
                </div>
                <p style=\"margin-bottom:4px\"><strong>Need immediate assistance?</strong></p>
                <p style=\"margin-top:0;color:#475569\">" . ($phone !== '' ? 'Phone: ' . Security::e($phone) . ' &nbsp; ' : '') . ($whatsapp !== '' ? 'WhatsApp: ' . Security::e($whatsapp) : '') . "</p>
            </div>
        </div>";

        return self::deliver($pdo, $emailCfg, $studentEmail, (string)$enquiry['full_name'], $subject, $html, 'student_confirmation', (int)$enquiry['id']);
    }

    public static function sendTestEmail(PDO $pdo, string $toEmail): array
    {
        $all = Settings::getAll($pdo, true);
        $emailCfg = $all['email'] ?? [];
        $branding = Settings::getBranding($pdo);
        $crmName = (string)($branding['crm_name'] ?: 'Student Enquiry CRM');
        $subject = $crmName . ' — SMTP Configuration Test';
        $html = '<p>This is a live SMTP verification email sent from your Hostinger <strong>' . Security::e($crmName) . '</strong> instance at ' . Security::e(date('Y-m-d H:i:s')) . ' IST.</p>';
        return self::deliver($pdo, $emailCfg, $toEmail, 'CRM Administrator', $subject, $html, 'smtp_test', null);
    }

    public static function sendFollowupReminder(PDO $pdo, array $followup, string $recipientEmail, string $recipientName): array
    {
        $all = Settings::getAll($pdo, true);
        $emailCfg = $all['email'] ?? [];
        $subject = 'Follow-up Reminder: ' . ($followup['full_name'] ?? 'Student') . ' (' . ($followup['enquiry_code'] ?? '') . ')';
        $html = "
        <div style=\"font-family:Arial,sans-serif;max-width:600px;margin:0 auto\">
            <h3>Scheduled Student Follow-up Reminder</h3>
            <p><strong>Enquiry:</strong> " . Security::e((string)($followup['enquiry_code'] ?? '')) . " — " . Security::e((string)($followup['full_name'] ?? '')) . "</p>
            <p><strong>Mobile:</strong> " . Security::e((string)($followup['mobile_number'] ?? '')) . "</p>
            <p><strong>Scheduled For:</strong> " . Security::e((string)($followup['scheduled_date'] ?? '')) . " " . Security::e((string)($followup['scheduled_time'] ?? '')) . "</p>
            <p><strong>Notes:</strong> " . Security::e((string)($followup['notes'] ?? '-')) . "</p>
        </div>";
        return self::deliver($pdo, $emailCfg, $recipientEmail, $recipientName, $subject, $html, 'followup_reminder', isset($followup['enquiry_id']) ? (int)$followup['enquiry_id'] : null);
    }

    public static function sendCustomEmail(
        PDO $pdo,
        string $toEmail,
        string $toName,
        string $subject,
        string $plainTextBody,
        ?int $enquiryId = null,
        string $emailType = 'crm_custom_email'
    ): array {
        $toEmail = trim($toEmail);
        if ($toEmail === '' || !Validator::isValidEmail($toEmail)) {
            return ['sent' => false, 'error' => 'Valid recipient email address is required.'];
        }
        $all = Settings::getAll($pdo, true);
        $emailCfg = $all['email'] ?? [];
        $general = $all['general'] ?? [];
        $branding = Settings::getBranding($pdo);
        $instituteName = Security::e((string)($general['institute_name'] ?: $branding['crm_name'] ?: 'Student Enquiry CRM'));
        $safeSubject = trim($subject) !== '' ? trim($subject) : "Message from {$instituteName}";
        $escapedBody = nl2br(Security::e($plainTextBody));

        $html = "
        <div style=\"font-family:Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden\">
            <div style=\"background:#0f172a;color:#ffffff;padding:18px 24px\">
                <h2 style=\"margin:0;font-size:16px\">{$instituteName}</h2>
            </div>
            <div style=\"padding:24px;color:#1e293b;font-size:14px;line-height:1.65\">{$escapedBody}</div>
        </div>";

        return self::deliver($pdo, $emailCfg, $toEmail, $toName !== '' ? $toName : 'Learner', $safeSubject, $html, $emailType, $enquiryId);
    }

    private static function deliver(
        PDO $pdo,
        array $smtp,
        string $toEmail,
        string $toName,
        string $subject,
        string $htmlBody,
        string $emailType,
        ?int $enquiryId
    ): array {
        $logId = self::insertLog($pdo, $enquiryId, $toEmail, $toName, $emailType, $subject);

        $host = trim((string)($smtp['smtp_host'] ?? ''));
        $port = (int)($smtp['smtp_port'] ?? 587);
        $username = trim((string)($smtp['smtp_username'] ?? ''));
        $password = (string)($smtp['smtp_password'] ?? '');
        $encryption = strtolower(trim((string)($smtp['smtp_encryption'] ?? 'tls')));
        $branding = Settings::getBranding($pdo);
        $senderName = trim((string)($smtp['sender_name'] ?? ($branding['crm_name'] ?: 'Student Enquiry CRM')));
        $senderEmail = trim((string)($smtp['sender_email'] ?? $username));

        if ($host === '' || $senderEmail === '') {
            $err = 'SMTP host or sender email is not configured in Admin -> Email Settings.';
            self::updateLog($pdo, $logId, 'Failed', $err);
            return ['sent' => false, 'error' => $err, 'log_id' => $logId];
        }

        $autoload = dirname(__DIR__) . '/vendor/autoload.php';
        if (is_file($autoload)) {
            require_once $autoload;
        }

        if (!class_exists(\PHPMailer\PHPMailer\PHPMailer::class)) {
            $err = 'PHPMailer is not installed. Run "composer install" inside the backend/ directory to enable SMTP delivery.';
            self::updateLog($pdo, $logId, 'Failed', $err);
            return ['sent' => false, 'error' => $err, 'log_id' => $logId];
        }

        try {
            $mail = new \PHPMailer\PHPMailer\PHPMailer(true);
            $mail->isSMTP();
            $mail->Host = $host;
            $mail->Port = $port > 0 ? $port : 587;
            $mail->SMTPAuth = ($username !== '' || $password !== '');
            $mail->Username = $username;
            $mail->Password = $password;
            $mail->CharSet = 'UTF-8';
            $mail->Timeout = 15;

            if ($encryption === 'ssl') {
                $mail->SMTPSecure = \PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS;
            } elseif ($encryption === 'tls') {
                $mail->SMTPSecure = \PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
            } else {
                $mail->SMTPSecure = '';
                $mail->SMTPAutoTLS = false;
            }

            $mail->setFrom($senderEmail, $senderName);
            $mail->addAddress($toEmail, $toName);
            $mail->isHTML(true);
            $mail->Subject = $subject;
            $mail->Body = $htmlBody;
            $mail->AltBody = trim(strip_tags(str_replace(['<br>', '<br/>', '</p>', '</tr>'], "\n", $htmlBody)));

            $mail->send();
            self::updateLog($pdo, $logId, 'Sent', null);
            return ['sent' => true, 'log_id' => $logId];
        } catch (Throwable $e) {
            $err = $e->getMessage();
            Response::log('SMTP_MAIL_ERROR: ' . $err);
            self::updateLog($pdo, $logId, 'Failed', $err);
            return ['sent' => false, 'error' => $err, 'log_id' => $logId];
        }
    }

    private static function insertLog(
        PDO $pdo,
        ?int $enquiryId,
        string $toEmail,
        string $toName,
        string $emailType,
        string $subject
    ): int {
        $stmt = $pdo->prepare(
            "INSERT INTO crm_email_logs (enquiry_id, recipient_email, recipient_name, email_type, subject, status)
             VALUES (:eid, :email, :name, :etype, :subj, 'Queued')"
        );
        $stmt->execute([
            ':eid' => $enquiryId,
            ':email' => $toEmail,
            ':name' => $toName,
            ':etype' => $emailType,
            ':subj' => $subject,
        ]);
        return (int)$pdo->lastInsertId();
    }

    private static function updateLog(PDO $pdo, int $logId, string $status, ?string $error): void
    {
        $stmt = $pdo->prepare(
            "UPDATE crm_email_logs
             SET status = :st, error_message = :err, sent_at = CASE WHEN :st2 = 'Sent' THEN NOW() ELSE sent_at END
             WHERE id = :id"
        );
        $stmt->execute([
            ':st' => $status,
            ':st2' => $status,
            ':err' => $error,
            ':id' => $logId,
        ]);
    }
}
