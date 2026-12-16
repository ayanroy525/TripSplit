-- ============================================================================
-- Migration 013: Restore legacy member rows dropped by global PK collisions
-- ============================================================================
-- Before 012, owner and invite-join inserts used the account userId as
-- trip_members.id. If that account already had a member row in another trip,
-- the insert silently no-oped and the user disappeared from this trip.
-- 012 updated the trigger and restored missing owner rows. This migration
-- restores owners keyed by user_id (even when a different member row already
-- occupies id = owner_id) and restores linked account members that are still
-- listed in trips.member_user_ids.

-- 1. Ensure every trip owner has a member row keyed by user_id.
INSERT INTO public.trip_members (
  id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
)
SELECT
  'm_' || gen_random_uuid()::text,
  t.id,
  t.owner_id,
  COALESCE(NULLIF(TRIM(t.owner_name), ''), NULLIF(TRIM(u.name), ''), 'Traveler'),
  'owner',
  COALESCE(NULLIF(TRIM(u.avatar_color), ''), '#0F6B65'),
  u.phone,
  u.email,
  NOW(),
  'active'
FROM public.trips t
LEFT JOIN public.users u ON u.id = t.owner_id
WHERE t.owner_id IS NOT NULL
  AND TRIM(t.owner_id) <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM public.trip_members tm
    WHERE tm.trip_id = t.id
      AND tm.user_id = t.owner_id
  );

-- 2. Restore account members still listed in trips.member_user_ids whose
--    trip_members row was lost to an id collision.
INSERT INTO public.trip_members (
  id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
)
SELECT
  'm_' || gen_random_uuid()::text,
  t.id,
  u.id,
  COALESCE(NULLIF(TRIM(u.name), ''), 'Traveler'),
  CASE WHEN t.owner_id = u.id THEN 'owner' ELSE 'participant' END,
  COALESCE(NULLIF(TRIM(u.avatar_color), ''), '#0F6B65'),
  u.phone,
  u.email,
  NOW(),
  'active'
FROM public.trips t
CROSS JOIN LATERAL jsonb_array_elements_text(
  COALESCE(t.member_user_ids, '[]'::jsonb)
) AS member_uid
JOIN public.users u ON u.id = member_uid
WHERE NOT EXISTS (
  SELECT 1
  FROM public.trip_members tm
  WHERE tm.trip_id = t.id
    AND tm.user_id = u.id
);
