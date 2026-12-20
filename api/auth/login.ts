import {
  getDbPool,
  isLocalStoreAllowed,
  validateProductionSecrets,
  hashPasswordNode,
  verifyPasswordMatchNode,
  generateSessionToken,
  verifyAuthRequest,
  verifyCsrfRequest,
  setSessionCookie,
  clearSessionCookie,
  setCorsHeaders,
  parseBody,
  sendJson,
  findLocalUser,
  saveLocalUser,
  getLocalStore,
  saveLocalStore,
  linkUserToTripMembersInDb,
  checkRateLimit,
  resetRateLimit,
  sendRateLimitExceeded,
  getClientIp,
  logSecurityEvent,
  withSentry,
} from "../_shared.js";
import profileHandler from "../_profile.js";

function getSupabaseAuthConfig(): { url: string; anonKey: string } {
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
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();
  return { url, anonKey };
}

/**
 * Verify a password against Supabase Auth. Accounts created through Supabase, or
 * accounts whose password was changed through the Supabase recovery flow, can
 * have a stale hash in public.users. Returns the Supabase user + access token.
 */
async function trySupabasePasswordAuth(
  emails: string[],
  password: string
): Promise<{ supaUser: any; accessToken: string } | null> {
  const { url, anonKey } = getSupabaseAuthConfig();
  if (!url || !anonKey) return null;

  for (const rawEmail of emails) {
    const email = String(rawEmail || "").trim().toLowerCase();
    if (!email.includes("@")) continue;
    try {
      const tokenRes = await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: anonKey,
        },
        body: JSON.stringify({ email, password }),
      });
      if (!tokenRes.ok) continue;
      const authData = await tokenRes.json();
      if (authData?.user?.id) {
        return {
          supaUser: authData.user,
          accessToken: String(authData.access_token || ""),
        };
      }
    } catch {}
  }
  return null;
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

  // Fix 8: Fail closed in production if SESSION_SECRET or PASSWORD_SALT is missing or < 32 chars
  try {
    validateProductionSecrets();
  } catch {
    console.error("CRITICAL SECURITY ERROR: Required production secrets are missing or too short.");
    return sendJson(res, 500, {
      success: false,
      error: "Server configuration error: required production secrets are missing.",
    });
  }

  const url = String(req.url || "");
  const body = parseBody(req);
  const queryAction = String(req.query?.action || body?.action || "").trim();
  const clientIp = getClientIp(req);
  const dbPool = getDbPool();

  // Profile updates are served through this existing function (rewritten from
  // /api/auth/profile) to stay within the Vercel Hobby serverless-function limit.
  if (queryAction === "profile" || url.split("?")[0].endsWith("/profile")) {
    return profileHandler(req, res);
  }

  // 0. Handle /api/auth/logout (or ?action=logout)
  if (queryAction === "logout" || url.includes("/logout")) {
    const csrf = verifyCsrfRequest(req);
    if (!csrf.valid) {
      return sendJson(res, 403, { success: false, error: csrf.error || "CSRF validation failed" });
    }

    // Best-effort server-side revocation: invalidate existing JWTs for this user.
    // (Stateless cookies would otherwise remain valid until expiry.)
    const authResult = await verifyAuthRequest(req).catch(() => null);
    const userId = authResult?.authorized ? authResult.userId : undefined;
    if (userId && dbPool) {
      try {
        await dbPool.query(
          "UPDATE public.users SET token_version = COALESCE(token_version, 1) + 1, updated_at = NOW() WHERE id = $1;",
          [userId]
        );
      } catch (err) {
        console.error("Logout token revocation failed:", err);
        // Still clear cookie to end the local session.
      }
    } else if (userId && !dbPool && isLocalStoreAllowed()) {
      const store = getLocalStore();
      const idx = store.users.findIndex((u) => u.id === userId);
      if (idx >= 0) {
        (store.users[idx] as any).token_version = Number((store.users[idx] as any).token_version || 1) + 1;
        saveLocalStore(store);
      }
    }

    clearSessionCookie(res, req);
    return sendJson(res, 200, {
      success: true,
      message: "Logged out successfully.",
    });
  }

  // 1. Handle /api/auth/revoke-all-sessions (or ?action=revoke-all-sessions)
  // Fix 7: Return 500 if Postgres update fails (never report success); keep token_version consistent
  if (queryAction === "revoke-all-sessions" || url.includes("/revoke-all-sessions")) {
    const authResult = await verifyAuthRequest(req);
    if (!authResult.authorized || !authResult.userId) {
      return sendJson(res, authResult.statusCode || 401, {
        success: false,
        error: authResult.error || "Unauthorized",
      });
    }

    const userId = authResult.userId;

    if (dbPool) {
      let newVersion = 0;
      try {
        const revRes = await dbPool.query(
          "UPDATE public.users SET token_version = COALESCE(token_version, 1) + 1, updated_at = NOW() WHERE id = $1 RETURNING token_version;",
          [userId]
        );
        if (!revRes.rows || revRes.rows.length === 0) {
          return sendJson(res, 500, {
            success: false,
            error: "Failed to revoke sessions: user record not found.",
          });
        }
        newVersion = Number(revRes.rows[0].token_version || 2);
      } catch {
        // Fix 7: Never swallow Postgres write errors or report success
        return sendJson(res, 500, {
          success: false,
          error: "Failed to revoke sessions due to database error.",
        });
      }

      // Keep optional dev local store synchronized if explicitly enabled
      if (isLocalStoreAllowed()) {
        const store = getLocalStore();
        const u = store.users.find((user) => user.id === userId);
        if (u) {
          u.token_version = newVersion;
          saveLocalStore(store);
        }
      }
    } else if (isLocalStoreAllowed()) {
      const store = getLocalStore();
      const u = store.users.find((user) => user.id === userId);
      if (u) {
        u.token_version = Number(u.token_version || 1) + 1;
        saveLocalStore(store);
      } else {
        return sendJson(res, 500, {
          success: false,
          error: "Failed to revoke sessions: user record not found.",
        });
      }
    } else {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }

    clearSessionCookie(res, req);
    logSecurityEvent("AUTH_SESSIONS_REVOKED", { userId, ip: clientIp });
    return sendJson(res, 200, {
      success: true,
      message: "All existing sessions have been revoked. Please log in again with new credentials.",
    });
  }

  // Fix 8: /api/auth/update-password is now handled strictly by its own handler (api/auth/update-password.ts)
  if (queryAction === "update-password" || url.includes("/update-password")) {
    return sendJson(res, 404, {
      success: false,
      error: "Use the dedicated /api/auth/update-password endpoint.",
    });
  }

  // 2. Standard Login Flow
  const loginCsrf = verifyCsrfRequest(req);
  if (!loginCsrf.valid) {
    return sendJson(res, 403, { success: false, error: loginCsrf.error || "CSRF validation failed" });
  }

  const rawIdentifier = body?.emailOrPhone ?? body?.identifier ?? body?.email ?? body?.phone;
  const rawPassword = body?.password;

  if (typeof rawIdentifier !== "string" || !rawIdentifier.trim()) {
    return sendJson(res, 400, { success: false, error: "Please enter your email or phone number." });
  }
  if (rawIdentifier.trim().length > 160) {
    return sendJson(res, 400, { success: false, error: "Identifier exceeds maximum length." });
  }
  if (typeof rawPassword !== "string" || !rawPassword) {
    return sendJson(res, 400, { success: false, error: "Please enter your password." });
  }
  if (rawPassword.length > 128) {
    return sendJson(res, 400, { success: false, error: "Password exceeds maximum length." });
  }

  const rawInput = rawIdentifier.trim();
  const inputPassword = rawPassword;

  const cleanDigits = rawInput.replace(/\D/g, "");
  const trimmedLower = rawInput.toLowerCase();

  const accountKey = `login_acc_${trimmedLower || cleanDigits}`;
  // Run both rate-limit counters in parallel (independent DB upserts) to
  // save a sequential round-trip on every login attempt.
  const [ipRate, accountRate] = await Promise.all([
    checkRateLimit(`login_ip_${clientIp}`, 10, 5 * 60 * 1000),
    checkRateLimit(accountKey, 5, 5 * 60 * 1000),
  ]);
  if (!ipRate.allowed) {
    logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "login_ip", ip: clientIp });
    return sendRateLimitExceeded(
      res,
      ipRate.retryAfterSec,
      `Too many login attempts. Please try again in ${Math.ceil(ipRate.retryAfterSec / 60)} minutes.`
    );
  }
  if (!accountRate.allowed) {
    logSecurityEvent("RATE_LIMIT_EXCEEDED", {
      scope: "login_account",
      ip: clientIp,
      identifier: trimmedLower.slice(0, 3) + "***",
    });
    return sendRateLimitExceeded(
      res,
      accountRate.retryAfterSec,
      `Too many failed login attempts. Please try again in ${Math.ceil(accountRate.retryAfterSec / 60)} minutes.`
    );
  }

  let candidateUsers: any[] = [];
  let usedPostgres = false;

  if (dbPool) {
    try {
      const phoneTail = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : "";
      const usersQuery = `
        SELECT id, email, name, phone, avatar_color, avatar_url, bio, password_hash,
               COALESCE(token_version, 1) AS token_version,
               COALESCE(email_verified, false) AS email_verified,
               COALESCE(phone_verified, false) AS phone_verified,
               created_at
        FROM public.users
        WHERE LOWER(TRIM(COALESCE(email, ''))) = $1
           OR ($2 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
               AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2)
        ORDER BY
          CASE WHEN LOWER(TRIM(COALESCE(email, ''))) = $1 THEN 0 ELSE 1 END,
          updated_at DESC NULLS LAST,
          created_at DESC
        LIMIT 5;
      `;
      try {
        const userRes = await dbPool.query(usersQuery, [trimmedLower, phoneTail]);
        candidateUsers = userRes.rows || [];
        usedPostgres = true;
      } catch (qErr: any) {
        if (qErr?.code === "42703") {
          // Schema fallback when verification columns are not migrated yet: treat
          // as unverified, but never lose the real token_version or a freshly
          // rotated session would be rejected as revoked on the next request.
          const fallbackQuery = `
            SELECT id, email, name, phone, avatar_color, avatar_url, bio, password_hash,
                   COALESCE(token_version, 1) AS token_version,
                   false AS email_verified,
                   false AS phone_verified,
                   created_at
            FROM public.users
            WHERE LOWER(TRIM(COALESCE(email, ''))) = $1
               OR ($2 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
                   AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2)
            ORDER BY
              CASE WHEN LOWER(TRIM(COALESCE(email, ''))) = $1 THEN 0 ELSE 1 END,
              created_at DESC
            LIMIT 5;
          `;
          const fallbackRes = await dbPool.query(fallbackQuery, [trimmedLower, phoneTail]);
          candidateUsers = fallbackRes.rows || [];
          usedPostgres = true;
        } else {
          throw qErr;
        }
      }
    } catch {
      // Fix 3: Never fall back silently from Postgres error to local store; fail closed with 503
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
  } else if (isLocalStoreAllowed()) {
    const localUser = findLocalUser(rawInput);
    if (localUser) {
      candidateUsers = [localUser];
    }
  } else {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  // Supabase Auth fallback: covers accounts created through Supabase and accounts
  // whose server-side hash is stale (for example after an email password reset).
  const { url: supabaseUrl, anonKey: supabaseAnonKey } = getSupabaseAuthConfig();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  const resolveSupabaseEmails = async (): Promise<string[]> => {
    if (trimmedLower.includes("@")) return [trimmedLower];
    if (!serviceRoleKey) return [];
    try {
      const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/resolve_email_for_login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ p_identifier: rawInput }),
      });
      if (!rpcRes.ok) return [];
      const rows = await rpcRes.json();
      if (!Array.isArray(rows)) return [];
      return rows.map((r: any) => String(r?.email || "").trim().toLowerCase()).filter(Boolean);
    } catch {
      return [];
    }
  };

  const buildSupabaseAccount = async (supaUser: any, accessToken: string) => {
    let profileRow: any = null;
    if (accessToken) {
      try {
        const profRes = await fetch(
          `${supabaseUrl}/rest/v1/users?id=eq.${encodeURIComponent(supaUser.id)}&select=id,name,email,phone,avatar_color,avatar_url,bio,created_at`,
          {
            headers: {
              apikey: supabaseAnonKey,
              Authorization: `Bearer ${accessToken}`,
            },
          }
        );
        if (profRes.ok) {
          const profRows = await profRes.json();
          if (Array.isArray(profRows) && profRows[0]) {
            profileRow = profRows[0];
          }
        }
      } catch {}
    }

    const meta = supaUser.user_metadata || {};
    return {
      id: profileRow?.id || supaUser.id,
      name: profileRow?.name || meta.name || (supaUser.email ? supaUser.email.split("@")[0] : "Traveler"),
      email: profileRow?.email || supaUser.email || "",
      phone: profileRow?.phone || meta.phone || undefined,
      avatarColor: profileRow?.avatar_color || meta.avatarColor || meta.avatar_color || "#E39A2D",
      avatarUrl: profileRow?.avatar_url || meta.avatarUrl || undefined,
      bio: profileRow?.bio || meta.bio || "Travel Enthusiast",
      createdAt: profileRow?.created_at || supaUser.created_at || new Date().toISOString(),
    };
  };

  if (candidateUsers.length === 0 && process.env.ALLOW_SUPABASE_PASSWORD_FALLBACK === "true") {
    try {
      const supaAuth = await trySupabasePasswordAuth(await resolveSupabaseEmails(), inputPassword);
      if (supaAuth) {
        const userAccount = await buildSupabaseAccount(supaAuth.supaUser, supaAuth.accessToken);

        // Never mint a session below the current token_version or it would be
        // rejected as revoked on the very next API call.
        let tokenVersion = 1;
        if (dbPool) {
          try {
            const verRes = await dbPool.query(
              "SELECT COALESCE(token_version, 1) AS token_version FROM public.users WHERE id = $1 OR LOWER(TRIM(COALESCE(email, ''))) = LOWER($2) LIMIT 1;",
              [userAccount.id, userAccount.email]
            );
            tokenVersion = Number(verRes.rows[0]?.token_version ?? 1);
          } catch {}
        }

        await resetRateLimit(accountKey);
        logSecurityEvent("AUTH_LOGIN_SUCCESS", {
          ip: clientIp,
          userId: userAccount.id,
          via: "supabase_https_fallback",
        });

        const sessionToken = generateSessionToken(userAccount.id, userAccount.email, userAccount.name, tokenVersion);
        setSessionCookie(res, sessionToken, req);
        return sendJson(res, 200, {
          success: true,
          user: userAccount,
        });
      }
    } catch {}
  }

  if (candidateUsers.length === 0) {
    logSecurityEvent("AUTH_LOGIN_FAILED", {
      ip: clientIp,
      identifier: trimmedLower.slice(0, 3) + "***",
      reason: "user_not_found",
    });
    return sendJson(res, 401, {
      success: false,
      error: "Invalid email/phone or password. Please verify your credentials or create an account.",
    });
  }

  let foundUser: any = candidateUsers[0];
  let passCheck = verifyPasswordMatchNode(inputPassword, foundUser.password_hash);

  if (!passCheck.valid && candidateUsers.length > 1) {
    for (let i = 1; i < candidateUsers.length; i++) {
      const check = verifyPasswordMatchNode(inputPassword, candidateUsers[i].password_hash);
      if (check.valid) {
        foundUser = candidateUsers[i];
        passCheck = check;
        break;
      }
    }
  }

  if (!passCheck.valid) {
    // The stored hash can be stale when the password was last changed through
    // Supabase Auth (e.g. the email recovery link only updates auth.users).
    // Verify against Supabase, then migrate the local hash on success.
    try {
      const emailsToTry = Array.from(
        new Set(
          [
            trimmedLower,
            ...candidateUsers.map((u) => String(u?.email || "").trim().toLowerCase()),
          ].filter((email) => email.includes("@"))
        )
      );
      const supaAuth = await trySupabasePasswordAuth(emailsToTry, inputPassword);
      if (supaAuth) {
        const matched =
          candidateUsers.find(
            (u) =>
              String(u?.id) === supaAuth.supaUser.id ||
              String(u?.email || "").trim().toLowerCase() ===
                String(supaAuth.supaUser.email || "").trim().toLowerCase()
          ) || foundUser;

        const modernHash = hashPasswordNode(inputPassword);
        if (usedPostgres && dbPool) {
          try {
            await dbPool.query(
              "UPDATE public.users SET password_hash = $1, updated_at = NOW() WHERE id = $2;",
              [modernHash, matched.id]
            );
          } catch {}
        }

        foundUser = { ...matched, password_hash: modernHash };
        passCheck = { valid: true, needsRehash: false, method: "scrypt" };
      }
    } catch {}
  }

  if (!passCheck.valid) {
    logSecurityEvent("AUTH_LOGIN_FAILED", { ip: clientIp, userId: foundUser.id, reason: "invalid_password" });
    return sendJson(res, 401, {
      success: false,
      error: "Invalid email/phone or password. Please verify your credentials or create an account.",
    });
  }

  await resetRateLimit(accountKey);
  logSecurityEvent("AUTH_LOGIN_SUCCESS", {
    ip: clientIp,
    userId: foundUser.id,
    rehashUpgraded: passCheck.needsRehash,
  });

  // Fix 8: Lazily migrate legacy bcrypt and salted SHA-256 hashes to per-user salted scrypt on successful login
  if (passCheck.needsRehash || !foundUser.password_hash?.startsWith("scrypt$")) {
    const modernHash = hashPasswordNode(inputPassword);
    if (usedPostgres && dbPool) {
      try {
        await dbPool.query("UPDATE public.users SET password_hash = $1, updated_at = NOW() WHERE id = $2;", [
          modernHash,
          foundUser.id,
        ]);
      } catch {}
    } else if (!usedPostgres && isLocalStoreAllowed()) {
      foundUser.password_hash = modernHash;
      saveLocalUser(foundUser);
    }
  }

  // Fix 6: Only auto-link placeholder members when the user's email or phone is verified
  await linkUserToTripMembersInDb(dbPool, foundUser.id, foundUser.email, foundUser.phone, foundUser.name, {
    emailVerified: Boolean(foundUser.email_verified),
    phoneVerified: Boolean(foundUser.phone_verified),
  });

  const userAccount = {
    id: foundUser.id,
    name: foundUser.name || (foundUser.email ? foundUser.email.split("@")[0] : "Traveler"),
    email: foundUser.email || (trimmedLower.includes("@") ? trimmedLower : ""),
    phone: foundUser.phone || undefined,
    avatarColor: foundUser.avatar_color || "#E39A2D",
    avatarUrl: foundUser.avatar_url || undefined,
    bio: foundUser.bio || "Travel Enthusiast",
    createdAt: foundUser.created_at || new Date().toISOString(),
  };

  const tokenVersion = Number(foundUser.token_version || 1);
  const sessionToken = generateSessionToken(foundUser.id, foundUser.email, foundUser.name, tokenVersion);
  setSessionCookie(res, sessionToken, req);
  return sendJson(res, 200, { success: true, user: userAccount });
}

export default withSentry(handler);
