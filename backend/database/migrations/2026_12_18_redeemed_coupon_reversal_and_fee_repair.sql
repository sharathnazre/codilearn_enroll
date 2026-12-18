-- Migration v2026_12_18_0018: Redeemed Coupon Reversal Support, Snapshot Integrity & Permission Seeding
-- Strictly idempotent and safe to re-run without altering valid historical payment or receipt records.

-- 1. Seed coupons.revoke permission and grant to Super Admin, Admin, and roles holding coupons.manage
INSERT IGNORE INTO `crm_permissions` (`slug`, `name`, `module`) VALUES
  ('coupons.revoke', 'Revoke Offers & Reverse Redeemed Coupons', 'Coupons');

INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT r.`id`, p.`id`
FROM `crm_roles` r
JOIN `crm_permissions` p ON p.`slug` = 'coupons.revoke'
WHERE r.`slug` IN ('super_admin', 'admin');

INSERT IGNORE INTO `crm_role_permissions` (`role_id`, `permission_id`)
SELECT DISTINCT rp_mgr.`role_id`, p_rev.`id`
FROM `crm_role_permissions` rp_mgr
JOIN `crm_permissions` p_mgr ON p_mgr.`id` = rp_mgr.`permission_id` AND p_mgr.`slug` = 'coupons.manage'
JOIN `crm_permissions` p_rev ON p_rev.`slug` = 'coupons.revoke';

-- 2. Reset any non-applied / revoked / reversed coupon assignments cleanly
UPDATE `crm_coupon_assignments`
SET `discount_amount` = 0.00,
    `fee_adjustment_applied` = 0,
    `accepted_final_fee` = 0,
    `final_payable_snapshot` = COALESCE(`original_total_fee`, `final_payable_snapshot`, 0.00)
WHERE `status` IN ('Assigned', 'Viewed', 'Removed', 'Rejected', 'Expired', 'Revoked', 'Reversed');

-- 3. Repair corrupted final_payable_snapshot = 1.00 or NULL on active/redeemed coupon assignments
UPDATE `crm_coupon_assignments`
SET `final_payable_snapshot` = ROUND(GREATEST(0.00, COALESCE(`original_total_fee`, 0.00) - LEAST(COALESCE(`original_total_fee`, 0.00), COALESCE(`discount_amount`, 0.00))), 2)
WHERE `status` IN ('Applied', 'Accepted', 'Pending Enrolment', 'Redeemed')
  AND `original_total_fee` IS NOT NULL
  AND `original_total_fee` > 1.00
  AND (
    `final_payable_snapshot` IS NULL
    OR `final_payable_snapshot` = 1.00
  );

-- 4. Reset any non-applied / revoked / reversed coupon invitations cleanly
UPDATE `crm_coupon_invitations`
SET `discount_applied` = 0,
    `discount_amount_snapshot` = 0.00,
    `final_payable_snapshot` = COALESCE(`original_fee_snapshot`, 0.00)
WHERE `status` IN ('Assigned', 'Link Generated', 'Link Sent', 'Viewed', 'Pending Application', 'Removed', 'Rejected', 'Expired', 'Revoked', 'Reversed');

-- 5. Repair corrupted final_payable_snapshot = 1.00 or NULL on active/redeemed coupon invitations
UPDATE `crm_coupon_invitations`
SET `final_payable_snapshot` = ROUND(GREATEST(0.00, COALESCE(`original_fee_snapshot`, 0.00) - LEAST(COALESCE(`original_fee_snapshot`, 0.00), COALESCE(`discount_amount_snapshot`, 0.00))), 2)
WHERE `status` IN ('Applied', 'Accepted', 'Pending Enrolment', 'Reserved', 'Redeemed')
  AND `original_fee_snapshot` IS NOT NULL
  AND `original_fee_snapshot` > 1.00
  AND (
    `final_payable_snapshot` IS NULL
    OR `final_payable_snapshot` = 1.00
  );

-- 6. Synchronize crm_coupon_invitations linked to confirmed assignments (Redeemed, Revoked, Reversed)
UPDATE `crm_coupon_invitations` ci
INNER JOIN `crm_coupon_assignments` ca ON ca.`id` = ci.`assignment_id`
SET ci.`status` = ca.`status`,
    ci.`discount_applied` = CASE WHEN ca.`status` = 'Redeemed' THEN 1 ELSE 0 END,
    ci.`original_fee_snapshot` = COALESCE(NULLIF(ca.`original_total_fee`, 0.00), ci.`original_fee_snapshot`),
    ci.`discount_amount_snapshot` = CASE WHEN ca.`status` = 'Redeemed' THEN COALESCE(ca.`discount_amount`, 0.00) ELSE 0.00 END,
    ci.`final_payable_snapshot` = CASE
      WHEN ca.`status` = 'Redeemed' THEN COALESCE(NULLIF(NULLIF(ca.`final_payable_snapshot`, 1.00), 0.00), ROUND(GREATEST(0.00, COALESCE(ca.`original_total_fee`, 0.00) - COALESCE(ca.`discount_amount`, 0.00)), 2))
      ELSE COALESCE(ca.`original_total_fee`, ci.`original_fee_snapshot`, 0.00)
    END,
    ci.`redeemed_at` = COALESCE(ci.`redeemed_at`, ca.`redeemed_at`),
    ci.`revoked_at` = COALESCE(ci.`revoked_at`, ca.`revoked_at`),
    ci.`revoke_reason` = COALESCE(NULLIF(ci.`revoke_reason`, ''), ca.`revoke_reason`),
    ci.`reversed_at` = COALESCE(ci.`reversed_at`, ca.`reversed_at`),
    ci.`reversal_reason` = COALESCE(NULLIF(ci.`reversal_reason`, ''), ca.`reversal_reason`)
WHERE ca.`status` IN ('Redeemed', 'Revoked', 'Reversed');
