import crypto from "crypto";
import { z } from "zod";
import {
  getDbPool,
  isLocalStoreAllowed,
  verifyAuthRequest,
  verifyCsrfRequest,
  checkTripAuthorization,
  isPaymentCreditorForUser,
  sanitizeReceiptUrl,
  setCorsHeaders,
  parseBody,
  sendJson,
  getLocalStore,
  saveLocalStore,
  enrichLocalTripMembers,
  MEMBER_AVATAR_LATERAL_JOIN,
  generateSecureInviteCode,
  getDefaultInviteExpiryIso,
  normalizeInviteCode,
  normalizePhoneLast10,
  linkUserToTripMembersInDb,
  generateTripMemberId,
  resolveTripMemberRowId,
  resolveLocalTripMemberRow,
  checkRateLimit,
  sendRateLimitExceeded,
  getClientIp,
  logSecurityEvent,
  safeIdSchema,
  inviteCodeSchema,
  amountSchema,
  splitMethodSchema,
  currencySchema,
  withSentry,
} from "../_shared.js";

const tripStatusAllowlist = new Set(["ACTIVE", "SETTLED", "ARCHIVED", "COMPLETED", "PLANNING", "active", "settled", "archived"]);
const memberRoleAllowlist = new Set(["owner", "admin", "member", "participant", "editor", "viewer"]);
const memberStatusAllowlist = new Set(["accepted", "pending", "invited", "active", "removed"]);
const paymentStatusAllowlist = new Set(["pending", "pending_confirmation", "confirmed", "cancelled", "completed", "settled"]);

function validateTripPayload(trip: any): string | null {
  if (!trip || typeof trip !== "object") return "Invalid trip payload";
  const title = trip.title ?? trip.name;
  if (title !== undefined && (typeof title !== "string" || title.trim().length === 0 || title.trim().length > 160)) {
    return "Trip title must be between 1 and 160 characters";
  }
  if (trip.location !== undefined && trip.location !== null && (typeof trip.location !== "string" || trip.location.length > 160)) {
    return "Trip location cannot exceed 160 characters";
  }
  if (trip.currency !== undefined && !currencySchema.safeParse(trip.currency).success) {
    return "Invalid currency code";
  }
  if (trip.status !== undefined && !tripStatusAllowlist.has(String(trip.status))) {
    return "Invalid trip status";
  }
  if (trip.budget !== undefined && trip.budget !== null && !amountSchema.safeParse(Number(trip.budget)).success) {
    return "Invalid trip budget amount";
  }
  return null;
}

function validateExpensePayload(expense: any): string | null {
  if (!expense || typeof expense !== "object") return "Invalid expense payload";
  if (expense.title !== undefined && (typeof expense.title !== "string" || expense.title.trim().length === 0 || expense.title.trim().length > 160)) {
    return "Expense title must be between 1 and 160 characters";
  }
  const numAmount = typeof expense.amount === "number" ? expense.amount : Number(expense.amount);
  if (expense.amount === undefined || expense.amount === null || typeof expense.amount === "boolean" || !amountSchema.safeParse(numAmount).success) {
    return "Expense amount must be a valid number between 0 and 100,000,000";
  }
  if (expense.method !== undefined && !splitMethodSchema.safeParse(expense.method).success) {
    return "Invalid expense split method";
  }
  if (expense.splitType !== undefined && !splitMethodSchema.safeParse(expense.splitType).success) {
    return "Invalid expense split type";
  }
  if (expense.notes !== undefined && expense.notes !== null && (typeof expense.notes !== "string" || expense.notes.length > 1000)) {
    return "Expense notes cannot exceed 1000 characters";
  }
  if (expense.category !== undefined && (typeof expense.category !== "string" || expense.category.length > 64)) {
    return "Invalid expense category";
  }
  return null;
}

function validatePaymentPayload(payment: any): string | null {
  if (!payment || typeof payment !== "object") return "Invalid payment payload";
  if (payment.amount !== undefined && payment.amount !== null) {
    const numAmount = typeof payment.amount === "number" ? payment.amount : Number(payment.amount);
    if (typeof payment.amount === "boolean" || !amountSchema.safeParse(numAmount).success) {
      return "Payment amount must be a valid number between 0 and 100,000,000";
    }
  }
  if (payment.status !== undefined && !paymentStatusAllowlist.has(String(payment.status).toLowerCase())) {
    return "Invalid payment status";
  }
  if (payment.note !== undefined && payment.note !== null && (typeof payment.note !== "string" || payment.note.length > 500)) {
    return "Payment note cannot exceed 500 characters";
  }
  if (payment.method !== undefined && payment.method !== null && (typeof payment.method !== "string" || payment.method.length > 64)) {
    return "Invalid payment method";
  }
  return null;
}

function validateMemberPayload(member: any): string | null {
  if (!member || typeof member !== "object") return "Invalid member payload";
  if (member.name !== undefined && (typeof member.name !== "string" || member.name.trim().length === 0 || member.name.trim().length > 100)) {
    return "Member name must be between 1 and 100 characters";
  }
  if (member.role !== undefined && !memberRoleAllowlist.has(String(member.role).toLowerCase())) {
    return "Invalid member role";
  }
  if (member.status !== undefined && !memberStatusAllowlist.has(String(member.status).toLowerCase())) {
    return "Invalid member status";
  }
  if (member.email !== undefined && member.email !== null && String(member.email).trim() !== "") {
    if (!z.string().email().max(160).safeParse(String(member.email).trim()).success) {
      return "Invalid member email address";
    }
  }
  if (member.phone !== undefined && member.phone !== null && String(member.phone).length > 30) {
    return "Member phone number is too long";
  }
  return null;
}

// Fix 5: Safe URI decoding wrapper — returns null on malformed URI sequences so handler returns 400
function safeDecodeUriComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

// Extract raw query parameter value from req.url so malformed percent-encoding (e.g. code=%E0%A4%A) is caught cleanly
function extractRawQueryParam(url: string, paramName: string): string | undefined {
  const qIdx = url.indexOf("?");
  if (qIdx < 0) return undefined;
  const queryStr = url.slice(qIdx + 1);
  for (const part of queryStr.split("&")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx < 0) continue;
    const key = part.slice(0, eqIdx);
    if (key === paramName) {
      return part.slice(eqIdx + 1);
    }
  }
  return undefined;
}

// Fix 9: Store real ISO timestamps for activities, never "Just now"
function resolveActivityTimestamp(rawTs?: string | null): string {
  if (rawTs && typeof rawTs === "string") {
    const trimmed = rawTs.trim();
    if (trimmed && trimmed.toLowerCase() !== "just now") {
      const parsed = Date.parse(trimmed);
      if (!Number.isNaN(parsed)) {
        return new Date(parsed).toISOString();
      }
    }
  }
  return new Date().toISOString();
}

function phonesMatchExactLast10(a?: string | null, b?: string | null): boolean {
  const normA = normalizePhoneLast10(a);
  const normB = normalizePhoneLast10(b);
  return Boolean(normA && normB && normA === normB);
}

function emailsMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const cleanA = String(a).trim().toLowerCase();
  const cleanB = String(b).trim().toLowerCase();
  return Boolean(cleanA && cleanB && cleanA === cleanB);
}

async function insertActivityInDb(dbPool: any, tripId: string, act: any, fallbackUserId: string) {
  if (!dbPool || !act || !act.id) return;
  await dbPool.query(
    `INSERT INTO public.activities (
      id, trip_id, ts, user_name, action, detail, actor_id, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    ON CONFLICT (id) DO UPDATE SET
      ts = EXCLUDED.ts,
      user_name = EXCLUDED.user_name,
      action = EXCLUDED.action,
      detail = EXCLUDED.detail,
      actor_id = EXCLUDED.actor_id
    WHERE public.activities.trip_id = EXCLUDED.trip_id;`,
    [
      act.id,
      tripId,
      resolveActivityTimestamp(act.ts),
      act.user || act.user_name || "Traveler",
      act.action || "updated trip",
      act.detail || "",
      fallbackUserId || null,
    ]
  );
}

async function upsertExpenseInDb(
  dbPool: any,
  tripId: string,
  expense: any,
  userId: string,
  enforceOwnershipUserId?: string | null
): Promise<boolean> {
  if (!dbPool || !expense || !expense.id) return false;
  const participantsList =
    Array.isArray(expense.participants) && expense.participants.length > 0
      ? expense.participants
      : [expense.paidBy || expense.paid_by || userId || "traveler"];

  const result = await dbPool.query(
    `INSERT INTO public.expenses (
      id, trip_id, title, amount, category, date, paid_by, payers, created_by,
      method, split_type, participants, splits, split_percentages, split_shares,
      items, audit_logs, notes, receipt_url, original_amount, original_currency, exchange_rate,
      created_at, updated_at, deleted
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9,
      $10, $11, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb,
      $16::jsonb, $17::jsonb, $18, $19, $20, $21, $22,
      NOW(), NOW(), $23
    )
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      amount = EXCLUDED.amount,
      category = EXCLUDED.category,
      date = EXCLUDED.date,
      paid_by = EXCLUDED.paid_by,
      payers = EXCLUDED.payers,
      method = EXCLUDED.method,
      split_type = EXCLUDED.split_type,
      participants = EXCLUDED.participants,
      splits = EXCLUDED.splits,
      split_percentages = EXCLUDED.split_percentages,
      split_shares = EXCLUDED.split_shares,
      items = EXCLUDED.items,
      audit_logs = EXCLUDED.audit_logs,
      notes = EXCLUDED.notes,
      receipt_url = EXCLUDED.receipt_url,
      original_amount = EXCLUDED.original_amount,
      original_currency = EXCLUDED.original_currency,
      exchange_rate = EXCLUDED.exchange_rate,
      deleted = EXCLUDED.deleted,
      updated_at = NOW()
    WHERE public.expenses.trip_id = EXCLUDED.trip_id
      AND (
        $24::text IS NULL
        OR public.expenses.created_by = $24
        OR public.expenses.paid_by = $24
        OR EXISTS (
          SELECT 1 FROM public.trip_members tm
          WHERE tm.trip_id = public.expenses.trip_id
            AND (tm.user_id = $24 OR tm.id = $24)
            AND (tm.id = public.expenses.paid_by OR tm.id = public.expenses.created_by)
        )
      )
    RETURNING id;`,
    [
      expense.id,
      tripId,
      expense.title || "Expense",
      Number(expense.amount) || 0,
      expense.category || "General",
      expense.date || new Date().toISOString().split("T")[0],
      expense.paidBy || expense.paid_by || "",
      JSON.stringify(expense.payers || null),
      userId,
      expense.method || "equal",
      expense.splitType || expense.split_type || expense.method || "equal",
      JSON.stringify(participantsList),
      JSON.stringify(expense.splits || {}),
      JSON.stringify(expense.splitPercentages || expense.split_percentages || null),
      JSON.stringify(expense.splitShares || expense.split_shares || null),
      JSON.stringify(Array.isArray(expense.items) ? expense.items : null),
      JSON.stringify(Array.isArray(expense.auditLogs || expense.audit_logs) ? expense.auditLogs || expense.audit_logs : []),
      expense.notes || "",
      sanitizeReceiptUrl(expense.receiptUrl || expense.receipt_url),
      (expense.originalAmount ?? expense.original_amount) != null
        ? Number(expense.originalAmount ?? expense.original_amount)
        : null,
      expense.currency || expense.original_currency || null,
      (expense.exchangeRate ?? expense.exchange_rate) != null
        ? Number(expense.exchangeRate ?? expense.exchange_rate)
        : null,
      Boolean(expense.deleted),
      enforceOwnershipUserId || null,
    ]
  );
  // rowCount is 0 when the id belongs to another trip or (for participants)
  // the conflicting row belongs to someone else — fail the request instead of
  // silently reporting success.
  return Number(result?.rowCount || 0) > 0;
}

