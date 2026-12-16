-- ============================================================================
-- Migration 010: Application RPCs, triggers, and API-role grants
-- Description:
--   Makes a fresh Supabase database behave like the hosted TripSplit project.
--   These functions previously existed only in production, so a database
--   provisioned from migrations 001-009 could not log in by phone, update a
--   profile, or run the health-check RPC. Also restores least-privilege
--   grants so API roles cannot read public.users.password_hash or write
--   service-owned tables.
--
--   Idempotent: safe to run on the existing production database.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Login + profile RPCs
-- ----------------------------------------------------------------------------

-- Resolve an email from an email or phone identifier (login fallback).
-- Server-only: callers must use the service_role key.
CREATE OR REPLACE FUNCTION public.resolve_email_for_login(p_identifier text)
 RETURNS TABLE(email text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      DECLARE
        v_clean text := LOWER(TRIM(COALESCE(p_identifier, '')));
        v_digits text := regexp_replace(COALESCE(p_identifier, ''), '\D', '', 'g');
      BEGIN
        IF v_clean = '' THEN
          RETURN;
        END IF;
        RETURN QUERY
        SELECT u.email
        FROM public.users u
        WHERE u.email IS NOT NULL AND TRIM(u.email) <> ''
          AND (
            LOWER(TRIM(u.email)) = v_clean
            OR (LENGTH(v_digits) >= 10 AND RIGHT(regexp_replace(COALESCE(u.phone, ''), '\D', '', 'g'), 10) = RIGHT(v_digits, 10))
          )
        ORDER BY
          CASE WHEN LOWER(TRIM(u.email)) = v_clean THEN 0 ELSE 1 END,
          u.updated_at DESC NULLS LAST,
          u.created_at DESC
        LIMIT 1;
      END;
      $function$
;

REVOKE ALL ON FUNCTION public.resolve_email_for_login(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_email_for_login(text) TO service_role;

-- Server-side credential lookup. Never callable from the browser.
CREATE OR REPLACE FUNCTION public.lookup_user_for_auth(p_identifier text)
 RETURNS TABLE(id text, email text, name text, phone text, avatar_color text, avatar_url text, bio text, password_hash text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      DECLARE
        clean_digits text := regexp_replace(p_identifier, 'D', '', 'g');
        trimmed_lower text := lower(trim(p_identifier));
        v_caller_role text := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
      BEGIN
        IF current_user IN ('anon', 'authenticated') AND v_caller_role <> 'service_role' THEN
          RAISE EXCEPTION 'Permission Denied: Server-only authentication function.' USING ERRCODE = '42501';
        END IF;

        RETURN QUERY
        SELECT
          u.id, u.email, u.name, u.phone, u.avatar_color, u.avatar_url, u.bio, u.password_hash, u.created_at
        FROM public.users u
        WHERE lower(trim(coalesce(u.email, ''))) = trimmed_lower
           OR (length(clean_digits) >= 7 AND regexp_replace(coalesce(u.phone, ''), 'D', '', 'g') LIKE '%' || clean_digits || '%')
           OR lower(trim(coalesce(u.name, ''))) = trimmed_lower
        LIMIT 1;
      END;
      $function$
;

REVOKE ALL ON FUNCTION public.lookup_user_for_auth(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_user_for_auth(text) TO service_role;

-- Returns a caller's own trips, members, expenses, payments, and activities.
CREATE OR REPLACE FUNCTION public.get_user_trips_data(p_user_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      DECLARE
        v_user record;
        v_trips jsonb;
        v_caller_role text := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), auth.jwt() ->> 'role', current_user);
      BEGIN
        IF v_caller_role IN ('anon', 'authenticated') THEN
          IF auth.uid() IS NULL OR auth.uid()::text IS DISTINCT FROM p_user_id THEN
            RAISE EXCEPTION 'Permission Denied: You can only query your own trips.' USING ERRCODE = '42501';
          END IF;
        END IF;

        SELECT email, phone INTO v_user FROM public.users WHERE id = p_user_id;

        SELECT jsonb_agg(
          jsonb_build_object(
            'id', t.id,
            'title', t.title,
            'location', t.location,
            'destination', t.destination,
            'startDate', t.start_date,
            'endDate', t.end_date,
            'currency', t.currency,
            'status', t.status,
            'ownerId', t.owner_id,
            'ownerName', t.owner_name,
            'memberUserIds', t.member_user_ids,
            'inviteCode', t.invite_code,
            'inviteExpiresAt', t.invite_expires_at,
            'createdAt', t.created_at,
            'completedAt', t.completed_at,
            'completedBy', t.completed_by,
            'members', (
              SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                  'id', tm.id,
                  'userId', tm.user_id,
                  'tripId', tm.trip_id,
                  'name', tm.name,
                  'role', tm.role,
                  'avatarColor', tm.avatar_color,
                  'phone', tm.phone,
                  'email', tm.email,
                  'joinedAt', tm.joined_at,
                  'status', tm.status
                ) ORDER BY tm.joined_at ASC
              ), '[]'::jsonb)
              FROM public.trip_members tm
              WHERE tm.trip_id = t.id
            ),
            'expenses', (
              SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                  'id', e.id,
                  'expenseId', e.id,
                  'tripId', e.trip_id,
                  'title', e.title,
                  'amount', e.amount,
                  'category', e.category,
                  'date', e.date,
                  'paidBy', e.paid_by,
                  'payers', e.payers,
                  'createdBy', e.created_by,
                  'method', e.method,
                  'splitType', e.split_type,
                  'participants', e.participants,
                  'splits', e.splits,
                  'splitPercentages', e.split_percentages,
                  'splitShares', e.split_shares,
                  'items', e.items,
                  'auditLogs', e.audit_logs,
                  'notes', e.notes,
                  'receiptUrl', e.receipt_url,
                  'originalAmount', e.original_amount,
                  'currency', e.original_currency,
                  'exchangeRate', e.exchange_rate,
                  'createdAt', e.created_at,
                  'updatedAt', e.updated_at,
                  'deleted', e.deleted
                ) ORDER BY e.created_at DESC
              ), '[]'::jsonb)
              FROM public.expenses e
              WHERE e.trip_id = t.id AND COALESCE(e.deleted, false) = false
            ),
            'payments', (
              SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                  'id', p.id,
                  'settlementId', p.id,
                  'tripId', p.trip_id,
                  'from', p.from_member_id,
                  'to', p.to_member_id,
                  'fromUserId', p.from_user_id,
                  'toUserId', p.to_user_id,
                  'amount', p.amount,
                  'status', p.status,
                  'method', p.method,
                  'ts', p.ts,
                  'note', p.note,
                  'createdAt', p.created_at,
                  'paidAt', p.paid_at,
                  'confirmedBy', p.confirmed_by,
                  'confirmedAt', p.confirmed_at,
                  'cancelledBy', p.cancelled_by,
                  'cancelledAt', p.cancelled_at
                ) ORDER BY p.created_at DESC
              ), '[]'::jsonb)
              FROM public.payments p
              WHERE p.trip_id = t.id
            ),
            'activities', (
              SELECT COALESCE(jsonb_agg(
                jsonb_build_object(
                  'id', a.id,
                  'tripId', a.trip_id,
                  'ts', a.ts,
                  'user', a.user_name,
                  'action', a.action,
                  'detail', a.detail,
                  'actorId', a.actor_id,
                  'createdAt', a.created_at
                ) ORDER BY a.created_at DESC
              ), '[]'::jsonb)
              FROM public.activities a
              WHERE a.trip_id = t.id
            )
          )
        ) INTO v_trips
        FROM (
          SELECT DISTINCT t.*
          FROM public.trips t
          LEFT JOIN public.trip_members tm ON tm.trip_id = t.id
          WHERE t.owner_id = p_user_id
             OR t.member_user_ids @> to_jsonb(p_user_id)
             OR tm.user_id = p_user_id
             OR tm.id = p_user_id
             OR (v_user.email IS NOT NULL AND v_user.email <> '' AND LOWER(TRIM(tm.email)) = LOWER(TRIM(v_user.email)))
             OR (v_user.phone IS NOT NULL AND LENGTH(regexp_replace(v_user.phone, '\D', '', 'g')) >= 7
                 AND regexp_replace(COALESCE(tm.phone, ''), '\D', '', 'g') LIKE '%' || regexp_replace(v_user.phone, '\D', '', 'g') || '%')
          ORDER BY t.created_at DESC
        ) t;

        RETURN COALESCE(v_trips, '[]'::jsonb);
      END;
      $function$
