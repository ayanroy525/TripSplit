import { z } from "zod";
import { Jimp } from "jimp";
import {
  getDbPool,
  isLocalStoreAllowed,
  verifyAuthRequest,
  setCorsHeaders,
  parseBody,
  sendJson,
  getLocalStore,
  saveLocalStore,
  validateWithSchema,
  normalizePhoneLast10,
  logSecurityEvent,
  withSentry,
} from "./_shared.js";

// Uploads may arrive uncompressed from any client, so accept a larger
// payload (bounded by the platform body limit), then ALWAYS store the
// server-compressed 200x200 JPEG. The stored cap matches the DB/RPC limits.
const MAX_AVATAR_INPUT_LENGTH = 4000000;
const MAX_STORED_AVATAR_URL_LENGTH = 700000;
const AVATAR_SIZE_PX = 200;
const AVATAR_JPEG_QUALITY = 82;

const avatarUrlSchema = z
  .string()
  .max(MAX_AVATAR_INPUT_LENGTH, "Profile photo is too large.")
  .nullable()
  .optional()
  .superRefine((value, ctx) => {
    if (value == null) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return;
    }
    if (trimmed.length <= 2048 && /^https:\/\/[^\s]+$/i.test(trimmed)) {
      return;
    }
    ctx.addIssue({
      code: "custom",
      message: "Profile photo must be an image data URL or https URL.",
    });
  });

const profileUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "Name cannot be empty.").max(100, "Name is too long.").optional(),
    phone: z.string().trim().max(32, "Phone number is too long.").nullable().optional(),
    avatarColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Avatar color must be a hex color.")
      .optional(),
    avatarUrl: avatarUrlSchema,
    bio: z.string().trim().max(500, "Bio is too long.").nullable().optional(),
  })
  .strict();

/**
 * Decode a base64 image data URL, center-crop/resize to a 200x200 avatar,
 * and re-encode as JPEG. Throws on undecodable input (caller returns 400).
 */
async function compressAvatarDataUrl(dataUrl: string): Promise<string> {
  const match = /^data:image\/[^;,]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error("Unsupported profile photo format.");
  }
  const buffer = Buffer.from(match[1].replace(/\s/g, ""), "base64");
  if (!buffer.length) {
    throw new Error("Empty profile photo.");
  }
  const image = await Jimp.read(buffer);
  image.cover({ w: AVATAR_SIZE_PX, h: AVATAR_SIZE_PX });
  const compressed = await image.getBuffer("image/jpeg", { quality: AVATAR_JPEG_QUALITY });
  return `data:image/jpeg;base64,${compressed.toString("base64")}`;
}