async function upsertPaymentInDb(dbPool: any, tripId: string, payment: any) {
  if (!dbPool || !payment || !payment.id) return;
  if (payment.status && (payment.amount == null || (!payment.from && !payment.from_member_id && !payment.fromUserId))) {
    await dbPool.query(
      `UPDATE public.payments
       SET status = $1,
           confirmed_by = COALESCE($2, confirmed_by),
           confirmed_at = CASE WHEN $2 IS NOT NULL THEN NOW() ELSE confirmed_at END,
           cancelled_by = COALESCE($3, cancelled_by),
           cancelled_at = CASE WHEN $3 IS NOT NULL THEN NOW() ELSE cancelled_at END,
           updated_at = NOW()
       WHERE id = $4 AND trip_id = $5;`,
      [payment.status, payment.confirmedBy || payment.confirmed_by || null, payment.cancelledBy || payment.cancelled_by || null, payment.id, tripId]
    );
  } else {
    await dbPool.query(
      `INSERT INTO public.payments (
        id, trip_id, from_member_id, to_member_id, from_user_id, to_user_id,
        amount, status, method, note, original_amount, original_currency, exchange_rate,
        confirmed_by, confirmed_at, cancelled_by, cancelled_at,
        audit_logs, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, NOW(), NOW())
      ON CONFLICT (id) DO UPDATE SET
        from_member_id = EXCLUDED.from_member_id,
        to_member_id = EXCLUDED.to_member_id,
        amount = EXCLUDED.amount,
        status = EXCLUDED.status,
        method = EXCLUDED.method,
        note = EXCLUDED.note,
        confirmed_by = COALESCE(EXCLUDED.confirmed_by, public.payments.confirmed_by),
        confirmed_at = COALESCE(EXCLUDED.confirmed_at, public.payments.confirmed_at),
        cancelled_by = COALESCE(EXCLUDED.cancelled_by, public.payments.cancelled_by),
        cancelled_at = COALESCE(EXCLUDED.cancelled_at, public.payments.cancelled_at),
        audit_logs = EXCLUDED.audit_logs,
        updated_at = NOW()
      WHERE public.payments.trip_id = EXCLUDED.trip_id;`,
      [
        payment.id,
        tripId,
        payment.from || payment.from_member_id || payment.fromUserId || "",
        payment.to || payment.to_member_id || payment.toUserId || "",
        payment.fromUserId || payment.from_user_id || payment.from || "",
        payment.toUserId || payment.to_user_id || payment.to || "",
        Number(payment.amount) || 0,
        payment.status || "confirmed",
        payment.method || "Cash",
        payment.note || "",
        (payment.originalAmount ?? payment.original_amount) != null
          ? Number(payment.originalAmount ?? payment.original_amount)
          : null,
        payment.currency || payment.original_currency || null,
        (payment.exchangeRate ?? payment.exchange_rate) != null
          ? Number(payment.exchangeRate ?? payment.exchange_rate)
          : null,
        payment.confirmedBy || payment.confirmed_by || null,
        payment.confirmedAt || payment.confirmed_at || (payment.confirmedBy ? new Date().toISOString() : null),
        payment.cancelledBy || payment.cancelled_by || null,
        payment.cancelledAt || payment.cancelled_at || (payment.cancelledBy ? new Date().toISOString() : null),
        JSON.stringify(Array.isArray(payment.auditLogs || payment.audit_logs) ? payment.auditLogs || payment.audit_logs : []),
      ]
    );
  }
}

async function checkExpenseOwnership(
  dbPool: any,
  tripId: string,
  expenseId: string,
  userId: string
): Promise<{ exists: boolean; isOwner: boolean; dbError?: boolean }> {
  if (dbPool) {
    try {
      const existingExpRes = await dbPool.query(
        `SELECT e.created_by, e.paid_by,
                EXISTS (
                  SELECT 1 FROM public.trip_members tm
                  WHERE tm.trip_id = e.trip_id
                    AND (tm.user_id = $2 OR tm.id = $2)
                    AND (tm.id = e.paid_by OR tm.id = e.created_by)
                ) AS is_member_owner
         FROM public.expenses e
         WHERE e.id = $1 AND e.trip_id = $3
         LIMIT 1;`,
        [expenseId, userId, tripId]
      );
      if (existingExpRes.rows.length === 0) {
        return { exists: false, isOwner: true };
      }
      const row = existingExpRes.rows[0];
      const isOwner = row.created_by === userId || row.paid_by === userId || Boolean(row.is_member_owner);
      return { exists: true, isOwner };
    } catch {
      return { exists: true, isOwner: false, dbError: true };
    }
  }

  if (!isLocalStoreAllowed()) {
    return { exists: true, isOwner: false, dbError: true };
  }

  const store = getLocalStore();
  const existingExp = store.expenses.find((e: any) => e.id === expenseId && e.trip_id === tripId);
  if (!existingExp) {
    return { exists: false, isOwner: true };
  }
  const userMemberIds = new Set(
    store.trip_members
      .filter((m: any) => m.trip_id === tripId && (m.user_id === userId || m.id === userId))
      .map((m: any) => m.id)
  );
  const createdBy = existingExp.created_by ?? existingExp.createdBy ?? "";
  const paidBy = existingExp.paid_by ?? existingExp.paidBy ?? "";
  const isOwner =
    createdBy === userId ||
    paidBy === userId ||
    (Boolean(createdBy) && userMemberIds.has(createdBy)) ||
    (Boolean(paidBy) && userMemberIds.has(paidBy));
  return { exists: true, isOwner };
}

async function checkPaymentOwnership(
  dbPool: any,
  tripId: string,
  paymentId: string,
  userId: string
): Promise<{ exists: boolean; isOwner: boolean; dbError?: boolean; row?: any }> {
  if (dbPool) {
    try {
      const result = await dbPool.query(
        `SELECT p.from_member_id, p.to_member_id, p.from_user_id, p.to_user_id,
                EXISTS (
                  SELECT 1 FROM public.trip_members tm
                  WHERE tm.trip_id = p.trip_id
                    AND (tm.user_id = $2 OR tm.id = $2)
                    AND (tm.id = p.from_member_id OR tm.id = p.to_member_id OR tm.id = p.from_user_id OR tm.id = p.to_user_id)
                ) AS is_member_owner
         FROM public.payments p
         WHERE p.id = $1 AND p.trip_id = $3
         LIMIT 1;`,
        [paymentId, userId, tripId]
      );
      if (result.rows.length === 0) return { exists: false, isOwner: true };
      const row = result.rows[0];
      const isOwner =
        row.from_user_id === userId ||
        row.to_user_id === userId ||
        row.from_member_id === userId ||
        row.to_member_id === userId ||
        Boolean(row.is_member_owner);
      return { exists: true, isOwner, row };
    } catch {
      return { exists: true, isOwner: false, dbError: true };
    }
  }

  if (!isLocalStoreAllowed()) {
    return { exists: true, isOwner: false, dbError: true };
  }

  const store = getLocalStore();
  const payment = store.payments.find((p: any) => p.id === paymentId && p.trip_id === tripId);
  if (!payment) return { exists: false, isOwner: true };
  const userMemberIds = new Set(
    store.trip_members
      .filter((m: any) => m.trip_id === tripId && (m.user_id === userId || m.id === userId))
      .map((m: any) => m.id)
  );
  const candidates = [payment.fromUserId, payment.toUserId, payment.from, payment.to, payment.from_user_id, payment.to_user_id].map((v: any) => String(v || ""));
  const isOwner = candidates.some((v: string) => v === userId) || candidates.some((v: string) => v && userMemberIds.has(v));
  return { exists: true, isOwner, row: payment };
}

function isPaymentPayloadOwnedByUser(payload: any, userId: string): boolean {
  const candidates = [payload?.fromUserId, payload?.toUserId, payload?.from, payload?.to, payload?.from_user_id, payload?.to_user_id].map((v: any) => String(v || ""));
  return candidates.some((v: string) => v === userId);
}

