-- Repair legacy owner member rows stored with a non-admin role.
-- A trip owner's member row (user_id = trips.owner_id) must carry role
-- 'owner' (or 'admin'); legacy rows with 'participant' caused the owner
-- to be treated as a plain participant in the UI (e.g. "Sikkim" trip),
-- hiding admin-only actions such as manual member add.
-- Idempotent: only rows whose role is neither 'owner' nor 'admin' change.

UPDATE public.trip_members tm
SET role = 'owner'
FROM public.trips t
WHERE tm.trip_id = t.id
  AND tm.user_id = t.owner_id
  AND COALESCE(LOWER(tm.role), '') NOT IN ('owner', 'admin');
