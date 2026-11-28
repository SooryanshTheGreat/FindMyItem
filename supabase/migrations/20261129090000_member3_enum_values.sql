-- =============================================================================
-- Member 3 canonical alignment — part 1 of 2: enum values
-- =============================================================================
-- PostgreSQL will not let a new enum value be used in the same transaction
-- that adds it. Supabase migrations run one transaction per file, so the
-- values live here and the objects that use them live in
-- 20261129090500_member3_canonical_alignment.sql.
--
-- Justification for each value (all required by Member 3's actual workflows):
--   item_status.in_stock    — receiveIntoCustody() and REJECT_AND_RELEASE both
--                             park a found item on the shelf. The canonical
--                             enum only had reported/in_custody/claimed/
--                             returned/disposed, and "in_custody" was being
--                             overloaded for both "desk has it" and "on shelf".
--   item_status.transferred — updateInventoryStatus() hands an unclaimed item
--                             to another department/office. Without this value
--                             that terminal state cannot be represented.
--   claim_status.admin_review — OTP lockout escalation and manual review.
--   claim_status.completed    — a completed handover closes the claim.
--   claim_status.expired      — expire_stale_handovers() closes an OTP that
--                             was never used. Reverting the claim to 'pending'
--                             (as an older draft suggested) would let the same
--                             claimant keep a queue slot forever.
-- =============================================================================

alter type public.item_status add value if not exists 'in_stock';
alter type public.item_status add value if not exists 'transferred';

alter type public.claim_status add value if not exists 'admin_review';
alter type public.claim_status add value if not exists 'completed';
alter type public.claim_status add value if not exists 'expired';
