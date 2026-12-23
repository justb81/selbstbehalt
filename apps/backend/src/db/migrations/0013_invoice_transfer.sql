-- Migration 0013: where an invoice asks the money to go.
--
-- Kept per invoice, because the account of a practice or a billing service can change and
-- a paid invoice has to keep the one it was paid to. NULL = unknown (`iban`), the practice
-- itself (`payee_name`) or the invoice number (`payment_reference`).
ALTER TABLE `invoices` ADD COLUMN `iban` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `payee_name` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `payment_reference` text;
