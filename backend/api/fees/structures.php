<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';

use App\Auth;
use App\FeeHelper;
use App\Response;
use App\SchemaCompat;
use App\Security;

Security::requireMethod(['GET', 'POST']);
$pdo = crm_db();

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    Auth::requireAnyPermission($pdo, ['fees.view', 'fees.configure', 'enrolments.create', 'enrolments.view', 'courses.manage']);

    if (!SchemaCompat::hasTable($pdo, 'crm_fee_structures')) {
        $courses = $pdo->query(
            "SELECT c.id AS course_id, c.name AS course_name, c.code AS course_code, c.duration, c.training_mode,
                    COALESCE(c.fee_amount, 0.00) AS standard_fee, c.is_active AS course_active
             FROM crm_courses c
             WHERE c.deleted_at IS NULL
             ORDER BY c.sort_order ASC, c.id ASC"
        )->fetchAll();
        $fallback = array_map(static fn (array $c): array => [
            'id' => null,
            'course_id' => (int)$c['course_id'],
            'course_name' => $c['course_name'],
            'course_code' => $c['course_code'],
            'duration' => $c['duration'],
            'training_mode' => $c['training_mode'],
            'standard_fee' => (float)$c['standard_fee'],
            'registration_fee' => 0.0,
            'admission_fee' => 0.0,
            'additional_charges' => 0.0,
            'tax_percent' => 0.0,
            'discount_eligible' => 1,
            'max_discount_percent' => 25.0,
            'installments_allowed' => 1,
            'default_installments' => 2,
            'is_active' => (int)$c['course_active'],
        ], $courses);

        Response::ok([
            'migration_required' => true,
            'structures' => $fallback,
            'admission_rules' => FeeHelper::getAdmissionRules($pdo),
        ]);
    }

    $rows = $pdo->query(
        "SELECT c.id AS course_id, c.name AS course_name, c.code AS course_code, c.duration, c.training_mode,
                c.fee_amount AS legacy_fee_amount, c.is_active AS course_active,
                fs.id, COALESCE(fs.standard_fee, c.fee_amount, 0.00) AS standard_fee,
                COALESCE(fs.registration_fee, 0.00) AS registration_fee,
                COALESCE(fs.admission_fee, 0.00) AS admission_fee,
                COALESCE(fs.additional_charges, 0.00) AS additional_charges,
                COALESCE(fs.tax_percent, 0.00) AS tax_percent,
                COALESCE(fs.discount_eligible, 1) AS discount_eligible,
                COALESCE(fs.max_discount_percent, 25.00) AS max_discount_percent,
                COALESCE(fs.installments_allowed, 1) AS installments_allowed,
                COALESCE(fs.default_installments, 2) AS default_installments,
                COALESCE(fs.is_active, c.is_active) AS is_active,
                fs.updated_at
         FROM crm_courses c
         LEFT JOIN crm_fee_structures fs ON fs.course_id = c.id
         WHERE c.deleted_at IS NULL
         ORDER BY c.sort_order ASC, c.id ASC"
    )->fetchAll();

    Response::ok([
        'migration_required' => false,
        'structures' => $rows,
        'admission_rules' => FeeHelper::getAdmissionRules($pdo),
    ]);
}

// POST: Save / Update Course Fee Structure
Security::verifyCsrfToken();
$actor = Auth::requirePermission($pdo, 'fees.configure');
if (Auth::isReadOnlyRole($actor)) {
    Response::error('Read-Only accounts cannot modify course fee structures.', 403);
}
SchemaCompat::requireTable($pdo, 'crm_fee_structures', 'Course Fee Structures', 'v2026_12_16_0008');

$body = Security::getJsonBody();
$courseId = isset($body['course_id']) && is_numeric($body['course_id']) ? (int)$body['course_id'] : 0;
if ($courseId <= 0) {
    Response::error('Valid course_id is required.', 422);
}

