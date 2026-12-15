<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Shared filtered query helper for CSV, PDF, and XLSX report exports.
 */
final class ReportQuery
{
    public static function fetchFilteredEnquiries(PDO $pdo, array $user, array $query): array
    {
        $canViewAll = ($user['role_slug'] === 'super_admin') || in_array('enquiries.view', $user['permissions'], true);

        $where = ['e.deleted_at IS NULL'];
        $params = [];
        $appliedFilters = [];

        if (!$canViewAll) {
            $where[] = 'e.assigned_counsellor_id = :uid';
            $params[':uid'] = (int)$user['id'];
        }

        if (!empty($query['ids'])) {
            $rawIds = is_array($query['ids']) ? $query['ids'] : explode(',', (string)$query['ids']);
            $cleanIds = array_values(array_filter(array_map('intval', $rawIds), static fn(int $v): bool => $v > 0));
            if (!empty($cleanIds)) {
                $placeholders = [];
                foreach ($cleanIds as $idx => $id) {
                    $ph = ":id_{$idx}";
                    $placeholders[] = $ph;
                    $params[$ph] = $id;
                }
                $where[] = 'e.id IN (' . implode(',', $placeholders) . ')';
                $appliedFilters[] = 'Selected IDs (' . count($cleanIds) . ')';
            }
        }

        $status = Validator::cleanString($query['status'] ?? '', 100);
        if ($status !== '') {
            $where[] = 'e.status_name = :st';
            $params[':st'] = $status;
            $appliedFilters[] = "Status: {$status}";
        }

        $completion = Validator::cleanString($query['completion'] ?? '', 32);
        if (in_array($completion, ['Partial', 'Complete'], true)) {
            $where[] = 'e.completion_status = :comp';
            $params[':comp'] = $completion;
            $appliedFilters[] = "Completion: {$completion}";
        }

        $source = Validator::cleanString($query['source'] ?? '', 100);
        if ($source !== '') {
            $where[] = 'e.source_name = :src';
            $params[':src'] = $source;
            $appliedFilters[] = "Source: {$source}";
        }

        $dateFrom = Validator::cleanString($query['date_from'] ?? '', 20);
        if ($dateFrom !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $where[] = 'DATE(e.created_at) >= :df';
            $params[':df'] = $dateFrom;
            $appliedFilters[] = "From: {$dateFrom}";
        }

        $dateTo = Validator::cleanString($query['date_to'] ?? '', 20);
        if ($dateTo !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $where[] = 'DATE(e.created_at) <= :dt';
            $params[':dt'] = $dateTo;
            $appliedFilters[] = "To: {$dateTo}";
        }

        $whereSql = implode(' AND ', $where);
        $sql = "SELECT e.id, e.enquiry_code, e.full_name, e.mobile_number, e.whatsapp_number,
                       e.email, e.profile_type, e.profile_subtype, e.source_name,
                       e.status_name, e.completion_status, e.preferred_training_mode,
                       e.preferred_location, e.utm_source, e.utm_campaign,
                       e.created_at, e.completed_at,
                       COALESCE(a.full_name, 'Unassigned') AS counsellor_name,
                       COALESCE(GROUP_CONCAT(DISTINCT ei.interest_label ORDER BY ei.id SEPARATOR ', '), '') AS course_interests
                FROM crm_enquiries e
                LEFT JOIN crm_admins a ON a.id = e.assigned_counsellor_id
                LEFT JOIN crm_enquiry_interests ei ON ei.enquiry_id = e.id
                WHERE {$whereSql}
                GROUP BY e.id
                ORDER BY e.created_at DESC
                LIMIT 5000";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);

        return [
            'rows' => $stmt->fetchAll(),
            'filters' => $appliedFilters,
            'date_from' => $dateFrom,
            'date_to' => $dateTo,
        ];
    }

    public static function safeCsvCell(mixed $value): string
    {
        $str = (string)($value ?? '');
        // Guard against spreadsheet formula injection
        if ($str !== '' && in_array($str[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
            $str = "'" . $str;
        }
        return $str;
    }
}
