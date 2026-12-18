<?php
declare(strict_types=1);

namespace App;

use PDO;
use Throwable;

/**
 * Shared Helper for Admin-Only Multi-User Profile, Lead Buckets,
 * Assignment/Reassignment History, Collection Attribution, and Optional Staff Targets.
 *
 * Strict Rules:
 * - Never exposes data to unauthorized roles (always enforce staff_profiles.view).
 * - Never counts pending/submitted applications as confirmed enrolments
 *   (confirmed statuses strictly: Enrolled, Active, Completed).
 * - Never counts Pending Verification / Failed / Reversed payments as collected revenue.
 * - Preserves Lost vs Junk distinction cleanly.
 */
final class StaffProfileHelper
{
    public const CONFIRMED_ENROLMENT_STATUSES = ['Enrolled', 'Active', 'Completed'];
    public const LOST_STATUS_NAMES = ['lost', 'not interested'];
    public const JUNK_STATUS_NAMES = ['junk'];
    public const NEW_STATUS_NAMES = ['new', 'new - incomplete'];

    public const VALID_DATE_PRESETS = [
        'today',
        'yesterday',
        'this_week',
        'this_month',
        'last_month',
        'custom',
        'all_time',
    ];

    public const VALID_ATTRIBUTION_POLICIES = [
        'current_enrolment_counsellor',
        'original_enrolment_counsellor',
        'payment_collector',
    ];

    public const ATTEMPTED_ACTIVITY_ACTIONS = [
        'note_added',
        'communication_logged',
        'followup_completed',
        'status_changed',
        'bulk_status_changed',
        'meeting_created',
        'meeting_updated',
        'session_completed',
    ];

    public static function requireModuleAccess(PDO $pdo): array
    {
        return Auth::requirePermission($pdo, 'staff_profiles.view');
    }

