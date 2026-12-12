import { z } from "zod";
import {
  getDbPool,
  validateProductionSecrets,
  hashPasswordNode,
  setSessionCookie,
  generateSessionToken,
  setCorsHeaders,
  parseBody,
  sendJson,
  checkRateLimit,
  sendRateLimitExceeded,
  getClientIp,
  logSecurityEvent,
  validateWithSchema,
  validatePasswordStrength,
  withSentry,
} from "../_shared.js";

// The recovery link authenticates through Supabase Auth, so the client holds a
// Supabase access token instead of a server session. This endpoint lets us mirror
// the new password into public.users after a recovery-flow password change.
const syncPasswordSchema = z
  .object({
    newPassword: z
      .string({ message: "New password is required." })
      .min(8, "Password must be at least 8 characters long.")
      .max(128, "Password cannot exceed 128 characters."),
  })
  .strict();

function getSupabaseConfig(): { url: string; anonKey: string } {
  const url = (
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ""
  ).replace(/\/$/, "");
  const anonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();
  return { url, anonKey };
}

async function handler(req: any, res: any) {
  setCorsHeaders(res, req);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }

  try {
    validateProductionSecrets();
  } catch {
    return sendJson(res, 500, {
      success: false,
      error: "Server configuration error: required secrets are missing or too short.",
    });
  }

  const clientIp = getClientIp(req);
  const syncRate = await checkRateLimit(`sync_pw_ip_${clientIp}`, 10, 5 * 60 * 1000);
  if (!syncRate.allowed) {
    return sendRateLimitExceeded(res, syncRate.retryAfterSec, "Too many password sync attempts.");
  }

  const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || "");
  const supabaseToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!supabaseToken) {
    return sendJson(res, 401, { success: false, error: "Supabase access token required." });
  }

  const { url: supabaseUrl, anonKey } = getSupabaseConfig();
  if (!supabaseUrl || !anonKey) {
    return sendJson(res, 503, { success: false, error: "Password sync is not configured." });
  }

  // Verify the Supabase access token and derive identity from it only.
  let supaUser: any = null;
  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${supabaseToken}`,
      },
    });
    if (!userRes.ok) {
      return sendJson(res, 401, { success: false, error: "Invalid or expired Supabase session." });
    }
    supaUser = await userRes.json();
  } catch {
    return sendJson(res, 503, { success: false, error: "Unable to verify Supabase session." });
  }

  if (!supaUser?.id) {
    return sendJson(res, 401, { success: false, error: "Invalid Supabase session." });
  }

  const rawBody = parseBody(req);
  const validation = validateWithSchema(syncPasswordSchema, { newPassword: rawBody?.newPassword });
  if (!validation.success || !validation.data) {
    return sendJson(res, 400, { success: false, error: validation.error || "A valid new password is required." });
  }

  const { newPassword } = validation.data;
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    return sendJson(res, 400, { success: false, error: strength.error || "Password does not meet security requirements." });
  }

  const dbPool = getDbPool();
  if (!dbPool) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  const email = String(supaUser.email || "").trim().toLowerCase();
  const newHashed = hashPasswordNode(newPassword);

  let userRow: any = null;
  try {
    const userRes = await dbPool.query(
      `SELECT id, email, name, COALESCE(token_version, 1) AS token_version
       FROM public.users
       WHERE id = $1 OR LOWER(TRIM(COALESCE(email, ''))) = $2
       ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
       LIMIT 1;`,
      [supaUser.id, email]
    );
    userRow = userRes.rows[0] || null;
  } catch {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  if (!userRow) {
    // Account exists only in Supabase Auth; login will fall back to Supabase,
    // so there is nothing to mirror here.
    return sendJson(res, 200, { success: true, synced: false });
  }

  try {
    await dbPool.query(
      "UPDATE public.users SET password_hash = $1, updated_at = NOW() WHERE id = $2;",
      [newHashed, userRow.id]
    );
  } catch {
    return sendJson(res, 500, { success: false, error: "Failed to sync password." });
  }

  // Keep the current browser logged in with a server session for the new credentials.
  const sessionToken = generateSessionToken(
    userRow.id,
    userRow.email || email,
    userRow.name || "Traveler",
    Number(userRow.token_version || 1)
  );
  setSessionCookie(res, sessionToken, req);

  logSecurityEvent("AUTH_PASSWORD_SYNCED", { userId: userRow.id, ip: clientIp });

  return sendJson(res, 200, { success: true, synced: true });
}

export default withSentry(handler);
