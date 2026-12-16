<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * Business logic, token lifecycle cryptography, validation, private document storage,
 * and CRM synchronization for the standalone Student Information Collection Portal.
 */
final class StudentPortalHelper
{
    public const VALID_STATUSES = [
        'Not Sent',
        'Link Sent',
        'Opened',
        'Draft',
        'Submitted',
        'Under Review',
        'Correction Required',
        'Verified',
        'Rejected',
    ];

    public const LOCKED_FOR_STUDENT_STATUSES = [
        'Submitted',
        'Under Review',
        'Verified',
        'Rejected',
    ];

    public const VALID_EMPLOYMENT_STATUSES = [
        'Currently Studying',
        'Employed',
        'Self-employed',
        'Not Currently Working',
        'Other',
    ];

    public const DOC_CATEGORIES = [
        'Student Photograph',
        'Education Certificates',
        'Identity Proof',
        'Address Proof',
        'Resume',
        'Other Supporting Documents',
    ];

    public const ALLOWED_EXT_MIME = [
        'pdf' => ['application/pdf'],
        'jpg' => ['image/jpeg'],
        'jpeg' => ['image/jpeg'],
        'png' => ['image/png'],
        'webp' => ['image/webp'],
    ];

    public const ALL_CONFIGURABLE_FIELDS = [
        'full_name' => 'Full Name',
        'date_of_birth' => 'Date of Birth',
        'gender' => 'Gender',
        'nationality' => 'Nationality',
        'preferred_language' => 'Preferred Language',
        'primary_mobile' => 'Primary Mobile Number',
        'alternate_mobile' => 'Alternate Mobile Number',
        'email' => 'Email Address',
        'current_address' => 'Current Address',
        'permanent_address' => 'Permanent Address',
        'city' => 'City',
        'state' => 'State',
        'postal_code' => 'Postal Code',
        'education_records' => 'At Least One Education Record',
        'employment_status' => 'Employment Status',
        'emergency_contact_name' => 'Emergency Contact Name',
        'emergency_relationship' => 'Emergency Contact Relationship',
        'emergency_mobile' => 'Emergency Contact Mobile',
    ];

    public static function getPortalConfig(PDO $pdo, ?int $courseId = null): array
    {
        $raw = [];
        if (SchemaCompat::hasTable($pdo, 'crm_settings')) {
            $raw = Settings::getGroup($pdo, 'student_portal', false);
        }

        $defaultMandatoryFields = [
            'full_name',
            'date_of_birth',
            'primary_mobile',
            'email',
            'current_address',
            'city',
            'state',
            'postal_code',
            'education_records',
            'employment_status',
            'emergency_contact_name',
            'emergency_relationship',
            'emergency_mobile',
        ];
        $defaultMandatoryDocs = ['Student Photograph', 'Identity Proof'];

        $mandatoryFields = is_array($raw['mandatory_fields_json'] ?? null)
            ? array_values(array_intersect($raw['mandatory_fields_json'], array_keys(self::ALL_CONFIGURABLE_FIELDS)))
            : $defaultMandatoryFields;

        $mandatoryDocs = is_array($raw['mandatory_docs_json'] ?? null)
            ? array_values(array_intersect($raw['mandatory_docs_json'], self::DOC_CATEGORIES))
            : $defaultMandatoryDocs;

        $courseDocRequirements = is_array($raw['course_doc_requirements_json'] ?? null)
            ? $raw['course_doc_requirements_json']
            : [];

        $effectiveMandatoryDocs = $mandatoryDocs;
        if ($courseId !== null && $courseId > 0) {
            $key = (string)$courseId;
            if (isset($courseDocRequirements[$key]) && is_array($courseDocRequirements[$key])) {
                $courseSpecific = array_values(array_intersect($courseDocRequirements[$key], self::DOC_CATEGORIES));
                if (!empty($courseSpecific)) {
                    $effectiveMandatoryDocs = $courseSpecific;
                }
            }
        }

        $validityDays = Validator::clampInt($raw['link_validity_days'] ?? 7, 1, 90, 7);

        return [
            'portal_enabled' => array_key_exists('portal_enabled', $raw) ? (bool)$raw['portal_enabled'] : true,
            'link_validity_days' => $validityDays,
            'allow_doc_replace_before_submit' => array_key_exists('allow_doc_replace_before_submit', $raw)
                ? (bool)$raw['allow_doc_replace_before_submit']
                : true,
            'show_gender_field' => array_key_exists('show_gender_field', $raw) ? (bool)$raw['show_gender_field'] : true,
            'mandatory_fields' => $mandatoryFields,
            'mandatory_docs' => $mandatoryDocs,
            'effective_mandatory_docs' => $effectiveMandatoryDocs,
            'course_doc_requirements' => $courseDocRequirements,
            'instructions_text' => (string)($raw['instructions_text'] ?? 'Please complete all sections accurately and upload clear scans or photos of your supporting documents. You can save a draft at any point and resume later using this private link before submitting.'),
            'privacy_notice_text' => (string)($raw['privacy_notice_text'] ?? 'I confirm that all information and supporting documents submitted in this form are accurate and genuine. I consent to the institute securely storing and verifying these details solely for academic admission, regulatory compliance, and student support.'),
            'whatsapp_invite_template' => (string)($raw['whatsapp_invite_template'] ?? "Hello {Student Name},\n\nCongratulations on your admission to {Course Name} ({Admission Number}) at {Institute Name}!\n\nPlease complete your Student Information & Document Verification Form using your private portal link below (valid until {Expiry Date}):\n{Portal Link}\n\nThank you,\nAdmissions Team"),
            'email_invite_subject' => (string)($raw['email_invite_subject'] ?? 'Complete Your Student Information Form — {Admission Number} | {Institute Name}'),
            'email_invite_template' => (string)($raw['email_invite_template'] ?? "Dear {Student Name},\n\nWelcome to {Institute Name}! Your admission reference is {Admission Number} for {Course Name}.\n\nPlease complete your Student Information & Document Upload form at your earliest convenience using your personal link:\n{Portal Link}\n\nThis secure link expires on {Expiry Date}. You may save your progress as a draft and resume before final submission.\n\nWarm regards,\nAdmissions Team"),
            'correction_request_template' => (string)($raw['correction_request_template'] ?? "Dear {Student Name},\n\nOur admissions team reviewed your Student Information Form ({Admission Number}) and requests corrections on the following items:\n{Correction Note}\n\nPlease update your details and re-submit using your private link:\n{Portal Link}\n\nThank you,\nAdmissions Team"),
        ];
    }

