-- ============================================================================
-- Migration 009: Service-owned tables
-- Description: Create the tables the API previously created lazily at runtime
--              (`rate_limits`, `health_checks`, `health_checks_config`) so a
--              fresh database can be provisioned from migrations alone.
--              Runtime `CREATE TABLE IF NOT EXISTS` calls remain as a safety
--              net, but these definitions are the source of truth.
-- ============================================================================

-- 1. Rate limiting counters (used by api/_shared.ts)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL DEFAULT 1,
  reset_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON public.rate_limits (reset_at);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limits FROM anon, authenticated;
GRANT ALL ON TABLE public.rate_limits TO service_role;

-- 2. Diagnostic sweep history (used by api/_health/*)
CREATE TABLE IF NOT EXISTS public.health_checks (
  id VARCHAR(50) PRIMARY KEY,
  status VARCHAR(20) NOT NULL,
  latency_ms INTEGER NOT NULL,
  table_counts JSONB NOT NULL,
  auth_ok BOOLEAN NOT NULL DEFAULT false,
  rpc_ok BOOLEAN NOT NULL DEFAULT false,
  check_type VARCHAR(50) NOT NULL DEFAULT 'scheduled_2am',
  error_details TEXT,
  executed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_health_checks_executed_at
  ON public.health_checks (executed_at DESC);

ALTER TABLE public.health_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.health_checks FROM anon, authenticated;
GRANT ALL ON TABLE public.health_checks TO service_role;

-- 3. Admin-controlled diagnostic settings (Telegram delivery)
CREATE TABLE IF NOT EXISTS public.health_checks_config (
  id VARCHAR(50) PRIMARY KEY DEFAULT 'default',
  telegram_bot_token TEXT,
  telegram_chat_id TEXT,
  daily_telegram_enabled BOOLEAN DEFAULT true,
  webhook_url TEXT,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE public.health_checks_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.health_checks_config FROM anon, authenticated;
GRANT ALL ON TABLE public.health_checks_config TO service_role;
