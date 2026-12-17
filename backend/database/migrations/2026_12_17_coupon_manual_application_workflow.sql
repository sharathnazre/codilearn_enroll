-- Manual Coupon Application Workflow & Complete Lifecycle Tracking (v2026_12_17_0014)
-- Strictly additive migration compatible with MariaDB 10.4-12.x and MySQL 8.0+.
-- Executed idempotently via App\Migrations::runAll() Step 14.

-- 1. Extend crm_coupon_assignments lifecycle statuses (adding Applied, Removed, Pending Enrolment)
-- 2. Add applied_at, removed_at, pending_enrolment_at, accepted_final_fee to crm_coupon_assignments
-- 3. Extend crm_coupon_invitations lifecycle statuses (adding Removed, Pending Enrolment)
-- 4. Add removed_at, pending_enrolment_at, application_submitted_at, discount_applied to crm_coupon_invitations

-- Backfill safety: any historical unapplied invitation/assignment has discount_applied = 0,
-- while any already Applied / Accepted / Reserved / Redeemed record preserves discount_applied = 1.
UPDATE `crm_coupon_invitations`
SET `discount_applied` = 1
WHERE `status` IN ('Applied', 'Accepted', 'Pending Enrolment', 'Reserved', 'Redeemed')
  AND `discount_applied` = 0;
