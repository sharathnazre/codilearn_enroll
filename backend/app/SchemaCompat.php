<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Runtime schema compatibility helper + deterministic lead scoring engine.
 * Ensures existing CRM endpoints continue functioning gracefully even before
 * an administrator explicitly executes additive v2026_12_15_0006 migrations.
 */
final class SchemaCompat
{
    private static array $tableCache = [];
    private static array $columnCache = [];

    public static function resetCache(): void
    {
        self::$tableCache = [];
        self::$columnCache = [];
    }

    public static function hasTable(PDO $pdo, string $table): bool
    {
        if (array_key_exists($table, self::$tableCache)) {
            return self::$tableCache[$table];
        }
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t"
        );
        $stmt->execute([':t' => $table]);
        $exists = (int)$stmt->fetchColumn() > 0;
        self::$tableCache[$table] = $exists;
        return $exists;
    }

    public static function hasColumn(PDO $pdo, string $table, string $column): bool
    {
        $key = $table . '.' . $column;
        if (array_key_exists($key, self::$columnCache)) {
            return self::$columnCache[$key];
        }
        if (!self::hasTable($pdo, $table)) {
            self::$columnCache[$key] = false;
            return false;
        }
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
        );
        $stmt->execute([':t' => $table, ':c' => $column]);
        $exists = (int)$stmt->fetchColumn() > 0;
        self::$columnCache[$key] = $exists;
        return $exists;
    }

    public static function requireTable(PDO $pdo, string $table, string $featureLabel, string $migrationHint = 'v2026_12_15_0006'): void
    {
        if (!self::hasTable($pdo, $table)) {
            Response::error(
                "{$featureLabel} requires the additive database migration ({$migrationHint}). Open Database Diagnostics as Super Admin and run the confirmed additive migration.",
                503
            );
        }
    }

    /**
     * Deterministic 0-100 lead score based on real enquiry engagement, profile completeness,
     * priority, course preference, follow-up responsiveness, meetings, and stage.
     */
    public static function computeLeadScore(PDO $pdo, int $enquiryId): int
    {
        $stmt = $pdo->prepare("SELECT * FROM crm_enquiries WHERE id = :id LIMIT 1");
        $stmt->execute([':id' => $enquiryId]);
        $e = $stmt->fetch();
        if (!$e) {
            return 0;
        }

        $status = strtolower((string)($e['status_name'] ?? ''));
        if ($status === 'converted') {
            return 100;
        }
        if ($status === 'lost' || $status === 'not interested' || $status === 'junk') {
            return 5;
        }

        $score = 15; // Base score for valid mobile enquiry

        // Profile completeness & engagement
        if (($e['completion_status'] ?? '') === 'Complete') {
            $score += 15;
        }
        if (!empty($e['email'])) {
            $score += 5;
        }
        if (!empty($e['preferred_training_mode']) || !empty($e['preferred_location'])) {
            $score += 5;
        }

        // Priority weight
        $priority = (string)($e['priority'] ?? 'Medium');
        if ($priority === 'High') {
            $score += 18;
        } elseif ($priority === 'Medium') {
            $score += 9;
        }

        // Pipeline interest level
        if ($status === 'interested') {
            $score += 18;
        } elseif ($status === 'counselling scheduled') {
            $score += 22;
        } elseif ($status === 'prospect' || $status === 'callback' || $status === 'follow-up required') {
            $score += 10;
        } elseif ($status === 'contacted') {
            $score += 6;
        }

        // Course preference count
        $intStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_enquiry_interests WHERE enquiry_id = :eid");
        $intStmt->execute([':eid' => $enquiryId]);
        if ((int)$intStmt->fetchColumn() > 0) {
            $score += 8;
        }

        // Follow-up responsiveness
        $fuStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_followups WHERE enquiry_id = :eid AND status = 'Completed'");
        $fuStmt->execute([':eid' => $enquiryId]);
        $score += min(12, (int)$fuStmt->fetchColumn() * 4);

        // Meetings & sessions attended
        if (self::hasTable($pdo, 'crm_sessions')) {
            $sStmt = $pdo->prepare("SELECT COUNT(*) FROM crm_sessions WHERE enquiry_id = :eid AND status = 'Completed'");
            $sStmt->execute([':eid' => $enquiryId]);
            $score += min(12, (int)$sStmt->fetchColumn() * 6);
        }

        // Retention OFF lowers score
        if (array_key_exists('retention_keep_active', $e) && (int)$e['retention_keep_active'] === 0) {
            $score -= 15;
        }

        $final = max(0, min(99, $score));

        if (self::hasColumn($pdo, 'crm_enquiries', 'lead_score')) {
            $upd = $pdo->prepare("UPDATE crm_enquiries SET lead_score = :sc WHERE id = :id");
            $upd->execute([':sc' => $final, ':id' => $enquiryId]);
        }

        return $final;
    }

    /**
     * Validate safe external http/https URL (blocks javascript:, data:, vbscript:).
     */
    public static function sanitizeHttpUrl(string $raw, int $maxLen = 500): ?string
    {
        $clean = trim($raw);
        if ($clean === '') {
            return null;
        }
        if (mb_strlen($clean) > $maxLen) {
            $clean = mb_substr($clean, 0, $maxLen);
        }
        $parsed = parse_url($clean);
        $scheme = strtolower((string)($parsed['scheme'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true) || empty($parsed['host'])) {
            return null;
        }
        return $clean;
    }
}
