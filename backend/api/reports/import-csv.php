<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/app/Bootstrap.php';
require_once dirname(__DIR__, 2) . '/app/EnquiryHelper.php';

use App\Auth;
use App\EnquiryHelper;
use App\Response;
use App\Security;
use App\Validator;

Security::requireMethod('POST');
Security::verifyCsrfToken();

$pdo = crm_db();
$user = Auth::requirePermission($pdo, 'reports.import');

$body = Security::getJsonBody();
$action = Validator::cleanString($body['action'] ?? 'import', 32);
$filename = Validator::cleanString($body['filename'] ?? 'import.csv', 255);
$duplicateStrategy = in_array($body['duplicate_strategy'] ?? 'skip', ['skip', 'update', 'create'], true)
    ? (string)$body['duplicate_strategy']
    : 'skip';
$rows = isset($body['rows']) && is_array($body['rows']) ? $body['rows'] : [];

if (empty($rows)) {
    Response::error('No CSV rows supplied for import.', 422);
}
if (count($rows) > 2000) {
    Response::error('Maximum 2,000 rows per import batch.', 422);
}

$newStatus = EnquiryHelper::resolveStatusBySlug($pdo, 'new', 'New');
$allStatuses = $pdo->query("SELECT id, name FROM crm_enquiry_statuses")->fetchAll();
$statusMap = [];
foreach ($allStatuses as $st) {
    $statusMap[strtolower((string)$st['name'])] = ['status_id' => (int)$st['id'], 'status_name' => (string)$st['name']];
}

$dupCheck = $pdo->prepare("SELECT id, enquiry_code, full_name FROM crm_enquiries WHERE mobile_number = :mob AND deleted_at IS NULL ORDER BY id DESC LIMIT 1");

// Dry-run preview mode: validates every row & detects duplicates WITHOUT mutating the database
if ($action === 'preview') {
    $validCount = 0;
    $duplicateCount = 0;
    $invalidCount = 0;
    $previewRows = [];
    $errors = [];

    foreach ($rows as $idx => $r) {
        $rowNum = $idx + 2;
        $fullName = Validator::cleanString($r['full_name'] ?? '', 150);
        $mobile = Validator::normalizeIndianMobile(Validator::cleanString($r['mobile_number'] ?? '', 25));
        $email = strtolower(Validator::cleanString($r['email'] ?? '', 160));
        $rowErrors = [];
        if (mb_strlen($fullName) < 2) {
            $rowErrors[] = 'Full name required (min 2 chars)';
        }
        if (!Validator::isValidIndianMobile($mobile)) {
            $rowErrors[] = 'Invalid 10-digit Indian mobile number';
        }
        if ($email !== '' && !Validator::isValidEmail($email)) {
            $rowErrors[] = 'Invalid email format';
        }

        $dupMatch = null;
        if (empty($rowErrors)) {
            $dupCheck->execute([':mob' => $mobile]);
            $dupMatch = $dupCheck->fetch() ?: null;
        }

        if (!empty($rowErrors)) {
            $invalidCount++;
            $errors[] = ['row' => $rowNum, 'name' => $fullName, 'mobile' => $mobile, 'error' => implode('; ', $rowErrors)];
            $state = 'invalid';
        } elseif ($dupMatch) {
            $duplicateCount++;
            $state = 'duplicate';
        } else {
            $validCount++;
            $state = 'valid';
        }

        if (count($previewRows) < 25) {
            $previewRows[] = [
                'row' => $rowNum,
                'full_name' => $fullName,
                'mobile_number' => $mobile,
                'email' => $email,
                'status_name' => Validator::cleanString($r['status_name'] ?? 'New', 60),
                'priority' => in_array($r['priority'] ?? 'Medium', ['High', 'Medium', 'Low'], true) ? (string)$r['priority'] : 'Medium',
                'course_interests' => Validator::cleanString($r['course_interests'] ?? '', 200),
                'state' => $state,
                'existing_code' => $dupMatch ? (string)$dupMatch['enquiry_code'] : null,
                'error' => !empty($rowErrors) ? implode('; ', $rowErrors) : null,
            ];
        }
    }

    Response::ok([
        'dry_run' => true,
        'total' => count($rows),
        'valid_count' => $validCount,
        'duplicate_count' => $duplicateCount,
        'invalid_count' => $invalidCount,
        'preview_rows' => $previewRows,
        'errors' => $errors,
    ]);
}

