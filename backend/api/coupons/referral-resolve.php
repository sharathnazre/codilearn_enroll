<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\CouponHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;

Security::requireMethod('GET');
$pdo = crm_db();

$rawCode = (string)($_GET['code'] ?? '');
$code = CouponHelper::normalizeCode($rawCode);

if ($code === '' || !SchemaCompat::hasTable($pdo, 'crm_referral_profiles')) {
    Response::ok(['valid' => false, 'referral_code' => null, 'owner_name' => null, 'owner_type' => null]);
}

$stmt = $pdo->prepare("SELECT * FROM crm_referral_profiles WHERE UPPER(referral_code) = :c LIMIT 1");
$stmt->execute([':c' => $code]);
$profile = $stmt->fetch();

if (!$profile || !CouponHelper::isReferralProfileActive($profile)) {
    Response::ok(['valid' => false, 'referral_code' => $code, 'owner_name' => null, 'owner_type' => null]);
}

// Public attribution metadata ONLY — NEVER expose any coupon, discount, or fee information
Response::ok([
    'valid' => true,
    'referral_code' => (string)$profile['referral_code'],
    'owner_name' => (string)$profile['owner_name'],
    'owner_type' => (string)$profile['owner_type'],
]);
