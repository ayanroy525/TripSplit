-- 015: indexes for user-trips queries and verified contact matching.
-- - expenses: child fetch filters by trip_id AND deleted, so (trip_id, deleted)
--   lets Postgres use the trip_id prefix and filter deleted in-index.
-- - users: last-10-digit phone index for verified phone smart-matching.

CREATE INDEX IF NOT EXISTS idx_expenses_trip_deleted ON public.expenses (trip_id, deleted);

CREATE INDEX IF NOT EXISTS idx_users_phone_last10
  ON public.users (RIGHT(regexp_replace(phone, '\D', '', 'g'), 10))
  WHERE phone IS NOT NULL;
