import { z } from "zod";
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
  logSecurityEvent,
  withSentry,
} from "../_shared.js";

const MAX_AVATAR_URL_LENGTH = 700000;

const avatarUrlSchema = z
  .string()
  .max(MAX_AVATAR_URL_LENGTH, "Profile photo is too large.")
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