    private static function cryptoKey(): string
    {
        $cfg = Database::getConfig();
        $secret = trim((string)($cfg['app']['secret'] ?? ''));
        if ($secret === '') {
            $secret = implode('|', [
                (string)($cfg['db']['host'] ?? ''),
                (string)($cfg['db']['database'] ?? ''),
                (string)($cfg['db']['username'] ?? ''),
                'student-portal-fallback-v1',
            ]);
        }
        return hash('sha256', 'student-portal-token:' . $secret, true);
    }

    public static function hashToken(string $rawToken): string
    {
        return hash('sha256', trim($rawToken));
    }

    public static function encryptToken(string $rawToken): string
    {
        $key = self::cryptoKey();
        if (function_exists('openssl_encrypt')) {
            $iv = random_bytes(12);
            $tag = '';
            $cipher = openssl_encrypt($rawToken, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
            if ($cipher !== false && $tag !== '') {
                return 'v1:' . base64_encode($iv . $tag . $cipher);
            }
        }
        return '';
    }

    public static function decryptToken(?string $stored): ?string
    {
        if (!is_string($stored) || !str_starts_with($stored, 'v1:')) {
            return null;
        }
        $raw = base64_decode(substr($stored, 3), true);
        if ($raw === false || strlen($raw) < 29 || !function_exists('openssl_decrypt')) {
            return null;
        }
        $iv = substr($raw, 0, 12);
        $tag = substr($raw, 12, 16);
        $cipher = substr($raw, 28);
        $plain = openssl_decrypt($cipher, 'aes-256-gcm', self::cryptoKey(), OPENSSL_RAW_DATA, $iv, $tag);
        return is_string($plain) && preg_match('/^[a-f0-9]{64}$/', $plain) ? $plain : null;
    }

    public static function buildPortalUrl(string $rawToken): string
    {
        return Security::appUrl('student-registration/' . rawurlencode($rawToken));
    }

    public static function ensurePrivateStorage(): string
    {
        $dir = dirname(__DIR__) . '/storage/uploads/student-portal';
        if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) {
            throw new \RuntimeException('Student portal storage directory could not be created.');
        }
        $parentHt = dirname($dir) . '/.htaccess';
        $denyRule = "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Deny from all\n</IfModule>\n";
        if (!is_file($parentHt)) {
            @file_put_contents($parentHt, $denyRule);
        }
        $subHt = $dir . '/.htaccess';
        if (!is_file($subHt)) {
            @file_put_contents($subHt, $denyRule);
        }
        $idxFile = $dir . '/index.php';
        if (!is_file($idxFile)) {
            @file_put_contents($idxFile, "<?php http_response_code(403); exit;\n");
        }
        $real = realpath($dir);
        if ($real === false) {
            throw new \RuntimeException('Student portal storage directory is unavailable.');
        }
        return $real;
    }

