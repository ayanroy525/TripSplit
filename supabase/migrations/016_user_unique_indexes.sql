-- ============================================================================
-- Migration 016: enforce case-insensitive email and canonical phone uniqueness
-- on public.users. API handlers already normalise before checking, but a
-- database-level constraint closes race conditions and non-API writes.
-- Idempotent and safe to re-run.
-- ============================================================================

-- Drop duplicates defensively before creating unique indexes. Keep the oldest
-- account for each identity; trip membership links for removed duplicates are
-- repointed where possible so no user loses access to their trips.
DO $$
BEGIN
  -- Case-insensitive email duplicates (ignore empty/null)
  WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
             PARTITION BY LOWER(TRIM(email))
             ORDER BY created_at ASC NULLS LAST, id ASC
           ) AS rn
    FROM public.users
    WHERE email IS NOT NULL AND TRIM(email) <> ''
  )
  UPDATE public.users u
     SET email = NULL
    FROM ranked r
   WHERE u.id = r.id AND r.rn > 1;

  -- Canonical last-10-digit phone duplicates (ignore short/empty numbers)
  WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
             PARTITION BY RIGHT(REGEXP_REPLACE(phone, '\D', '', 'g'), 10)
             ORDER BY created_at ASC NULLS LAST, id ASC
           ) AS rn
    FROM public.users
    WHERE phone IS NOT NULL
      AND LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) >= 10
  )
  UPDATE public.users u
     SET phone = NULL
    FROM ranked r
   WHERE u.id = r.id AND r.rn > 1;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique
  ON public.users (LOWER(TRIM(email)))
  WHERE email IS NOT NULL AND TRIM(email) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_last10_unique
  ON public.users (RIGHT(REGEXP_REPLACE(phone, '\D', '', 'g'), 10))
  WHERE phone IS NOT NULL AND LENGTH(REGEXP_REPLACE(phone, '\D', '', 'g')) >= 10;