    public static function tablesReady(PDO $pdo): bool
    {
        return SchemaCompat::hasTable($pdo, 'crm_staff_targets')
            && SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'previous_counsellor_admin_id');
    }

    public static function getAttributionPolicy(PDO $pdo): string
    {
        try {
            $stmt = $pdo->prepare(
                "SELECT setting_value FROM crm_settings WHERE setting_key = 'staff_collection_attribution' LIMIT 1"
            );
            $stmt->execute();
            $val = trim((string)($stmt->fetchColumn() ?: ''));
            if (in_array($val, self::VALID_ATTRIBUTION_POLICIES, true)) {
                return $val;
            }
        } catch (Throwable) {
            // Fall back safely
        }
        return 'current_enrolment_counsellor';
    }

    public static function resolveDateRange(string $preset, string $customFrom = '', string $customTo = ''): array
    {
        $cleanPreset = in_array($preset, self::VALID_DATE_PRESETS, true) ? $preset : 'this_month';
        $today = date('Y-m-d');

        switch ($cleanPreset) {
            case 'today':
                return [
                    'preset' => 'today',
                    'date_from' => $today,
                    'date_to' => $today,
                    'label' => 'Today (' . $today . ')',
                ];
            case 'yesterday':
                $y = date('Y-m-d', strtotime('-1 day'));
                return [
                    'preset' => 'yesterday',
                    'date_from' => $y,
                    'date_to' => $y,
                    'label' => 'Yesterday (' . $y . ')',
                ];
            case 'this_week':
                $start = date('Y-m-d', strtotime('monday this week'));
                $end = date('Y-m-d', strtotime('sunday this week'));
                return [
                    'preset' => 'this_week',
                    'date_from' => $start,
                    'date_to' => $end,
                    'label' => 'This Week (' . $start . ' to ' . $end . ')',
                ];
            case 'last_month':
                $start = date('Y-m-01', strtotime('first day of last month'));
                $end = date('Y-m-t', strtotime('last day of last month'));
                return [
                    'preset' => 'last_month',
                    'date_from' => $start,
                    'date_to' => $end,
                    'label' => date('F Y', strtotime($start)),
                ];
            case 'custom':
                $df = preg_match('/^\d{4}-\d{2}-\d{2}$/', $customFrom) ? $customFrom : date('Y-m-01');
                $dt = preg_match('/^\d{4}-\d{2}-\d{2}$/', $customTo) ? $customTo : $today;
                if ($df > $dt) {
                    [$df, $dt] = [$dt, $df];
                }
                return [
                    'preset' => 'custom',
                    'date_from' => $df,
                    'date_to' => $dt,
                    'label' => $df . ' to ' . $dt,
                ];
            case 'all_time':
                return [
                    'preset' => 'all_time',
                    'date_from' => null,
                    'date_to' => null,
                    'label' => 'All Time',
                ];
            case 'this_month':
            default:
                $start = date('Y-m-01');
                $end = date('Y-m-t');
                return [
                    'preset' => 'this_month',
                    'date_from' => $start,
                    'date_to' => $end,
                    'label' => date('F Y'),
                ];
        }
    }

    /**
     * Load all CRM users authorized/relevant for lead management (including historical assignees),
     * cleanly excluding deleted accounts and marking active status.
     */
    public static function fetchAuthorizedLeadStaff(PDO $pdo, array $filters = []): array
    {
        $hasAvatar = SchemaCompat::hasColumn($pdo, 'crm_admins', 'avatar_url');
        $avatarSelect = $hasAvatar ? 'a.avatar_url' : 'NULL AS avatar_url';
        $hasUserPerms = SchemaCompat::hasTable($pdo, 'crm_user_permissions');

        $where = ['a.deleted_at IS NULL'];
        $params = [];

        $roleFilter = Validator::cleanString($filters['role'] ?? '', 64);
        if ($roleFilter !== '' && $roleFilter !== 'all') {
            $where[] = 'r.slug = :rslug';
            $params[':rslug'] = $roleFilter;
        }

        if (isset($filters['active_only']) && $filters['active_only']) {
            $where[] = 'a.is_active = 1';
        } elseif (isset($filters['status']) && $filters['status'] === 'active') {
            $where[] = 'a.is_active = 1';
        } elseif (isset($filters['status']) && $filters['status'] === 'inactive') {
            $where[] = 'a.is_active = 0';
        }

        $search = Validator::cleanString($filters['search'] ?? '', 120);
        if ($search !== '') {
            $where[] = '(a.full_name LIKE :q1 OR a.email LIKE :q2 OR COALESCE(a.phone, \'\') LIKE :q3 OR a.username LIKE :q4)';
            $like = '%' . $search . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
            $params[':q4'] = $like;
        }

        // Eligible lead handlers: roles authorized to handle leads OR explicitly granted lead/enrolment permissions OR has crm_counsellors record
        $leadPermSubquery = $hasUserPerms
            ? "(
                r.slug IN ('super_admin', 'admin', 'counsellor', 'admission_officer')
                OR EXISTS (
                    SELECT 1 FROM crm_role_permissions rp
                    INNER JOIN crm_permissions p ON p.id = rp.permission_id
                    WHERE rp.role_id = a.role_id
                      AND p.slug IN ('enquiries.view', 'enquiries.view_assigned', 'enquiries.edit', 'enrolments.view', 'enrolments.view_assigned')
                )
                OR EXISTS (
                    SELECT 1 FROM crm_user_permissions up
                    INNER JOIN crm_permissions p2 ON p2.id = up.permission_id
                    WHERE up.admin_id = a.id
                      AND up.effect = 'allow'
                      AND p2.slug IN ('enquiries.view', 'enquiries.view_assigned', 'enquiries.edit', 'enrolments.view', 'enrolments.view_assigned')
                )
                OR c.id IS NOT NULL
            )"
            : "(
                r.slug IN ('super_admin', 'admin', 'counsellor', 'admission_officer')
                OR EXISTS (
                    SELECT 1 FROM crm_role_permissions rp
                    INNER JOIN crm_permissions p ON p.id = rp.permission_id
                    WHERE rp.role_id = a.role_id
                      AND p.slug IN ('enquiries.view', 'enquiries.view_assigned', 'enquiries.edit', 'enrolments.view', 'enrolments.view_assigned')
                )
                OR c.id IS NOT NULL
            )";

        $where[] = $leadPermSubquery;

        $sql = "SELECT a.id, a.full_name, a.username, a.email, a.phone, {$avatarSelect},
                       a.is_active, a.last_login_at, a.created_at,
                       r.id AS role_id, r.slug AS role_slug, r.name AS role_name,
                       c.specialization, c.max_active_leads, c.is_available
                FROM crm_admins a
                INNER JOIN crm_roles r ON r.id = a.role_id
                LEFT JOIN crm_counsellors c ON c.admin_id = a.id
                WHERE " . implode(' AND ', $where) . "
                ORDER BY a.is_active DESC, FIELD(r.slug, 'super_admin', 'admin', 'counsellor', 'admission_officer') ASC, a.full_name ASC";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        foreach ($rows as &$row) {
            $row['id'] = (int)$row['id'];
            $row['role_id'] = (int)$row['role_id'];
            $row['is_active'] = (int)$row['is_active'] === 1;
            $row['max_active_leads'] = $row['max_active_leads'] !== null ? (int)$row['max_active_leads'] : null;
            $row['is_available'] = $row['is_available'] !== null ? ((int)$row['is_available'] === 1) : true;
        }
        return $rows;
    }

    /**
     * Fetch a single staff user summary (if valid & not deleted).
     */
    public static function fetchStaffUser(PDO $pdo, int $adminId): ?array
    {
        if ($adminId <= 0) {
            return null;
        }
        $hasAvatar = SchemaCompat::hasColumn($pdo, 'crm_admins', 'avatar_url');
        $avatarSelect = $hasAvatar ? 'a.avatar_url' : 'NULL AS avatar_url';

        $stmt = $pdo->prepare(
            "SELECT a.id, a.full_name, a.username, a.email, a.phone, {$avatarSelect},
                    a.is_active, a.last_login_at, a.created_at,
                    r.id AS role_id, r.slug AS role_slug, r.name AS role_name,
                    c.specialization, c.max_active_leads, c.is_available
             FROM crm_admins a
             INNER JOIN crm_roles r ON r.id = a.role_id
             LEFT JOIN crm_counsellors c ON c.admin_id = a.id
             WHERE a.id = :id AND a.deleted_at IS NULL
             LIMIT 1"
        );
        $stmt->execute([':id' => $adminId]);
        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }
        $row['id'] = (int)$row['id'];
        $row['role_id'] = (int)$row['role_id'];
        $row['is_active'] = (int)$row['is_active'] === 1;
        $row['max_active_leads'] = $row['max_active_leads'] !== null ? (int)$row['max_active_leads'] : null;
        $row['is_available'] = $row['is_available'] !== null ? ((int)$row['is_available'] === 1) : true;
        return $row;
    }

    /**
     * SQL expression for the date an enquiry was effectively assigned to its current counsellor
     * (falling back to enquiry created_at when assigned directly on creation).
     */
    private static function effectiveAssignmentDateExpr(string $enqAlias = 'e'): string
    {
        return "COALESCE(
            (SELECT MAX(ea_eff.assigned_at)
             FROM crm_enquiry_assignments ea_eff
             WHERE ea_eff.enquiry_id = {$enqAlias}.id
               AND ea_eff.counsellor_admin_id = {$enqAlias}.assigned_counsellor_id),
            {$enqAlias}.created_at
        )";
    }

    /**
     * SQL expression checking whether a given staff member ($paramName) has logged ACTUAL contact
     * activity on an enquiry ($enqAlias). Opening/viewing or merely assigning never counts.
     */
    private static function attemptedByStaffExistsSql(PDO $pdo, string $enqAlias, int $staffId, ?string $dateFrom, ?string $dateTo, array &$params, string $prefix = 'att'): string
    {
        $hasComms = SchemaCompat::hasTable($pdo, 'crm_communication_logs');
        $hasSessions = SchemaCompat::hasTable($pdo, 'crm_sessions');

        $nextStaffParam = static function () use (&$params, $staffId, $prefix): string {
            $k = ':' . $prefix . '_u_' . count($params);
            $params[$k] = $staffId;
            return $k;
        };

        $dateCond = static function (string $colExpr) use ($dateFrom, $dateTo, &$params, $prefix): string {
            $clauses = [];
            if ($dateFrom !== null) {
                $k = ':' . $prefix . '_df_' . count($params);
                $clauses[] = "DATE({$colExpr}) >= {$k}";
                $params[$k] = $dateFrom;
            }
            if ($dateTo !== null) {
                $k = ':' . $prefix . '_dt_' . count($params);
                $clauses[] = "DATE({$colExpr}) <= {$k}";
                $params[$k] = $dateTo;
            }
            return empty($clauses) ? '1=1' : implode(' AND ', $clauses);
        };

        $subqueries = [];

        // 1. Counselling / call notes added by this staff member
        $u1 = $nextStaffParam();
        $subqueries[] = "EXISTS (
            SELECT 1 FROM crm_enquiry_notes n_att
            WHERE n_att.enquiry_id = {$enqAlias}.id
              AND n_att.admin_id = {$u1}
              AND " . $dateCond('n_att.created_at') . "
        )";

        // 2. Follow-ups completed or with logged outcome by this staff member
        $u2a = $nextStaffParam();
        $u2b = $nextStaffParam();
        $subqueries[] = "EXISTS (
            SELECT 1 FROM crm_followups f_att
            WHERE f_att.enquiry_id = {$enqAlias}.id
              AND (f_att.counsellor_admin_id = {$u2a} OR f_att.created_by_admin_id = {$u2b})
              AND (f_att.status = 'Completed' OR (f_att.outcome IS NOT NULL AND TRIM(f_att.outcome) <> ''))
              AND " . $dateCond('COALESCE(f_att.completed_at, f_att.updated_at, f_att.created_at)') . "
        )";

        // 3. Real interaction activity logs by this staff member (excluding view / assignment system events)
        $u3 = $nextStaffParam();
        $actionsIn = "'" . implode("','", self::ATTEMPTED_ACTIVITY_ACTIONS) . "'";
        $subqueries[] = "EXISTS (
            SELECT 1 FROM crm_activity_logs al_att
            WHERE al_att.enquiry_id = {$enqAlias}.id
              AND al_att.admin_id = {$u3}
              AND al_att.action IN ({$actionsIn})
              AND " . $dateCond('al_att.created_at') . "
        )";

        // 4. WhatsApp / Email / Call / SMS communication logs by this staff member
        if ($hasComms) {
            $u4 = $nextStaffParam();
            $subqueries[] = "EXISTS (
                SELECT 1 FROM crm_communication_logs cl_att
                WHERE cl_att.enquiry_id = {$enqAlias}.id
                  AND cl_att.admin_id = {$u4}
                  AND " . $dateCond('cl_att.created_at') . "
            )";
        }

        // 5. Counselling sessions conducted by this staff member
        if ($hasSessions) {
            $u5 = $nextStaffParam();
            $subqueries[] = "EXISTS (
                SELECT 1 FROM crm_sessions s_att
                WHERE s_att.enquiry_id = {$enqAlias}.id
                  AND s_att.counsellor_admin_id = {$u5}
                  AND s_att.status IN ('In Progress', 'Completed')
                  AND " . $dateCond('s_att.started_at') . "
            )";
        }

        return '(' . implode(' OR ', $subqueries) . ')';
    }

    /**
     * SQL expression for confirmed enrolment owner depending on active attribution policy.
     */
    private static function enrolmentOwnerExpr(string $enAlias, string $policy): string
    {
        if ($policy === 'original_enrolment_counsellor') {
            return "COALESCE(
                (SELECT ea_orig.counsellor_admin_id
                 FROM crm_enquiry_assignments ea_orig
                 WHERE ea_orig.enquiry_id = {$enAlias}.enquiry_id
                 ORDER BY ea_orig.assigned_at ASC, ea_orig.id ASC
                 LIMIT 1),
                {$enAlias}.created_by_admin_id,
                {$enAlias}.counsellor_admin_id
            )";
        }
        return "COALESCE({$enAlias}.counsellor_admin_id, {$enAlias}.created_by_admin_id)";
    }

    /**
     * SQL expression for payment owner depending on active attribution policy.
     */
    private static function paymentOwnerExpr(string $payAlias, string $enAlias, string $policy): string
    {
        if ($policy === 'payment_collector') {
            return "COALESCE({$payAlias}.received_by_admin_id, {$enAlias}.counsellor_admin_id, {$enAlias}.created_by_admin_id)";
        }
        return self::enrolmentOwnerExpr($enAlias, $policy);
    }

    /**
     * Compute the 12 core KPIs + collection breakdown for a single staff user over a resolved date range.
     */
    public static function computeStaffMetrics(
        PDO $pdo,
        int $staffId,
        ?string $dateFrom,
        ?string $dateTo,
        string $policy
    ): array {
        $hasEnrolments = SchemaCompat::hasTable($pdo, 'crm_enrolments');
        $hasStudentFees = SchemaCompat::hasTable($pdo, 'crm_student_fees');
        $hasPayments = SchemaCompat::hasTable($pdo, 'crm_payments');
        $hasRefunds = SchemaCompat::hasTable($pdo, 'crm_refunds');
        $hasPaymentType = $hasPayments && SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
        $hasPriority = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority');

        // 1. Lead KPIs (currently assigned to $staffId)
        $effExpr = self::effectiveAssignmentDateExpr('e');
        $leadWhere = ['e.deleted_at IS NULL', 'e.assigned_counsellor_id = :sid'];
        $leadParams = [':sid' => $staffId];

        if ($dateFrom !== null) {
            $leadWhere[] = "DATE({$effExpr}) >= :ldf";
            $leadParams[':ldf'] = $dateFrom;
        }
        if ($dateTo !== null) {
            $leadWhere[] = "DATE({$effExpr}) <= :ldt";
            $leadParams[':ldt'] = $dateTo;
        }
        $leadWhereSql = implode(' AND ', $leadWhere);

        // Attempted subquery parameter isolation
        $attParams = [];
        $attExpr = self::attemptedByStaffExistsSql($pdo, 'e', $staffId, $dateFrom, $dateTo, $attParams, 'kpi');

        $confirmedEnrolNotExists = $hasEnrolments
            ? "AND NOT EXISTS (
                SELECT 1 FROM crm_enrolments en_chk
                WHERE en_chk.enquiry_id = e.id
                  AND en_chk.enrolment_status IN ('Enrolled','Active','Completed')
               )"
            : '';

        // Unprogressed new leads: status in ('New', 'New - Incomplete'), not attempted yet, not closed/enrolled
        $newCond = "LOWER(e.status_name) IN ('new','new - incomplete') AND NOT {$attExpr} {$confirmedEnrolNotExists}";
        $lostCond = "LOWER(e.status_name) IN ('lost','not interested')";
        $junkCond = "LOWER(e.status_name) = 'junk'";

        $leadSql = "SELECT
            COUNT(DISTINCT e.id) AS total_assigned,
            SUM(CASE WHEN {$newCond} THEN 1 ELSE 0 END) AS new_leads,
            SUM(CASE WHEN {$lostCond} THEN 1 ELSE 0 END) AS lost_leads,
            SUM(CASE WHEN {$junkCond} THEN 1 ELSE 0 END) AS junk_leads
         FROM crm_enquiries e
         WHERE {$leadWhereSql}";
        $lStmt = $pdo->prepare($leadSql);
        $lStmt->execute(array_merge($leadParams, $attParams));
        $lRow = $lStmt->fetch() ?: [];

        // Attempted Leads count (actual contact activity by $staffId, even if lead status moved or later reassigned)
        $attOnlyParams = [];
        $attOnlyExpr = self::attemptedByStaffExistsSql($pdo, 'e', $staffId, $dateFrom, $dateTo, $attOnlyParams, 'att_only');
        $attStmt = $pdo->prepare(
            "SELECT COUNT(DISTINCT e.id)
             FROM crm_enquiries e
             WHERE e.deleted_at IS NULL
               AND {$attOnlyExpr}"
        );
        $attStmt->execute($attOnlyParams);
        $attemptedCount = (int)$attStmt->fetchColumn();

        // 2. Follow-ups KPIs for $staffId
        $fuCompletedWhere = [
            'e.deleted_at IS NULL',
            'f.counsellor_admin_id = :fsid',
            "f.status = 'Completed'",
        ];
        $fuCompletedParams = [':fsid' => $staffId];
        if ($dateFrom !== null) {
            $fuCompletedWhere[] = 'DATE(COALESCE(f.completed_at, f.scheduled_date)) >= :fdf';
            $fuCompletedParams[':fdf'] = $dateFrom;
        }
        if ($dateTo !== null) {
            $fuCompletedWhere[] = 'DATE(COALESCE(f.completed_at, f.scheduled_date)) <= :fdt';
            $fuCompletedParams[':fdt'] = $dateTo;
        }
        $fuCompStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM crm_followups f
             INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
             WHERE " . implode(' AND ', $fuCompletedWhere)
        );
        $fuCompStmt->execute($fuCompletedParams);
        $followupsCompleted = (int)$fuCompStmt->fetchColumn();

        // Live pending & overdue follow-ups match the Follow-ups bucket sub-tabs directly
        $fuLiveStmt = $pdo->prepare(
            "SELECT
                SUM(CASE WHEN f.status IN ('Pending','Rescheduled') THEN 1 ELSE 0 END) AS pending_cnt,
                SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_cnt,
                SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date = CURDATE() THEN 1 ELSE 0 END) AS today_cnt,
                SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date > CURDATE() THEN 1 ELSE 0 END) AS upcoming_cnt
             FROM crm_followups f
             INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
             WHERE e.deleted_at IS NULL AND f.counsellor_admin_id = :fsid"
        );
        $fuLiveStmt->execute([':fsid' => $staffId]);
        $fuLive = $fuLiveStmt->fetch() ?: [];

        // 3. Confirmed Enrolments & Revenue / Outstanding
        $enrolledCount = 0;
        $pendingEnrolmentsCount = 0;
        $confirmedFromAssignedLeads = 0;
        $grossValue = 0.0;
        $discountGranted = 0.0;
        $finalPayableTotal = 0.0;
        $outstandingTotal = 0.0;
        $totalCollected = 0.0;
        $advanceCollected = 0.0;
        $subsequentCollected = 0.0;
        $totalRefunded = 0.0;

        if ($hasEnrolments) {
            $ownerExpr = self::enrolmentOwnerExpr('en', $policy);
            $enWhere = ["{$ownerExpr} = :esid"];
            $enParams = [':esid' => $staffId];
            if ($dateFrom !== null) {
                $enWhere[] = 'en.admission_date >= :edf';
                $enParams[':edf'] = $dateFrom;
            }
            if ($dateTo !== null) {
                $enWhere[] = 'en.admission_date <= :edt';
                $enParams[':edt'] = $dateTo;
            }
            $enWhereSql = implode(' AND ', $enWhere);

            $feeJoin = $hasStudentFees ? 'LEFT JOIN crm_student_fees sf ON sf.enrolment_id = en.id' : '';
            $feeSelect = $hasStudentFees
                ? "COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN (COALESCE(sf.course_fee,0)+COALESCE(sf.registration_fee,0)+COALESCE(sf.admission_fee,0)+COALESCE(sf.additional_charges,0)+COALESCE(sf.tax_amount,0)) ELSE 0 END), 0) AS gross_val,
                   COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN COALESCE(sf.discount_amount,0) ELSE 0 END), 0) AS disc_val,
                   COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN COALESCE(sf.final_payable,0) ELSE 0 END), 0) AS final_val,
                   COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') AND COALESCE(sf.fee_status,'') <> 'Cancelled' THEN COALESCE(sf.outstanding_balance,0) ELSE 0 END), 0) AS out_val"
                : "COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN COALESCE(en.total_fee,0) ELSE 0 END), 0) AS gross_val,
                   COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN COALESCE(en.discount_amount,0) ELSE 0 END), 0) AS disc_val,
                   COALESCE(SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN COALESCE(en.final_fee,0) ELSE 0 END), 0) AS final_val,
                   0 AS out_val";

            $enStmt = $pdo->prepare(
                "SELECT
                    SUM(CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') THEN 1 ELSE 0 END) AS confirmed_cnt,
                    SUM(CASE WHEN en.enrolment_status = 'Admission Pending' THEN 1 ELSE 0 END) AS pending_cnt,
                    COUNT(DISTINCT CASE WHEN en.enrolment_status IN ('Enrolled','Active','Completed') AND en.enquiry_id IS NOT NULL THEN en.enquiry_id END) AS confirmed_with_enq,
                    {$feeSelect}
                 FROM crm_enrolments en
                 {$feeJoin}
                 WHERE {$enWhereSql}"
            );
            $enStmt->execute($enParams);
            $enRow = $enStmt->fetch() ?: [];

            $enrolledCount = (int)($enRow['confirmed_cnt'] ?? 0);
            $pendingEnrolmentsCount = (int)($enRow['pending_cnt'] ?? 0);
            $confirmedFromAssignedLeads = (int)($enRow['confirmed_with_enq'] ?? 0);
            $grossValue = round((float)($enRow['gross_val'] ?? 0), 2);
            $discountGranted = round((float)($enRow['disc_val'] ?? 0), 2);
            $finalPayableTotal = round((float)($enRow['final_val'] ?? 0), 2);
            $outstandingTotal = round((float)($enRow['out_val'] ?? 0), 2);

            if ($hasPayments) {
                $payOwnerExpr = self::paymentOwnerExpr('p', 'en', $policy);
                $payWhere = [
                    "{$payOwnerExpr} = :psid",
                    "p.verification_status = 'Verified'",
                    "p.is_reversed = 0",
                ];
                $payParams = [':psid' => $staffId];
                if ($dateFrom !== null) {
                    $payWhere[] = 'p.payment_date >= :pdf';
                    $payParams[':pdf'] = $dateFrom;
                }
                if ($dateTo !== null) {
                    $payWhere[] = 'p.payment_date <= :pdt';
                    $payParams[':pdt'] = $dateTo;
                }
                $advExpr = $hasPaymentType
                    ? "COALESCE(SUM(CASE WHEN p.payment_type = 'Advance' THEN p.amount ELSE 0 END), 0)"
                    : "0";
                $subExpr = $hasPaymentType
                    ? "COALESCE(SUM(CASE WHEN p.payment_type <> 'Advance' THEN p.amount ELSE 0 END), 0)"
                    : "COALESCE(SUM(p.amount), 0)";

                $pStmt = $pdo->prepare(
                    "SELECT
                        COALESCE(SUM(p.amount), 0) AS total_paid,
                        {$advExpr} AS adv_paid,
                        {$subExpr} AS sub_paid
                     FROM crm_payments p
                     INNER JOIN crm_enrolments en ON en.id = p.enrolment_id
                     WHERE " . implode(' AND ', $payWhere)
                );
                $pStmt->execute($payParams);
                $pRow = $pStmt->fetch() ?: [];

                $grossPaid = round((float)($pRow['total_paid'] ?? 0), 2);
                $advanceCollected = round((float)($pRow['adv_paid'] ?? 0), 2);
                $subsequentCollected = round((float)($pRow['sub_paid'] ?? 0), 2);

                if ($hasRefunds) {
                    $refOwnerExpr = self::enrolmentOwnerExpr('en', $policy);
                    $refWhere = [
                        "{$refOwnerExpr} = :rsid",
                        "rf.status = 'Processed'",
                    ];
                    $refParams = [':rsid' => $staffId];
                    if ($dateFrom !== null) {
                        $refWhere[] = 'DATE(COALESCE(rf.approved_at, rf.created_at)) >= :rdf';
                        $refParams[':rdf'] = $dateFrom;
                    }
                    if ($dateTo !== null) {
                        $refWhere[] = 'DATE(COALESCE(rf.approved_at, rf.created_at)) <= :rdt';
                        $refParams[':rdt'] = $dateTo;
                    }
                    $rfStmt = $pdo->prepare(
                        "SELECT COALESCE(SUM(rf.amount), 0)
                         FROM crm_refunds rf
                         INNER JOIN crm_enrolments en ON en.id = rf.enrolment_id
                         WHERE " . implode(' AND ', $refWhere)
                    );
                    $rfStmt->execute($refParams);
                    $totalRefunded = round((float)$rfStmt->fetchColumn(), 2);
                }

                $totalCollected = round(max(0.0, $grossPaid - $totalRefunded), 2);
            }
        }

        $totalAssigned = (int)($lRow['total_assigned'] ?? 0);
        // Eligible denominator avoids double-counting reassigned leads while accommodating direct enrolments
        $directConfirmedWithoutEnq = max(0, $enrolledCount - $confirmedFromAssignedLeads);
        $eligibleDenominator = $totalAssigned + $directConfirmedWithoutEnq;
        $conversionRate = $eligibleDenominator > 0
            ? round(min(100.0, ($enrolledCount / $eligibleDenominator) * 100), 1)
            : 0.0;

        return [
            'total_assigned_leads' => $totalAssigned,
            'new_leads' => (int)($lRow['new_leads'] ?? 0),
            'attempted_leads' => $attemptedCount,
            'followups_completed' => $followupsCompleted,
            'followups_pending' => (int)($fuLive['pending_cnt'] ?? 0),
            'overdue_followups' => (int)($fuLive['overdue_cnt'] ?? 0),
            'today_followups' => (int)($fuLive['today_cnt'] ?? 0),
            'upcoming_followups' => (int)($fuLive['upcoming_cnt'] ?? 0),
            'enrolled_students' => $enrolledCount,
            'pending_enrolments' => $pendingEnrolmentsCount,
            'lost_leads' => (int)($lRow['lost_leads'] ?? 0),
            'junk_leads' => (int)($lRow['junk_leads'] ?? 0),
            'conversion_rate' => $conversionRate,
            'eligible_leads_denominator' => $eligibleDenominator,
            'total_collected_amount' => $totalCollected,
            'advance_collected_amount' => $advanceCollected,
            'subsequent_collected_amount' => $subsequentCollected,
            'total_refunded_amount' => $totalRefunded,
            'outstanding_amount' => $outstandingTotal,
            'gross_enrolment_value' => $grossValue,
            'total_discount_granted' => $discountGranted,
            'final_payable_total' => $finalPayableTotal,
            'has_priority_column' => $hasPriority,
        ];
    }

    /**
     * Fetch bucket items for the selected staff member and bucket key.
     * Buckets: new_assigned | attempted | followups | enrolled | lost | junk
     */
    public static function fetchBucketItems(
        PDO $pdo,
        int $staffId,
        string $bucket,
        ?string $dateFrom,
        ?string $dateTo,
        string $policy,
        array $filters = []
    ): array {
        $search = Validator::cleanString($filters['search'] ?? '', 120);
        $followupSub = Validator::cleanString($filters['followup_sub'] ?? 'all', 24);
        $limit = Validator::clampInt($filters['limit'] ?? 200, 10, 500, 200);
        $effExpr = self::effectiveAssignmentDateExpr('e');

        if ($bucket === 'followups') {
            $hasMissed = SchemaCompat::hasColumn($pdo, 'crm_followups', 'missed_at');
            $hasFuPrio = SchemaCompat::hasColumn($pdo, 'crm_followups', 'priority');
            $prioCol = $hasFuPrio ? 'f.priority' : "'Medium' AS priority";
            $missedCol = $hasMissed ? 'f.missed_at' : 'NULL AS missed_at';

            $where = ['e.deleted_at IS NULL', 'f.counsellor_admin_id = :sid'];
            $params = [':sid' => $staffId];

            if ($followupSub === 'today') {
                $where[] = "f.status IN ('Pending','Rescheduled') AND f.scheduled_date = CURDATE()";
            } elseif ($followupSub === 'upcoming') {
                $where[] = "f.status IN ('Pending','Rescheduled') AND f.scheduled_date > CURDATE()";
            } elseif ($followupSub === 'overdue') {
                $where[] = "f.status IN ('Pending','Rescheduled') AND f.scheduled_date < CURDATE()";
            } elseif ($followupSub === 'completed') {
                $where[] = "f.status = 'Completed'";
                if ($dateFrom !== null) {
                    $where[] = 'DATE(COALESCE(f.completed_at, f.scheduled_date)) >= :fdf';
                    $params[':fdf'] = $dateFrom;
                }
                if ($dateTo !== null) {
                    $where[] = 'DATE(COALESCE(f.completed_at, f.scheduled_date)) <= :fdt';
                    $params[':fdt'] = $dateTo;
                }
            } elseif ($followupSub === 'missed') {
                $where[] = $hasMissed
                    ? "(f.missed_at IS NOT NULL OR (f.status = 'Pending' AND f.scheduled_date < CURDATE()))"
                    : "(f.status = 'Pending' AND f.scheduled_date < CURDATE())";
            }

            if ($search !== '') {
                $where[] = '(e.full_name LIKE :q1 OR e.mobile_number LIKE :q2 OR e.enquiry_code LIKE :q3 OR COALESCE(f.notes, \'\') LIKE :q4)';
                $like = '%' . $search . '%';
                $params[':q1'] = $like;
                $params[':q2'] = $like;
                $params[':q3'] = $like;
                $params[':q4'] = $like;
            }

            $sql = "SELECT f.id, f.enquiry_id, f.counsellor_admin_id, f.scheduled_date, f.scheduled_time,
                           f.followup_type, {$prioCol}, f.notes, f.outcome, f.status,
                           f.completed_at, {$missedCol}, f.created_at,
                           e.enquiry_code, e.full_name, e.mobile_number, e.email, e.status_name AS lead_status,
                           a.full_name AS counsellor_name,
                           COALESCE(GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', '), '') AS course_interests
                    FROM crm_followups f
                    INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
                    LEFT JOIN crm_admins a ON a.id = f.counsellor_admin_id
                    LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
                    WHERE " . implode(' AND ', $where) . "
                    GROUP BY f.id
                    ORDER BY FIELD(f.status, 'Pending', 'Rescheduled', 'Completed', 'Cancelled'), f.scheduled_date ASC, f.scheduled_time ASC
                    LIMIT {$limit}";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll();

            // Sub-bucket counts
            $missedExpr = $hasMissed
                ? "(f.missed_at IS NOT NULL OR (f.status = 'Pending' AND f.scheduled_date < CURDATE()))"
                : "(f.status = 'Pending' AND f.scheduled_date < CURDATE())";
            $compDateCond = '';
            $cntParams = [':sid' => $staffId];
            if ($dateFrom !== null) {
                $compDateCond .= ' AND DATE(COALESCE(f.completed_at, f.scheduled_date)) >= :cdf';
                $cntParams[':cdf'] = $dateFrom;
            }
            if ($dateTo !== null) {
                $compDateCond .= ' AND DATE(COALESCE(f.completed_at, f.scheduled_date)) <= :cdt';
                $cntParams[':cdt'] = $dateTo;
            }
            $cntStmt = $pdo->prepare(
                "SELECT
                    COUNT(*) AS all_cnt,
                    SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date = CURDATE() THEN 1 ELSE 0 END) AS today_cnt,
                    SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date > CURDATE() THEN 1 ELSE 0 END) AS upcoming_cnt,
                    SUM(CASE WHEN f.status IN ('Pending','Rescheduled') AND f.scheduled_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_cnt,
                    SUM(CASE WHEN f.status = 'Completed'{$compDateCond} THEN 1 ELSE 0 END) AS completed_cnt,
                    SUM(CASE WHEN {$missedExpr} THEN 1 ELSE 0 END) AS missed_cnt
                 FROM crm_followups f
                 INNER JOIN crm_enquiries e ON e.id = f.enquiry_id
                 WHERE e.deleted_at IS NULL AND f.counsellor_admin_id = :sid"
            );
            $cntStmt->execute($cntParams);
            $cRow = $cntStmt->fetch() ?: [];

            return [
                'bucket' => 'followups',
                'items' => $rows,
                'sub_counts' => [
                    'all' => (int)($cRow['all_cnt'] ?? 0),
                    'today' => (int)($cRow['today_cnt'] ?? 0),
                    'upcoming' => (int)($cRow['upcoming_cnt'] ?? 0),
                    'overdue' => (int)($cRow['overdue_cnt'] ?? 0),
                    'completed' => (int)($cRow['completed_cnt'] ?? 0),
                    'missed' => (int)($cRow['missed_cnt'] ?? 0),
                ],
            ];
        }

        if ($bucket === 'enrolled') {
            if (!SchemaCompat::hasTable($pdo, 'crm_enrolments')) {
                return ['bucket' => 'enrolled', 'items' => []];
            }
            $hasSf = SchemaCompat::hasTable($pdo, 'crm_student_fees');
            $hasPay = SchemaCompat::hasTable($pdo, 'crm_payments');
            $hasPayType = $hasPay && SchemaCompat::hasColumn($pdo, 'crm_payments', 'payment_type');
            $hasRef = SchemaCompat::hasTable($pdo, 'crm_refunds');

            $ownerExpr = self::enrolmentOwnerExpr('en', $policy);
            $where = [
                "{$ownerExpr} = :sid",
                "en.enrolment_status IN ('Enrolled','Active','Completed')",
            ];
            $params = [':sid' => $staffId];

            if ($dateFrom !== null) {
                $where[] = 'en.admission_date >= :edf';
                $params[':edf'] = $dateFrom;
            }
            if ($dateTo !== null) {
                $where[] = 'en.admission_date <= :edt';
                $params[':edt'] = $dateTo;
            }
            if ($search !== '') {
                $where[] = '(en.full_name LIKE :q1 OR en.admission_number LIKE :q2 OR en.mobile_number LIKE :q3 OR en.course_name LIKE :q4)';
                $like = '%' . $search . '%';
                $params[':q1'] = $like;
                $params[':q2'] = $like;
                $params[':q3'] = $like;
                $params[':q4'] = $like;
            }

            $sfJoin = $hasSf ? 'LEFT JOIN crm_student_fees sf ON sf.enrolment_id = en.id' : '';
            $origFeeExpr = $hasSf
                ? '(COALESCE(sf.course_fee,0)+COALESCE(sf.registration_fee,0)+COALESCE(sf.admission_fee,0)+COALESCE(sf.additional_charges,0)+COALESCE(sf.tax_amount,0))'
                : 'COALESCE(en.total_fee, 0)';
            $discExpr = $hasSf ? 'COALESCE(sf.discount_amount, en.discount_amount, 0)' : 'COALESCE(en.discount_amount, 0)';
            $finExpr = $hasSf ? 'COALESCE(sf.final_payable, en.final_fee, 0)' : 'COALESCE(en.final_fee, 0)';
            $outExpr = $hasSf ? 'COALESCE(sf.outstanding_balance, 0)' : '0';

            $advSub = ($hasPay && $hasPayType)
                ? "COALESCE((SELECT SUM(p_adv.amount) FROM crm_payments p_adv WHERE p_adv.enrolment_id = en.id AND p_adv.verification_status = 'Verified' AND p_adv.is_reversed = 0 AND p_adv.payment_type = 'Advance'), 0)"
                : '0';
            $totColSub = $hasPay
                ? "COALESCE((SELECT SUM(p_tot.amount) FROM crm_payments p_tot WHERE p_tot.enrolment_id = en.id AND p_tot.verification_status = 'Verified' AND p_tot.is_reversed = 0), 0)"
                : '0';
            $refSub = $hasRef
                ? "COALESCE((SELECT SUM(rf.amount) FROM crm_refunds rf WHERE rf.enrolment_id = en.id AND rf.status = 'Processed'), 0)"
                : '0';

            $sql = "SELECT en.id, en.admission_number, en.enquiry_id, en.full_name, en.mobile_number, en.email,
                           en.course_id, en.course_name, en.training_mode, en.batch_name, en.admission_date,
                           en.enrolment_status, en.counsellor_admin_id,
                           ca.full_name AS counsellor_name,
                           {$origFeeExpr} AS original_fee,
                           {$discExpr} AS discount_amount,
                           {$finExpr} AS final_payable,
                           {$advSub} AS advance_collected,
                           GREATEST(0, {$totColSub} - {$refSub}) AS total_collected,
                           {$refSub} AS total_refunded,
                           {$outExpr} AS outstanding_balance,
                           " . ($hasSf ? "sf.fee_status" : "en.payment_status AS fee_status") . "
                    FROM crm_enrolments en
                    {$sfJoin}
                    LEFT JOIN crm_admins ca ON ca.id = en.counsellor_admin_id
                    WHERE " . implode(' AND ', $where) . "
                    ORDER BY en.admission_date DESC, en.id DESC
                    LIMIT {$limit}";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['original_fee'] = round((float)$r['original_fee'], 2);
                $r['discount_amount'] = round((float)$r['discount_amount'], 2);
                $r['final_payable'] = round((float)$r['final_payable'], 2);
                $r['advance_collected'] = round((float)$r['advance_collected'], 2);
                $r['total_collected'] = round((float)$r['total_collected'], 2);
                $r['total_refunded'] = round((float)$r['total_refunded'], 2);
                $r['outstanding_balance'] = round((float)$r['outstanding_balance'], 2);
            }
            return ['bucket' => 'enrolled', 'items' => $rows];
        }

        // Enquiry-based buckets: new_assigned, attempted, lost, junk
        $hasPriority = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority');
        $hasNextFu = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'next_followup_date');
        $hasLostId = SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'lost_reason_id');
        $hasLostTable = SchemaCompat::hasTable($pdo, 'crm_lost_reasons');
        $hasEnrolments = SchemaCompat::hasTable($pdo, 'crm_enrolments');

        $prioCol = $hasPriority ? 'e.priority' : "'Medium' AS priority";
        $nfdCol = $hasNextFu ? 'e.next_followup_date, e.next_followup_time' : 'NULL AS next_followup_date, NULL AS next_followup_time';
        $lostCols = $hasLostId
            ? ($hasLostTable ? 'e.lost_reason_id, e.lost_reason_note, lr.name AS lost_reason_name' : 'e.lost_reason_id, e.lost_reason_note, NULL AS lost_reason_name')
            : 'NULL AS lost_reason_id, NULL AS lost_reason_note, NULL AS lost_reason_name';
        $lostJoin = ($hasLostId && $hasLostTable) ? 'LEFT JOIN crm_lost_reasons lr ON lr.id = e.lost_reason_id' : '';

        $where = ['e.deleted_at IS NULL'];
        $params = [];

        if ($bucket === 'attempted') {
            $attExpr = self::attemptedByStaffExistsSql($pdo, 'e', $staffId, $dateFrom, $dateTo, $params, 'b_att');
            $where[] = $attExpr;
        } else {
            $where[] = 'e.assigned_counsellor_id = :sid';
            $params[':sid'] = $staffId;

            if ($dateFrom !== null) {
                $where[] = "DATE({$effExpr}) >= :bdf";
                $params[':bdf'] = $dateFrom;
            }
            if ($dateTo !== null) {
                $where[] = "DATE({$effExpr}) <= :bdt";
                $params[':bdt'] = $dateTo;
            }

            if ($bucket === 'new_assigned') {
                $attNewExpr = self::attemptedByStaffExistsSql($pdo, 'e', $staffId, $dateFrom, $dateTo, $params, 'b_new_att');
                $where[] = "LOWER(e.status_name) IN ('new','new - incomplete')";
                $where[] = "NOT {$attNewExpr}";
                if ($hasEnrolments) {
                    $where[] = "NOT EXISTS (SELECT 1 FROM crm_enrolments en_chk WHERE en_chk.enquiry_id = e.id AND en_chk.enrolment_status IN ('Enrolled','Active','Completed'))";
                }
            } elseif ($bucket === 'lost') {
                $where[] = "LOWER(e.status_name) IN ('lost','not interested')";
            } elseif ($bucket === 'junk') {
                $where[] = "LOWER(e.status_name) = 'junk'";
            }
        }

        if ($search !== '') {
            $where[] = '(e.enquiry_code LIKE :q1 OR e.full_name LIKE :q2 OR e.mobile_number LIKE :q3 OR COALESCE(e.email,\'\') LIKE :q4)';
            $like = '%' . $search . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
            $params[':q4'] = $like;
        }

        $params[':sid_fu'] = $staffId;
        $params[':sid_note'] = $staffId;

        $sql = "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.whatsapp_number, e.email,
                       e.source_name, e.status_name, {$prioCol}, {$nfdCol}, {$lostCols},
                       e.assigned_counsellor_id, ca.full_name AS assigned_counsellor_name,
                       e.created_at, e.updated_at,
                       {$effExpr} AS assigned_date,
                       COALESCE(GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', '), '') AS course_interests,
                       (SELECT COUNT(*) FROM crm_followups fu_c WHERE fu_c.enquiry_id = e.id) AS followup_count,
                       (SELECT fu_last.outcome FROM crm_followups fu_last WHERE fu_last.enquiry_id = e.id AND fu_last.outcome IS NOT NULL AND fu_last.outcome <> '' ORDER BY fu_last.id DESC LIMIT 1) AS last_followup_outcome,
                       (SELECT n_last.note FROM crm_enquiry_notes n_last WHERE n_last.enquiry_id = e.id AND n_last.admin_id = :sid_note ORDER BY n_last.id DESC LIMIT 1) AS last_staff_note,
                       (SELECT n_any.created_at FROM crm_enquiry_notes n_any WHERE n_any.enquiry_id = e.id AND n_any.admin_id = :sid_fu ORDER BY n_any.id DESC LIMIT 1) AS last_note_at,
                       (SELECT MAX(al_st.created_at) FROM crm_activity_logs al_st WHERE al_st.enquiry_id = e.id AND al_st.action IN ('status_changed','bulk_status_changed')) AS status_changed_at
                FROM crm_enquiries e
                LEFT JOIN crm_admins ca ON ca.id = e.assigned_counsellor_id
                LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
                {$lostJoin}
                WHERE " . implode(' AND ', $where) . "
                GROUP BY e.id
                ORDER BY assigned_date DESC, e.id DESC
                LIMIT {$limit}";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return [
            'bucket' => $bucket,
            'items' => $stmt->fetchAll(),
        ];
    }

    /**
     * Fetch assignment & reassignment audit log for a staff member (either as new owner or previous owner).
     */
    public static function fetchAssignmentHistory(PDO $pdo, int $staffId, int $limit = 60): array
    {
        $hasPrev = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'previous_counsellor_admin_id');
        $hasType = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'assignment_type');
        $hasDate = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'assignment_date');

        $prevCols = $hasPrev
            ? 'ea.previous_counsellor_admin_id, prev_a.full_name AS previous_counsellor_name,'
            : 'NULL AS previous_counsellor_admin_id, NULL AS previous_counsellor_name,';
        $prevJoin = $hasPrev ? 'LEFT JOIN crm_admins prev_a ON prev_a.id = ea.previous_counsellor_admin_id' : '';
        $typeCol = $hasType ? 'ea.assignment_type,' : "'assign' AS assignment_type,";
        $dateCol = $hasDate ? 'ea.assignment_date,' : 'DATE(ea.assigned_at) AS assignment_date,';

        $whereStaff = $hasPrev
            ? '(ea.counsellor_admin_id = :sid1 OR ea.previous_counsellor_admin_id = :sid2)'
            : 'ea.counsellor_admin_id = :sid1';
        $params = $hasPrev ? [':sid1' => $staffId, ':sid2' => $staffId] : [':sid1' => $staffId];

        $sql = "SELECT ea.id, ea.enquiry_id, {$prevCols}
                       ea.counsellor_admin_id, new_a.full_name AS new_counsellor_name,
                       ea.assigned_by_admin_id, by_a.full_name AS assigned_by_name,
                       {$typeCol} {$dateCol} ea.remarks, ea.assigned_at,
                       e.enquiry_code, e.full_name AS student_name, e.mobile_number, e.status_name
                FROM crm_enquiry_assignments ea
                INNER JOIN crm_enquiries e ON e.id = ea.enquiry_id
                LEFT JOIN crm_admins new_a ON new_a.id = ea.counsellor_admin_id
                LEFT JOIN crm_admins by_a ON by_a.id = ea.assigned_by_admin_id
                {$prevJoin}
                WHERE {$whereStaff}
                ORDER BY ea.assigned_at DESC, ea.id DESC
                LIMIT {$limit}";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    /**
     * Fetch optional staff targets for one user (or all active targets for comparison).
     */
    public static function fetchTargetsForStaff(PDO $pdo, int $staffId, ?string $dateFrom = null, ?string $dateTo = null): array
    {
        if (!SchemaCompat::hasTable($pdo, 'crm_staff_targets')) {
            return ['all_targets' => [], 'active_target' => null, 'tables_ready' => false];
        }

        $stmt = $pdo->prepare(
            "SELECT t.*, cb.full_name AS created_by_name, ub.full_name AS updated_by_name
             FROM crm_staff_targets t
             LEFT JOIN crm_admins cb ON cb.id = t.created_by_admin_id
             LEFT JOIN crm_admins ub ON ub.id = t.updated_by_admin_id
             WHERE t.admin_id = :aid
             ORDER BY t.is_enabled DESC, t.start_date DESC, t.id DESC"
        );
        $stmt->execute([':aid' => $staffId]);
        $rows = $stmt->fetchAll();

        $refStart = $dateFrom ?? date('Y-m-01');
        $refEnd = $dateTo ?? date('Y-m-t');
        $activeTarget = null;

        foreach ($rows as &$r) {
            $r['id'] = (int)$r['id'];
            $r['admin_id'] = (int)$r['admin_id'];
            $r['is_enabled'] = (int)$r['is_enabled'] === 1;
            $r['lead_assignment_target'] = $r['lead_assignment_target'] !== null ? (int)$r['lead_assignment_target'] : null;
            $r['enrolment_target'] = $r['enrolment_target'] !== null ? (int)$r['enrolment_target'] : null;
            $r['collection_target'] = $r['collection_target'] !== null ? round((float)$r['collection_target'], 2) : null;
            $r['followup_completion_target'] = $r['followup_completion_target'] !== null ? (int)$r['followup_completion_target'] : null;

            if ($activeTarget === null && $r['is_enabled']) {
                // Match overlapping enabled target against selected date window (or current date when all_time)
                if ($dateFrom === null && $dateTo === null) {
                    $today = date('Y-m-d');
                    if ($r['start_date'] <= $today && $r['end_date'] >= $today) {
                        $activeTarget = $r;
                    }
                } elseif ($r['start_date'] <= $refEnd && $r['end_date'] >= $refStart) {
                    $activeTarget = $r;
                }
            }
        }

        return [
            'all_targets' => $rows,
            'active_target' => $activeTarget,
            'tables_ready' => true,
        ];
    }

    /**
     * Evaluate target achievement safely (never returning 0% failure UI when disabled or unconfigured).
     */
    public static function evaluateTargetAchievement(?array $target, array $metrics): ?array
    {
        if (!$target || empty($target['is_enabled'])) {
            return null;
        }

        $calcPct = static function (float $actual, ?float $goal): ?float {
            if ($goal === null || $goal <= 0) {
                return null;
            }
            return round(min(999.0, ($actual / $goal) * 100), 1);
        };

        return [
            'target_id' => $target['id'],
            'period_type' => $target['period_type'],
            'period_label' => $target['period_label'],
            'start_date' => $target['start_date'],
            'end_date' => $target['end_date'],
            'lead_assignment' => [
                'target' => $target['lead_assignment_target'],
                'actual' => $metrics['total_assigned_leads'],
                'percent' => $calcPct((float)$metrics['total_assigned_leads'], $target['lead_assignment_target'] !== null ? (float)$target['lead_assignment_target'] : null),
            ],
            'enrolment' => [
                'target' => $target['enrolment_target'],
                'actual' => $metrics['enrolled_students'],
                'percent' => $calcPct((float)$metrics['enrolled_students'], $target['enrolment_target'] !== null ? (float)$target['enrolment_target'] : null),
            ],
            'collection' => [
                'target' => $target['collection_target'],
                'actual' => $metrics['total_collected_amount'],
                'percent' => $calcPct((float)$metrics['total_collected_amount'], $target['collection_target'] !== null ? (float)$target['collection_target'] : null),
            ],
            'followup_completion' => [
                'target' => $target['followup_completion_target'],
                'actual' => $metrics['followups_completed'],
                'percent' => $calcPct((float)$metrics['followups_completed'], $target['followup_completion_target'] !== null ? (float)$target['followup_completion_target'] : null),
            ],
        ];
    }

    /**
     * Record a lead assignment or reassignment safely inside an existing DB transaction,
     * preserving all historical follow-ups, notes, activity logs, and payments under original actors.
     */
    public static function assignOrReassignLead(
        PDO $pdo,
        int $enquiryId,
        int $newCounsellorId,
        int $actorAdminId,
        string $remarks = '',
        ?string $assignmentDate = null
    ): array {
        $enqStmt = $pdo->prepare(
            "SELECT id, enquiry_code, full_name, status_name, assigned_counsellor_id
             FROM crm_enquiries
             WHERE id = :eid AND deleted_at IS NULL
             LIMIT 1"
        );
        $enqStmt->execute([':eid' => $enquiryId]);
        $enq = $enqStmt->fetch();
        if (!$enq) {
            throw new \RuntimeException("Enquiry #{$enquiryId} was not found.");
        }

        $prevId = $enq['assigned_counsellor_id'] !== null ? (int)$enq['assigned_counsellor_id'] : null;
        $isReassign = ($prevId !== null && $prevId > 0 && $prevId !== $newCounsellorId);
        $type = $isReassign ? 'reassign' : 'assign';

        $upd = $pdo->prepare("UPDATE crm_enquiries SET assigned_counsellor_id = :cid WHERE id = :eid AND deleted_at IS NULL");
        $upd->execute([':cid' => $newCounsellorId, ':eid' => $enquiryId]);

        $hasPrevCol = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'previous_counsellor_admin_id');
        $hasTypeCol = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'assignment_type');
        $hasDateCol = SchemaCompat::hasColumn($pdo, 'crm_enquiry_assignments', 'assignment_date');

        $cleanDate = ($assignmentDate !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/', $assignmentDate))
            ? $assignmentDate
            : date('Y-m-d');

        if ($hasPrevCol && $hasTypeCol && $hasDateCol) {
            $ins = $pdo->prepare(
                "INSERT INTO crm_enquiry_assignments
                    (enquiry_id, previous_counsellor_admin_id, counsellor_admin_id, assigned_by_admin_id, assignment_type, assignment_date, remarks)
                 VALUES (:eid, :prev, :cid, :byid, :atype, :adate, :rem)"
            );
            $ins->execute([
                ':eid' => $enquiryId,
                ':prev' => $prevId,
                ':cid' => $newCounsellorId,
                ':byid' => $actorAdminId,
                ':atype' => $type,
                ':adate' => $cleanDate,
                ':rem' => $remarks !== '' ? $remarks : null,
            ]);
        } else {
            $ins = $pdo->prepare(
                "INSERT INTO crm_enquiry_assignments (enquiry_id, counsellor_admin_id, assigned_by_admin_id, remarks)
                 VALUES (:eid, :cid, :byid, :rem)"
            );
            $ins->execute([
                ':eid' => $enquiryId,
                ':cid' => $newCounsellorId,
                ':byid' => $actorAdminId,
                ':rem' => $remarks !== '' ? $remarks : null,
            ]);
        }

        // Lookup counsellor names for accurate activity & audit trails
        $prevName = 'Unassigned';
        if ($prevId !== null && $prevId > 0) {
            $pStmt = $pdo->prepare("SELECT full_name FROM crm_admins WHERE id = :id LIMIT 1");
            $pStmt->execute([':id' => $prevId]);
            $prevName = (string)($pStmt->fetchColumn() ?: "User #{$prevId}");
        }
        $nStmt = $pdo->prepare("SELECT full_name FROM crm_admins WHERE id = :id LIMIT 1");
        $nStmt->execute([':id' => $newCounsellorId]);
        $newName = (string)($nStmt->fetchColumn() ?: "User #{$newCounsellorId}");

        $actionSlug = $isReassign ? 'lead_reassigned' : 'counsellor_assigned';
        $desc = $isReassign
            ? "Lead reassigned from {$prevName} to {$newName}" . ($remarks !== '' ? " ({$remarks})" : '')
            : "Assigned to {$newName}" . ($remarks !== '' ? " ({$remarks})" : '');

        Auth::logActivity($pdo, $enquiryId, $actorAdminId, $actionSlug, $desc, [
            'previous_counsellor_id' => $prevId,
            'previous_counsellor_name' => $prevName,
            'new_counsellor_id' => $newCounsellorId,
            'new_counsellor_name' => $newName,
            'assignment_date' => $cleanDate,
            'remarks' => $remarks,
            'status_preserved' => (string)$enq['status_name'],
        ]);

        Auth::auditLog(
            $pdo,
            'staff_profiles',
            $isReassign ? 'lead_reassigned' : 'lead_assigned',
            $enquiryId,
            ['assigned_counsellor_id' => $prevId, 'assigned_counsellor_name' => $prevName],
            ['assigned_counsellor_id' => $newCounsellorId, 'assigned_counsellor_name' => $newName, 'assignment_date' => $cleanDate],
            $remarks !== '' ? $remarks : $desc,
            $actorAdminId
        );

        return [
            'enquiry_id' => $enquiryId,
            'enquiry_code' => (string)$enq['enquiry_code'],
            'previous_counsellor_id' => $prevId,
            'previous_counsellor_name' => $prevName,
            'new_counsellor_id' => $newCounsellorId,
            'new_counsellor_name' => $newName,
            'assignment_type' => $type,
            'status_preserved' => (string)$enq['status_name'],
        ];
    }
}
