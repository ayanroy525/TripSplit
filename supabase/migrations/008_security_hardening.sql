-- ============================================================================
-- Migration 008: Security Hardening (RLS on all tables, revoke anon/public
-- EXECUTE on invite RPCs, and add verification/token_version columns to users)
-- ============================================================================
-- Do NOT edit existing migrations (001-007); all schema and privilege updates
-- are applied idempotently here.

-- 1. Fix 6 & Fix 7: Add explicit verification flags and token_version to public.users
ALTER TABLE IF EXISTS public.users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

-- 2. Fix 10: Revoke direct EXECUTE on invite-code RPC functions from anon and public
--    so invite lookup and join can only run through the authenticated, rate-limited API
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('get_trip_by_invite_code', 'join_trip_by_invite_code')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, public;', fn.sig);
  END LOOP;
END
$$;

-- 3. Fix 10: Enable Row Level Security on every application table (idempotent)
ALTER TABLE IF EXISTS public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.trip_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.health_checks_config ENABLE ROW LEVEL SECURITY;

-- Also enforce RLS on any remaining tables in public schema
DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl.tablename);
  END LOOP;
END
$$;
