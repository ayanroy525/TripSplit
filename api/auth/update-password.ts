import { z } from "zod";
import {
  getDbPool,
  isLocalStoreAllowed,
  validateProductionSecrets,
  hashPasswordNode,
  verifyPasswordMatchNode,
  validatePasswordStrength,
  generateSessionToken,
  verifyAuthRequest,
  setSessionCookie,
  setCorsHeaders,
  parseBody,
  sendJson,
  getLocalStore,
  saveLocalStore,
  checkRateLimit,
  sendRateLimitExceeded,
  getClientIp,
  logSecurityEvent,
  validateWithSchema,
  withSentry,
} from "../_shared.js";

// Fix 8: Dedicated schema for /api/auth/update-password requiring currentPassword; identity comes only from req.userId
const strictUpdatePasswordSchema = z
  .object({
    currentPassword: z
      .string({ message: "Current password is required." })
      .min(1, "Current password is required.")
      .max(128, "Current password exceeds maximum length."),
    newPassword: z
      .string({ message: "New password is required." })
      .min(8, "Password must be at least 8 characters long.")
      .max(128, "Password cannot exceed 128 characters."),
  })
  .strict();

async function handler(req: any, res: any) {
  setCorsHeaders(res, req);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }

  // Fix 8: Fail closed in production if required secrets are missing or too short
  try {
    validateProductionSecrets();
  } catch {
    return sendJson(res, 500, {
      success: false,
      error: "Server configuration error: required secrets are missing or too short.",
    });
  }

  const clientIp = getClientIp(req);
  const pwRate = await checkRateLimit(`pw_ip_${clientIp}`, 5, 5 * 60 * 1000);
  if (!pwRate.allowed) {
    logSecurityEvent("RATE_LIMIT_EXCEEDED", {
      scope: "update-password",
      ip: clientIp,
    });
    return sendRateLimitExceeded(
      res,
      pwRate.retryAfterSec,
      "Too many password update attempts. Please try again later."
    );
  }

  // Fix 8: Always verify authenticated session; never take identity from request body
  const authResult = await verifyAuthRequest(req);
  if (!authResult.authorized || !authResult.userId) {
    return sendJson(res, authResult.statusCode || 401, {
      success: false,
      error: authResult.error || "Unauthorized: Valid session required to update password.",
    });
  }

  const userId = authResult.userId;
  const rawBody = parseBody(req);
  // Strip harmless legacy action key if sent by older clients before strict validation
  const sanitizedInput = {
    currentPassword: rawBody?.currentPassword,
    newPassword: rawBody?.newPassword,
  };
  const validation = validateWithSchema(strictUpdatePasswordSchema, sanitizedInput);
  if (!validation.success || !validation.data) {
    return sendJson(res, 400, {
      success: false,
      error: validation.error || "Current password and a valid new password are required.",
    });
  }

  const { currentPassword, newPassword } = validation.data;
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    return sendJson(res, 400, {
      success: false,
      error: strength.error || "Password does not meet security requirements.",
    });
  }

  const dbPool = getDbPool();
  const newHashed = hashPasswordNode(newPassword);

  if (dbPool) {
    let userRow: any = null;
    try {
      const userRes = await dbPool.query(
        "SELECT id, email, name, password_hash FROM public.users WHERE id = $1 LIMIT 1;",
        [userId]
      );
      userRow = userRes.rows[0] || null;
    } catch {
      // Fix 3: Never fall back to local store on DB failure; fail closed with 503
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }

    if (!userRow) {
      return sendJson(res, 401, {
        success: false,
        error: "Account not found.",
      });
    }

    // Fix 8: Require valid current password before changing password
    const currentCheck = verifyPasswordMatchNode(currentPassword, userRow.password_hash);
    if (!currentCheck.valid) {
      logSecurityEvent("AUTH_PASSWORD_UPDATE_FAILED", {
        userId,
        ip: clientIp,
        reason: "invalid_current_password",
      });
      return sendJson(res, 401, {
        success: false,
        error: "Current password is incorrect.",
      });
    }

    let updatedUser: any = null;
    let newTokenVersion = 1;
    try {
      const updateRes = await dbPool.query(
        `UPDATE public.users
         SET password_hash = $1,
             token_version = COALESCE(token_version, 1) + 1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING id, email, name, token_version;`,
        [newHashed, userId]
      );
      updatedUser = updateRes.rows[0] || null;
      if (updatedUser) {
        newTokenVersion = Number(updatedUser.token_version || 1);
      }
    } catch (updErr: any) {
      if (updErr?.code === "42703" && process.env.NODE_ENV !== "production") {
        try {
          const fallbackRes = await dbPool.query(
            `UPDATE public.users
             SET password_hash = $1,
                 updated_at = NOW()
             WHERE id = $2
             RETURNING id, email, name;`,
            [newHashed, userId]
          );
          updatedUser = fallbackRes.rows[0] || null;
        } catch {
          return sendJson(res, 500, {
            success: false,
            error: "Failed to update password.",
          });
        }
      } else {
        return sendJson(res, 500, {
          success: false,
          error: "Failed to update password.",
        });
      }
    }

    if (!updatedUser) {
      return sendJson(res, 500, {
        success: false,
        error: "Failed to update password.",
      });
    }

    const freshToken = generateSessionToken(
      updatedUser.id,
      updatedUser.email || "",
      updatedUser.name || "Traveler",
      newTokenVersion
    );
    setSessionCookie(res, freshToken, req);

    logSecurityEvent("AUTH_PASSWORD_UPDATED", {
      userId: updatedUser.id,
      ip: clientIp,
    });

    return sendJson(res, 200, {
      success: true,
      message: "Password updated successfully.",
    });
  }

  // Fix 3: Local store only allowed in dev when ALLOW_LOCAL_STORE=true
  if (!isLocalStoreAllowed()) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  const store = getLocalStore();
  const localUser = store.users.find((u) => u.id === userId);
  if (!localUser) {
    return sendJson(res, 401, {
      success: false,
      error: "Account not found.",
    });
  }

  const currentCheck = verifyPasswordMatchNode(currentPassword, localUser.password_hash);
  if (!currentCheck.valid) {
    logSecurityEvent("AUTH_PASSWORD_UPDATE_FAILED", {
      userId,
      ip: clientIp,
      reason: "invalid_current_password",
    });
    return sendJson(res, 401, {
      success: false,
      error: "Current password is incorrect.",
    });
  }

  localUser.password_hash = newHashed;
  localUser.updated_at = new Date().toISOString();
  localUser.token_version = Number(localUser.token_version || 1) + 1;
  saveLocalStore(store);

  const freshToken = generateSessionToken(
    localUser.id,
    localUser.email || "",
    localUser.name || "Traveler",
    localUser.token_version
  );
  setSessionCookie(res, freshToken, req);

  logSecurityEvent("AUTH_PASSWORD_UPDATED", {
    userId: localUser.id,
    ip: clientIp,
  });

  return sendJson(res, 200, {
    success: true,
    message: "Password updated successfully.",
  });
}

export default withSentry(handler);
