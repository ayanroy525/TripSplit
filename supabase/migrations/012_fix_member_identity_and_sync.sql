-- ============================================================================
-- Migration 012: Keep trip owner in trips.member_user_ids
-- ============================================================================
-- trip_members rows now use unique generated ids (never account userId as a
-- global PRIMARY KEY). The member_user_ids sync trigger must not drop the trip
-- owner when a legacy trip has no owner member row yet.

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

-- Repair legacy trips that lost their owner member row (or used the account
-- userId as trip_members.id and collided with another trip).
INSERT INTO public.trip_members (
  id, trip_id, user_id, name, role, avatar_color, joined_at, status
)
SELECT
  'm_' || gen_random_uuid()::text,
  t.id,
  t.owner_id,
  COALESCE(NULLIF(TRIM(t.owner_name), ''), 'Traveler'),
  'owner',
  '#0F6B65',
  NOW(),
  'active'
FROM public.trips t
WHERE t.owner_id IS NOT NULL
  AND TRIM(t.owner_id) <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM public.trip_members tm
    WHERE tm.trip_id = t.id
      AND (
        tm.user_id = t.owner_id
        OR (
          tm.id = t.owner_id
          AND (tm.user_id IS NULL OR TRIM(tm.user_id) = '')
        )
      )
  );

-- Ensure every trip owner id is present in member_user_ids.
UPDATE public.trips t
SET member_user_ids = CASE
      WHEN COALESCE(t.member_user_ids, '[]'::jsonb) @> to_jsonb(t.owner_id::text)
      THEN COALESCE(t.member_user_ids, '[]'::jsonb)
      ELSE COALESCE(t.member_user_ids, '[]'::jsonb) || to_jsonb(t.owner_id::text)
    END
WHERE t.owner_id IS NOT NULL
  AND TRIM(t.owner_id) <> ''
  AND NOT (COALESCE(t.member_user_ids, '[]'::jsonb) @> to_jsonb(t.owner_id::text));