    public static function enforcePublicRateLimit(PDO $pdo, string $scope, int $maxHits = 80, int $windowMinutes = 10): void
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_login_attempts')) {
            return;
        }
        try {
            $ident = substr('sp:' . $scope, 0, 120);
            $ip = Security::clientIp();
            $chk = $pdo->prepare(
                "SELECT COUNT(*) FROM crm_login_attempts
                 WHERE identifier = :ident AND ip_address = :ip
                   AND attempted_at >= DATE_SUB(NOW(), INTERVAL :mins MINUTE)"
            );
            $chk->bindValue(':ident', $ident, PDO::PARAM_STR);
            $chk->bindValue(':ip', $ip, PDO::PARAM_STR);
            $chk->bindValue(':mins', $windowMinutes, PDO::PARAM_INT);
            $chk->execute();
            if ((int)$chk->fetchColumn() >= $maxHits) {
                Response::error('Too many requests received from your connection. Please wait a few minutes and retry.', 429);
            }
            $ins = $pdo->prepare("INSERT INTO crm_login_attempts (identifier, ip_address) VALUES (:ident, :ip)");
            $ins->execute([':ident' => $ident, ':ip' => $ip]);
        } catch (Throwable $ignored) {
            // Do not fail valid requests if rate limit counter cannot record
        }
    }

    /**
     * Resolve and validate a public student registration token without exposing internal CRM data.
     */
    public static function resolveTokenSession(PDO $pdo, string $rawToken): array
    {
        $config = self::getPortalConfig($pdo);
        if (!$config['portal_enabled']) {
            return ['valid' => false, 'reason' => 'disabled', 'message' => 'The Student Information Collection Portal is currently closed by the institute administrator.'];
        }

        $clean = strtolower(trim($rawToken));
        if (!preg_match('/^[a-f0-9]{64}$/', $clean)) {
            return ['valid' => false, 'reason' => 'not_found', 'message' => 'This student registration link is invalid. Please request a fresh link from the admissions desk.'];
        }

        $hash = self::hashToken($clean);
        $hasInfoStatusCol = SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'student_info_status');
        $infoStatusExpr = $hasInfoStatusCol ? 'en.student_info_status' : "'Not Sent' AS student_info_status";
        $stmt = $pdo->prepare(
            "SELECT t.*, en.admission_number, en.enquiry_id, en.full_name AS enrol_full_name,
                    en.email AS enrol_email, en.mobile_number AS enrol_mobile, en.alternate_phone AS enrol_alt_phone,
                    en.address AS enrol_address, en.course_id, en.course_name, en.training_mode,
                    en.batch_name, en.duration_label, en.admission_date, en.enrolment_status,
                    {$infoStatusExpr}
             FROM crm_student_registration_tokens t
             INNER JOIN crm_enrolments en ON en.id = t.enrolment_id
             WHERE t.token_hash = :th
             LIMIT 1"
        );
        $stmt->execute([':th' => $hash]);
        $row = $stmt->fetch();

        if (!$row) {
            return ['valid' => false, 'reason' => 'not_found', 'message' => 'This student registration link does not exist or has been replaced with a newer link.'];
        }

        if (($row['status'] ?? '') === 'Revoked') {
            return ['valid' => false, 'reason' => 'revoked', 'message' => 'This registration link has been revoked by the admissions team. Please contact support for an updated link.'];
        }

        $expiresTs = strtotime((string)$row['expires_at']);
        if (($row['status'] ?? '') === 'Expired' || ($expiresTs !== false && $expiresTs < time())) {
            if (($row['status'] ?? '') === 'Active') {
                $pdo->prepare("UPDATE crm_student_registration_tokens SET status = 'Expired' WHERE id = :id")
                    ->execute([':id' => (int)$row['id']]);
            }
            return ['valid' => false, 'reason' => 'expired', 'message' => 'This registration link expired on ' . date('d M Y, h:i A', $expiresTs ?: time()) . '. Please request a renewed link from admissions.'];
        }

        $enrolmentId = (int)$row['enrolment_id'];
        $submission = null;
        if (SchemaCompat::hasTable($pdo, 'crm_student_information_submissions')) {
            $subStmt = $pdo->prepare("SELECT * FROM crm_student_information_submissions WHERE enrolment_id = :enid LIMIT 1");
            $subStmt->execute([':enid' => $enrolmentId]);
            $submission = $subStmt->fetch() ?: null;
        }

        return [
            'valid' => true,
            'reason' => 'ok',
            'token' => $row,
            'submission' => $submission,
            'course_config' => self::getPortalConfig($pdo, !empty($row['course_id']) ? (int)$row['course_id'] : null),
        ];
    }

    public static function ensureSubmissionRecord(PDO $pdo, int $enrolmentId, ?int $tokenId, string $defaultStatus = 'Link Sent'): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_student_information_submissions')) {
            return [];
        }
        $stmt = $pdo->prepare("SELECT * FROM crm_student_information_submissions WHERE enrolment_id = :enid LIMIT 1");
        $stmt->execute([':enid' => $enrolmentId]);
        $existing = $stmt->fetch();
        if ($existing) {
            return $existing;
        }
        $ins = $pdo->prepare(
            "INSERT INTO crm_student_information_submissions (enrolment_id, token_id, status)
             VALUES (:enid, :tid, :st)
             ON DUPLICATE KEY UPDATE token_id = COALESCE(VALUES(token_id), token_id)"
        );
        $ins->execute([
            ':enid' => $enrolmentId,
            ':tid' => $tokenId,
            ':st' => $defaultStatus,
        ]);
        $stmt->execute([':enid' => $enrolmentId]);
        return $stmt->fetch() ?: [];
    }

    public static function setEnrolmentPortalStatus(PDO $pdo, int $enrolmentId, string $status): void
    {
        if (!in_array($status, self::VALID_STATUSES, true)) {
            return;
        }
        if (SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'student_info_status')) {
            $pdo->prepare("UPDATE crm_enrolments SET student_info_status = :st WHERE id = :id")
                ->execute([':st' => $status, ':id' => $enrolmentId]);
        }
    }

    public static function logAudit(
        PDO $pdo,
        int $enrolmentId,
        string $actorType,
        ?int $adminId,
        string $action,
        string $summary,
        mixed $prev = null,
        mixed $next = null
    ): void {
        if (!SchemaCompat::hasTable($pdo, 'crm_student_info_audit_logs')) {
            return;
        }
        try {
            $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);
            $stmt = $pdo->prepare(
                "INSERT INTO crm_student_info_audit_logs (
                    enrolment_id, actor_type, actor_admin_id, action, summary,
                    previous_json, new_json, ip_address, user_agent
                 ) VALUES (
                    :enid, :atype, :aid, :act, :sum, :prev, :next, :ip, :ua
                 )"
            );
            $stmt->execute([
                ':enid' => $enrolmentId,
                ':atype' => in_array($actorType, ['student', 'admin', 'system'], true) ? $actorType : 'system',
                ':aid' => $adminId,
                ':act' => substr($action, 0, 100),
                ':sum' => substr($summary, 0, 500),
                ':prev' => $prev !== null ? json_encode($prev, JSON_UNESCAPED_UNICODE) : null,
                ':next' => $next !== null ? json_encode($next, JSON_UNESCAPED_UNICODE) : null,
                ':ip' => Security::clientIp(),
                ':ua' => $ua !== '' ? $ua : null,
            ]);
        } catch (Throwable $e) {
            Response::log('STUDENT_INFO_AUDIT_ERROR: ' . $e->getMessage());
        }
    }

    public static function renderTemplate(string $template, array $vars): string
    {
        return str_replace(array_keys($vars), array_values($vars), $template);
    }

    public static function buildPrepopulatedStudentData(PDO $pdo, int $enrolmentId, ?array $enrolment = null): array
    {
        if ($enrolment === null) {
            $hasInfoStatusCol = SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'student_info_status');
            $infoStatusExpr = $hasInfoStatusCol ? 'student_info_status' : "'Not Sent' AS student_info_status";
            $eStmt = $pdo->prepare(
                "SELECT id, admission_number, enquiry_id, full_name, email, mobile_number, alternate_phone, address,
                        course_id, course_name, training_mode, batch_name, duration_label, admission_date, enrolment_status, {$infoStatusExpr}
                 FROM crm_enrolments WHERE id = :id LIMIT 1"
            );
            $eStmt->execute([':id' => $enrolmentId]);
            $enrolment = $eStmt->fetch() ?: [];
        }

        $enquiry = null;
        if (!empty($enrolment['enquiry_id']) && SchemaCompat::hasTable($pdo, 'crm_enquiries')) {
            $candidateCols = [
                'full_name',
                'mobile_number',
                'whatsapp_number',
                'email',
                'profile_type',
                'education_level',
                'college_institution',
                'department_stream',
                'year_of_study',
                'current_job_role',
                'industry',
                'total_experience',
                'preferred_location',
            ];
            $selectCols = array_values(array_filter(
                $candidateCols,
                static fn (string $c): bool => SchemaCompat::hasColumn($pdo, 'crm_enquiries', $c)
            ));
            if (!empty($selectCols)) {
                $qStmt = $pdo->prepare(
                    'SELECT ' . implode(', ', $selectCols) . ' FROM crm_enquiries WHERE id = :eid LIMIT 1'
                );
                $qStmt->execute([':eid' => (int)$enrolment['enquiry_id']]);
                $enquiry = $qStmt->fetch() ?: null;
            }
        }

        $personalRow = null;
        if (SchemaCompat::hasTable($pdo, 'crm_student_personal_details')) {
            $pStmt = $pdo->prepare("SELECT * FROM crm_student_personal_details WHERE enrolment_id = :enid LIMIT 1");
            $pStmt->execute([':enid' => $enrolmentId]);
            $personalRow = $pStmt->fetch() ?: null;
        }

        $personal = [
            'full_name' => (string)($personalRow['full_name'] ?? $enrolment['enrol_full_name'] ?? $enrolment['full_name'] ?? $enquiry['full_name'] ?? ''),
            'date_of_birth' => (string)($personalRow['date_of_birth'] ?? ''),
            'gender' => (string)($personalRow['gender'] ?? ''),
            'nationality' => (string)($personalRow['nationality'] ?? ''),
            'preferred_language' => (string)($personalRow['preferred_language'] ?? ''),
            'primary_mobile' => (string)($personalRow['primary_mobile'] ?? $enrolment['enrol_mobile'] ?? $enrolment['mobile_number'] ?? $enquiry['mobile_number'] ?? ''),
            'alternate_mobile' => (string)($personalRow['alternate_mobile'] ?? $enrolment['enrol_alt_phone'] ?? $enrolment['alternate_phone'] ?? $enquiry['whatsapp_number'] ?? ''),
            'email' => (string)($personalRow['email'] ?? $enrolment['enrol_email'] ?? $enrolment['email'] ?? $enquiry['email'] ?? ''),
            'current_address' => (string)($personalRow['current_address'] ?? $enrolment['enrol_address'] ?? $enrolment['address'] ?? ''),
            'permanent_address' => (string)($personalRow['permanent_address'] ?? ''),
            'city' => (string)($personalRow['city'] ?? $enquiry['preferred_location'] ?? ''),
            'state' => (string)($personalRow['state'] ?? ''),
            'postal_code' => (string)($personalRow['postal_code'] ?? ''),
            'profile_photo_doc_id' => !empty($personalRow['profile_photo_doc_id']) ? (int)$personalRow['profile_photo_doc_id'] : null,
        ];

        $education = [];
        if (SchemaCompat::hasTable($pdo, 'crm_student_education_records')) {
            $edStmt = $pdo->prepare(
                "SELECT id, qualification, course_specialization, institution_college, university_board,
                        year_of_passing, score_percentage, certificate_doc_id, sort_order
                 FROM crm_student_education_records
                 WHERE enrolment_id = :enid
                 ORDER BY sort_order ASC, id ASC"
            );
            $edStmt->execute([':enid' => $enrolmentId]);
            $education = $edStmt->fetchAll();
        }

        if (empty($education) && $enquiry && (!empty($enquiry['education_level']) || !empty($enquiry['college_institution']))) {
            $yearRaw = trim((string)($enquiry['year_of_study'] ?? ''));
            $yearNum = (is_numeric($yearRaw) && (int)$yearRaw >= 1950 && (int)$yearRaw <= ((int)date('Y') + 6))
                ? (int)$yearRaw
                : null;
            $education = [[
                'id' => null,
                'qualification' => (string)($enquiry['education_level'] ?? ''),
                'course_specialization' => (string)($enquiry['department_stream'] ?? ''),
                'institution_college' => (string)($enquiry['college_institution'] ?? ''),
                'university_board' => '',
                'year_of_passing' => $yearNum,
                'score_percentage' => '',
                'certificate_doc_id' => null,
                'sort_order' => 1,
            ]];
        }

        $empRow = null;
        if (SchemaCompat::hasTable($pdo, 'crm_student_employment_records')) {
            $empStmt = $pdo->prepare("SELECT * FROM crm_student_employment_records WHERE enrolment_id = :enid LIMIT 1");
            $empStmt->execute([':enid' => $enrolmentId]);
            $empRow = $empStmt->fetch() ?: null;
        }

        $defaultEmpStatus = 'Currently Studying';
        if ($enquiry && (($enquiry['profile_type'] ?? '') === 'Working Professional' || !empty($enquiry['current_job_role']))) {
            $defaultEmpStatus = 'Employed';
        }
        $prevEmp = [];
        if ($empRow && !empty($empRow['previous_employment_json'])) {
            $dec = json_decode((string)$empRow['previous_employment_json'], true);
            if (is_array($dec)) {
                $prevEmp = $dec;
            }
        }
        $employment = [
            'employment_status' => (string)($empRow['employment_status'] ?? $defaultEmpStatus),
            'company_name' => (string)($empRow['company_name'] ?? ''),
            'job_designation' => (string)($empRow['job_designation'] ?? $enquiry['current_job_role'] ?? ''),
            'industry' => (string)($empRow['industry'] ?? $enquiry['industry'] ?? ''),
            'total_experience' => (string)($empRow['total_experience'] ?? $enquiry['total_experience'] ?? ''),
            'current_experience' => (string)($empRow['current_experience'] ?? ''),
            'previous_employment' => $prevEmp,
        ];

        $emRow = null;
        if (SchemaCompat::hasTable($pdo, 'crm_student_emergency_contacts')) {
            $emStmt = $pdo->prepare("SELECT * FROM crm_student_emergency_contacts WHERE enrolment_id = :enid LIMIT 1");
            $emStmt->execute([':enid' => $enrolmentId]);
            $emRow = $emStmt->fetch() ?: null;
        }
        $emergency = [
            'contact_name' => (string)($emRow['contact_name'] ?? ''),
            'relationship' => (string)($emRow['relationship'] ?? ''),
            'mobile_number' => (string)($emRow['mobile_number'] ?? ''),
            'alternate_contact' => (string)($emRow['alternate_contact'] ?? ''),
        ];

        $documents = [];
        if (SchemaCompat::hasTable($pdo, 'crm_student_documents')) {
            $docStmt = $pdo->prepare(
                "SELECT id, enrolment_id, doc_category, title, original_name, mime_type, file_size,
                        verification_status, rejection_reason, uploaded_by, created_at, updated_at
                 FROM crm_student_documents
                 WHERE enrolment_id = :enid
                 ORDER BY doc_category ASC, created_at DESC, id DESC"
            );
            $docStmt->execute([':enid' => $enrolmentId]);
            $documents = $docStmt->fetchAll();
        }

        return [
            'personal' => $personal,
            'education' => $education,
            'employment' => $employment,
            'emergency' => $emergency,
            'documents' => $documents,
        ];
    }

    /**
     * Build admin-side review bundle attached inside Enrolment Detail & Info Review endpoints.
     */
    public static function getAdminStudentInfoBundle(PDO $pdo, int $enrolmentId, array $enrolment, bool $canManageLinks = false): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_student_information_submissions')) {
            return ['migration_required' => true];
        }

        $subStmt = $pdo->prepare(
            "SELECT s.*, a.full_name AS verified_by_name
             FROM crm_student_information_submissions s
             LEFT JOIN crm_admins a ON a.id = s.verified_by_admin_id
             WHERE s.enrolment_id = :enid
             LIMIT 1"
        );
        $subStmt->execute([':enid' => $enrolmentId]);
        $submission = $subStmt->fetch() ?: null;

        $tokensRaw = [];
        if (SchemaCompat::hasTable($pdo, 'crm_student_registration_tokens')) {
            $tokStmt = $pdo->prepare(
                "SELECT t.id, t.enrolment_id, t.token_encrypted, t.status, t.expires_at, t.opened_count,
                        t.first_opened_at, t.last_opened_at, t.sent_via, t.sent_at, t.revoked_at,
                        t.created_at, crt.full_name AS created_by_name
                 FROM crm_student_registration_tokens t
                 LEFT JOIN crm_admins crt ON crt.id = t.created_by_admin_id
                 WHERE t.enrolment_id = :enid
                 ORDER BY t.id DESC
                 LIMIT 10"
            );
            $tokStmt->execute([':enid' => $enrolmentId]);
            $tokensRaw = $tokStmt->fetchAll();
        }

        $activeToken = null;
        $tokenHistory = [];
        foreach ($tokensRaw as $tr) {
            $effectiveStatus = (string)$tr['status'];
            $expTs = strtotime((string)$tr['expires_at']);
            if ($effectiveStatus === 'Active' && $expTs !== false && $expTs < time()) {
                $effectiveStatus = 'Expired';
            }
            $portalUrl = null;
            if ($canManageLinks && in_array($effectiveStatus, ['Active'], true)) {
                $plain = self::decryptToken($tr['token_encrypted'] ?? null);
                if ($plain !== null) {
                    $portalUrl = self::buildPortalUrl($plain);
                }
            }
            unset($tr['token_encrypted']);
            $tr['effective_status'] = $effectiveStatus;
            $tr['portal_url'] = $portalUrl;
            if ($activeToken === null && $effectiveStatus === 'Active') {
                $activeToken = $tr;
            }
            $tokenHistory[] = $tr;
        }

        $data = self::buildPrepopulatedStudentData($pdo, $enrolmentId, $enrolment);

        $auditLogs = [];
        if (SchemaCompat::hasTable($pdo, 'crm_student_info_audit_logs')) {
            $audStmt = $pdo->prepare(
                "SELECT al.*, a.full_name AS actor_admin_name
                 FROM crm_student_info_audit_logs al
                 LEFT JOIN crm_admins a ON a.id = al.actor_admin_id
                 WHERE al.enrolment_id = :enid
                 ORDER BY al.created_at DESC, al.id DESC
                 LIMIT 80"
            );
            $audStmt->execute([':enid' => $enrolmentId]);
            $auditLogs = $audStmt->fetchAll();
        }

        $courseConfig = self::getPortalConfig($pdo, !empty($enrolment['course_id']) ? (int)$enrolment['course_id'] : null);

        $correctionFields = [];
        $correctionDocs = [];
        if ($submission) {
            $cf = json_decode((string)($submission['correction_fields_json'] ?? '[]'), true);
            $cd = json_decode((string)($submission['correction_docs_json'] ?? '[]'), true);
            $correctionFields = is_array($cf) ? $cf : [];
            $correctionDocs = is_array($cd) ? $cd : [];
        }

        $effectiveStatus = (string)($submission['status'] ?? $enrolment['student_info_status'] ?? 'Not Sent');

        return [
            'migration_required' => false,
            'status' => $effectiveStatus,
            'submission' => $submission ? [
                'id' => (int)$submission['id'],
                'status' => $effectiveStatus,
                'current_step' => (int)$submission['current_step'],
                'consent_accepted' => (bool)$submission['consent_accepted'],
                'consent_accepted_at' => $submission['consent_accepted_at'],
                'correction_fields' => $correctionFields,
                'correction_docs' => $correctionDocs,
                'correction_note' => $submission['correction_note'],
                'admin_remarks' => $submission['admin_remarks'],
                'draft_saved_at' => $submission['draft_saved_at'],
                'submitted_at' => $submission['submitted_at'],
                'reviewed_at' => $submission['reviewed_at'],
                'verified_by_name' => $submission['verified_by_name'],
                'applied_to_enrolment_at' => $submission['applied_to_enrolment_at'],
            ] : null,
            'active_token' => $activeToken,
            'token_history' => $tokenHistory,
            'personal' => $data['personal'],
            'education' => $data['education'],
            'employment' => $data['employment'],
            'emergency' => $data['emergency'],
            'documents' => $data['documents'],
            'audit_logs' => $auditLogs,
            'portal_config' => $courseConfig,
        ];
    }

    /**
     * Synchronizes verified student details & approved documents into the core crm_enrolments record
     * while archiving previous CRM values cleanly in audit logs.
     */
    public static function applyVerifiedDataToEnrolment(PDO $pdo, int $enrolmentId, int $adminId): array
    {
        $enStmt = $pdo->prepare("SELECT * FROM crm_enrolments WHERE id = :id LIMIT 1");
        $enStmt->execute([':id' => $enrolmentId]);
        $enrolment = $enStmt->fetch();
        if (!$enrolment) {
            throw new \RuntimeException('Enrolment record not found.');
        }

        $pStmt = $pdo->prepare("SELECT * FROM crm_student_personal_details WHERE enrolment_id = :enid LIMIT 1");
        $pStmt->execute([':enid' => $enrolmentId]);
        $personal = $pStmt->fetch() ?: null;

        $previousValues = [
            'full_name' => $enrolment['full_name'],
            'mobile_number' => $enrolment['mobile_number'],
            'alternate_phone' => $enrolment['alternate_phone'],
            'email' => $enrolment['email'],
            'address' => $enrolment['address'],
        ];

        $updatedValues = $previousValues;
        if ($personal) {
            $addressParts = array_filter([
                trim((string)($personal['current_address'] ?? '')),
                trim((string)($personal['city'] ?? '')),
                trim((string)($personal['state'] ?? '')),
                trim((string)($personal['postal_code'] ?? '')),
            ], static fn (string $v): bool => $v !== '');
            $composedAddress = !empty($addressParts) ? implode(', ', $addressParts) : (string)($enrolment['address'] ?? '');

            $newFullName = trim((string)($personal['full_name'] ?? '')) ?: (string)$enrolment['full_name'];
            $newMobile = trim((string)($personal['primary_mobile'] ?? '')) ?: (string)$enrolment['mobile_number'];
            $newAlt = trim((string)($personal['alternate_mobile'] ?? ''));
            $newEmail = trim((string)($personal['email'] ?? ''));

            $hasInfoStatusCol = SchemaCompat::hasColumn($pdo, 'crm_enrolments', 'student_info_status');
            $upd = $pdo->prepare(
                "UPDATE crm_enrolments
                 SET full_name = :fn,
                     mobile_number = :mob,
                     alternate_phone = :alt,
                     email = :em,
                     address = :addr"
                     . ($hasInfoStatusCol ? ",\n                     student_info_status = 'Verified'" : '')
                 . "\n                 WHERE id = :id"
            );
            $upd->execute([
                ':fn' => substr($newFullName, 0, 150),
                ':mob' => substr($newMobile, 0, 20),
                ':alt' => $newAlt !== '' ? substr($newAlt, 0, 20) : $enrolment['alternate_phone'],
                ':em' => $newEmail !== '' ? substr($newEmail, 0, 160) : $enrolment['email'],
                ':addr' => $composedAddress !== '' ? substr($composedAddress, 0, 1000) : $enrolment['address'],
                ':id' => $enrolmentId,
            ]);

            $updatedValues = [
                'full_name' => $newFullName,
                'mobile_number' => $newMobile,
                'alternate_phone' => $newAlt !== '' ? $newAlt : $enrolment['alternate_phone'],
                'email' => $newEmail !== '' ? $newEmail : $enrolment['email'],
                'address' => $composedAddress,
            ];
        } else {
            self::setEnrolmentPortalStatus($pdo, $enrolmentId, 'Verified');
        }

        // Sync approved student documents into crm_enrolment_documents safely without duplicates
        $syncedDocs = 0;
        if (SchemaCompat::hasTable($pdo, 'crm_enrolment_documents')) {
            $portalBase = self::ensurePrivateStorage();
            $enrolDir = dirname(__DIR__) . '/storage/uploads/enrolments';
            if (!is_dir($enrolDir)) {
                mkdir($enrolDir, 0750, true);
            }
            $enrolHt = $enrolDir . '/.htaccess';
            if (!is_file($enrolHt)) {
                @file_put_contents($enrolHt, "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Deny from all\n</IfModule>\n");
            }
            $enrolReal = realpath($enrolDir);

            $docMap = [
                'Student Photograph' => 'Photo',
                'Identity Proof' => 'ID Proof',
                'Education Certificates' => 'Educational Certificate',
                'Address Proof' => 'Other',
                'Resume' => 'Other',
                'Other Supporting Documents' => 'Other',
            ];

            $sDocs = $pdo->prepare(
                "SELECT * FROM crm_student_documents
                 WHERE enrolment_id = :enid AND verification_status = 'Approved'"
            );
            $sDocs->execute([':enid' => $enrolmentId]);
            $approvedDocs = $sDocs->fetchAll();

            $chkExist = $pdo->prepare(
                "SELECT COUNT(*) FROM crm_enrolment_documents
                 WHERE enrolment_id = :enid AND original_name = :orig AND file_size = :sz AND title = :title"
            );
            $insDoc = $pdo->prepare(
                "INSERT INTO crm_enrolment_documents (
                    enrolment_id, document_type, title, original_name, stored_path, mime_type, file_size, uploaded_by_admin_id
                 ) VALUES (:enid, :dtype, :title, :orig, :path, :mime, :sz, :aid)"
            );

            foreach ($approvedDocs as $sd) {
                $targetType = $docMap[$sd['doc_category']] ?? 'Other';
                $targetTitle = substr('[Verified Portal] ' . $sd['title'], 0, 180);
                $chkExist->execute([
                    ':enid' => $enrolmentId,
                    ':orig' => $sd['original_name'],
                    ':sz' => (int)$sd['file_size'],
                    ':title' => $targetTitle,
                ]);
                if ((int)$chkExist->fetchColumn() > 0 || $enrolReal === false) {
                    continue;
                }
                $srcReal = realpath($portalBase . DIRECTORY_SEPARATOR . basename((string)$sd['stored_path']));
                if ($srcReal === false || !str_starts_with($srcReal, $portalBase . DIRECTORY_SEPARATOR) || !is_file($srcReal)) {
                    continue;
                }
                $ext = strtolower(pathinfo((string)$sd['original_name'], PATHINFO_EXTENSION)) ?: 'bin';
                $destFilename = sprintf('enrol_%d_portal_%s_%s.%s', $enrolmentId, date('YmdHis'), bin2hex(random_bytes(5)), $ext);
                if (@copy($srcReal, $enrolReal . DIRECTORY_SEPARATOR . $destFilename)) {
                    $insDoc->execute([
                        ':enid' => $enrolmentId,
                        ':dtype' => $targetType,
                        ':title' => $targetTitle,
                        ':orig' => $sd['original_name'],
                        ':path' => $destFilename,
                        ':mime' => $sd['mime_type'],
                        ':sz' => (int)$sd['file_size'],
                        ':aid' => $adminId,
                    ]);
                    $syncedDocs++;
                }
            }
        }

        $pdo->prepare(
            "UPDATE crm_student_information_submissions
             SET status = 'Verified',
                 verified_by_admin_id = :aid,
                 reviewed_at = NOW(),
                 applied_to_enrolment_at = NOW()
             WHERE enrolment_id = :enid"
        )->execute([':aid' => $adminId, ':enid' => $enrolmentId]);

        self::logAudit(
            $pdo,
            $enrolmentId,
            'admin',
            $adminId,
            'submission_verified',
            "Verified student portal submission and synced profile ({$syncedDocs} document(s) synced)",
            $previousValues,
            $updatedValues
        );
        Auth::auditLog($pdo, $adminId, 'enrolments', 'student_info_verified', $enrolmentId, $previousValues, $updatedValues);

        if (!empty($enrolment['enquiry_id'])) {
            Auth::logActivity(
                $pdo,
                (int)$enrolment['enquiry_id'],
                $adminId,
                'student_info_verified',
                "Verified Student Information Portal submission for Admission #{$enrolment['admission_number']}"
            );
        }

        return ['synced_documents' => $syncedDocs, 'previous' => $previousValues, 'updated' => $updatedValues];
    }

    public static function sendAdminSubmissionAlert(PDO $pdo, array $enrolment, string $submissionEventLabel = 'Submitted'): void
    {
        try {
            $all = Settings::getAll($pdo, true);
            $emailCfg = $all['email'] ?? [];
            $adminEmail = trim((string)($emailCfg['admin_notification_email'] ?? ''));
            if ($adminEmail === '' || !Validator::isValidEmail($adminEmail)) {
                return;
            }
            $branding = Settings::getBranding($pdo);
            $crmName = (string)($branding['crm_name'] ?: 'Student Enquiry CRM');
            $admNo = (string)($enrolment['admission_number'] ?? '');
            $stuName = (string)($enrolment['enrol_full_name'] ?? $enrolment['full_name'] ?? 'Student');
            $course = (string)($enrolment['course_name'] ?? '');
            $link = Security::appUrl('enrolments/' . (int)$enrolment['enrolment_id']);

            $subject = "[{$crmName}] Student Information {$submissionEventLabel} — {$stuName} ({$admNo})";
            $body = "Student Information Collection Portal Notification\n\n"
                . "Event: {$submissionEventLabel}\n"
                . "Student Name: {$stuName}\n"
                . "Admission Number: {$admNo}\n"
                . "Course: {$course}\n"
                . "Timestamp: " . date('d M Y, h:i A') . " IST\n\n"
                . "Review and verify the submission inside the CRM:\n{$link}\n";

            Mailer::sendCustomEmail(
                $pdo,
                $adminEmail,
                'Admissions Admin',
                $subject,
                $body,
                !empty($enrolment['enquiry_id']) ? (int)$enrolment['enquiry_id'] : null,
                'student_portal_admin_alert'
            );
        } catch (Throwable $e) {
            Response::log('PORTAL_ADMIN_NOTIFY_ERROR: ' . $e->getMessage());
        }
    }
}
