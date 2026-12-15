<?php
declare(strict_types=1);

namespace App;

use PDO;

/**
 * Shared Enquiry persistence helpers: unique reference generator, source resolver, interests sync.
 */
final class EnquiryHelper
{
    public static function generateUniqueCode(PDO $pdo): string
    {
        for ($i = 0; $i < 8; $i++) {
            $code = 'ENQ-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
            $stmt = $pdo->prepare("SELECT COUNT(*) FROM crm_enquiries WHERE enquiry_code = :c");
            $stmt->execute([':c' => $code]);
            if ((int)$stmt->fetchColumn() === 0) {
                return $code;
            }
        }
        return 'ENQ-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(2)));
    }

    public static function resolveSource(PDO $pdo, array $body): array
    {
        $explicit = Validator::cleanString($body['source_name'] ?? '', 100);
        $utmSource = strtolower(Validator::cleanString($body['utm_source'] ?? '', 120));
        $ref = strtolower(Validator::cleanString($body['referring_url'] ?? '', 500));

        $name = 'Website';
        if ($explicit !== '') {
            $name = $explicit;
        } elseif ($utmSource !== '') {
            if (str_contains($utmSource, 'insta')) {
                $name = 'Instagram';
            } elseif (str_contains($utmSource, 'fb') || str_contains($utmSource, 'facebook')) {
                $name = 'Facebook';
            } elseif (str_contains($utmSource, 'whatsapp')) {
                $name = 'WhatsApp';
            } elseif (str_contains($utmSource, 'google') && str_contains(strtolower((string)($body['utm_medium'] ?? '')), 'cpc')) {
                $name = 'Google Ads';
            } elseif (str_contains($utmSource, 'google')) {
                $name = 'Google Search';
            } elseif (str_contains($utmSource, 'ref')) {
                $name = 'Referral';
            } else {
                $name = ucfirst($utmSource);
            }
        } elseif ($ref !== '') {
            if (str_contains($ref, 'instagram.com')) {
                $name = 'Instagram';
            } elseif (str_contains($ref, 'facebook.com')) {
                $name = 'Facebook';
            } elseif (str_contains($ref, 'google.')) {
                $name = 'Google Search';
            }
        }

        $stmt = $pdo->prepare("SELECT id, name FROM crm_enquiry_sources WHERE LOWER(name) = LOWER(:n) OR slug = :s LIMIT 1");
        $stmt->execute([':n' => $name, ':s' => Validator::slugify($name)]);
        $row = $stmt->fetch();
        return [
            'source_id' => $row ? (int)$row['id'] : null,
            'source_name' => $row ? (string)$row['name'] : $name,
        ];
    }

    public static function resolveStatusBySlug(PDO $pdo, string $slug, string $fallbackName): array
    {
        $stmt = $pdo->prepare("SELECT id, name FROM crm_enquiry_statuses WHERE slug = :s LIMIT 1");
        $stmt->execute([':s' => $slug]);
        $row = $stmt->fetch();
        return [
            'status_id' => $row ? (int)$row['id'] : null,
            'status_name' => $row ? (string)$row['name'] : $fallbackName,
        ];
    }

    public static function syncInterests(PDO $pdo, int $enquiryId, array $interests): array
    {
        $del = $pdo->prepare("DELETE FROM crm_enquiry_interests WHERE enquiry_id = :eid");
        $del->execute([':eid' => $enquiryId]);

        $savedLabels = [];
        $ins = $pdo->prepare(
            "INSERT INTO crm_enquiry_interests (enquiry_id, course_id, category_id, interest_label)
             VALUES (:eid, :cid, :catid, :lbl)"
        );

        foreach ($interests as $item) {
            $label = '';
            $courseId = null;
            $categoryId = null;

            if (is_string($item)) {
                $label = Validator::cleanString($item, 160);
            } elseif (is_array($item)) {
                $label = Validator::cleanString($item['label'] ?? $item['name'] ?? '', 160);
                $courseId = isset($item['course_id']) && is_numeric($item['course_id']) ? (int)$item['course_id'] : null;
                $categoryId = isset($item['category_id']) && is_numeric($item['category_id']) ? (int)$item['category_id'] : null;
            }

            if ($label === '' || in_array($label, $savedLabels, true)) {
                continue;
            }

            // Try matching category_id by label if not provided
            if ($categoryId === null && $courseId === null) {
                $cStmt = $pdo->prepare("SELECT id FROM crm_course_categories WHERE LOWER(name) = LOWER(:n) LIMIT 1");
                $cStmt->execute([':n' => $label]);
                $foundCat = $cStmt->fetchColumn();
                if ($foundCat) {
                    $categoryId = (int)$foundCat;
                }
            }

            $ins->execute([
                ':eid' => $enquiryId,
                ':cid' => $courseId,
                ':catid' => $categoryId,
                ':lbl' => $label,
            ]);
            $savedLabels[] = $label;
        }

        return $savedLabels;
    }

    public static function getInterestLabels(PDO $pdo, int $enquiryId): array
    {
        $stmt = $pdo->prepare("SELECT interest_label FROM crm_enquiry_interests WHERE enquiry_id = :eid ORDER BY id ASC");
        $stmt->execute([':eid' => $enquiryId]);
        return $stmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
    }
}
