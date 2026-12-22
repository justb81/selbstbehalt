-- Migration 0011: clarification track.
--
-- Asking the practice about flagged positions becomes a fourth lifecycle track next to
-- review / payment / submission. Like the others it lives in `invoice_status_events`
-- and is derived, so no table changes: only the view gains the two columns. Existing
-- invoices have no clarification event and fall back to the ground state.
DROP VIEW `invoice_current_status`;
--> statement-breakpoint
CREATE VIEW `invoice_current_status` AS
SELECT
    i.`id` AS `invoice_id`,
    COALESCE((
        SELECT e.`status` FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'review'
        ORDER BY e.`rowid` DESC LIMIT 1
    ), 'neu') AS `review`,
    COALESCE((
        SELECT e.`status` FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'clarification'
        ORDER BY e.`rowid` DESC LIMIT 1
    ), 'keine_rückfrage') AS `clarification`,
    COALESCE((
        SELECT e.`status` FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'payment'
        ORDER BY e.`rowid` DESC LIMIT 1
    ), 'offen') AS `payment`,
    COALESCE((
        SELECT e.`status` FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'submission'
        ORDER BY e.`rowid` DESC LIMIT 1
    ), 'nicht_eingereicht') AS `submission`,
    (
        SELECT CASE WHEN e.`status` = 'in_klärung' THEN substr(e.`changed_at`, 1, 10) END
        FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'clarification'
        ORDER BY e.`rowid` DESC LIMIT 1
    ) AS `asked_on`,
    (
        SELECT CASE WHEN e.`status` = 'bezahlt' THEN substr(e.`changed_at`, 1, 10) END
        FROM `invoice_status_events` e
        WHERE e.`invoice_id` = i.`id` AND e.`track` = 'payment'
        ORDER BY e.`rowid` DESC LIMIT 1
    ) AS `paid_on`
FROM `invoices` i;
