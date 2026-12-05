import crypto from "crypto";
import {
  getDbPool,
  isLocalStoreAllowed,
  validateProductionSecrets,
  hashPasswordNode,
  validatePasswordStrength,
  generateSessionToken,
  verifyCsrfRequest,
  setSessionCookie,
  setCorsHeaders,
  parseBody,
  sendJson,
  findLocalUser,
  saveLocalUser,
  checkRateLimit,
  sendRateLimitExceeded,
  getClientIp,
  logSecurityEvent,
  signupBodySchema,
  validateWithSchema,
  withSentry,
  type LocalUserRecord,
} from "../_shared.js";

async function handler(req: any, res: any) {
  setCorsHeaders(res, req);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }

  const csrf = verifyCsrfRequest(req);
  if (!csrf.valid) {
    return sendJson(res, 403, { success: false, error: csrf.error || "CSRF validation failed" });
  }

  // Fix 8: Fail closed in production if required secrets are missing or too short
  try {
    validateProductionSecrets();
  } catch {
    console.error("CRITICAL SECURITY ERROR: Required production secrets are missing or too short.");
    return sendJson(res, 500, {
      success: false,
      error: "Server configuration error: required production secrets are missing.",
    });
  }

  const clientIp = getClientIp(req);
  const ipRate = await checkRateLimit(`signup_ip_${clientIp}`, 8, 10 * 60 * 1000);
  if (!ipRate.allowed) {
    logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "signup_ip", ip: clientIp });
    return sendRateLimitExceeded(
      res,
      ipRate.retryAfterSec,
      `Too many registration attempts. Please wait ${Math.ceil(ipRate.retryAfterSec / 60)} minutes before trying again.`
    );
  }

  const body = parseBody(req);
  const parsed = validateWithSchema(signupBodySchema, body);
  if (!parsed.success || !parsed.data) {
    return sendJson(res, 400, { success: false, error: parsed.error });
  }

  const { name, email, phone, password, avatarColor, bio } = parsed.data;
  const trimmedName = (name || "").trim();
  const trimmedEmail = (email || "").trim().toLowerCase();
  const rawPhone = (phone || "").trim();
  const cleanDigits = rawPhone.replace(/\D/g, "");
  const phoneTail = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : "";
  const inputPassword = password || "";

  if (!trimmedName) {
    return sendJson(res, 400, { success: false, error: "Please enter your full name." });
  }
  if (!trimmedEmail || !trimmedEmail.includes("@")) {
    return sendJson(res, 400, { success: false, error: "Please enter a valid email address." });
  }

  const strength = validatePasswordStrength(inputPassword);
  if (!strength.valid) {
    return sendJson(res, 400, {
      success: false,
      error: strength.error || "Password must be at least 8 characters long.",
    });
  }

  const dbPool = getDbPool();
  // Fix 9: Use crypto.randomUUID() instead of Date.now()/Math.random() for user IDs
  const userId = `u_${crypto.randomUUID()}`;
  const hashedPassword = hashPasswordNode(inputPassword);
  const createdAt = new Date().toISOString();

  if (dbPool) {
    try {
      const existingRes = await dbPool.query(
        `SELECT id, email, phone FROM public.users
         WHERE LOWER(TRIM(COALESCE(email, ''))) = $1
            OR ($2 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
                AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2)
         LIMIT 1;`,
        [trimmedEmail, phoneTail]
      );

      if (existingRes.rows.length > 0) {
        return sendJson(res, 409, {
          success: false,
          error: "An account with this email or phone already exists. Please log in with your password.",
        });
      }

      try {
        await dbPool.query(
          `INSERT INTO public.users (id, email, name, phone, avatar_color, bio, password_hash, token_version, email_verified, phone_verified, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1, false, false, NOW(), NOW());`,
          [
            userId,
            trimmedEmail,
            trimmedName,
            rawPhone || null,
            avatarColor || "#E39A2D",
            bio || "Travel Enthusiast",
            hashedPassword,
          ]
        );
      } catch (insErr: any) {
        if (insErr?.code === "42703") {
          await dbPool.query(
            `INSERT INTO public.users (id, email, name, phone, avatar_color, bio, password_hash, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW());`,
            [
              userId,
              trimmedEmail,
              trimmedName,
              rawPhone || null,
              avatarColor || "#E39A2D",
              bio || "Travel Enthusiast",
              hashedPassword,
            ]
          );
        } else {
          throw insErr;
        }
      }
    } catch {
      // Fix 3: Never silently fall back to local store when Postgres fails
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
  } else if (isLocalStoreAllowed()) {
    const existingLocal =
      findLocalUser(trimmedEmail) || (phoneTail ? findLocalUser(phoneTail) : null);
    if (existingLocal) {
      return sendJson(res, 409, {
        success: false,
        error: "An account with this email or phone already exists. Please log in with your password.",
      });
    }

    const localUserRecord: LocalUserRecord = {
      id: userId,
      email: trimmedEmail,
      name: trimmedName,
      phone: rawPhone || null,
      avatar_color: avatarColor || "#E39A2D",
      bio: bio || "Travel Enthusiast",
      password_hash: hashedPassword,
      token_version: 1,
      email_verified: false,
      phone_verified: false,
      created_at: createdAt,
      updated_at: createdAt,
    };
    saveLocalUser(localUserRecord);
  } else {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  const userAccount = {
    id: userId,
    name: trimmedName,
    email: trimmedEmail,
    phone: rawPhone || undefined,
    avatarColor: avatarColor || "#E39A2D",
    bio: bio || "Travel Enthusiast",
    createdAt,
  };

  logSecurityEvent("AUTH_SIGNUP_SUCCESS", { userId, ip: clientIp });

  const sessionToken = generateSessionToken(userId, trimmedEmail, trimmedName, 1);
  setSessionCookie(res, sessionToken, req);
  return sendJson(res, 200, { success: true, user: userAccount });
}

export default withSentry(handler);