;

REVOKE ALL ON FUNCTION public.get_user_trips_data(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_trips_data(text) TO authenticated, service_role;

-- Self-service profile update. Enforces auth.uid() internally.
CREATE OR REPLACE FUNCTION public.update_my_profile(p_name text, p_phone text, p_avatar_color text, p_avatar_url text, p_bio text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if length(coalesce(p_name, '')) > 100 or length(coalesce(p_phone, '')) > 32
     or length(coalesce(p_avatar_color, '')) > 32 or length(coalesce(p_bio, '')) > 500
     or length(coalesce(p_avatar_url, '')) > 700000 then
    raise exception 'Profile field too long' using errcode = '22001';
  end if;

  update public.users
     set name = coalesce(nullif(trim(p_name), ''), name),
         phone = nullif(trim(coalesce(p_phone, '')), ''),
         avatar_color = coalesce(p_avatar_color, avatar_color),
         avatar_url = p_avatar_url,
         bio = p_bio,
         updated_at = now()
   where id = auth.uid()::text;
end;
$function$
;

REVOKE ALL ON FUNCTION public.update_my_profile(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text, text, text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Denormalisation + password-sync triggers
-- ----------------------------------------------------------------------------

-- Keeps trips.member_user_ids in sync with trip_members.
CREATE OR REPLACE FUNCTION public.sync_trip_member_user_ids()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
      DECLARE
        v_trip_id TEXT;
      BEGIN
        v_trip_id := COALESCE(NEW.trip_id, OLD.trip_id);

        UPDATE public.trips
        SET
          member_user_ids = (
            SELECT COALESCE(jsonb_agg(DISTINCT uid), '[]'::jsonb)
            FROM (
              SELECT user_id AS uid
              FROM public.trip_members
              WHERE trip_id = v_trip_id AND user_id IS NOT NULL AND user_id <> ''
              UNION
              SELECT owner_id AS uid
              FROM public.trips
              WHERE id = v_trip_id AND owner_id IS NOT NULL AND owner_id <> ''
            ) AS member_and_owner_ids
          ),
          updated_at = NOW()
        WHERE id = v_trip_id;

        RETURN COALESCE(NEW, OLD);
      END;
      $function$
;

REVOKE ALL ON FUNCTION public.sync_trip_member_user_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_trip_member_user_ids() TO service_role;

DROP TRIGGER IF EXISTS trg_sync_trip_member_user_ids ON public.trip_members;
CREATE TRIGGER trg_sync_trip_member_user_ids
  AFTER INSERT OR UPDATE OR DELETE ON public.trip_members
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_trip_member_user_ids();

-- Keeps public.users.password_hash and auth.users.encrypted_password in sync.
CREATE OR REPLACE FUNCTION public.sync_password_hash_to_auth_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
    BEGIN
      IF NEW.password_hash IS DISTINCT FROM OLD.password_hash AND NEW.password_hash LIKE '$2%' THEN
        UPDATE auth.users
        SET encrypted_password = regexp_replace(NEW.password_hash, '^\$2b\$', '$2a$'),
            updated_at = NOW()
        WHERE LOWER(email) = LOWER(NEW.email);
      END IF;
      RETURN NEW;
    END;
    $function$
;

REVOKE ALL ON FUNCTION public.sync_password_hash_to_auth_users() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_password_hash_to_auth_users() TO service_role;

CREATE OR REPLACE FUNCTION public.sync_auth_users_password_to_public()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
    BEGIN
      IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password AND NEW.encrypted_password LIKE '$2%' THEN
        UPDATE public.users
        SET password_hash = NEW.encrypted_password,
            updated_at = NOW()
        WHERE LOWER(email) = LOWER(NEW.email)
          AND regexp_replace(COALESCE(password_hash, ''), '^\$2b\$', '$2a$') IS DISTINCT FROM regexp_replace(NEW.encrypted_password, '^\$2b\$', '$2a$');
      END IF;
      RETURN NEW;
    END;
    $function$
;

REVOKE ALL ON FUNCTION public.sync_auth_users_password_to_public() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_auth_users_password_to_public() TO service_role;

DROP TRIGGER IF EXISTS trg_sync_password_to_auth ON public.users;
CREATE TRIGGER trg_sync_password_to_auth
  AFTER UPDATE OF password_hash ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_password_hash_to_auth_users();

-- auth.users is owned by supabase_auth_admin; skip if the schema is absent.
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_sync_auth_password_to_public ON auth.users;
    CREATE TRIGGER trg_sync_auth_password_to_public
      AFTER UPDATE OF encrypted_password ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_auth_users_password_to_public();
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Least-privilege grants for PostgREST API roles
-- ----------------------------------------------------------------------------
-- Migration 006 granted ALL on every table to anon and authenticated, which
-- exposed password_hash and let API roles truncate/alter app tables. The
-- service role performs all writes and never needs RLS bypass for the API.

-- anon may only authenticate; it gets no application-table access.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- authenticated keeps DML for collaboration tables, but not DDL-ish rights.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;

-- public.users: column-level SELECT only, excluding password_hash and
-- token_version. Inserts/updates go through the API or update_my_profile().
REVOKE ALL ON TABLE public.users FROM anon, authenticated;
GRANT SELECT (id, email, name, phone, avatar_color, avatar_url, bio, created_at)
  ON public.users TO authenticated;

-- Service-owned tables stay inaccessible to API roles.
REVOKE ALL ON TABLE public.rate_limits, public.health_checks, public.health_checks_config
  FROM anon, authenticated;
GRANT ALL ON TABLE public.rate_limits, public.health_checks, public.health_checks_config
  TO service_role;

DROP POLICY IF EXISTS rate_limits_deny_api_roles ON public.rate_limits;
CREATE POLICY rate_limits_deny_api_roles ON public.rate_limits
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS health_checks_deny_api_roles ON public.health_checks;
CREATE POLICY health_checks_deny_api_roles ON public.health_checks
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS health_checks_config_deny_api_roles ON public.health_checks_config;
CREATE POLICY health_checks_config_deny_api_roles ON public.health_checks_config
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- ----------------------------------------------------------------------------
-- 4. Service role owns server-side access
-- ----------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
