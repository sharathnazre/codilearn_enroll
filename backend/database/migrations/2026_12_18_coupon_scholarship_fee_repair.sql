-- Migration v2026_12_18_0017: Coupon, Scholarship & Student Fee Calculation Repair
-- Executed after Step 17 conditional schema alterations in App\Migrations.
-- Strictly idempotent and preserves existing records and audit integrity.

-- 1. Backfill source_type and calculation_mode on existing crm_fee_adjustments
UPDATE `crm_fee_adjustments`
SET `source_type` = 'scholarship'
WHERE `adjustment_type` = 'Scholarship'
  AND `source_type` <> 'scholarship';

UPDATE `crm_fee_adjustments`
SET `source_type` = 'coupon'
WHERE (`reason` LIKE '[Coupon Applied:%' OR `reason` LIKE '[Coupon Redeemed:%' OR `reason` LIKE '[Coupon Revoked:%' OR `reason` LIKE '[Coupon Reversed:%')
  AND `source_type` <> 'coupon';

UPDATE `crm_fee_adjustments`
SET `calculation_mode` = 'Percentage'
WHERE `adjustment_type` = 'Percentage Discount'
  AND `calculation_mode` <> 'Percentage';

-- 2. Clear any unapplied, removed, rejected, expired, revoked, or reversed coupon assignment monetary impact
UPDATE `crm_coupon_assignments`
SET `discount_amount` = 0.00,
    `fee_adjustment_applied` = 0,
    `accepted_final_fee` = 0,
    `final_payable_snapshot` = COALESCE(`original_total_fee`, `final_payable_snapshot`, 0.00)
WHERE `status` IN ('Assigned', 'Viewed', 'Removed', 'Rejected', 'Expired', 'Revoked', 'Reversed');

-- 3. Repair corrupted final_payable_snapshot = 1.00 or mismatched snapshots on active applied/accepted/redeemed assignments
UPDATE `crm_coupon_assignments`
SET `final_payable_snapshot` = ROUND(GREATEST(0.00, COALESCE(`original_total_fee`, 0.00) - LEAST(COALESCE(`original_total_fee`, 0.00), COALESCE(`discount_amount`, 0.00))), 2)
WHERE `status` IN ('Applied', 'Accepted', 'Pending Enrolment', 'Redeemed')
  AND `original_total_fee` IS NOT NULL
  AND `original_total_fee` > 1.00
  AND (
    `final_payable_snapshot` IS NULL
    OR `final_payable_snapshot` = 1.00
  );

-- 4. Synchronize crm_coupon_invitations whose linked assignment is Revoked or Reversed
UPDATE `crm_coupon_invitations` ci
INNER JOIN `crm_coupon_assignments` ca ON ca.`id` = ci.`assignment_id`
SET ci.`status` = ca.`status`,
    ci.`discount_applied` = 0,
    ci.`discount_amount_snapshot` = 0.00,
    ci.`final_payable_snapshot` = COALESCE(ci.`original_fee_snapshot`, 0.00),
    ci.`revoked_at` = COALESCE(ci.`revoked_at`, ca.`revoked_at`),
    ci.`revoke_reason` = COALESCE(NULLIF(ci.`revoke_reason`, ''), ca.`revoke_reason`),
    ci.`reversed_at` = COALESCE(ci.`reversed_at`, ca.`reversed_at`),
    ci.`reversal_reason` = COALESCE(NULLIF(ci.`reversal_reason`, ''), ca.`reversal_reason`)
WHERE ca.`status` IN ('Revoked', 'Reversed')
  AND ci.`status` <> ca.`status`;

-- 5. Mark stray Approved [Coupon ...] adjustments as Revoked if all assignments on that enrolment/coupon are non-active
UPDATE `crm_fee_adjustments` fa
INNER JOIN `crm_student_fees` sf ON sf.`id` = fa.`student_fee_id`
SET fa.`status` = 'Revoked',
    fa.`revoked_at` = COALESCE(fa.`revoked_at`, NOW()),
    fa.`revoke_reason` = COALESCE(NULLIF(fa.`revoke_reason`, ''), 'Synchronized with revoked/inactive coupon assignment')
WHERE fa.`source_type` = 'coupon'
  AND fa.`status` = 'Approved'
  AND NOT EXISTS (
    SELECT 1
    FROM `crm_coupon_assignments` ca
    WHERE ca.`enrolment_id` = sf.`enrolment_id`
      AND ca.`status` IN ('Applied', 'Accepted', 'Pending Enrolment', 'Redeemed')
  );

-- 6. Mark stray Pending/Approved coupon adjustments that were created solely as legacy Revoke notices
UPDATE `crm_fee_adjustments`
SET `status` = 'Revoked',
    `revoked_at` = COALESCE(`revoked_at`, `created_at`)
WHERE `source_type` = 'coupon'
  AND `reason` LIKE '[Coupon Revoked:%'
  AND `status` = 'Rejected';
