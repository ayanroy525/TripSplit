import { pool } from "../_shared.js";

export interface HealResult {
  success: boolean;
  actionsPerformed: string[];
  errors: string[];
  restoredStatus?: string;
}

/**
 * Re-grant missing PostgreSQL RPC and table permissions
 *
 * DISABLED: schema/function/permission mutation from Telegram is unsafe in production.
 * It can silently undo security hardening (SECURITY DEFINER drift, broad grants).
 */
export async function healDatabasePermissions(): Promise<{ success: boolean; actions: string[]; error?: string }> {
  return {
    success: false,
    actions: [],
    error: "Schema self-heal is disabled for safety. Apply reviewed migrations via the normal deployment path.",
  };
}

/**
 * Flush connection pool and establish healthy fresh session
 */
export async function healConnectionPool(): Promise<{ success: boolean; actions: string[]; error?: string }> {
  if (!pool) {
    return { success: false, actions: [], error: "No connection pool to heal" };
  }

  const actions: string[] = [];
  try {
    const testRes = await pool.query("SELECT NOW() as healed_at, version() as ver;");
    actions.push(`Pool verified alive: connected to PostgreSQL (${testRes.rows[0]?.healed_at})`);
    return { success: true, actions };
  } catch (err: any) {
    return { success: false, actions, error: err?.message || String(err) };
  }
}

/**
 * Re-sync missing tables or schema definitions
 *
 * DISABLED: runtime schema mutation is unsafe in production.
 */
export async function healMissingTables(): Promise<{ success: boolean; actions: string[]; error?: string }> {
  return {
    success: false,
    actions: [],
    error: "Schema self-heal is disabled for safety. Apply reviewed migrations via the normal deployment path.",
  };
}

/**
 * Master self-healing dispatcher executed when user clicks Approve in Telegram
 *
 * Schema-mutating heals are intentionally disabled. Only a read-only pool check runs.
 */
export async function executeComprehensiveHeal(): Promise<HealResult> {
  const actionsPerformed: string[] = [];
  const errors: string[] = [];

  // Schema/function/permission/table mutation is disabled for safety.
  errors.push("Schema self-heal is disabled for safety. Apply reviewed migrations via the normal deployment path.");

  // Read-only connectivity check only.
  const poolResult = await healConnectionPool();
  actionsPerformed.push(...poolResult.actions);
  if (!poolResult.success && poolResult.error) {
    errors.push(`Pool error: ${poolResult.error}`);
  }

  return {
    success: false,
    actionsPerformed,
    errors,
  };
}
