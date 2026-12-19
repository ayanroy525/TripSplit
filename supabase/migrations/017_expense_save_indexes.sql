-- ============================================================================
-- Migration 017: indexes for the hot trip read/write paths
--
-- Saving an expense checks auth, trip membership, and ownership, then writes
-- the expense and its activity row. These composite indexes keep those queries
-- off sequential scans as the table grows. Idempotent and safe to re-run.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_trip_members_trip_user
  ON public.trip_members (trip_id, user_id);

CREATE INDEX IF NOT EXISTS idx_trip_members_trip_id
  ON public.trip_members (trip_id, id);

CREATE INDEX IF NOT EXISTS idx_expenses_trip_created
  ON public.expenses (trip_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_trip_created
  ON public.payments (trip_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activities_trip_ts
  ON public.activities (trip_id, ts DESC);
