-- Migration 0012: practices as records of their own (issue #361).
--
-- `invoices.provider_name` was free text, so the same practice existed once per
-- spelling. Every invoice now points to a practice; the name on the invoice stays and
-- always equals the name of that practice.
--
-- `invoices.provider_id` is nullable because SQLite cannot add a NOT NULL column with a
-- foreign key to a filled table. The API sets it on every write.
CREATE TABLE `providers` (
    `id` text PRIMARY KEY NOT NULL,
    `name` text NOT NULL,
    `provider_type` text,
    `phone` text,
    `email` text,
    `notes` text,
    `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `provider_aliases` (
    `alias_key` text PRIMARY KEY NOT NULL,
    `provider_id` text NOT NULL REFERENCES `providers`(`id`) ON DELETE CASCADE,
    `alias` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `invoices` ADD COLUMN `provider_id` text REFERENCES `providers`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
-- One practice per name found on the invoices. Names that only look alike stay apart:
-- whether they mean the same practice is for the user to say. The kind comes from the
-- latest invoice that states one.
INSERT INTO `providers` (`id`, `name`, `provider_type`, `created_at`)
SELECT
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    `found`.`name`,
    (
        SELECT i.`provider_type` FROM `invoices` i
        WHERE trim(i.`provider_name`) = `found`.`name` AND i.`provider_type` IS NOT NULL
        ORDER BY i.`invoice_date` DESC, i.`rowid` DESC LIMIT 1
    ),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT trim(`provider_name`) AS `name` FROM `invoices`) AS `found`;
--> statement-breakpoint
UPDATE `invoices` SET
    `provider_name` = trim(`provider_name`),
    `provider_id` = (SELECT p.`id` FROM `providers` p WHERE p.`name` = trim(`invoices`.`provider_name`));