$courseStmt = $pdo->prepare("SELECT id, name FROM crm_courses WHERE id = :id AND deleted_at IS NULL LIMIT 1");
$courseStmt->execute([':id' => $courseId]);
$course = $courseStmt->fetch();
if (!$course) {
    Response::error('Course not found.', 404);
}

$standardFee = max(0.0, FeeHelper::roundMoney((float)($body['standard_fee'] ?? 0)));
$regFee = max(0.0, FeeHelper::roundMoney((float)($body['registration_fee'] ?? 0)));
$admFee = max(0.0, FeeHelper::roundMoney((float)($body['admission_fee'] ?? 0)));
$addFee = max(0.0, FeeHelper::roundMoney((float)($body['additional_charges'] ?? 0)));
$taxPct = max(0.0, min(100.0, FeeHelper::roundMoney((float)($body['tax_percent'] ?? 0))));
$discEligible = !empty($body['discount_eligible']) ? 1 : 0;
$maxDiscPct = max(0.0, min(100.0, FeeHelper::roundMoney((float)($body['max_discount_percent'] ?? 25))));
$instAllowed = !empty($body['installments_allowed']) ? 1 : 0;
$defaultInst = max(1, min(12, (int)($body['default_installments'] ?? 2)));
$isActive = array_key_exists('is_active', $body) ? (!empty($body['is_active']) ? 1 : 0) : 1;

$prevStmt = $pdo->prepare("SELECT * FROM crm_fee_structures WHERE course_id = :cid LIMIT 1");
$prevStmt->execute([':cid' => $courseId]);
$prev = $prevStmt->fetch() ?: null;

$pdo->beginTransaction();
try {
    $upsert = $pdo->prepare(
        "INSERT INTO crm_fee_structures (
            course_id, standard_fee, registration_fee, admission_fee, additional_charges,
            tax_percent, discount_eligible, max_discount_percent, installments_allowed,
            default_installments, is_active, updated_by_admin_id
         ) VALUES (
            :cid, :sf, :rf, :af, :addf,
            :tp, :de, :mdp, :ia,
            :di, :act, :uid
         ) ON DUPLICATE KEY UPDATE
            standard_fee = VALUES(standard_fee),
            registration_fee = VALUES(registration_fee),
            admission_fee = VALUES(admission_fee),
            additional_charges = VALUES(additional_charges),
            tax_percent = VALUES(tax_percent),
            discount_eligible = VALUES(discount_eligible),
            max_discount_percent = VALUES(max_discount_percent),
            installments_allowed = VALUES(installments_allowed),
            default_installments = VALUES(default_installments),
            is_active = VALUES(is_active),
            updated_by_admin_id = VALUES(updated_by_admin_id)"
    );
    $upsert->execute([
        ':cid' => $courseId,
        ':sf' => $standardFee,
        ':rf' => $regFee,
        ':af' => $admFee,
        ':addf' => $addFee,
        ':tp' => $taxPct,
        ':de' => $discEligible,
        ':mdp' => $maxDiscPct,
        ':ia' => $instAllowed,
        ':di' => $defaultInst,
        ':act' => $isActive,
        ':uid' => (int)$actor['id'],
    ]);

    // Sync course base fee_amount cleanly
    $pdo->prepare("UPDATE crm_courses SET fee_amount = :fa WHERE id = :cid")
        ->execute([':fa' => $standardFee, ':cid' => $courseId]);

    Auth::auditLog($pdo, (int)$actor['id'], 'fees', 'fee_structure_saved', $courseId, $prev, [
        'course_name' => $course['name'],
        'standard_fee' => $standardFee,
        'registration_fee' => $regFee,
        'admission_fee' => $admFee,
        'additional_charges' => $addFee,
        'tax_percent' => $taxPct,
        'discount_eligible' => $discEligible,
        'max_discount_percent' => $maxDiscPct,
    ]);
    Auth::logActivity($pdo, null, (int)$actor['id'], 'fee_structure_updated', "Updated fee configuration for {$course['name']}");

    $pdo->commit();
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $e;
}

Response::ok(['course_id' => $courseId], "Fee configuration saved for {$course['name']}.");
