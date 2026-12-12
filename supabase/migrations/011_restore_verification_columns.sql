-- ============================================================================
-- Migration 011: Restore user verification columns and backfill them
-- ============================================================================
-- Some deployments have `token_version` but are missing `email_verified` /
-- `phone_verified` even though migration 008 adds all three. Without the two
-- verification columns the login query falls back to a reduced projection, and
-- that fallback must never lose token_version or every freshly rotated session
-- would be rejected as revoked on the next request.
--
-- Idempotent: safe to re-run. The backfill only runs when Supabase Auth tables
-- are present (a plain Postgres test database has no `auth` schema).

ALTER TABLE IF EXISTS public.users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    -- Accounts that confirmed their email through Supabase Auth are verified.
    UPDATE public.users u
    SET email_verified = true
    FROM auth.users a
    WHERE LOWER(a.email) = LOWER(u.email)
      AND a.email_confirmed_at IS NOT NULL
      AND u.email_verified IS DISTINCT FROM true;

    -- Keep phone verification in sync when Supabase confirmed a phone number.
    UPDATE public.users u
    SET phone_verified = true
    FROM auth.users a
    WHERE a.phone IS NOT NULL
      AND a.phone_confirmed_at IS NOT NULL
      AND LENGTH(regexp_replace(COALESCE(u.phone, ''), '\D', '', 'g')) >= 10
      AND RIGHT(regexp_replace(a.phone, '\D', '', 'g'), 10) =
          RIGHT(regexp_replace(u.phone, '\D', '', 'g'), 10)
      AND u.phone_verified IS DISTINCT FROM true;
  END IF;
END $$;
