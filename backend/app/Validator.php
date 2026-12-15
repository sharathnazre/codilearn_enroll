<?php
declare(strict_types=1);

namespace App;

/**
 * Input validation & normalization utilities.
 */
final class Validator
{
    public static function cleanString(mixed $value, int $maxLength = 255): string
    {
        if (!is_string($value) && !is_numeric($value)) {
            return '';
        }
        $str = trim((string)$value);
        $str = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $str) ?? $str;
        if (mb_strlen($str, 'UTF-8') > $maxLength) {
            $str = mb_substr($str, 0, $maxLength, 'UTF-8');
        }
        return $str;
    }

    /**
     * Normalize Indian mobile numbers (+91 / 91 / 0 prefix) to 10 digits.
     */
    public static function normalizeIndianMobile(string $input): string
    {
        $digits = preg_replace('/\D+/', '', $input) ?? '';
        if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
            $digits = substr($digits, 2);
        } elseif (strlen($digits) === 11 && str_starts_with($digits, '0')) {
            $digits = substr($digits, 1);
        }
        return $digits;
    }

    public static function isValidIndianMobile(string $input): bool
    {
        $digits = self::normalizeIndianMobile($input);
        return (bool)preg_match('/^[6-9]\d{9}$/', $digits);
    }

    public static function isValidEmail(string $email): bool
    {
        if ($email === '') {
            return true;
        }
        return filter_var($email, FILTER_VALIDATE_EMAIL) !== false;
    }

    public static function isValidHexColor(string $color): bool
    {
        return (bool)preg_match('/^#[0-9a-fA-F]{3,8}$/', $color);
    }

    public static function isSafeUrl(string $url): bool
    {
        if ($url === '' || str_starts_with($url, '/') || str_starts_with($url, '#')) {
            return true;
        }
        $parts = parse_url($url);
        if ($parts === false) {
            return false;
        }
        $scheme = strtolower((string)($parts['scheme'] ?? ''));
        return in_array($scheme, ['http', 'https', 'mailto', 'tel'], true);
    }

    public static function slugify(string $text): string
    {
        $text = strtolower(trim($text));
        $text = preg_replace('/[^a-z0-9]+/', '-', $text) ?? '';
        $text = trim($text, '-');
        return $text !== '' ? $text : 'item-' . bin2hex(random_bytes(3));
    }

    public static function clampInt(mixed $value, int $min, int $max, int $default): int
    {
        if (!is_numeric($value)) {
            return $default;
        }
        $int = (int)$value;
        return max($min, min($max, $int));
    }
}
