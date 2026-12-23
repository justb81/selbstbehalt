-- Migration 0014: billing services as records of their own.
--
-- An invoice with a `payee_name` is paid to someone else than the practice. That someone
-- can now be reached: phone and customer portal hang on the record, the name on the
-- invoice stays and always equals the name of the linked billing service.
CREATE TABLE `billing_services` (
    `id` text PRIMARY KEY NOT NULL,
    `name` text NOT NULL,
    `phone` text,
    `portal_url` text,
    `notes` text,
    `created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `billing_service_id` text REFERENCES `billing_services`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
INSERT INTO `billing_services` (`id`, `name`, `created_at`)
SELECT
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    `found`.`name`,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT `payee_name` AS `name` FROM `invoices` WHERE `payee_name` IS NOT NULL) AS `found`;
--> statement-breakpoint
UPDATE `invoices` SET
    `billing_service_id` = (SELECT b.`id` FROM `billing_services` b WHERE b.`name` = `invoices`.`payee_name`)
WHERE `payee_name` IS NOT NULL;
