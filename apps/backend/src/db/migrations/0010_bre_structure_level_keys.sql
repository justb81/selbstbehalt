-- Migration 0010: rename the pre-#104 keys inside insured_persons.bre_structure.
--
--   leistungsfrei_months (months) -> claim_free_years (value / 12, rounded)
--   bre_months                    -> bre_years        (rename only)
--
-- 0003 renamed the matching column; the JSON keys were left behind, and the shared
-- Zod schema rejects them. A level that already carries the new key is not touched,
-- so re-running changes nothing. NULL, invalid JSON and structures without a
-- `levels` array are skipped.
UPDATE `insured_persons`
SET `bre_structure` = json_set(
  `bre_structure`,
  '$.levels',
  -- json(): a subquery result would otherwise be stored as a quoted string.
  json((
    SELECT json_group_array(
      CASE
        WHEN `renamed`.`type` <> 'object' THEN `renamed`.`level`
        WHEN json_type(`renamed`.`level`, '$.bre_months') IS NOT NULL
          AND json_type(`renamed`.`level`, '$.bre_years') IS NULL
          THEN json_remove(
            json_set(`renamed`.`level`, '$.bre_years', json_extract(`renamed`.`level`, '$.bre_months')),
            '$.bre_months'
          )
        ELSE json(`renamed`.`level`)
      END
      ORDER BY `renamed`.`position`
    )
    FROM (
      SELECT
        `key` AS `position`,
        `type`,
        CASE
          WHEN `type` <> 'object' THEN `value`
          WHEN json_type(`value`, '$.leistungsfrei_months') IS NOT NULL
            AND json_type(`value`, '$.claim_free_years') IS NULL
            THEN json_remove(
              json_set(
                `value`,
                '$.claim_free_years',
                CAST(round(coalesce(json_extract(`value`, '$.leistungsfrei_months'), 0) / 12.0) AS INTEGER)
              ),
              '$.leistungsfrei_months'
            )
          ELSE `value`
        END AS `level`
      FROM json_each(`insured_persons`.`bre_structure`, '$.levels')
    ) AS `renamed`
  ))
)
WHERE CASE
    WHEN json_valid(`bre_structure`) THEN json_type(`bre_structure`, '$.levels') = 'array'
  END
  AND EXISTS (
    SELECT 1
    FROM json_each(`insured_persons`.`bre_structure`, '$.levels')
    WHERE CASE
      WHEN `type` = 'object' THEN
        (json_type(`value`, '$.leistungsfrei_months') IS NOT NULL
          AND json_type(`value`, '$.claim_free_years') IS NULL)
        OR (json_type(`value`, '$.bre_months') IS NOT NULL
          AND json_type(`value`, '$.bre_years') IS NULL)
    END
  );