async function handler(req: any, res: any) {
  setCorsHeaders(res, req);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  const dbPool = getDbPool();
  const url = String(req.url || "");
  const pathname = url.split("?")[0];
  const body = parseBody(req);
  const queryAction = String(req.query?.action || body?.action || "").trim();

  // Extract tripId, resource, and itemId safely with try/catch around decodeURIComponent (Fix 5)
  let tripIdParam = String(req.query?.tripId || req.params?.tripId || "").trim();
  let resourceParam = String(req.query?.resource || req.params?.resource || "").trim().toLowerCase();
  let itemIdParam = String(req.query?.itemId || req.params?.itemId || "").trim();

  const subResourceMatch = pathname.match(
    /^\/api\/trips\/([^/?#]+)\/(expenses|payments|trip_members|members|activities|invite)(?:\/([^/?#]+))?\/?$/i
  );
  if (subResourceMatch) {
    const decodedTripId = safeDecodeUriComponent(subResourceMatch[1]);
    if (decodedTripId === null) {
      return sendJson(res, 400, { success: false, error: "Malformed URI encoding in tripId" });
    }
    tripIdParam = decodedTripId;
    resourceParam = subResourceMatch[2].toLowerCase();
    if (subResourceMatch[3]) {
      const decodedItemId = safeDecodeUriComponent(subResourceMatch[3]);
      if (decodedItemId === null) {
        return sendJson(res, 400, { success: false, error: "Malformed URI encoding in itemId" });
      }
      itemIdParam = decodedItemId;
    }
  } else if (!tripIdParam) {
    const tripMatch = pathname.match(/^\/api\/trips\/([^/?#]+)\/?$/i);
    if (tripMatch && tripMatch[1] !== "[tripId]") {
      const decodedTripId = safeDecodeUriComponent(tripMatch[1]);
      if (decodedTripId === null) {
        return sendJson(res, 400, { success: false, error: "Malformed URI encoding in tripId" });
      }
      tripIdParam = decodedTripId;
    }
  }

  const clientIp = getClientIp(req);

  // 1. Consolidated Invite Lookup: GET/POST /api/trips/invite/lookup (Fix 4 & Fix 5)
  if (
    queryAction === "invite-lookup" ||
    tripIdParam === "invite-lookup" ||
    pathname === "/api/trips/invite/lookup" ||
    pathname === "/api/trips/invite/lookup/"
  ) {
    if (req.method !== "GET" && req.method !== "POST") {
      return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
    }
    if (req.method === "POST") {
      const csrf = verifyCsrfRequest(req);
      if (!csrf.valid) {
        return sendJson(res, 403, { success: false, error: csrf.error || "CSRF validation failed" });
      }
    }

    const rawUrlCode = extractRawQueryParam(url, "code");
    const rawCode = body?.inviteCode ?? body?.code ?? (rawUrlCode !== undefined ? rawUrlCode : req.query?.code) ?? "";
    const normalized = normalizeInviteCode(rawCode);
    if ("error" in normalized) {
      return sendJson(res, 400, { success: false, error: normalized.error });
    }
    const clean = normalized.code;

    if (!clean) {
      return sendJson(res, 400, { success: false, error: "Please enter an invite code." });
    }
    if (!inviteCodeSchema.safeParse(clean).success) {
      return sendJson(res, 400, { success: false, error: "Invalid invite code format." });
    }

    // Fix 5: Per-IP AND per-code rate limiting on invite lookup
    const ipRate = await checkRateLimit(`invite_lookup_ip_${clientIp}`, 15, 5 * 60 * 1000);
    if (!ipRate.allowed) {
      logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "invite-lookup-ip", ip: clientIp });
      return sendRateLimitExceeded(
        res,
        ipRate.retryAfterSec,
        "Too many invite code lookups. Please try again later."
      );
    }
    const codeRate = await checkRateLimit(`invite_lookup_code_${clean}`, 20, 5 * 60 * 1000);
    if (!codeRate.allowed) {
      logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "invite-lookup-code", ip: clientIp });
      return sendRateLimitExceeded(
        res,
        codeRate.retryAfterSec,
        "Too many lookup attempts for this invite code. Please try again later."
      );
    }

    if (dbPool) {
      try {
        // Fix 5: Exact normalized equality only (no 'TRIP-' || or REPLACE() variants)
        const tripRes = await dbPool.query(
          `SELECT id, title, invite_expires_at,
                  (SELECT COUNT(*)::int FROM public.trip_members tm WHERE tm.trip_id = public.trips.id) AS member_count
           FROM public.trips
           WHERE invite_code IS NOT NULL
             AND TRIM(invite_code) <> ''
             AND UPPER(TRIM(invite_code)) = $1
           LIMIT 1;`,
          [clean]
        );
        const trip = tripRes.rows[0];
        if (!trip) {
          return sendJson(res, 404, {
            success: false,
            error: `Invite code '${clean}' is invalid or expired. Please check with your trip organizer.`,
          });
        }

        if (trip.invite_expires_at && new Date(trip.invite_expires_at) < new Date()) {
          return sendJson(res, 410, {
            success: false,
            error: "This invite code has expired. Please ask the trip organizer for a new one.",
          });
        }

        return sendJson(res, 200, {
          success: true,
          trip: {
            title: trip.title || "Untitled Trip",
            name: trip.title || "Untitled Trip",
            memberCount: Number(trip.member_count || 0),
          },
        });
      } catch {
        // Fix 3: Never fall back silently from Postgres to local store
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      }
    }

    if (!isLocalStoreAllowed()) {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }

    const store = getLocalStore();
    const trip = store.trips.find((t: any) => {
      const codeVal = (t.inviteCode || t.invite_code || "").trim().toUpperCase();
      return Boolean(codeVal) && codeVal === clean;
    });

    if (trip) {
      const expAt = trip.inviteExpiresAt || trip.invite_expires_at;
      if (expAt && new Date(expAt) < new Date()) {
        return sendJson(res, 410, {
          success: false,
          error: "This invite code has expired. Please ask the trip organizer for a new one.",
        });
      }
      const memberCount = store.trip_members.filter((m: any) => m.trip_id === trip.id).length;
      return sendJson(res, 200, {
        success: true,
        trip: {
          title: trip.title || trip.name || "Untitled Trip",
          name: trip.title || trip.name || "Untitled Trip",
          memberCount,
        },
      });
    }

    return sendJson(res, 404, {
      success: false,
      error: `Invite code '${clean}' is invalid or expired. Please check with your trip organizer.`,
    });
  }

  // 2. Consolidated Invite Join: POST /api/trips/invite/join (Fix 4 & Fix 5)
  if (
    queryAction === "invite-join" ||
    tripIdParam === "invite-join" ||
    pathname === "/api/trips/invite/join" ||
    pathname === "/api/trips/invite/join/"
  ) {
    if (req.method !== "POST") {
      return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
    }

    // Fix 4: Unconditionally require verified authentication; derive userId solely from session (no optional-Bearer or NODE_ENV bypass)
    const authResult = await verifyAuthRequest(req);
    if (!authResult.authorized || !authResult.userId) {
      return sendJson(res, authResult.statusCode || 401, {
        success: false,
        error: authResult.error || "Authentication token required to join a trip.",
      });
    }

    const userId = authResult.userId;
    if (!safeIdSchema.safeParse(userId).success) {
      return sendJson(res, 401, { success: false, error: "Invalid authenticated user identifier." });
    }

    const rawCode = body?.inviteCode ?? body?.code ?? "";
    const normalized = normalizeInviteCode(rawCode);
    if ("error" in normalized) {
      return sendJson(res, 400, { success: false, error: normalized.error });
    }
    const clean = normalized.code;

    if (!clean) {
      return sendJson(res, 400, { success: false, error: "Invite code is required." });
    }
    if (!inviteCodeSchema.safeParse(clean).success) {
      return sendJson(res, 400, { success: false, error: "Invalid invite code format." });
    }

    // Fix 5: Per-IP AND per-code rate limiting on invite join
    const joinIpRate = await checkRateLimit(`invite_join_ip_${clientIp}`, 10, 5 * 60 * 1000);
    if (!joinIpRate.allowed) {
      logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "invite-join-ip", ip: clientIp });
      return sendRateLimitExceeded(
        res,
        joinIpRate.retryAfterSec,
        "Too many invite join attempts. Please try again later."
      );
    }
    const joinCodeRate = await checkRateLimit(`invite_join_code_${clean}`, 20, 5 * 60 * 1000);
    if (!joinCodeRate.allowed) {
      logSecurityEvent("RATE_LIMIT_EXCEEDED", { scope: "invite-join-code", ip: clientIp });
      return sendRateLimitExceeded(
        res,
        joinCodeRate.retryAfterSec,
        "Too many join attempts for this invite code. Please try again later."
      );
    }

    if (dbPool) {
      // Fix 4: Wrap member upsert, atomic member_user_ids update, and activity insert in ONE Postgres transaction
      let client: any = null;
      let txOpen = false;
      try {
        client = await dbPool.connect();
        await client.query("BEGIN");
        txOpen = true;

        // Take name, email, phone, and verification flags strictly from the DB user row, never from req.body
        let dbUserRow: any = null;
        try {
          const authUserRes = await client.query(
            `SELECT name, email, phone, avatar_color,
                    COALESCE(email_verified, false) AS email_verified,
                    COALESCE(phone_verified, false) AS phone_verified
             FROM public.users
             WHERE id = $1
             LIMIT 1;`,
            [userId]
          );
          dbUserRow = authUserRes.rows[0] || null;
        } catch (qErr: any) {
          if (qErr?.code === "42703") {
            // Unmigrated DB without verification columns: treat email/phone as unverified
            await client.query("ROLLBACK");
            await client.query("BEGIN");
            const fallbackUserRes = await client.query(
              "SELECT name, email, phone, avatar_color FROM public.users WHERE id = $1 LIMIT 1;",
              [userId]
            );
            dbUserRow = fallbackUserRes.rows[0]
              ? { ...fallbackUserRes.rows[0], email_verified: false, phone_verified: false }
              : null;
          } else {
            throw qErr;
          }
        }

        const userName = String(dbUserRow?.name || "Traveler").trim().slice(0, 100) || "Traveler";
        const userEmail = String(dbUserRow?.email || "").trim().toLowerCase().slice(0, 160);
        const userPhone = String(dbUserRow?.phone || "").trim().slice(0, 30);
        const userAvatar = String(dbUserRow?.avatar_color || "#0F6B65").slice(0, 64);
        const verifiedEmail = dbUserRow?.email_verified ? userEmail : "";
        const verifiedPhoneLast10 = dbUserRow?.phone_verified ? normalizePhoneLast10(userPhone) : "";

        // Lock trip row with FOR UPDATE so simultaneous joins serialize cleanly without losing members
        const tripRes = await client.query(
          `SELECT * FROM public.trips
           WHERE invite_code IS NOT NULL
             AND TRIM(invite_code) <> ''
             AND UPPER(TRIM(invite_code)) = $1
           LIMIT 1
           FOR UPDATE;`,
          [clean]
        );
        const trip = tripRes.rows[0];
        if (!trip) {
          await client.query("ROLLBACK");
          txOpen = false;
          return sendJson(res, 404, {
            success: false,
            error: `Invite code '${clean}' is invalid or expired. Please check with your trip organizer.`,
          });
        }

        if (trip.invite_expires_at && new Date(trip.invite_expires_at) < new Date()) {
          await client.query("ROLLBACK");
          txOpen = false;
          return sendJson(res, 410, {
            success: false,
            error: "This invite code has expired. Please ask the trip organizer for a new one.",
          });
        }

        const existingMemberRes = await client.query(
          "SELECT * FROM public.trip_members WHERE trip_id = $1 AND (user_id = $2 OR id = $2) LIMIT 1;",
          [trip.id, userId]
        );

        let alreadyMember = false;
        let updatedMemberUserIds: string[] = Array.isArray(trip.member_user_ids) ? trip.member_user_ids : [];

        if (existingMemberRes.rows.length > 0) {
          alreadyMember = true;
        } else {
          // Claim unclaimed non-admin placeholder ONLY when authenticated user's verified DB email or phone matches exactly
          let placeholderRes: any = { rows: [] };
          if (verifiedEmail || verifiedPhoneLast10) {
            placeholderRes = await client.query(
              `SELECT tm.* FROM public.trip_members tm
               WHERE tm.trip_id = $1
                 AND LOWER(COALESCE(tm.role, 'participant')) NOT IN ('owner', 'admin')
                 AND NOT EXISTS (
                   SELECT 1 FROM public.users u
                   WHERE u.id = tm.user_id AND u.id <> $4
                 )
                 AND (
                   ($2 <> '' AND LOWER(TRIM(COALESCE(tm.email, ''))) = $2)
                   OR ($3 <> '' AND LENGTH(REGEXP_REPLACE(COALESCE(tm.phone, ''), '\\D', '', 'g')) >= 10
                       AND RIGHT(REGEXP_REPLACE(COALESCE(tm.phone, ''), '\\D', '', 'g'), 10) = $3)
                 )
               LIMIT 1;`,
              [trip.id, verifiedEmail, verifiedPhoneLast10, userId]
            );
          }

          if (placeholderRes.rows.length > 0) {
            const ph = placeholderRes.rows[0];
            await client.query(
              `UPDATE public.trip_members
               SET user_id = $1,
                   name = COALESCE(NULLIF(name, 'Traveler'), $2),
                   avatar_color = COALESCE(avatar_color, $3),
                   phone = COALESCE(phone, $4),
                   email = COALESCE(email, $5),
                   status = 'active'
               WHERE id = $6 AND trip_id = $7;`,
              [userId, userName, userAvatar, userPhone || null, userEmail || null, ph.id, trip.id]
            );
          } else {
            // Never use userId as the global trip_members primary key: a user who
            // already owns/joined another trip already has a row with id = userId,
            // which made this conditional upsert silently skip the insert.
            const memberRowId = generateTripMemberId();
            await client.query(
              `INSERT INTO public.trip_members (
                id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
              ) VALUES ($1, $2, $3, $4, 'participant', $5, $6, $7, NOW(), 'active');`,
              [memberRowId, trip.id, userId, userName, userAvatar, userPhone || null, userEmail || null]
            );
          }

          // Atomic SQL JSONB update of member_user_ids (never overwrites concurrent joiners)
          const updatedTripRes = await client.query(
            `UPDATE public.trips
             SET member_user_ids = CASE
                   WHEN COALESCE(member_user_ids, '[]'::jsonb) @> to_jsonb($1::text)
                   THEN COALESCE(member_user_ids, '[]'::jsonb)
                   ELSE COALESCE(member_user_ids, '[]'::jsonb) || to_jsonb($1::text)
                 END,
                 updated_at = NOW()
             WHERE id = $2
             RETURNING member_user_ids;`,
            [userId, trip.id]
          );
          if (Array.isArray(updatedTripRes.rows[0]?.member_user_ids)) {
            updatedMemberUserIds = updatedTripRes.rows[0].member_user_ids;
          }

          await client.query(
            `INSERT INTO public.activities (id, trip_id, ts, user_name, action, detail, actor_id, created_at)
             VALUES ($1, $2, $3, $4, 'joined', $5, $6, NOW());`,
            [
              `act_${crypto.randomUUID()}`,
              trip.id,
              new Date().toISOString(),
              userName,
              `${userName} joined the trip via invite code`,
              userId,
            ]
          );
        }

        await client.query("COMMIT");
        txOpen = false;

        const [membersRes, expensesRes, paymentsRes, activitiesRes] = await Promise.all([
          dbPool.query(
            `SELECT tm.*, NULLIF(best_avatar.avatar_url, '') AS avatar_url
             FROM public.trip_members tm
             ${MEMBER_AVATAR_LATERAL_JOIN}
             WHERE tm.trip_id = $1
             ORDER BY tm.joined_at ASC;`,
            [trip.id]
          ),
          dbPool.query(
            "SELECT * FROM public.expenses WHERE trip_id = $1 AND COALESCE(deleted, false) = false ORDER BY created_at DESC;",
            [trip.id]
          ),
          dbPool.query("SELECT * FROM public.payments WHERE trip_id = $1 ORDER BY created_at DESC;", [trip.id]),
          dbPool.query("SELECT * FROM public.activities WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 50;", [trip.id]),
        ]);

        return sendJson(res, 200, {
          success: true,
          alreadyMember,
          tripId: trip.id,
          trip: {
            id: trip.id,
            title: trip.title,
            location: trip.location || trip.destination || "",
            destination: trip.destination || trip.location || "",
            startDate: trip.start_date,
            endDate: trip.end_date,
            currency: trip.currency || "INR",
            status: trip.status || "ACTIVE",
            ownerId: trip.owner_id,
            ownerName: trip.owner_name,
            inviteCode: trip.invite_code,
            inviteExpiresAt: trip.invite_expires_at,
            memberUserIds: updatedMemberUserIds,
            createdAt: trip.created_at,
            members: membersRes.rows,
            expenses: expensesRes.rows,
            payments: paymentsRes.rows,
            activities: activitiesRes.rows,
          },
        });
      } catch (err: any) {
        if (client && txOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {}
        }
        console.warn("PostgreSQL join transaction error:", err?.message || err);
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      } finally {
        if (client && typeof client.release === "function") {
          client.release();
        }
      }
    }

    if (!isLocalStoreAllowed()) {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }

    const store = getLocalStore();
    const localUser = store.users.find((u) => u.id === userId);
    const userName = String(localUser?.name || "Traveler").trim().slice(0, 100) || "Traveler";
    const userEmail = String(localUser?.email || "").trim().toLowerCase().slice(0, 160);
    const userPhone = String(localUser?.phone || "").trim().slice(0, 30);
    const userAvatar = String(localUser?.avatar_color || "#0F6B65").slice(0, 64);
    const verifiedEmail = localUser?.email_verified ? userEmail : "";
    const verifiedPhoneLast10 = localUser?.phone_verified ? normalizePhoneLast10(userPhone) : "";

    const trip = store.trips.find((t: any) => {
      const codeVal = (t.inviteCode || t.invite_code || "").trim().toUpperCase();
      return Boolean(codeVal) && codeVal === clean;
    });
    if (!trip) {
      return sendJson(res, 404, {
        success: false,
        error: `Invite code '${clean}' is invalid or expired. Please check with your trip organizer.`,
      });
    }
    const expAt = trip.inviteExpiresAt || trip.invite_expires_at;
    if (expAt && new Date(expAt) < new Date()) {
      return sendJson(res, 410, {
        success: false,
        error: "This invite code has expired. Please ask the trip organizer for a new one.",
      });
    }

    const isAlready = store.trip_members.some(
      (m: any) => m.trip_id === trip.id && (m.user_id === userId || m.id === userId)
    );
    if (!isAlready) {
      const placeholder =
        verifiedEmail || verifiedPhoneLast10
          ? store.trip_members.find((m: any) => {
              if (m.trip_id !== trip.id) return false;
              const r = String(m.role || "participant").toLowerCase();
              if (r === "owner" || r === "admin") return false;
              const claimedByOther = store.users.some((u) => u.id === m.user_id && u.id !== userId);
              if (claimedByOther) return false;
              const emailMatches = Boolean(verifiedEmail && m.email && emailsMatch(m.email, verifiedEmail));
              const phoneMatches = Boolean(
                verifiedPhoneLast10 && m.phone && normalizePhoneLast10(m.phone) === verifiedPhoneLast10
              );
              return emailMatches || phoneMatches;
            })
          : undefined;

      if (placeholder) {
        placeholder.user_id = userId;
        if (!placeholder.name || placeholder.name === "Traveler") placeholder.name = userName;
        placeholder.status = "active";
      } else {
        store.trip_members.push({
          id: generateTripMemberId(),
          trip_id: trip.id,
          user_id: userId,
          name: userName,
          role: "participant",
          avatar_color: userAvatar,
          phone: userPhone,
          email: userEmail,
          joined_at: new Date().toISOString(),
          status: "active",
        });
      }

      if (!Array.isArray(trip.memberUserIds)) trip.memberUserIds = [];
      if (!trip.memberUserIds.includes(userId)) trip.memberUserIds.push(userId);
      if (!Array.isArray(trip.member_user_ids)) trip.member_user_ids = [...trip.memberUserIds];
      if (!trip.member_user_ids.includes(userId)) trip.member_user_ids.push(userId);

      store.activities.push({
        id: `act_${crypto.randomUUID()}`,
        trip_id: trip.id,
        ts: new Date().toISOString(),
        user_name: userName,
        action: "joined",
        detail: `${userName} joined the trip via invite code`,
        actor_id: userId,
      });
      saveLocalStore(store);
    }

    return sendJson(res, 200, {
      success: true,
      alreadyMember: isAlready,
      tripId: trip.id,
      trip: {
        ...trip,
        members: enrichLocalTripMembers(
          store.trip_members.filter((m: any) => m.trip_id === trip.id)
        ),
        expenses: store.expenses.filter((e: any) => e.trip_id === trip.id && !e.deleted),
        payments: store.payments.filter((p: any) => p.trip_id === trip.id),
        activities: store.activities.filter((a: any) => a.trip_id === trip.id),
      },
    });
  }

  // All remaining routes require authentication; derive userId exclusively from the verified token
  const authResult = await verifyAuthRequest(req);
  if (!authResult.authorized || !authResult.userId) {
    return sendJson(res, authResult.statusCode || 401, {
      success: false,
      error: authResult.error || "Authentication required",
    });
  }

  const userId = authResult.userId;

  if (!dbPool && !isLocalStoreAllowed()) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  // 3. Handle Smart User-Member Linking: POST /api/trips/link-members
  if (
    queryAction === "link-members" ||
    tripIdParam === "link-members" ||
    pathname.includes("/api/trips/link-members")
  ) {
    if (dbPool) {
      try {
        let userRow: any = null;
        try {
          const userRes = await dbPool.query(
            `SELECT name, email, phone,
                    COALESCE(email_verified, false) AS email_verified,
                    COALESCE(phone_verified, false) AS phone_verified
             FROM public.users
             WHERE id = $1
             LIMIT 1;`,
            [userId]
          );
          userRow = userRes.rows[0] || null;
        } catch (qErr: any) {
          if (qErr?.code === "42703") {
            return sendJson(res, 200, { success: true, linkedTripsCount: 0, linkedMembersCount: 0 });
          }
          throw qErr;
        }

        if (!userRow) {
          return sendJson(res, 200, { success: true, linkedTripsCount: 0, linkedMembersCount: 0 });
        }

        const email = userRow.email_verified ? String(userRow.email || "").trim().toLowerCase() : "";
        const phone = userRow.phone_verified ? String(userRow.phone || "").trim() : "";
        const name = String(userRow.name || "Traveler").trim();

        if (!email && !normalizePhoneLast10(phone)) {
          return sendJson(res, 200, { success: true, linkedTripsCount: 0, linkedMembersCount: 0 });
        }

        const result = await linkUserToTripMembersInDb(dbPool, userId, email, phone, name, {
          emailVerified: Boolean(userRow.email_verified),
          phoneVerified: Boolean(userRow.phone_verified),
        });

        return sendJson(res, 200, {
          success: true,
          linkedTripsCount: result.linkedTripsCount,
          linkedMembersCount: result.linkedMembersCount,
        });
      } catch (err: any) {
        console.warn("Error in /api/trips/link-members:", err?.message || err);
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      }
    }

    const store = getLocalStore();
    const localUser = store.users.find((u) => u.id === userId);
    if (!localUser) {
      return sendJson(res, 200, { success: true, linkedTripsCount: 0, linkedMembersCount: 0 });
    }
    const result = await linkUserToTripMembersInDb(null, userId, localUser.email, localUser.phone, localUser.name, {
      emailVerified: Boolean(localUser.email_verified),
      phoneVerified: Boolean(localUser.phone_verified),
    });
    return sendJson(res, 200, {
      success: true,
      linkedTripsCount: result.linkedTripsCount,
      linkedMembersCount: result.linkedMembersCount,
    });
  }

  // 4. Create or Upsert Trip: POST /api/trips (or POST/PUT /api/trips/:tripId without sub-resource)
  if (
    !resourceParam &&
    (queryAction === "trips-root" ||
      tripIdParam === "trips-root" ||
      pathname === "/api/trips" ||
      pathname === "/api/trips/" ||
      req.method === "POST" ||
      req.method === "PUT")
  ) {
    const trip = body?.trip || body || {};
    const targetTripId = String(
      (tripIdParam && tripIdParam !== "trips-root" ? tripIdParam : "") || trip.id || body?.tripId || ""
    ).trim();

    if (!targetTripId || !safeIdSchema.safeParse(targetTripId).success) {
      return sendJson(res, 400, { success: false, error: "Valid trip id is required" });
    }
    if (trip.id && trip.id !== targetTripId) {
      return sendJson(res, 400, { success: false, error: "Trip ID mismatch in payload" });
    }
    const tripValidationErr = validateTripPayload(trip);
    if (tripValidationErr) {
      return sendJson(res, 400, { success: false, error: tripValidationErr });
    }

    let tripExists = false;
    let existingOwnerId = "";
    let existingMemberUserIds: string[] = [];
    if (dbPool) {
      try {
        const existsRes = await dbPool.query(
          "SELECT id, owner_id, member_user_ids FROM public.trips WHERE id = $1 LIMIT 1;",
          [targetTripId]
        );
        if (existsRes.rows.length > 0) {
          tripExists = true;
          existingOwnerId = existsRes.rows[0].owner_id || "";
          existingMemberUserIds = Array.isArray(existsRes.rows[0].member_user_ids)
            ? existsRes.rows[0].member_user_ids
            : [];
        }
      } catch {
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      }
    } else {
      const store = getLocalStore();
      const existingTrip = store.trips.find((t: any) => t.id === targetTripId);
      if (existingTrip) {
        tripExists = true;
        existingOwnerId = existingTrip.owner_id || existingTrip.ownerId || "";
        existingMemberUserIds = Array.isArray(existingTrip.memberUserIds) ? existingTrip.memberUserIds : [];
      }
    }

    let canManageTripRoles = true;
    if (!tripExists) {
      if (trip.ownerId && trip.ownerId !== userId) {
        logSecurityEvent("PERMISSION_DENIED", {
          scope: "create-trip-owner-mismatch",
          userId,
          tripId: targetTripId,
          ip: clientIp,
        });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: Cannot create a trip owned by another user.",
        });
      }
    } else {
      const authCheck = await checkTripAuthorization(targetTripId, userId, dbPool);
      if (authCheck.dbError) {
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      }
      if (!authCheck.canAccess) {
        logSecurityEvent("PERMISSION_DENIED", {
          scope: "update-trip",
          userId,
          tripId: targetTripId,
          ip: clientIp,
        });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: You are not a member of this trip.",
        });
      }
      if (authCheck.role === "viewer") {
        logSecurityEvent("PERMISSION_DENIED", {
          scope: "viewer-write-trip",
          userId,
          tripId: targetTripId,
          ip: clientIp,
        });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: Viewers have read-only access to this trip.",
        });
      }
      canManageTripRoles = Boolean(authCheck.isOwner || authCheck.role === "admin" || authCheck.role === "owner");
    }

    const effectiveOwnerId = !tripExists ? userId : existingOwnerId || userId;
    const memberUserIds = Array.from(
      new Set(
        [
          effectiveOwnerId,
          userId,
          ...(canManageTripRoles ? [] : existingMemberUserIds),
          ...(canManageTripRoles ? trip.memberUserIds || trip.member_user_ids || [] : []),
          ...(canManageTripRoles ? (trip.members || []).map((m: any) => m.userId || m.user_id || m.id) : []),
        ].filter(Boolean)
      )
    );

    if (dbPool) {
      const client = await dbPool.connect();
      let txOpen = false;
      try {
        await client.query("BEGIN");
        txOpen = true;

        if (!tripExists) {
          const insertRes = await client.query(
            `INSERT INTO public.trips (
              id, title, location, destination, start_date, end_date, currency, status,
              owner_id, owner_name, member_user_ids, invite_code, invite_expires_at, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, NOW(), NOW()
            )
            ON CONFLICT (id) DO NOTHING
            RETURNING id;`,
            [
              targetTripId,
              trip.title || trip.name || "Untitled Trip",
              trip.location || trip.destination || "Destination",
              trip.destination || trip.location || "Destination",
              trip.startDate || trip.start_date || new Date().toISOString().split("T")[0],
              trip.endDate || trip.end_date || new Date().toISOString().split("T")[0],
              trip.currency || "INR",
              trip.status || "ACTIVE",
              effectiveOwnerId,
              trip.ownerName || trip.owner_name || "Traveler",
              JSON.stringify(memberUserIds),
              trip.inviteCode || trip.invite_code || generateSecureInviteCode(),
              trip.inviteExpiresAt || trip.invite_expires_at || getDefaultInviteExpiryIso(),
            ]
          );
          if (insertRes.rows.length === 0) {
            await client.query("ROLLBACK");
            txOpen = false;
            return sendJson(res, 409, { success: false, error: "Trip already exists." });
          }
        } else if (canManageTripRoles) {
          await client.query(
            `UPDATE public.trips
             SET title = $1,
                 location = $2,
                 destination = $3,
                 start_date = $4,
                 end_date = $5,
                 currency = $6,
                 status = $7,
                 member_user_ids = $8::jsonb,
                 updated_at = NOW()
             WHERE id = $9;`,
            [
              trip.title || trip.name || "Untitled Trip",
              trip.location || trip.destination || "Destination",
              trip.destination || trip.location || "Destination",
              trip.startDate || trip.start_date || new Date().toISOString().split("T")[0],
              trip.endDate || trip.end_date || new Date().toISOString().split("T")[0],
              trip.currency || "INR",
              trip.status || "ACTIVE",
              JSON.stringify(memberUserIds),
              targetTripId,
            ]
          );
        }

        if (canManageTripRoles && Array.isArray(trip.members)) {
          for (const member of trip.members) {
            if (!member) continue;
            const desiredMemId =
              member.id || member.userId || member.user_id || generateTripMemberId();
            const memberUserId = member.userId || member.user_id || desiredMemId;
            const memId = await resolveTripMemberRowId(
              client,
              targetTripId,
              desiredMemId,
              memberUserId
            );
            await client.query(
              `INSERT INTO public.trip_members (
                id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9)
              ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                role = EXCLUDED.role,
                avatar_color = EXCLUDED.avatar_color,
                phone = EXCLUDED.phone,
                email = EXCLUDED.email,
                status = EXCLUDED.status
              WHERE public.trip_members.trip_id = EXCLUDED.trip_id;`,
              [
                memId,
                targetTripId,
                memberUserId,
                member.name || "Member",
                member.role || "participant",
                member.avatarColor || member.avatar_color || "#0F6B65",
                member.phone || "",
                member.email || "",
                member.status || "active",
              ]
            );
          }
        }

        if (Array.isArray(trip.expenses)) {
          for (const exp of trip.expenses) {
            if (!exp || !exp.id) continue;
            if (!canManageTripRoles) {
              const ownership = await checkExpenseOwnership(client, targetTripId, exp.id, userId);
              if (ownership.dbError) {
                await client.query("ROLLBACK");
                txOpen = false;
                return sendJson(res, 503, { success: false, error: "Database unavailable" });
              }
              if (ownership.exists && !ownership.isOwner) continue;
            }
            await upsertExpenseInDb(client, targetTripId, exp, userId);
          }
        }

        if (Array.isArray(trip.payments)) {
          for (const pay of trip.payments) {
            if (!pay || !pay.id) continue;
            await upsertPaymentInDb(client, targetTripId, pay);
          }
        }

        if (Array.isArray(trip.activities)) {
          for (const act of trip.activities) {
            if (!act || !act.id) continue;
            await insertActivityInDb(client, targetTripId, act, userId);
          }
        }

        await client.query("COMMIT");
        txOpen = false;
        return sendJson(res, 200, { success: true, tripId: targetTripId });
      } catch (err) {
        if (txOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {}
        }
        console.error("Error upserting trip:", err);
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      } finally {
        client.release();
      }
    }

    const store = getLocalStore();
    const idx = store.trips.findIndex((t: any) => t.id === targetTripId);
    if (idx < 0) {
      const localTripRecord = {
        ...trip,
        id: targetTripId,
        owner_id: effectiveOwnerId,
        ownerId: effectiveOwnerId,
        memberUserIds,
        member_user_ids: memberUserIds,
        inviteCode: trip.inviteCode || trip.invite_code || generateSecureInviteCode(),
        invite_code: trip.inviteCode || trip.invite_code || generateSecureInviteCode(),
        inviteExpiresAt: trip.inviteExpiresAt || trip.invite_expires_at || getDefaultInviteExpiryIso(),
        invite_expires_at: trip.inviteExpiresAt || trip.invite_expires_at || getDefaultInviteExpiryIso(),
      };
      store.trips.push(localTripRecord);
    } else if (canManageTripRoles) {
      store.trips[idx] = {
        ...store.trips[idx],
        title: trip.title ?? trip.name ?? store.trips[idx].title,
        location: trip.location ?? store.trips[idx].location,
        destination: trip.destination ?? store.trips[idx].destination,
        startDate: trip.startDate ?? store.trips[idx].startDate,
        endDate: trip.endDate ?? store.trips[idx].endDate,
        currency: trip.currency ?? store.trips[idx].currency,
        status: trip.status ?? store.trips[idx].status,
        id: targetTripId,
        owner_id: effectiveOwnerId,
        ownerId: effectiveOwnerId,
        memberUserIds,
        member_user_ids: memberUserIds,
      };
    }
    if (canManageTripRoles && Array.isArray(trip.members)) {
      for (const member of trip.members) {
        if (!member) continue;
        const desiredMemId =
          member.id || member.userId || member.user_id || generateTripMemberId();
        const memberUserId = member.userId || member.user_id || desiredMemId;
        const resolved = resolveLocalTripMemberRow(
          store,
          targetTripId,
          desiredMemId,
          memberUserId
        );
        const memId = resolved.id;
        const rec = {
          id: memId,
          trip_id: targetTripId,
          user_id: memberUserId,
          name: member.name || "Member",
          role: member.role || "participant",
          avatar_color: member.avatarColor || member.avatar_color || "#0F6B65",
          phone: member.phone || "",
          email: member.email || "",
          status: member.status || "active",
          joined_at: new Date().toISOString(),
        };
        if (resolved.index >= 0) store.trip_members[resolved.index] = { ...store.trip_members[resolved.index], ...rec };
        else store.trip_members.push(rec);
      }
    }
    saveLocalStore(store);

    return sendJson(res, 200, { success: true, tripId: targetTripId });
  }

  const tripId = tripIdParam;
  if (!tripId || !safeIdSchema.safeParse(tripId).success) {
    return sendJson(res, 400, { success: false, error: "Valid tripId is required" });
  }

  // Verify the caller is a member of the trip before any read or write
  const authCheck = await checkTripAuthorization(tripId, userId, dbPool);
  if (authCheck.dbError) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }
  if (!authCheck.canAccess) {
    if (authCheck.tripExists === false) {
      return sendJson(res, 404, { success: false, error: "Trip not found" });
    }
    logSecurityEvent("PERMISSION_DENIED", {
      scope: "trip-access",
      userId,
      tripId,
      method: req.method,
      resource: resourceParam || "trip",
      ip: clientIp,
    });
    return sendJson(res, 403, {
      success: false,
      error: "Access denied. You are not a member of this trip.",
    });
  }

  const isTripAdmin = Boolean(authCheck.isOwner || authCheck.role === "admin" || authCheck.role === "owner");

  // 5. Handle Sub-resource Endpoints: /api/trips/:tripId/(expenses|payments|trip_members|members|activities|invite)
  if (resourceParam) {
    if (authCheck.role === "viewer" && req.method !== "GET") {
      logSecurityEvent("PERMISSION_DENIED", {
        scope: "viewer-write-resource",
        userId,
        tripId,
        resource: resourceParam,
        ip: clientIp,
      });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: Viewers have read-only access to this trip.",
      });
    }

    // 5A. EXPENSES
    if (resourceParam === "expenses") {
      if (req.method === "POST" || req.method === "PUT") {
        const expense = body?.expense || body || {};
        const expenseId = String(itemIdParam || expense.id || "").trim();
        if (!expenseId || !safeIdSchema.safeParse(expenseId).success) {
          return sendJson(res, 400, { success: false, error: "Valid expense id is required" });
        }
        expense.id = expenseId;
        const expErr = validateExpensePayload(expense);
        if (expErr) {
          return sendJson(res, 400, { success: false, error: expErr });
        }

        // Postgres path enforces ownership inside the upsert itself
        // (atomic check-and-write, one fewer round trip). Local-store mode
        // keeps the explicit pre-check below.
        if (!isTripAdmin && !dbPool) {
          const ownership = await checkExpenseOwnership(dbPool, tripId, expenseId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "edit-others-expense",
              userId,
              tripId,
              expenseId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only edit their own expenses.",
            });
          }
        }

        if (dbPool) {
          try {
            const saved = await upsertExpenseInDb(
              dbPool,
              tripId,
              expense,
              userId,
              isTripAdmin ? null : userId
            );
            if (!saved) {
              if (!isTripAdmin) {
                logSecurityEvent("PERMISSION_DENIED", {
                  scope: "edit-others-expense",
                  userId,
                  tripId,
                  expenseId,
                  ip: clientIp,
                });
                return sendJson(res, 403, {
                  success: false,
                  error: "Access denied: Participants can only edit their own expenses.",
                });
              }
              return sendJson(res, 409, {
                success: false,
                error: "Expense ID is already in use by another trip.",
              });
            }
            if (body?.activity) {
              try {
                await insertActivityInDb(dbPool, tripId, body.activity, userId);
              } catch (actErr: any) {
                // The expense itself is saved; a failed audit-log write must
                // not tell the client the save failed (which caused retries).
                console.warn("Activity log failed after expense save:", actErr?.message || actErr);
              }
            }
            return sendJson(res, 200, { success: true, expenseId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        const safePayload = {
          ...expense,
          trip_id: tripId,
          created_by: userId,
          createdBy: userId,
          receiptUrl: sanitizeReceiptUrl(expense.receiptUrl),
        };
        const idx = store.expenses.findIndex((e: any) => e.id === expenseId && e.trip_id === tripId);
        if (idx >= 0) store.expenses[idx] = { ...store.expenses[idx], ...safePayload };
        else store.expenses.push(safePayload);
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, expenseId });
      }

      if (req.method === "DELETE") {
        const expenseId = String(itemIdParam || req.query?.expenseId || body?.expenseId || body?.id || "").trim();
        if (!expenseId || !safeIdSchema.safeParse(expenseId).success) {
          return sendJson(res, 400, { success: false, error: "Valid expenseId is required" });
        }

        if (!isTripAdmin) {
          const ownership = await checkExpenseOwnership(dbPool, tripId, expenseId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "delete-others-expense",
              userId,
              tripId,
              expenseId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only delete their own expenses.",
            });
          }
        }

        if (dbPool) {
          try {
            await dbPool.query(
              "UPDATE public.expenses SET deleted = true, deleted_at = NOW() WHERE id = $1 AND trip_id = $2;",
              [expenseId, tripId]
            );
            if (body?.activity) {
              await insertActivityInDb(dbPool, tripId, body.activity, userId);
            }
            return sendJson(res, 200, { success: true, expenseId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        store.expenses = store.expenses.map((e: any) =>
          e.id === expenseId && e.trip_id === tripId ? { ...e, deleted: true } : e
        );
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, expenseId });
      }
    }

    // 5B. PAYMENTS
    if (resourceParam === "payments") {
      if (req.method === "POST" || req.method === "PUT") {
        const payment = body?.payment || body || {};
        const paymentId = String(itemIdParam || payment.id || "").trim();
        if (!paymentId || !safeIdSchema.safeParse(paymentId).success) {
          return sendJson(res, 400, { success: false, error: "Valid payment id is required" });
        }
        payment.id = paymentId;
        const payErr = validatePaymentPayload(payment);
        if (payErr) {
          return sendJson(res, 400, { success: false, error: payErr });
        }

        if (!isTripAdmin) {
          const ownership = await checkPaymentOwnership(dbPool, tripId, paymentId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "edit-others-payment",
              userId,
              tripId,
              paymentId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only modify payments they are involved in.",
            });
          }
          if (!ownership.exists && !isPaymentPayloadOwnedByUser(payment, userId)) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "create-payment-not-involved",
              userId,
              tripId,
              paymentId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only record payments they are involved in.",
            });
          }

          // A debtor must not be able to confirm their own pending payment.
          // Only the creditor (or an admin) may flip the status to confirmed.
          const nextStatus = String(payment.status || "").toLowerCase();
          if (
            ownership.exists &&
            (nextStatus === "confirmed" || nextStatus === "paid" || nextStatus === "completed" || nextStatus === "settled") &&
            !(await isPaymentCreditorForUser(
              dbPool,
              tripId,
              [
                ownership.row?.to_member_id,
                ownership.row?.to_user_id,
                ownership.row?.toMemberId,
                ownership.row?.toUserId,
                ownership.row?.to,
              ],
              userId
            ))
          ) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "confirm-payment-not-creditor",
              userId,
              tripId,
              paymentId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Only the payment receiver can confirm a payment.",
            });
          }
        }

        if (dbPool) {
          try {
            await upsertPaymentInDb(dbPool, tripId, payment);
            if (body?.activity) {
              await insertActivityInDb(dbPool, tripId, body.activity, userId);
            }
            return sendJson(res, 200, { success: true, paymentId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        const idx = store.payments.findIndex((p: any) => p.id === paymentId && p.trip_id === tripId);
        if (idx >= 0) store.payments[idx] = { ...store.payments[idx], ...payment, trip_id: tripId };
        else store.payments.push({ ...payment, trip_id: tripId });
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, paymentId });
      }

      if (req.method === "DELETE") {
        const paymentId = String(itemIdParam || req.query?.paymentId || body?.paymentId || body?.id || "").trim();
        if (!paymentId || !safeIdSchema.safeParse(paymentId).success) {
          return sendJson(res, 400, { success: false, error: "Valid paymentId is required" });
        }

        if (!isTripAdmin) {
          const ownership = await checkPaymentOwnership(dbPool, tripId, paymentId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "delete-others-payment",
              userId,
              tripId,
              paymentId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only delete payments they are involved in.",
            });
          }
        }

        if (dbPool) {
          try {
            await dbPool.query("DELETE FROM public.payments WHERE id = $1 AND trip_id = $2;", [paymentId, tripId]);
            return sendJson(res, 200, { success: true, paymentId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        store.payments = store.payments.filter((p: any) => !(p.id === paymentId && p.trip_id === tripId));
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, paymentId });
      }
    }

    // 5C. TRIP_MEMBERS / MEMBERS
    if (resourceParam === "trip_members" || resourceParam === "members") {
      if (req.method === "POST" || req.method === "PUT") {
        const member = body?.member || body || {};
        const desiredMemId = String(itemIdParam || member.id || member.userId || generateTripMemberId()).trim();
        if (!safeIdSchema.safeParse(desiredMemId).success) {
          return sendJson(res, 400, { success: false, error: "Valid member id is required" });
        }
        const memErr = validateMemberPayload(member);
        if (memErr) {
          return sendJson(res, 400, { success: false, error: memErr });
        }
        const requestedRole = String(member.role || "participant").toLowerCase();

        if (!isTripAdmin && (requestedRole === "admin" || requestedRole === "owner")) {
          logSecurityEvent("PERMISSION_DENIED", {
            scope: "promote-member-role",
            userId,
            tripId,
            ip: clientIp,
          });
          return sendJson(res, 403, {
            success: false,
            error: "Access denied: Participants cannot promote members to admin.",
          });
        }

        let resolvedUserId = String(member.userId || member.user_id || desiredMemId).trim();
        let resolvedName = member.name || "Member";
        const memberPhone = String(member.phone || "").trim();
        const memberEmail = String(member.email || "").trim();

        if (dbPool) {
          try {
            const existingRes = await dbPool.query(
              "SELECT id, user_id, role FROM public.trip_members WHERE id = $1 AND trip_id = $2 LIMIT 1;",
              [desiredMemId, tripId]
            );
            let existingMember = existingRes.rows[0] || null;

            if (
              !isTripAdmin &&
              !existingMember &&
              (resolvedUserId === userId || desiredMemId === userId)
            ) {
              // A non-admin may be updating their own row using a stale/colliding id.
              // Only when the request actually targets their own account — otherwise
              // this is a manual add of someone new, which is admin-only below.
              const ownRes = await dbPool.query(
                "SELECT id, user_id, role FROM public.trip_members WHERE trip_id = $1 AND user_id = $2 LIMIT 1;",
                [tripId, userId]
              );
              existingMember = ownRes.rows[0] || null;
            }

            if (!isTripAdmin) {
              if (existingMember) {
                const ownsRow =
                  String(existingMember.user_id || "") === userId ||
                  String(existingMember.id || "") === userId;
                if (!ownsRow) {
                  logSecurityEvent("PERMISSION_DENIED", {
                    scope: "update-other-member",
                    userId,
                    tripId,
                    memberId: desiredMemId,
                    ip: clientIp,
                  });
                  return sendJson(res, 403, {
                    success: false,
                    error: "Access denied: You can only edit your own member profile.",
                  });
                }
                // Prevent privilege escalation / row hijacking: non-admins cannot rebind identity or role.
                resolvedUserId = String(existingMember.user_id || existingMember.id || userId);
              } else {
                // Creating a new member row (manual add) is admin-only. Non-admins
                // may only update their existing row (handled above).
                logSecurityEvent("PERMISSION_DENIED", {
                  scope: "create-member-non-admin",
                  userId,
                  tripId,
                  memberId: desiredMemId,
                  ip: clientIp,
                });
                return sendJson(res, 403, {
                  success: false,
                  error: "Access denied: Only trip admins can add members manually.",
                });
              }
            }

            if (
              (memberPhone || memberEmail) &&
              (!member.userId || member.userId === member.id || !existingMember)
            ) {
              try {
                // Targeted lookup instead of scanning the whole users table.
                // Email: verified users whose trimmed/lowercased email equals
                // the member's (same rule as emailsMatch). Phone: verified
                // users whose last-10 digits equal the member's.
                // Both placeholders always stay in the SQL: binding two
                // parameters to a statement that conditionally omits one
                // fails with 08P01 and surfaced as a 503. An empty value
                // simply matches nothing.
                const usersRes = await dbPool.query(
                  `SELECT id, name, email, phone, COALESCE(email_verified, false) AS email_verified, COALESCE(phone_verified, false) AS phone_verified
                   FROM public.users u
                   WHERE (
                       COALESCE(u.email_verified, false) = true
                       AND u.email IS NOT NULL AND u.email <> ''
                       AND $1 <> ''
                       AND LOWER(TRIM(u.email)) = LOWER(TRIM($1::text))
                     ) OR (
                       COALESCE(u.phone_verified, false) = true
                       AND u.phone IS NOT NULL
                       AND $2 <> ''
                       AND RIGHT(regexp_replace(u.phone, '\\D', '', 'g'), 10)
                           = RIGHT(regexp_replace($2::text, '\\D', '', 'g'), 10)
                     )
                   LIMIT 1;`,
                  [memberEmail || "", memberPhone || ""]
                );
                const matchedUser = usersRes.rows[0] || null;
                if (matchedUser) {
                  // Only admins may bind a row to a different verified user.
                  if (isTripAdmin || matchedUser.id === userId) {
                    resolvedUserId = matchedUser.id;
                  }
                  const currentName = resolvedName.trim();
                  if (
                    !currentName ||
                    currentName.toLowerCase() === "member" ||
                    currentName.toLowerCase() === "traveler" ||
                    currentName.toLowerCase() === "guest"
                  ) {
                    resolvedName = matchedUser.name || resolvedName;
                  }
                }
              } catch (qErr: any) {
                if (qErr?.code !== "42703") {
                  throw qErr;
                }
              }
            }

            // Final guard: never allow non-admin identity rebinding on an existing row.
            if (!isTripAdmin && existingMember) {
              resolvedUserId = String(existingMember.user_id || existingMember.id || userId);
            }
            if (
              isTripAdmin &&
              !member.userId &&
              !member.user_id &&
              existingMember?.user_id
            ) {
              // Admin edits that omit userId must not wipe an existing account link.
              resolvedUserId = String(existingMember.user_id);
            }

            const safeRole =
              !isTripAdmin
                ? (existingMember?.role || "participant")
                : (member.role || "participant");

            // trip_members.id is a global PRIMARY KEY. Resolve a row id that is
            // safe for this trip so a colliding id never turns the upsert into a
            // silent no-op (which left newly added/joined members invisible).
            let persistedMemId = await resolveTripMemberRowId(
              dbPool,
              tripId,
              desiredMemId,
              resolvedUserId
            );
            const upsertMemberSql = `INSERT INTO public.trip_members (
                id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9)
              ON CONFLICT (id) DO UPDATE SET
                user_id = CASE WHEN $10::boolean THEN EXCLUDED.user_id ELSE public.trip_members.user_id END,
                name = EXCLUDED.name,
                role = CASE WHEN $10::boolean THEN EXCLUDED.role ELSE public.trip_members.role END,
                avatar_color = EXCLUDED.avatar_color,
                phone = EXCLUDED.phone,
                email = EXCLUDED.email,
                status = EXCLUDED.status
              WHERE public.trip_members.trip_id = EXCLUDED.trip_id;`;
            const upsertParams = [
              persistedMemId,
              tripId,
              resolvedUserId,
              resolvedName,
              safeRole,
              member.avatarColor || member.avatar_color || "#0F6B65",
              memberPhone,
              memberEmail,
              member.status || "active",
              isTripAdmin,
            ];
            let memberWriteRes = await dbPool.query(upsertMemberSql, upsertParams);
            if (memberWriteRes && memberWriteRes.rowCount === 0) {
              // Lost a race with another trip taking the desired id: retry once
              // with a freshly minted global member id.
              persistedMemId = generateTripMemberId();
              upsertParams[0] = persistedMemId;
              memberWriteRes = await dbPool.query(upsertMemberSql, upsertParams);
              if (memberWriteRes && memberWriteRes.rowCount === 0) {
                throw new Error("Failed to persist member row after id collision retry");
              }
            }

            if (resolvedUserId && resolvedUserId !== persistedMemId) {
              await dbPool.query(
                `UPDATE public.trips
                 SET member_user_ids = CASE
                       WHEN COALESCE(member_user_ids, '[]'::jsonb) @> to_jsonb($1::text)
                       THEN COALESCE(member_user_ids, '[]'::jsonb)
                       ELSE COALESCE(member_user_ids, '[]'::jsonb) || to_jsonb($1::text)
                     END,
                     updated_at = NOW()
                 WHERE id = $2;`,
                [resolvedUserId, tripId]
              );
            }

            let memberAvatarUrl: string | undefined;
            if (resolvedUserId) {
              try {
                const avatarRes = await dbPool.query(
                  `SELECT avatar_url FROM public.users
                   WHERE id = $1
                      OR ($2 <> '' AND LOWER(TRIM(COALESCE(email, ''))) = $2)
                      OR ($3 <> '' AND LENGTH(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) >= 10
                          AND RIGHT(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $3)
                   ORDER BY
                     (NULLIF(avatar_url, '') IS NULL) ASC,
                     CASE WHEN id = $1 THEN 0
                          WHEN $2 <> '' AND LOWER(TRIM(COALESCE(email, ''))) = $2 THEN 1
                          ELSE 2 END,
                     created_at DESC
                   LIMIT 1;`,
                  [resolvedUserId, memberEmail.toLowerCase(), normalizePhoneLast10(memberPhone)]
                );
                memberAvatarUrl = avatarRes.rows[0]?.avatar_url || undefined;
              } catch {
                // Profile lookup is best-effort; the member row was saved.
              }
            }

            return sendJson(res, 200, {
              success: true,
              member: {
                ...member,
                id: persistedMemId,
                tripId,
                userId: resolvedUserId,
                name: resolvedName,
                role: safeRole,
                ...(memberAvatarUrl
                  ? { avatarUrl: memberAvatarUrl, avatar_url: memberAvatarUrl }
                  : {}),
              },
            });
          } catch (err) {
            console.error("Error saving trip member:", err);
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        let exactIdx = store.trip_members.findIndex((m: any) => m.id === desiredMemId && m.trip_id === tripId);
        let existing = exactIdx >= 0 ? store.trip_members[exactIdx] : null;
        if (
          !isTripAdmin &&
          !existing &&
          (resolvedUserId === userId || desiredMemId === userId)
        ) {
          const ownIdx = store.trip_members.findIndex(
            (m: any) => m.trip_id === tripId && m.user_id === userId
          );
          if (ownIdx >= 0) {
            exactIdx = ownIdx;
            existing = store.trip_members[ownIdx];
          }
        }
        if (!isTripAdmin) {
          if (existing) {
            const ownsRow = String(existing.user_id || "") === userId || String(existing.id || "") === userId;
            if (!ownsRow) {
              logSecurityEvent("PERMISSION_DENIED", {
                scope: "update-other-member-local",
                userId,
                tripId,
                memberId: desiredMemId,
                ip: clientIp,
              });
              return sendJson(res, 403, {
                success: false,
                error: "Access denied: You can only edit your own member profile.",
              });
            }
            resolvedUserId = String(existing.user_id || existing.id || userId);
          } else {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "create-member-non-admin-local",
              userId,
              tripId,
              memberId: desiredMemId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Only trip admins can add members manually.",
            });
          }
        }
        if (isTripAdmin && !member.userId && !member.user_id && existing?.user_id) {
          resolvedUserId = String(existing.user_id);
        }

        if (
          (memberPhone || memberEmail) &&
          (!member.userId || member.userId === member.id || !existing)
        ) {
          const matchedLocalUser = store.users.find(
            (u: any) =>
              (u.email_verified && memberEmail && u.email && emailsMatch(memberEmail, u.email)) ||
              (u.phone_verified && memberPhone && u.phone && phonesMatchExactLast10(memberPhone, u.phone))
          );
          if (matchedLocalUser && (isTripAdmin || matchedLocalUser.id === userId)) {
            resolvedUserId = matchedLocalUser.id;
            const currentName = resolvedName.trim();
            if (
              !currentName ||
              currentName.toLowerCase() === "member" ||
              currentName.toLowerCase() === "traveler" ||
              currentName.toLowerCase() === "guest"
            ) {
              resolvedName = matchedLocalUser.name || resolvedName;
            }
          }
        }

        const resolvedRow = resolveLocalTripMemberRow(
          store,
          tripId,
          desiredMemId,
          resolvedUserId
        );
        const persistedMemId = resolvedRow.id;
        const finalUserId = isTripAdmin
          ? resolvedUserId
          : String(existing?.user_id || resolvedUserId);
        const finalRole = isTripAdmin
          ? member.role || "participant"
          : existing?.role || "participant";
        const savedRecord = {
          ...member,
          id: persistedMemId,
          trip_id: tripId,
          user_id: finalUserId,
          userId: finalUserId,
          name: resolvedName,
          role: finalRole,
        };
        if (resolvedRow.index >= 0) {
          store.trip_members[resolvedRow.index] = {
            ...store.trip_members[resolvedRow.index],
            ...savedRecord,
          };
        } else {
          store.trip_members.push(savedRecord);
        }
        if (finalUserId && finalUserId !== persistedMemId) {
          const localTrip = store.trips.find((t: any) => t.id === tripId);
          if (localTrip) {
            const nextIds = Array.from(
              new Set([
                ...(Array.isArray(localTrip.memberUserIds) ? localTrip.memberUserIds : []),
                ...(Array.isArray(localTrip.member_user_ids) ? localTrip.member_user_ids : []),
                finalUserId,
              ].filter(Boolean))
            );
            localTrip.memberUserIds = nextIds;
            localTrip.member_user_ids = nextIds;
          }
        }
        saveLocalStore(store);

        const localAvatarUrl =
          enrichLocalTripMembers([
            {
              id: persistedMemId,
              trip_id: tripId,
              user_id: finalUserId || undefined,
              email: memberEmail || undefined,
              phone: memberPhone || undefined,
            } as any,
          ])[0]?.avatar_url || undefined;
        return sendJson(res, 200, {
          success: true,
          member: {
            ...member,
            id: persistedMemId,
            tripId,
            userId: finalUserId,
            name: resolvedName,
            role: finalRole,
            ...(localAvatarUrl
              ? { avatarUrl: localAvatarUrl, avatar_url: localAvatarUrl }
              : {}),
          },
        });
      }

      if (req.method === "DELETE") {
        if (!isTripAdmin) {
          logSecurityEvent("PERMISSION_DENIED", {
            scope: "delete-member",
            userId,
            tripId,
            ip: clientIp,
          });
          return sendJson(res, 403, {
            success: false,
            error: "Access denied: Only trip admins can remove members.",
          });
        }
        const memberId = String(itemIdParam || req.query?.memberId || body?.memberId || body?.id || "").trim();
        if (!memberId || !safeIdSchema.safeParse(memberId).success) {
          return sendJson(res, 400, { success: false, error: "Valid memberId is required" });
        }

        if (dbPool) {
          try {
            const deleted = await dbPool.query(
              "DELETE FROM public.trip_members WHERE (id = $1 OR user_id = $1) AND trip_id = $2 RETURNING id, user_id;",
              [memberId, tripId]
            );
            // Revoking a member must also revoke trip access: authorization
            // and /api/user-trips both consult member_user_ids, so leaving a
            // stale id there would let an evicted member keep full access.
            const removedIds = Array.from(
              new Set(deleted.rows.map((r: any) => String(r.user_id || r.id || "").trim()).filter(Boolean))
            );
            for (const removedId of removedIds) {
              const stillMember = await dbPool.query(
                "SELECT 1 FROM public.trip_members WHERE trip_id = $1 AND (user_id = $2 OR id = $2) LIMIT 1;",
                [tripId, removedId]
              );
              if (stillMember.rows.length > 0) continue;
              await dbPool.query(
                `UPDATE public.trips
                 SET member_user_ids = COALESCE(array_remove(COALESCE(member_user_ids, '{}'::text[]), $2::text), '{}'::text[])
                 WHERE id = $1 AND owner_id IS DISTINCT FROM $2;`,
                [tripId, removedId]
              );
            }
            return sendJson(res, 200, { success: true, memberId });
          } catch (err) {
            console.error("Error deleting trip member:", err);
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        const removedRows = store.trip_members.filter(
          (m: any) => (m.id === memberId || m.user_id === memberId) && m.trip_id === tripId
        );
        store.trip_members = store.trip_members.filter(
          (m: any) => !((m.id === memberId || m.user_id === memberId) && m.trip_id === tripId)
        );
        for (const row of removedRows) {
          const removedId = String(row.user_id || row.id || "").trim();
          if (!removedId) continue;
          if (store.trip_members.some((m: any) => m.trip_id === tripId && (m.user_id === removedId || m.id === removedId))) continue;
          store.trips = (store.trips || []).map((t: any) => {
            if (t.id !== tripId || t.owner_id === removedId || t.ownerId === removedId) return t;
            const key = Array.isArray(t.member_user_ids) ? "member_user_ids" : "memberUserIds";
            return { ...t, [key]: (t[key] || []).filter((id: any) => String(id) !== removedId) };
          });
        }
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, memberId });
      }
    }

    // 5D. ACTIVITIES
    if (resourceParam === "activities") {
      if (req.method === "POST" || req.method === "PUT") {
        const activity = body?.activity || body || {};
        const actId = String(itemIdParam || activity.id || `act_${crypto.randomUUID()}`).trim();
        if (!safeIdSchema.safeParse(actId).success) {
          return sendJson(res, 400, { success: false, error: "Valid activity id is required" });
        }
        if (activity.detail && String(activity.detail).length > 1000) {
          return sendJson(res, 400, { success: false, error: "Activity detail cannot exceed 1000 characters" });
        }
        activity.id = actId;
        activity.ts = resolveActivityTimestamp(activity.ts);

        if (dbPool) {
          try {
            await insertActivityInDb(dbPool, tripId, activity, userId);
            return sendJson(res, 200, { success: true, activityId: actId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        store.activities.push({ ...activity, id: actId, trip_id: tripId, actor_id: userId });
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, activityId: actId });
      }

      if (req.method === "DELETE") {
        const actId = String(itemIdParam || req.query?.activityId || body?.activityId || body?.id || "").trim();
        if (!actId || !safeIdSchema.safeParse(actId).success) {
          return sendJson(res, 400, { success: false, error: "Valid activityId is required" });
        }

        if (dbPool) {
          try {
            await dbPool.query("DELETE FROM public.activities WHERE id = $1 AND trip_id = $2;", [actId, tripId]);
            return sendJson(res, 200, { success: true, activityId: actId });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        store.activities = store.activities.filter((a: any) => !(a.id === actId && a.trip_id === tripId));
        saveLocalStore(store);
        return sendJson(res, 200, { success: true, activityId: actId });
      }
    }

    // 5E. INVITE CODE MANAGEMENT (Owner only: POST regenerate, DELETE revoke)
    if (resourceParam === "invite") {
      if (!authCheck.isOwner && authCheck.role !== "owner") {
        logSecurityEvent("PERMISSION_DENIED", {
          scope: "manage-invite-non-owner",
          userId,
          tripId,
          method: req.method,
          ip: clientIp,
        });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: Only the trip owner can manage invite codes.",
        });
      }

      if (req.method === "POST") {
        const newCode = generateSecureInviteCode();
        const newExpiry = getDefaultInviteExpiryIso();

        if (dbPool) {
          try {
            const updateRes = await dbPool.query(
              `UPDATE public.trips
               SET invite_code = $1, invite_expires_at = $2, updated_at = NOW()
               WHERE id = $3
               RETURNING id, invite_code, invite_expires_at;`,
              [newCode, newExpiry, tripId]
            );
            if (updateRes.rows.length === 0) {
              return sendJson(res, 404, { success: false, error: "Trip not found" });
            }
            return sendJson(res, 200, {
              success: true,
              inviteCode: updateRes.rows[0].invite_code,
              inviteExpiresAt: updateRes.rows[0].invite_expires_at,
            });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        const idx = store.trips.findIndex((t: any) => t.id === tripId);
        if (idx < 0) {
          return sendJson(res, 404, { success: false, error: "Trip not found" });
        }
        store.trips[idx] = {
          ...store.trips[idx],
          inviteCode: newCode,
          invite_code: newCode,
          inviteExpiresAt: newExpiry,
          invite_expires_at: newExpiry,
          updated_at: new Date().toISOString(),
        };
        saveLocalStore(store);
        return sendJson(res, 200, {
          success: true,
          inviteCode: newCode,
          inviteExpiresAt: newExpiry,
        });
      }

      if (req.method === "DELETE") {
        if (dbPool) {
          try {
            const updateRes = await dbPool.query(
              `UPDATE public.trips
               SET invite_code = NULL, invite_expires_at = NULL, updated_at = NOW()
               WHERE id = $1
               RETURNING id;`,
              [tripId]
            );
            if (updateRes.rows.length === 0) {
              return sendJson(res, 404, { success: false, error: "Trip not found" });
            }
            return sendJson(res, 200, {
              success: true,
              inviteCode: null,
              inviteExpiresAt: null,
            });
          } catch {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
        }

        const store = getLocalStore();
        const idx = store.trips.findIndex((t: any) => t.id === tripId);
        if (idx < 0) {
          return sendJson(res, 404, { success: false, error: "Trip not found" });
        }
        store.trips[idx] = {
          ...store.trips[idx],
          inviteCode: undefined,
          invite_code: null,
          inviteExpiresAt: undefined,
          invite_expires_at: null,
          updated_at: new Date().toISOString(),
        };
        saveLocalStore(store);
        return sendJson(res, 200, {
          success: true,
          inviteCode: null,
          inviteExpiresAt: null,
        });
      }
    }

    return sendJson(res, 405, { success: false, error: "Method Not Allowed for resource" });
  }

  // 6. Delete Trip: DELETE /api/trips/:tripId
  if (req.method === "DELETE") {
    if (!authCheck.isOwner) {
      logSecurityEvent("PERMISSION_DENIED", {
        scope: "delete-trip-non-owner",
        userId,
        tripId,
        ip: clientIp,
      });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: Only the trip owner can delete this trip.",
      });
    }

    if (dbPool) {
      const client = await dbPool.connect();
      let txOpen = false;
      try {
        await client.query("BEGIN");
        txOpen = true;
        await client.query("DELETE FROM public.activities WHERE trip_id = $1;", [tripId]);
        await client.query("DELETE FROM public.expenses WHERE trip_id = $1;", [tripId]);
        await client.query("DELETE FROM public.payments WHERE trip_id = $1;", [tripId]);
        await client.query("DELETE FROM public.trip_members WHERE trip_id = $1;", [tripId]);
        await client.query("DELETE FROM public.trips WHERE id = $1;", [tripId]);
        await client.query("COMMIT");
        txOpen = false;
        return sendJson(res, 200, { success: true, tripId });
      } catch {
        if (txOpen) {
          try {
            await client.query("ROLLBACK");
          } catch {}
        }
        return sendJson(res, 503, { success: false, error: "Database unavailable" });
      } finally {
        client.release();
      }
    }

    const store = getLocalStore();
    store.trips = store.trips.filter((t: any) => t.id !== tripId);
    store.trip_members = store.trip_members.filter((m: any) => m.trip_id !== tripId);
    store.expenses = store.expenses.filter((e: any) => e.trip_id !== tripId);
    store.payments = store.payments.filter((p: any) => p.trip_id !== tripId);
    store.activities = store.activities.filter((a: any) => a.trip_id !== tripId);
    saveLocalStore(store);
    return sendJson(res, 200, { success: true, tripId });
  }

  // 7. Standard Trip Detail Fetch: GET /api/trips/:tripId
  if (dbPool) {
    try {
      const tripRes = await dbPool.query("SELECT * FROM public.trips WHERE id = $1 LIMIT 1;", [tripId]);
      const trip = tripRes.rows[0];
      if (!trip) {
        return sendJson(res, 404, { success: false, error: "Trip not found" });
      }

      const [membersRes, expensesRes, paymentsRes, activitiesRes] = await Promise.all([
        dbPool.query(
          `SELECT tm.*, NULLIF(best_avatar.avatar_url, '') AS avatar_url
           FROM public.trip_members tm
           ${MEMBER_AVATAR_LATERAL_JOIN}
           WHERE tm.trip_id = $1
           ORDER BY tm.joined_at ASC;`,
          [trip.id]
        ),
        dbPool.query(
          "SELECT * FROM public.expenses WHERE trip_id = $1 AND COALESCE(deleted, false) = false ORDER BY created_at DESC;",
          [trip.id]
        ),
        dbPool.query("SELECT * FROM public.payments WHERE trip_id = $1 ORDER BY created_at DESC;", [trip.id]),
        dbPool.query("SELECT * FROM public.activities WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 50;", [trip.id]),
      ]);

      return sendJson(res, 200, {
        success: true,
        trip: {
          ...trip,
          members: membersRes.rows,
          expenses: expensesRes.rows,
          payments: paymentsRes.rows,
          activities: activitiesRes.rows,
        },
      });
    } catch {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
  }

  const store = getLocalStore();
  const trip = store.trips.find((t: any) => t.id === tripId);
  if (!trip) {
    return sendJson(res, 404, { success: false, error: "Trip not found" });
  }

  return sendJson(res, 200, {
    success: true,
    trip: {
      ...trip,
      members: enrichLocalTripMembers(
        store.trip_members.filter((m: any) => m.trip_id === trip.id)
      ),
      expenses: store.expenses.filter((e: any) => e.trip_id === trip.id && !e.deleted),
      payments: store.payments.filter((p: any) => p.trip_id === trip.id),
      activities: store.activities.filter((a: any) => a.trip_id === trip.id),
    },
  });
}

export default withSentry(handler);