$imported = 0;
$skipped = 0;
$failed = 0;
$errorDetails = [];
$hasAdvCols = \App\SchemaCompat::hasColumn($pdo, 'crm_enquiries', 'priority');

$batchStmt = $pdo->prepare(
    "INSERT INTO crm_import_batches (filename, duplicate_strategy, total_rows, imported_by_admin_id)
     VALUES (:fn, :ds, :tot, :aid)"
);
$batchStmt->execute([
    ':fn' => $filename,
    ':ds' => $duplicateStrategy,
    ':tot' => count($rows),
    ':aid' => (int)$user['id'],
]);
$batchId = (int)$pdo->lastInsertId();

$errStmt = $pdo->prepare(
    "INSERT INTO crm_import_errors (batch_id, row_number, raw_row_json, error_message)
     VALUES (:bid, :rn, :raw, :msg)"
);

foreach ($rows as $idx => $r) {
    $rowNum = $idx + 2; // 1-indexed + header row
    $fullName = Validator::cleanString($r['full_name'] ?? '', 150);
    $mobile = Validator::normalizeIndianMobile(Validator::cleanString($r['mobile_number'] ?? '', 25));
    $email = strtolower(Validator::cleanString($r['email'] ?? '', 160));
    $profileType = ($r['profile_type'] ?? 'Student') === 'Working Professional' ? 'Working Professional' : 'Student';
    $sourceName = Validator::cleanString($r['source_name'] ?? 'Other', 100) ?: 'Other';
    $coursesRaw = Validator::cleanString($r['course_interests'] ?? '', 500);
    $interests = array_values(array_filter(array_map('trim', explode(',', $coursesRaw))));
    $priority = in_array($r['priority'] ?? 'Medium', ['High', 'Medium', 'Low'], true) ? (string)$r['priority'] : 'Medium';
    $rowStatusKey = strtolower(Validator::cleanString($r['status_name'] ?? '', 80));
    $resolvedStatus = $statusMap[$rowStatusKey] ?? $newStatus;
    $followupDate = Validator::cleanString($r['followup_date'] ?? '', 20);
    $followupTime = Validator::cleanString($r['followup_time'] ?? '', 12);
    $noteText = Validator::cleanString($r['notes'] ?? '', 2000);

    if (mb_strlen($fullName) < 2) {
        $failed++;
        $msg = 'Full name is required (min 2 chars).';
        $errorDetails[] = ['row' => $rowNum, 'error' => $msg];
        $errStmt->execute([':bid' => $batchId, ':rn' => $rowNum, ':raw' => json_encode($r), ':msg' => $msg]);
        continue;
    }
    if (!Validator::isValidIndianMobile($mobile)) {
        $failed++;
        $msg = 'Invalid 10-digit Indian mobile number.';
        $errorDetails[] = ['row' => $rowNum, 'error' => $msg];
        $errStmt->execute([':bid' => $batchId, ':rn' => $rowNum, ':raw' => json_encode($r), ':msg' => $msg]);
        continue;
    }
    if ($email !== '' && !Validator::isValidEmail($email)) {
        $failed++;
        $msg = 'Invalid email format.';
        $errorDetails[] = ['row' => $rowNum, 'error' => $msg];
        $errStmt->execute([':bid' => $batchId, ':rn' => $rowNum, ':raw' => json_encode($r), ':msg' => $msg]);
        continue;
    }

    $dupCheck->execute([':mob' => $mobile]);
    $dupRow = $dupCheck->fetch();
    $existingId = $dupRow ? (int)$dupRow['id'] : 0;

    if ($existingId > 0 && $duplicateStrategy === 'skip') {
        $skipped++;
        continue;
    }

    if ($existingId > 0 && $duplicateStrategy === 'update') {
        $upd = $pdo->prepare(
            "UPDATE crm_enquiries SET full_name = :fn, email = COALESCE(:em, email), profile_type = :pt WHERE id = :id"
        );
        $upd->execute([
            ':fn' => $fullName,
            ':em' => $email !== '' ? $email : null,
            ':pt' => $profileType,
            ':id' => $existingId,
        ]);
        if ($hasAdvCols) {
            $pdo->prepare("UPDATE crm_enquiries SET priority = :prio WHERE id = :id")
                ->execute([':prio' => $priority, ':id' => $existingId]);
        }
        if (!empty($interests)) {
            EnquiryHelper::syncInterests($pdo, $existingId, $interests);
        }
        if ($noteText !== '') {
            $pdo->prepare("INSERT INTO crm_enquiry_notes (enquiry_id, admin_id, note) VALUES (:eid, :aid, :n)")
                ->execute([':eid' => $existingId, ':aid' => (int)$user['id'], ':n' => $noteText]);
        }
        \App\SchemaCompat::computeLeadScore($pdo, $existingId);
        $imported++;
        continue;
    }

    $code = EnquiryHelper::generateUniqueCode($pdo);
    $source = EnquiryHelper::resolveSource($pdo, ['source_name' => $sourceName]);

    $ins = $pdo->prepare(
        "INSERT INTO crm_enquiries (
            enquiry_code, profile_type, full_name, mobile_number, whatsapp_number, email,
            preferred_training_mode, preferred_location, additional_message,
            source_id, source_name, status_id, status_name, completion_status, completed_at, created_by_admin_id
        ) VALUES (
            :code, :pt, :fn, :mob, :wa, :em,
            :mode, :loc, :msg,
            :sid, :sname, :stid, :stname, 'Complete', NOW(), :aid
        )"
    );
    $ins->execute([
        ':code' => $code,
        ':pt' => $profileType,
        ':fn' => $fullName,
        ':mob' => $mobile,
        ':wa' => Validator::normalizeIndianMobile(Validator::cleanString($r['whatsapp_number'] ?? '', 25)) ?: $mobile,
        ':em' => $email !== '' ? $email : null,
        ':mode' => Validator::cleanString($r['preferred_training_mode'] ?? '', 60) ?: null,
        ':loc' => Validator::cleanString($r['preferred_location'] ?? '', 120) ?: null,
        ':msg' => Validator::cleanString($r['additional_message'] ?? '', 1500) ?: null,
        ':sid' => $source['source_id'],
        ':sname' => $source['source_name'],
        ':stid' => $resolvedStatus['status_id'],
        ':stname' => $resolvedStatus['status_name'],
        ':aid' => (int)$user['id'],
    ]);
    $newEnqId = (int)$pdo->lastInsertId();

    if ($hasAdvCols) {
        $pdo->prepare(
            "UPDATE crm_enquiries SET priority = :prio, next_followup_date = :nfd, next_followup_time = :nft WHERE id = :id"
        )->execute([
            ':prio' => $priority,
            ':nfd' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $followupDate) ? $followupDate : null,
            ':nft' => preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $followupTime) ? $followupTime : null,
            ':id' => $newEnqId,
        ]);
    }
    if (!empty($interests)) {
        EnquiryHelper::syncInterests($pdo, $newEnqId, $interests);
    }
    if ($noteText !== '') {
        $pdo->prepare("INSERT INTO crm_enquiry_notes (enquiry_id, admin_id, note) VALUES (:eid, :aid, :n)")
            ->execute([':eid' => $newEnqId, ':aid' => (int)$user['id'], ':n' => $noteText]);
    }
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $followupDate)) {
        $fuTimeNorm = preg_match('/^\d{2}:\d{2}(:\d{2})?$/', $followupTime) ? $followupTime : '10:00:00';
        $pdo->prepare(
            "INSERT INTO crm_followups (enquiry_id, counsellor_admin_id, scheduled_date, scheduled_time, followup_type, notes, status)
             VALUES (:eid, :cid, :sd, :st, 'Call', :n, 'Pending')"
        )->execute([
            ':eid' => $newEnqId,
            ':cid' => (int)$user['id'],
            ':sd' => $followupDate,
            ':st' => $fuTimeNorm,
            ':n' => $noteText !== '' ? $noteText : 'Imported follow-up',
        ]);
    }
    \App\SchemaCompat::computeLeadScore($pdo, $newEnqId);
    $imported++;
}

$pdo->prepare(
    "UPDATE crm_import_batches SET imported_rows = :i, skipped_rows = :s, failed_rows = :f WHERE id = :id"
)->execute([':i' => $imported, ':s' => $skipped, ':f' => $failed, ':id' => $batchId]);

Auth::logActivity(
    $pdo,
    null,
    (int)$user['id'],
    'csv_imported',
    "Imported file ({$filename}): {$imported} imported, {$skipped} skipped, {$failed} failed"
);

Response::ok([
    'batch_id' => $batchId,
    'total' => count($rows),
    'imported' => $imported,
    'skipped' => $skipped,
    'failed' => $failed,
    'errors' => $errorDetails,
], "Import finished: {$imported} imported, {$skipped} skipped, {$failed} failed.");