function normalizeNullable(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function toAccount(row: any) {
  return {
    id: row.id,
    name: row.name,
    email: row.email || "",
    phone: row.phone || undefined,
    avatarColor: row.avatar_color || "#E39A2D",
    avatarUrl: row.avatar_url || undefined,
    bio: row.bio || undefined,
    createdAt: row.created_at || new Date().toISOString(),
  };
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

  const authResult = await verifyAuthRequest(req);
  if (!authResult.authorized || !authResult.userId) {
    return sendJson(res, authResult.statusCode || 401, {
      success: false,
      error: authResult.error || "Authorization required",
    });
  }

  const rawBody = parseBody(req);
  const parsed = validateWithSchema(profileUpdateSchema, rawBody);
  if (!parsed.success || !parsed.data) {
    return sendJson(res, 400, {
      success: false,
      error: parsed.error || "Invalid profile details.",
    });
  }

  const data = parsed.data;
  const hasName = data.name !== undefined;
  const rawAvatarUrl =
    data.avatarUrl === undefined
      ? undefined
      : data.avatarUrl === null
      ? null
      : normalizeNullable(data.avatarUrl);
  const updates = {
    name: hasName ? data.name : undefined,
    phone: normalizeNullable(data.phone),
    avatarColor: data.avatarColor,
    avatarUrl: rawAvatarUrl === undefined ? undefined : rawAvatarUrl || null,
    bio: normalizeNullable(data.bio),
  };

  const hasPhone = updates.phone !== undefined;
  const hasAvatarColor = updates.avatarColor !== undefined;
  const hasAvatarUrl = updates.avatarUrl !== undefined;
  const hasBio = updates.bio !== undefined;

  if (!hasName && !hasPhone && !hasAvatarColor && !hasAvatarUrl && !hasBio) {
    return sendJson(res, 400, { success: false, error: "No profile changes were provided." });
  }

  // Compress data-URL photos server-side so stored avatars stay small no
  // matter what the client sent. https URLs are external links and are
  // stored as-is (never fetched server-side).
  if (hasAvatarUrl && typeof updates.avatarUrl === "string" && updates.avatarUrl.startsWith("data:")) {
    try {
      const compressed = await compressAvatarDataUrl(updates.avatarUrl);
      if (compressed.length > MAX_STORED_AVATAR_URL_LENGTH) {
        return sendJson(res, 400, { success: false, error: "Profile photo is too large." });
      }
      updates.avatarUrl = compressed;
    } catch {
      return sendJson(res, 400, {
        success: false,
        error: "Could not process that image. Please upload a valid JPEG, PNG, or WebP photo.",
      });
    }
  }

  const userId = authResult.userId;
  const dbPool = getDbPool();

  if (dbPool) {
    const setClauses: string[] = [];
    const params: any[] = [userId];

    if (hasName) {
      params.push(updates.name);
      setClauses.push(`name = $${params.length}`);
    }
    if (hasPhone) {
      params.push(updates.phone);
      setClauses.push(`phone = $${params.length}`);
    }
    if (hasAvatarColor) {
      params.push(updates.avatarColor);
      setClauses.push(`avatar_color = $${params.length}`);
    }
    if (hasAvatarUrl) {
      params.push(updates.avatarUrl);
      setClauses.push(`avatar_url = $${params.length}`);
    }
    if (hasBio) {
      params.push(updates.bio);
      setClauses.push(`bio = $${params.length}`);
    }
    setClauses.push("updated_at = NOW()");

    try {
      // Identity BEFORE this update, used to sync the photo onto duplicate
      // account rows (same person, different signup ids/emails).
      let preEmail = "";
      let prePhone: string | null = null;
      if (hasAvatarUrl) {
        try {
          const curRes = await dbPool.query(
            "SELECT email, phone FROM public.users WHERE id = $1 LIMIT 1;",
            [userId]
          );
          preEmail = curRes.rows[0]?.email || "";
          prePhone = curRes.rows[0]?.phone || null;
        } catch {}
      }

      const updateRes = await dbPool.query(
        `UPDATE public.users
         SET ${setClauses.join(", ")}
         WHERE id = $1
         RETURNING id, name, email, phone, avatar_color, avatar_url, bio, created_at;`,
        params
      );
      const row = updateRes.rows?.[0];
      if (!row) {
        return sendJson(res, 404, { success: false, error: "User profile not found." });
      }

      // Keep duplicate account rows (same email/phone, different ids) in
      // sync so removing the photo here does not resurrect it elsewhere
      // via avatar fallback matching. Best-effort: main row already saved.
      if (hasAvatarUrl) {
        const matchEmail = String(preEmail || row.email || "").trim().toLowerCase();
        const matchPhone = normalizePhoneLast10(prePhone || row.phone);
        if (matchEmail || matchPhone) {
          try {
            await dbPool.query(
              `UPDATE public.users
               SET avatar_url = $1, updated_at = NOW()
               WHERE id <> $2
                 AND (($3 <> '' AND LOWER(TRIM(COALESCE(email, ''))) = $3)
                   OR ($4 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
                       AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $4));`,
              [updates.avatarUrl ?? null, userId, matchEmail, matchPhone]
            );
          } catch (propErr) {
            console.error("Duplicate-account avatar sync failed:", propErr);
          }
        }
      }
      logSecurityEvent("PROFILE_UPDATED", {
        userId,
        fields: [
          hasName ? "name" : null,
          hasPhone ? "phone" : null,
          hasAvatarColor ? "avatarColor" : null,
          hasAvatarUrl ? "avatarUrl" : null,
          hasBio ? "bio" : null,
        ].filter(Boolean),
      });
      return sendJson(res, 200, { success: true, user: toAccount(row) });
    } catch {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
  }

  if (!isLocalStoreAllowed()) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  const store = getLocalStore();
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx < 0) {
    return sendJson(res, 404, { success: false, error: "User profile not found." });
  }

  const current = store.users[idx];
  const updated: typeof current = {
    ...current,
    ...(hasName ? { name: updates.name as string } : {}),
    ...(hasPhone ? { phone: updates.phone as string | null } : {}),
    ...(hasAvatarColor ? { avatar_color: updates.avatarColor as string } : {}),
    ...(hasAvatarUrl ? { avatar_url: updates.avatarUrl as string | null } : {}),
    ...(hasBio ? { bio: updates.bio as string | null } : {}),
    updated_at: new Date().toISOString(),
  };
  store.users[idx] = updated;

  if (hasAvatarUrl) {
    const matchEmails = new Set(
      [current.email, updated.email].map((e) => String(e || "").trim().toLowerCase()).filter(Boolean)
    );
    const matchPhones = new Set(
      [normalizePhoneLast10(current.phone), normalizePhoneLast10(updated.phone)].filter(Boolean)
    );
    for (const u of store.users) {
      if (u.id === userId) continue;
      const em = String(u.email || "").trim().toLowerCase();
      const ph = normalizePhoneLast10(u.phone);
      if ((em && matchEmails.has(em)) || (ph && matchPhones.has(ph))) {
        (u as any).avatar_url = updates.avatarUrl as string | null;
      }
    }
  }
  saveLocalStore(store);

  logSecurityEvent("PROFILE_UPDATED", {
    userId,
    fields: [
      hasName ? "name" : null,
      hasPhone ? "phone" : null,
      hasAvatarColor ? "avatarColor" : null,
      hasAvatarUrl ? "avatarUrl" : null,
      hasBio ? "bio" : null,
    ].filter(Boolean),
  });

  return sendJson(res, 200, { success: true, user: toAccount(updated) });
}

export default withSentry(handler);
