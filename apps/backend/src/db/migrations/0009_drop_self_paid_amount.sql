-- Migration 0009: drop invoices.self_paid_amount.
--
-- The column stored Σ charged_amount − Σ refund_amount, treating the anerkannte
-- amount as if it had been paid out. Below the Selbstbehalt the insurer transfers
-- nothing, so the figure was too low. The correct one depends on every other
-- reimbursed invoice of the same person and Leistungsjahr and is therefore derived
-- on read (lib/invoice-amounts.ts) instead of being stored.
--
-- No data is lost: the value is fully derived from positions and the Selbstbehalt.
ALTER TABLE `invoices` DROP COLUMN `self_paid_amount`;
