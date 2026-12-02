import { pool, setCorsHeaders, sendJson, verifyAdminRequest } from "../_shared.js";
import type { ApiRequest, ApiResponse } from "../_types.js";

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setCorsHeaders(res, req);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  const adminAuth = await verifyAdminRequest(req);
  if (!adminAuth.authorized) {
    return sendJson(res, adminAuth.statusCode || 403, {
      success: false,
      error: adminAuth.error || "Access Denied: Restricted to application administrator.",
    });
  }

  if (!pool) {
    return sendJson(res, 503, { connected: false, error: "Database pool not initialized" });
  }

  const start = Date.now();
  try {
    await pool.query("SELECT version();");
    const latencyMs = Date.now() - start;

    const tablesRes = await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `);

    const safeTableNamePattern = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
    const tableCounts: Record<string, number> = {};
    for (const row of tablesRes.rows) {
      const tableName = String(row.table_name || "");
      if (!safeTableNamePattern.test(tableName)) {
        continue;
      }
      try {
        const countRes = await pool.query(`SELECT COUNT(*) FROM public."${tableName}";`);
        tableCounts[tableName] = parseInt(countRes.rows[0].count, 10);
      } catch {
        tableCounts[tableName] = -1;
      }
    }

    delete tableCounts.health_checks_config;

    return sendJson(res, 200, {
      connected: true,
      latencyMs,
      engine: "PostgreSQL",
      tables: tableCounts,
      checkedAt: new Date().toISOString(),
    });
  } catch {
    return sendJson(res, 500, {
      connected: false,
      error: "Database connectivity check failed",
    });
  }
}
