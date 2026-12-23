-- Migration 0015: a person's cover is made up of components (Tarifbausteine).
--
-- Tariff, premium, Selbstbehalt and benefits move from `insured_persons` to
-- `tariff_components`; the premium becomes a history. Every insured person keeps exactly
-- the cover entered so far, as one component whose premium applies from the start of the
-- cover (or of the contract, where none was entered).
CREATE TABLE `tariff_components` (
    `id` text PRIMARY KEY NOT NULL,
    `insured_person_id` text NOT NULL REFERENCES `insured_persons`(`id`) ON DELETE CASCADE,
    `kind` text NOT NULL,
    `tariff_name` text,
    `self_retention` real DEFAULT 0 NOT NULL,
    `bre_relevant` integer DEFAULT true NOT NULL,
    `start_date` text,
    `included_benefits` text,
    `premiums` text NOT NULL,
    `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tariff_components_insured_person_idx` ON `tariff_components` (`insured_person_id`);
--> statement-breakpoint
INSERT INTO `tariff_components` (`id`, `insured_person_id`, `kind`, `tariff_name`, `self_retention`, `included_benefits`, `premiums`, `created_at`)
SELECT
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random() % 4) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
    ip.`id`,
    CASE
        WHEN c.`type` != 'zusatztarif' THEN 'kranken'
        WHEN ip.`included_benefits` LIKE '%"zahn%' OR ip.`included_benefits` LIKE '%"kieferorthopaedie"%' THEN 'zahn'
        ELSE 'sonstiges'
    END,
    ip.`tariff_name`,
    ip.`self_retention`,
    ip.`included_benefits`,
    json_array(json_object('valid_from', coalesce(ip.`start_date`, c.`start_date`), 'monthly_premium', ip.`monthly_premium`)),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `insured_persons` ip
JOIN `contracts` c ON c.`id` = ip.`contract_id`;
--> statement-breakpoint
ALTER TABLE `insured_persons` DROP COLUMN `tariff_name`;
--> statement-breakpoint
ALTER TABLE `insured_persons` DROP COLUMN `monthly_premium`;
--> statement-breakpoint
ALTER TABLE `insured_persons` DROP COLUMN `self_retention`;
--> statement-breakpoint
ALTER TABLE `insured_persons` DROP COLUMN `included_benefits`;
