import crypto from "crypto";
import { z } from "zod";
import {
  getDbPool,
  isLocalStoreAllowed,
  verifyAuthRequest,
  checkTripAuthorization,
  isPaymentCreditorForUser,
  sanitizeReceiptUrl,
  setCorsHeaders,
  sendJson,
  parseBody,
  getLocalStore,
  saveLocalStore,
  generateTripMemberId,
  resolveTripMemberRowId,
  resolveLocalTripMemberRow,
  generateSecureInviteCode,
  getDefaultInviteExpiryIso,
  getClientIp,
  logSecurityEvent,
  safeIdSchema,
  optionalSafeIdSchema,
  amountSchema,
  splitMethodSchema,
  currencySchema,
  withSentry,
} from "../_shared.js";

// Fix 1: Strict Zod schemas and field allow-lists per mutation type
const memberRoleEnum = z.enum(["owner", "admin", "member", "participant", "editor", "viewer"]);
const memberStatusEnum = z.enum(["accepted", "pending", "invited", "active", "removed"]);
const paymentStatusEnum = z.enum(["pending", "pending_confirmation", "confirmed", "cancelled", "completed", "settled"]);
const tripStatusEnum = z.enum(["ACTIVE", "SETTLED", "ARCHIVED", "COMPLETED", "PLANNING", "active", "settled", "archived"]);

const activityPayloadSchema = z
  .object({
    id: safeIdSchema,
    ts: z.string().trim().max(64).optional(),
    user: z.string().trim().max(100).optional(),
    user_name: z.string().trim().max(100).optional(),
    action: z.string().trim().max(100).optional(),
    detail: z.string().max(1000).optional().nullable(),
    actorId: optionalSafeIdSchema,
    actor_id: optionalSafeIdSchema,
  })
  .strip();

const expensePayloadSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().trim().min(1, "Expense title must be between 1 and 160 characters").max(160, "Expense title must be between 1 and 160 characters").optional(),
    amount: z.preprocess(
      (v) => (typeof v === "boolean" || v === "" || v === null || v === undefined ? NaN : Number(v)),
      amountSchema
    ),
    category: z.string().trim().max(64).optional(),
    date: z.string().trim().max(64).optional(),
    paidBy: z.string().trim().max(64).optional(),
    paid_by: z.string().trim().max(64).optional(),
    payers: z.record(z.string(), amountSchema).optional().nullable(),
    createdBy: optionalSafeIdSchema,
    created_by: optionalSafeIdSchema,
    method: splitMethodSchema.optional(),
    splitType: splitMethodSchema.optional(),
    participants: z.array(z.string().trim().max(64)).max(200).optional(),
    splits: z.record(z.string(), amountSchema).optional(),
    splitPercentages: z.record(z.string(), z.number().finite().min(0).max(100)).optional().nullable(),
    splitShares: z.record(z.string(), z.number().finite().min(0).max(1_000_000)).optional().nullable(),
    items: z.array(z.any()).max(500).optional().nullable(),
    auditLogs: z.array(z.any()).max(500).optional().nullable(),
    notes: z.string().max(1000, "Expense notes cannot exceed 1000 characters").optional().nullable(),
    receiptUrl: z.string().max(2_000_000).optional().nullable(),
    originalAmount: z.number().finite().min(0).max(100_000_000).optional().nullable(),
    currency: currencySchema.optional().nullable(),
    exchangeRate: z.number().finite().positive().max(1_000_000).optional().nullable(),
    deleted: z.boolean().optional(),
    activity: activityPayloadSchema.optional(),
  })
  .strip();

const deleteExpensePayloadSchema = z
  .object({
    expenseId: safeIdSchema.optional(),
    id: safeIdSchema.optional(),
  })
  .strip()
  .refine((d) => Boolean(d.expenseId || d.id), { message: "Invalid expense ID" });

const paymentPayloadSchema = z
  .object({
    id: safeIdSchema,
    from: z.string().trim().max(64).optional(),
    to: z.string().trim().max(64).optional(),
    fromUserId: optionalSafeIdSchema,
    toUserId: optionalSafeIdSchema,
    amount: z
      .preprocess(
        (v) => (v === undefined || v === null ? undefined : typeof v === "boolean" ? NaN : Number(v)),
        amountSchema.optional()
      )
      .optional(),
    status: z.preprocess((v) => (typeof v === "string" ? v.toLowerCase() : v), paymentStatusEnum.optional()).optional(),
    method: z.string().trim().max(64).optional().nullable(),
    note: z.string().max(500, "Payment note cannot exceed 500 characters").optional().nullable(),
    originalAmount: z.number().finite().min(0).max(100_000_000).optional().nullable(),
    currency: currencySchema.optional().nullable(),
    exchangeRate: z.number().finite().positive().max(1_000_000).optional().nullable(),
    confirmedBy: optionalSafeIdSchema,
    cancelledBy: optionalSafeIdSchema,
    auditLogs: z.array(z.any()).max(500).optional().nullable(),
    activity: activityPayloadSchema.optional(),
  })
  .strip();

const deletePaymentPayloadSchema = z
  .object({
    paymentId: safeIdSchema.optional(),
    id: safeIdSchema.optional(),
  })
  .strip()
  .refine((d) => Boolean(d.paymentId || d.id), { message: "Invalid payment ID" });

const memberPayloadSchema = z
  .object({
    id: safeIdSchema.optional(),
    userId: optionalSafeIdSchema,
    user_id: optionalSafeIdSchema,
    name: z.string().trim().min(1, "Member name must be between 1 and 100 characters").max(100).optional(),
    role: z.preprocess((v) => (typeof v === "string" ? v.toLowerCase() : v), memberRoleEnum.optional()).optional(),
    avatarColor: z.string().trim().max(64).optional().nullable(),
    phone: z.string().trim().max(30).optional().nullable(),
    email: z.string().trim().email("Invalid member email").max(160).optional().or(z.literal("")).nullable(),
    status: z.preprocess((v) => (typeof v === "string" ? v.toLowerCase() : v), memberStatusEnum.optional()).optional(),
  })
  .strip();

const deleteMemberPayloadSchema = z
  .object({
    memberId: safeIdSchema.optional(),
    id: safeIdSchema.optional(),
  })
  .strip()
  .refine((d) => Boolean(d.memberId || d.id), { message: "Invalid member ID" });

const tripSnapshotPayloadSchema = z
  .object({
    id: safeIdSchema.optional(),
    title: z.string().trim().min(1, "Trip title must be between 1 and 160 characters").max(160).optional(),
    name: z.string().trim().min(1, "Trip title must be between 1 and 160 characters").max(160).optional(),
    location: z.string().trim().max(160).optional().nullable(),
    destination: z.string().trim().max(160).optional().nullable(),
    startDate: z.string().trim().max(64).optional().nullable(),
    endDate: z.string().trim().max(64).optional().nullable(),
    currency: currencySchema.optional(),
    status: tripStatusEnum.optional(),
    ownerId: optionalSafeIdSchema,
    ownerName: z.string().trim().max(100).optional().nullable(),
    inviteCode: z.string().trim().max(32).optional().nullable(),
    inviteExpiresAt: z.string().trim().max(64).optional().nullable(),
    memberUserIds: z.array(safeIdSchema).max(200).optional(),
    members: z.array(memberPayloadSchema).max(200).optional(),
    expenses: z.array(expensePayloadSchema).max(2000).optional(),
    payments: z.array(paymentPayloadSchema).max(2000).optional(),
    activities: z.array(activityPayloadSchema).max(2000).optional(),
  })
  .strip();

const deleteTripPayloadSchema = z
  .object({
    tripId: safeIdSchema.optional(),
  })
  .strip()
  .optional()
  .default({});

const mutationEnvelopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SAVE_TRIP_SNAPSHOT"), tripId: safeIdSchema, payload: tripSnapshotPayloadSchema }),
  z.object({ type: z.literal("DELETE_TRIP"), tripId: safeIdSchema, payload: deleteTripPayloadSchema }),
  z.object({ type: z.literal("SAVE_EXPENSE"), tripId: safeIdSchema, payload: expensePayloadSchema }),
  z.object({ type: z.literal("DELETE_EXPENSE"), tripId: safeIdSchema, payload: deleteExpensePayloadSchema }),
  z.object({ type: z.literal("RECORD_PAYMENT"), tripId: safeIdSchema, payload: paymentPayloadSchema }),
  z.object({ type: z.literal("DELETE_PAYMENT"), tripId: safeIdSchema, payload: deletePaymentPayloadSchema }),
  z.object({ type: z.literal("SAVE_MEMBER"), tripId: safeIdSchema, payload: memberPayloadSchema }),
  z.object({ type: z.literal("DELETE_MEMBER"), tripId: safeIdSchema, payload: deleteMemberPayloadSchema }),
  z.object({ type: z.literal("SAVE_ACTIVITY"), tripId: safeIdSchema, payload: activityPayloadSchema }),
]);

// Fix 9: Store activities.ts as a real ISO timestamp, never "Just now"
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

// Fix 2: Check expense ownership in both Postgres and local-store modes (fail closed on DB errors)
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
      const isOwner =
        row.created_by === userId ||
        row.paid_by === userId ||
        Boolean(row.is_member_owner);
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
      if (result.rows.length === 0) {
        return { exists: false, isOwner: true };
      }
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
  if (!payment) {
    return { exists: false, isOwner: true };
  }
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

  if (req.method !== "POST") {
    return sendJson(res, 405, { success: false, error: "Method Not Allowed" });
  }

  const authResult = await verifyAuthRequest(req);
  if (!authResult.authorized || !authResult.userId) {
    return sendJson(res, authResult.statusCode || 401, {
      success: false,
      error: authResult.error || "Authentication required",
    });
  }

  const userId = authResult.userId;
  const clientIp = getClientIp(req);
  const rawBody = parseBody(req);

  const parsedEnvelope = mutationEnvelopeSchema.safeParse(rawBody);
  if (!parsedEnvelope.success) {
    const firstIssue = parsedEnvelope.error.issues?.[0];
    return sendJson(res, 400, {
      success: false,
      error: firstIssue?.message || "Invalid mutation request payload",
    });
  }

  const { type, tripId, payload } = parsedEnvelope.data;
  const dbPool = getDbPool();

  // Fix 3: Never allow local store unless ALLOW_LOCAL_STORE=true in non-production
  if (!dbPool && !isLocalStoreAllowed()) {
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }

  // Fix 1: Fail closed on trip existence lookup — any DB error returns 503 instead of taking the create path
  let tripExists = false;
  let existingOwnerId = "";
  let existingMemberUserIds: string[] = [];
  if (dbPool) {
    try {
      const existsRes = await dbPool.query(
        "SELECT id, owner_id, member_user_ids FROM public.trips WHERE id = $1 LIMIT 1;",
        [tripId]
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
    const existingTrip = store.trips.find((t: any) => t.id === tripId);
    if (existingTrip) {
      tripExists = true;
      existingOwnerId = existingTrip.owner_id || existingTrip.ownerId || "";
      existingMemberUserIds = Array.isArray(existingTrip.member_user_ids)
        ? existingTrip.member_user_ids
        : Array.isArray(existingTrip.memberUserIds)
        ? existingTrip.memberUserIds
        : [];
    }
  }

  let isTripAdmin = false;
  if (type === "SAVE_TRIP_SNAPSHOT" && !tripExists) {
    // Fix 1: Create is allowed ONLY when trip is confirmed absent AND payload.ownerId === verified req.userId
    if (payload.id && payload.id !== tripId) {
      return sendJson(res, 400, { success: false, error: "Trip ID mismatch in snapshot payload." });
    }
    if (!payload.ownerId || payload.ownerId !== userId) {
      logSecurityEvent("PERMISSION_DENIED", {
        scope: "sync_create_trip_owner_mismatch",
        tripId,
        userId,
        ip: clientIp,
      });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: Creating a trip requires ownerId to match the authenticated user.",
      });
    }
    isTripAdmin = true;
  } else {
    const authCheck = await checkTripAuthorization(tripId, userId, dbPool);
    if (authCheck.dbError) {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
    if (!authCheck.canAccess) {
      if (authCheck.tripExists === false) {
        return sendJson(res, 404, { success: false, error: "Trip not found" });
      }
      logSecurityEvent("PERMISSION_DENIED", { scope: "sync_mutation", type, tripId, userId, ip: clientIp });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: You are not an authorized member of this trip.",
      });
    }
    if (type === "DELETE_TRIP" && !authCheck.isOwner) {
      logSecurityEvent("PERMISSION_DENIED", { scope: "sync_delete_trip", tripId, userId, ip: clientIp });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: Only the trip owner can delete this trip.",
      });
    }
    if (authCheck.role === "viewer") {
      logSecurityEvent("PERMISSION_DENIED", { scope: "sync_viewer_write", type, tripId, userId, ip: clientIp });
      return sendJson(res, 403, {
        success: false,
        error: "Access denied: Viewers have read-only access to this trip.",
      });
    }
    isTripAdmin = Boolean(authCheck.isOwner || authCheck.role === "admin" || authCheck.role === "owner");

    // Participant-level RBAC enforcement
    if (!isTripAdmin) {
      if (type === "DELETE_MEMBER") {
        logSecurityEvent("PERMISSION_DENIED", { scope: "sync_delete_member", tripId, userId, ip: clientIp });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: Only trip admins can remove members.",
        });
      }
      if (type === "SAVE_MEMBER") {
        const requestedRole = String(payload.role || "").toLowerCase();
        if (requestedRole === "admin" || requestedRole === "owner") {
          logSecurityEvent("PERMISSION_DENIED", { scope: "sync_promote_member", tripId, userId, ip: clientIp });
          return sendJson(res, 403, {
            success: false,
            error: "Access denied: Participants cannot promote members to admin.",
          });
        }
      }

      // Fix 1: Non-admins cannot change ownerId, member roles, members, or other people's expenses via SAVE_TRIP_SNAPSHOT
      if (type === "SAVE_TRIP_SNAPSHOT") {
        if (payload.ownerId && payload.ownerId !== existingOwnerId) {
          logSecurityEvent("PERMISSION_DENIED", {
            scope: "sync_snapshot_owner_change",
            tripId,
            userId,
            ip: clientIp,
          });
          return sendJson(res, 403, {
            success: false,
            error: "Access denied: Non-admins cannot change trip ownerId.",
          });
        }

        if (Array.isArray(payload.memberUserIds)) {
          const existingSet = new Set(existingMemberUserIds);
          const hasMembershipChange =
            payload.memberUserIds.length !== existingSet.size ||
            payload.memberUserIds.some((id) => !existingSet.has(id));
          if (hasMembershipChange) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "sync_snapshot_membership_change",
              tripId,
              userId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Non-admins cannot modify trip members.",
            });
          }
        }

        if (Array.isArray(payload.members)) {
          let existingMembers: Array<{ id: string; user_id?: string; role?: string }> = [];
          if (dbPool) {
            try {
              const existingMembersRes = await dbPool.query(
                "SELECT id, user_id, role FROM public.trip_members WHERE trip_id = $1;",
                [tripId]
              );
              existingMembers = existingMembersRes.rows;
            } catch {
              return sendJson(res, 503, { success: false, error: "Database unavailable" });
            }
          } else {
            const store = getLocalStore();
            existingMembers = store.trip_members.filter((m: any) => m.trip_id === tripId);
          }

          const existingById = new Map(existingMembers.map((m) => [m.id, m]));
          for (const incoming of payload.members) {
            const memId = incoming.id || incoming.userId || incoming.user_id || "";
            const current = memId ? existingById.get(memId) : undefined;
            if (!current) {
              logSecurityEvent("PERMISSION_DENIED", {
                scope: "sync_snapshot_add_member",
                tripId,
                userId,
                ip: clientIp,
              });
              return sendJson(res, 403, {
                success: false,
                error: "Access denied: Non-admins cannot add or modify trip members via snapshot.",
              });
            }
            const currentRole = String(current.role || "participant").toLowerCase();
            const incomingRole = incoming.role ? String(incoming.role).toLowerCase() : currentRole;
            if (incomingRole !== currentRole) {
              logSecurityEvent("PERMISSION_DENIED", {
                scope: "sync_snapshot_role_change",
                tripId,
                userId,
                ip: clientIp,
              });
              return sendJson(res, 403, {
                success: false,
                error: "Access denied: Non-admins cannot change member roles.",
              });
            }
          }
        }
      }

      // Fix 2: Enforce expense ownership in BOTH Postgres and local-store modes
      if (type === "SAVE_EXPENSE" || type === "DELETE_EXPENSE") {
        const targetExpenseId =
          type === "DELETE_EXPENSE" ? payload.expenseId || payload.id : payload.id;
        if (targetExpenseId) {
          const ownership = await checkExpenseOwnership(dbPool, tripId, targetExpenseId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: type === "DELETE_EXPENSE" ? "sync_delete_others_expense" : "sync_edit_others_expense",
              tripId,
              expenseId: targetExpenseId,
              userId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only edit or delete their own expenses.",
            });
          }
        }
      }

      // Payment RBAC: non-admin participants may only create/modify/delete payments they are involved in.
      if (type === "RECORD_PAYMENT" || type === "DELETE_PAYMENT") {
        const targetPaymentId = type === "DELETE_PAYMENT" ? (payload.paymentId || payload.id) : payload.id;
        if (targetPaymentId) {
          const ownership = await checkPaymentOwnership(dbPool, tripId, targetPaymentId, userId);
          if (ownership.dbError) {
            return sendJson(res, 503, { success: false, error: "Database unavailable" });
          }
          if (ownership.exists && !ownership.isOwner) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: type === "DELETE_PAYMENT" ? "sync_delete_others_payment" : "sync_edit_others_payment",
              tripId,
              paymentId: targetPaymentId,
              userId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only modify payments they are involved in.",
            });
          }
          // Only the receiver may confirm an existing pending payment.
          const nextStatus = String((payload as any)?.status || "").toLowerCase();
          if (
            type === "RECORD_PAYMENT" &&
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
              scope: "sync_confirm_payment_not_creditor",
              tripId,
              paymentId: targetPaymentId,
              userId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Only the payment receiver can confirm a payment.",
            });
          }
          if (!ownership.exists && type === "RECORD_PAYMENT") {
            const hasUserIdFields = [payload?.fromUserId, payload?.toUserId, (payload as any)?.from_user_id, (payload as any)?.to_user_id]
              .some((v: any) => String(v || "").trim().length > 0);
            const involved = isPaymentPayloadOwnedByUser(payload, userId);
            if ((hasUserIdFields && !involved) || (!hasUserIdFields && !involved)) {
              // If no explicit userId fields and not obviously involved, only allow when actor is trip admin/owner (already handled above).
              // For member-id-only payloads we cannot safely attribute here; block to prevent cross-member tampering.
              logSecurityEvent("PERMISSION_DENIED", {
                scope: "sync_create_payment_not_involved",
                tripId,
                paymentId: targetPaymentId,
                userId,
                ip: clientIp,
              });
              return sendJson(res, 403, {
                success: false,
                error: "Access denied: Participants can only record payments they are involved in.",
              });
            }
          }
        } else if (type === "RECORD_PAYMENT") {
          const involved = isPaymentPayloadOwnedByUser(payload, userId);
          if (!involved) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "sync_create_payment_not_involved",
              tripId,
              userId,
              ip: clientIp,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Participants can only record payments they are involved in.",
            });
          }
        }
      }
    }
  }

  if (dbPool) {
    try {
      switch (type) {
        case "RECORD_PAYMENT": {
          const payment = payload;
          if (payment.status && (payment.amount === undefined || !payment.from)) {
            await dbPool.query(
              `UPDATE public.payments
               SET status = $1,
                   confirmed_by = COALESCE($2, confirmed_by),
                   confirmed_at = CASE WHEN $2 IS NOT NULL THEN NOW() ELSE confirmed_at END,
                   cancelled_by = COALESCE($3, cancelled_by),
                   cancelled_at = CASE WHEN $3 IS NOT NULL THEN NOW() ELSE cancelled_at END,
                   updated_at = NOW()
               WHERE id = $4 AND trip_id = $5;`,
              [payment.status, payment.confirmedBy || null, payment.cancelledBy || null, payment.id, tripId]
            );
          } else {
            await dbPool.query(
              `INSERT INTO public.payments (
                id, trip_id, from_member_id, to_member_id, from_user_id, to_user_id,
                amount, status, method, note, original_amount, original_currency, exchange_rate,
                audit_logs, created_at, updated_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, NOW(), NOW())
              ON CONFLICT (id) DO UPDATE SET
                from_member_id = EXCLUDED.from_member_id,
                to_member_id = EXCLUDED.to_member_id,
                amount = EXCLUDED.amount,
                status = EXCLUDED.status,
                method = EXCLUDED.method,
                note = EXCLUDED.note,
                audit_logs = EXCLUDED.audit_logs,
                updated_at = NOW()
              WHERE public.payments.trip_id = EXCLUDED.trip_id;`,
              [
                payment.id,
                tripId,
                payment.from || payment.fromUserId || "",
                payment.to || payment.toUserId || "",
                payment.fromUserId || payment.from || "",
                payment.toUserId || payment.to || "",
                Number(payment.amount) || 0,
                payment.status || "confirmed",
                payment.method || "Cash",
                payment.note || "",
                payment.originalAmount != null ? Number(payment.originalAmount) : null,
                payment.currency || null,
                payment.exchangeRate != null ? Number(payment.exchangeRate) : null,
                JSON.stringify(Array.isArray(payment.auditLogs) ? payment.auditLogs : []),
              ]
            );
          }
          if (payment.activity && payment.activity.id) {
            const act = payment.activity;
            await dbPool.query(
              `INSERT INTO public.activities (
                id, trip_id, ts, user_name, action, detail, actor_id, created_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
              ON CONFLICT (id) DO NOTHING;`,
              [
                act.id,
                tripId,
                resolveActivityTimestamp(act.ts),
                act.user || act.user_name || "Traveler",
                act.action || "recorded payment",
                act.detail || "",
                userId,
              ]
            );
          }
          break;
        }

        case "DELETE_PAYMENT": {
          const paymentId = payload.paymentId || payload.id;
          if (paymentId) {
            await dbPool.query("DELETE FROM public.payments WHERE id = $1 AND trip_id = $2;", [paymentId, tripId]);
          }
          break;
        }

        case "SAVE_EXPENSE": {
          const expense = payload;
          const participantsList =
            Array.isArray(expense.participants) && expense.participants.length > 0
              ? expense.participants
              : [expense.paidBy || expense.paid_by || userId];

          await dbPool.query(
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
            WHERE public.expenses.trip_id = EXCLUDED.trip_id;`,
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
              expense.splitType || expense.method || "equal",
              JSON.stringify(participantsList),
              JSON.stringify(expense.splits || {}),
              JSON.stringify(expense.splitPercentages || null),
              JSON.stringify(expense.splitShares || null),
              JSON.stringify(Array.isArray(expense.items) ? expense.items : null),
              JSON.stringify(Array.isArray(expense.auditLogs) ? expense.auditLogs : []),
              expense.notes || "",
              sanitizeReceiptUrl(expense.receiptUrl),
              expense.originalAmount != null ? Number(expense.originalAmount) : null,
              expense.currency || null,
              expense.exchangeRate != null ? Number(expense.exchangeRate) : null,
              Boolean(expense.deleted),
            ]
          );
          if (expense.activity && expense.activity.id) {
            const act = expense.activity;
            await dbPool.query(
              `INSERT INTO public.activities (
                id, trip_id, ts, user_name, action, detail, actor_id, created_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
              ON CONFLICT (id) DO NOTHING;`,
              [
                act.id,
                tripId,
                resolveActivityTimestamp(act.ts),
                act.user || act.user_name || "Traveler",
                act.action || "added expense",
                act.detail || "",
                userId,
              ]
            );
          }
          break;
        }

        case "DELETE_EXPENSE": {
          const expenseId = payload.expenseId || payload.id;
          if (expenseId) {
            await dbPool.query(
              "UPDATE public.expenses SET deleted = true, deleted_at = NOW() WHERE id = $1 AND trip_id = $2;",
              [expenseId, tripId]
            );
          }
          break;
        }

        case "SAVE_MEMBER": {
          const member = payload;
          const desiredMemId =
            member.id || member.userId || member.user_id || generateTripMemberId();
          const requestedUserId = String(member.userId || member.user_id || desiredMemId);

          const existingRes = await dbPool.query(
            "SELECT id, user_id, role FROM public.trip_members WHERE id = $1 AND trip_id = $2 LIMIT 1;",
            [desiredMemId, tripId]
          );
          let existingMember = existingRes.rows[0] || null;
          if (
            !isTripAdmin &&
            !existingMember &&
            (requestedUserId === userId || desiredMemId === userId)
          ) {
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
                  scope: "sync-update-other-member",
                  userId,
                  tripId,
                  memberId: desiredMemId,
                });
                return sendJson(res, 403, {
                  success: false,
                  error: "Access denied: You can only edit your own member profile.",
                });
              }
            } else {
              logSecurityEvent("PERMISSION_DENIED", {
                scope: "sync-create-member-non-admin",
                userId,
                tripId,
                memberId: desiredMemId,
              });
              return sendJson(res, 403, {
                success: false,
                error: "Access denied: Only trip admins can add members manually.",
              });
            }
          }

          const resolvedUserId = !isTripAdmin
            ? String(existingMember?.user_id || existingMember?.id || userId)
            : !member.userId && !member.user_id && existingMember?.user_id
            ? String(existingMember.user_id)
            : requestedUserId;
          const safeRole =
            !isTripAdmin
              ? String(existingMember?.role || "participant")
              : (member.role || "participant");

          const persistedMemId = await resolveTripMemberRowId(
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
          const upsertParams: any[] = [
            persistedMemId,
            tripId,
            resolvedUserId,
            member.name || "Member",
            safeRole,
            member.avatarColor || "#0F6B65",
            member.phone || "",
            member.email || "",
            member.status || "active",
            isTripAdmin,
          ];
          let writeRes = await dbPool.query(upsertMemberSql, upsertParams);
          if (writeRes && writeRes.rowCount === 0) {
            upsertParams[0] = generateTripMemberId();
            await dbPool.query(upsertMemberSql, upsertParams);
          }
          break;
        }

        case "DELETE_MEMBER": {
          const memberId = payload.memberId || payload.id;
          if (!isTripAdmin) {
            logSecurityEvent("PERMISSION_DENIED", {
              scope: "sync-delete-member",
              userId,
              tripId,
              memberId,
            });
            return sendJson(res, 403, {
              success: false,
              error: "Access denied: Only trip admins can remove members.",
            });
          }
          if (memberId) {
            const deleted = await dbPool.query(
              "DELETE FROM public.trip_members WHERE (id = $1 OR user_id = $1) AND trip_id = $2 RETURNING id, user_id;",
              [memberId, tripId]
            );
            // A removed member must lose trip access immediately: access
            // checks and /api/user-trips read member_user_ids.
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
          }
          break;
        }

        case "SAVE_ACTIVITY": {
          const act = payload;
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
              userId,
            ]
          );
          break;
        }

        case "SAVE_TRIP_SNAPSHOT": {
          const trip = payload;
          const targetTripId = tripId;
          const client = await dbPool.connect();
          let txOpen = false;
          try {
            await client.query("BEGIN");
            txOpen = true;

            if (!tripExists) {
              // Create path: confirmed absent AND ownerId === userId
              const memberUserIds = Array.from(
                new Set(
                  [
                    userId,
                    ...(trip.memberUserIds || []),
                    ...(trip.members || []).map((m) => m.userId || m.user_id || m.id),
                  ].filter(Boolean)
                )
              );
              // Use ON CONFLICT DO NOTHING and check rowCount so a racing existing trip can never be hijacked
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
                  trip.startDate || new Date().toISOString().split("T")[0],
                  trip.endDate || new Date().toISOString().split("T")[0],
                  trip.currency || "INR",
                  trip.status || "ACTIVE",
                  userId,
                  trip.ownerName || "Traveler",
                  JSON.stringify(memberUserIds),
                  trip.inviteCode || generateSecureInviteCode(),
                  trip.inviteExpiresAt || getDefaultInviteExpiryIso(),
                ]
              );
              if (insertRes.rows.length === 0) {
                await client.query("ROLLBACK");
                txOpen = false;
                return sendJson(res, 409, { success: false, error: "Trip already exists." });
              }
            } else if (isTripAdmin) {
              const memberUserIds = Array.from(
                new Set(
                  [
                    existingOwnerId || userId,
                    userId,
                    ...(trip.memberUserIds || existingMemberUserIds),
                    ...(trip.members || []).map((m) => m.userId || m.user_id || m.id),
                  ].filter(Boolean)
                )
              );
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
                  trip.startDate || new Date().toISOString().split("T")[0],
                  trip.endDate || new Date().toISOString().split("T")[0],
                  trip.currency || "INR",
                  trip.status || "ACTIVE",
                  JSON.stringify(memberUserIds),
                  targetTripId,
                ]
              );
            }
            // Non-admins updating an existing trip never alter trip metadata, owner_id, member_user_ids, or trip_members

            if (isTripAdmin && Array.isArray(trip.members)) {
              for (const member of trip.members) {
                if (!member) continue;
                const desiredMemId =
                  member.id || member.userId || member.user_id || generateTripMemberId();
                const memberUserId = String(
                  member.userId || member.user_id || desiredMemId
                );
                const persistedMemId = await resolveTripMemberRowId(
                  client,
                  targetTripId,
                  desiredMemId,
                  memberUserId
                );
                const upsertMemberSql = `INSERT INTO public.trip_members (
                    id, trip_id, user_id, name, role, avatar_color, phone, email, joined_at, status
                  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9)
                  ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name,
                    role = EXCLUDED.role,
                    avatar_color = EXCLUDED.avatar_color,
                    phone = EXCLUDED.phone,
                    email = EXCLUDED.email,
                    status = EXCLUDED.status
                  WHERE public.trip_members.trip_id = EXCLUDED.trip_id;`;
                const upsertParams: any[] = [
                  persistedMemId,
                  targetTripId,
                  memberUserId,
                  member.name || "Member",
                  member.role || "participant",
                  member.avatarColor || "#0F6B65",
                  member.phone || "",
                  member.email || "",
                  member.status || "active",
                ];
                const writeRes = await client.query(upsertMemberSql, upsertParams);
                if (writeRes && writeRes.rowCount === 0) {
                  upsertParams[0] = generateTripMemberId();
                  await client.query(upsertMemberSql, upsertParams);
                }
              }
            }

            if (Array.isArray(trip.expenses)) {
              for (const expense of trip.expenses) {
                if (!expense || !expense.id) continue;
                if (!isTripAdmin) {
                  const ownership = await checkExpenseOwnership(client, targetTripId, expense.id, userId);
                  if (ownership.dbError) {
                    await client.query("ROLLBACK");
                    txOpen = false;
                    return sendJson(res, 503, { success: false, error: "Database unavailable" });
                  }
                  if (ownership.exists && !ownership.isOwner) {
                    continue;
                  }
                }
                const participantsList =
                  Array.isArray(expense.participants) && expense.participants.length > 0
                    ? expense.participants
                    : [expense.paidBy || expense.paid_by || userId];
                await client.query(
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
                  WHERE public.expenses.trip_id = EXCLUDED.trip_id;`,
                  [
                    expense.id,
                    targetTripId,
                    expense.title || "Expense",
                    Number(expense.amount) || 0,
                    expense.category || "General",
                    expense.date || new Date().toISOString().split("T")[0],
                    expense.paidBy || expense.paid_by || "",
                    JSON.stringify(expense.payers || null),
                    userId,
                    expense.method || "equal",
                    expense.splitType || expense.method || "equal",
                    JSON.stringify(participantsList),
                    JSON.stringify(expense.splits || {}),
                    JSON.stringify(expense.splitPercentages || null),
                    JSON.stringify(expense.splitShares || null),
                    JSON.stringify(Array.isArray(expense.items) ? expense.items : null),
                    JSON.stringify(Array.isArray(expense.auditLogs) ? expense.auditLogs : []),
                    expense.notes || "",
                    sanitizeReceiptUrl(expense.receiptUrl),
                    expense.originalAmount != null ? Number(expense.originalAmount) : null,
                    expense.currency || null,
                    expense.exchangeRate != null ? Number(expense.exchangeRate) : null,
                    Boolean(expense.deleted),
                  ]
                );
              }
            }

            if (Array.isArray(trip.payments)) {
              for (const payment of trip.payments) {
                if (!payment || !payment.id) continue;
                await client.query(
                  `INSERT INTO public.payments (
                    id, trip_id, from_member_id, to_member_id, from_user_id, to_user_id,
                    amount, status, method, note, original_amount, original_currency, exchange_rate,
                    audit_logs, created_at, updated_at
                  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, NOW(), NOW())
                  ON CONFLICT (id) DO UPDATE SET
                    from_member_id = EXCLUDED.from_member_id,
                    to_member_id = EXCLUDED.to_member_id,
                    amount = EXCLUDED.amount,
                    status = EXCLUDED.status,
                    method = EXCLUDED.method,
                    note = EXCLUDED.note,
                    audit_logs = EXCLUDED.audit_logs,
                    updated_at = NOW()
                  WHERE public.payments.trip_id = EXCLUDED.trip_id;`,
                  [
                    payment.id,
                    targetTripId,
                    payment.from || payment.fromUserId || "",
                    payment.to || payment.toUserId || "",
                    payment.fromUserId || payment.from || "",
                    payment.toUserId || payment.to || "",
                    Number(payment.amount) || 0,
                    payment.status || "confirmed",
                    payment.method || "Cash",
                    payment.note || "",
                    payment.originalAmount != null ? Number(payment.originalAmount) : null,
                    payment.currency || null,
                    payment.exchangeRate != null ? Number(payment.exchangeRate) : null,
                    JSON.stringify(Array.isArray(payment.auditLogs) ? payment.auditLogs : []),
                  ]
                );
              }
            }

            if (Array.isArray(trip.activities)) {
              for (const act of trip.activities) {
                if (!act || !act.id) continue;
                await client.query(
                  `INSERT INTO public.activities (
                    id, trip_id, ts, user_name, action, detail, actor_id, created_at
                  ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
                  ON CONFLICT (id) DO NOTHING;`,
                  [
                    act.id,
                    targetTripId,
                    resolveActivityTimestamp(act.ts),
                    act.user || act.user_name || "Traveler",
                    act.action || "updated trip",
                    act.detail || "",
                    userId,
                  ]
                );
              }
            }
            await client.query("COMMIT");
            txOpen = false;
          } catch (err) {
            if (txOpen) {
              try {
                await client.query("ROLLBACK");
              } catch {}
            }
            throw err;
          } finally {
            client.release();
          }
          break;
        }

        case "DELETE_TRIP": {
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
          } catch (err) {
            if (txOpen) {
              try {
                await client.query("ROLLBACK");
              } catch {}
            }
            throw err;
          } finally {
            client.release();
          }
          break;
        }
      }

      return sendJson(res, 200, { success: true, processedVia: "postgres" });
    } catch (err: any) {
      // Fix 3: Never fall back silently from Postgres to local store on DB error
      console.warn("Error executing mutation in api/sync/mutation:", err?.message || err);
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
  }

  // Local store path (strictly gated by ALLOW_LOCAL_STORE=true in non-production)
  const store = getLocalStore();
  if (type === "RECORD_PAYMENT") {
    const idx = store.payments.findIndex((p: any) => p.id === payload.id && p.trip_id === tripId);
    if (idx >= 0) store.payments[idx] = { ...store.payments[idx], ...payload, trip_id: tripId };
    else if (!store.payments.some((p: any) => p.id === payload.id)) {
      store.payments.push({ ...payload, trip_id: tripId });
    }
  } else if (type === "DELETE_PAYMENT") {
    const paymentId = payload.paymentId || payload.id;
    if (paymentId) {
      store.payments = store.payments.filter((p: any) => !(p.id === paymentId && p.trip_id === tripId));
    }
  } else if (type === "SAVE_EXPENSE") {
    const safePayload = {
      ...payload,
      created_by: userId,
      createdBy: userId,
      receiptUrl: sanitizeReceiptUrl(payload.receiptUrl),
    };
    const idx = store.expenses.findIndex((e: any) => e.id === safePayload.id && e.trip_id === tripId);
    if (idx >= 0) {
      store.expenses[idx] = {
        ...store.expenses[idx],
        ...safePayload,
        created_by: store.expenses[idx].created_by || store.expenses[idx].createdBy || userId,
        createdBy: store.expenses[idx].createdBy || store.expenses[idx].created_by || userId,
        trip_id: tripId,
      };
    } else if (!store.expenses.some((e: any) => e.id === safePayload.id)) {
      store.expenses.push({ ...safePayload, trip_id: tripId });
    }
  } else if (type === "DELETE_EXPENSE") {
    const expenseId = payload.expenseId || payload.id;
    if (expenseId) {
      store.expenses = store.expenses.map((e: any) =>
        e.id === expenseId && e.trip_id === tripId ? { ...e, deleted: true } : e
      );
    }
  } else if (type === "SAVE_MEMBER") {
    const desiredMemId =
      payload.id || payload.userId || payload.user_id || generateTripMemberId();
    const requestedUserId = String(payload.userId || payload.user_id || desiredMemId);
    const resolvedRow = resolveLocalTripMemberRow(
      store,
      tripId,
      desiredMemId,
      requestedUserId
    );
    const existing =
      resolvedRow.index >= 0 ? store.trip_members[resolvedRow.index] : null;

    if (!isTripAdmin) {
      if (existing) {
        const ownsRow =
          String(existing.user_id || "") === userId ||
          String(existing.id || "") === userId;
        if (!ownsRow) {
          logSecurityEvent("PERMISSION_DENIED", {
            scope: "sync-update-other-member",
            userId,
            tripId,
            memberId: desiredMemId,
          });
          return sendJson(res, 403, {
            success: false,
            error: "Access denied: You can only edit your own member profile.",
          });
        }
      } else {
        logSecurityEvent("PERMISSION_DENIED", {
          scope: "sync-create-member-non-admin",
          userId,
          tripId,
          memberId: desiredMemId,
        });
        return sendJson(res, 403, {
          success: false,
          error: "Access denied: Only trip admins can add members manually.",
        });
      }
    }

    const resolvedUserId = !isTripAdmin
      ? String(existing?.user_id || existing?.id || userId)
      : !payload.userId && !payload.user_id && existing?.user_id
      ? String(existing.user_id)
      : requestedUserId;
    const reqRole = String(payload.role || "participant").toLowerCase();
    const safeRole =
      !isTripAdmin && (reqRole === "owner" || reqRole === "admin")
        ? existing?.role || "participant"
        : payload.role || "participant";
    const finalRole = isTripAdmin ? safeRole : existing?.role || "participant";

    if (resolvedRow.index >= 0) {
      store.trip_members[resolvedRow.index] = {
        ...store.trip_members[resolvedRow.index],
        name: payload.name ?? store.trip_members[resolvedRow.index].name,
        avatar_color: payload.avatarColor ?? store.trip_members[resolvedRow.index].avatar_color,
        phone: payload.phone ?? store.trip_members[resolvedRow.index].phone,
        email: payload.email ?? store.trip_members[resolvedRow.index].email,
        status: payload.status ?? store.trip_members[resolvedRow.index].status,
        role: finalRole,
        id: resolvedRow.id,
        trip_id: tripId,
        ...(isTripAdmin ? { user_id: resolvedUserId } : {}),
      };
    } else {
      store.trip_members.push({
        id: resolvedRow.id,
        trip_id: tripId,
        user_id: resolvedUserId,
        name: payload.name || "Member",
        role: finalRole,
        avatar_color: payload.avatarColor || "#0F6B65",
        phone: payload.phone || "",
        email: payload.email || "",
        status: payload.status || "active",
        joined_at: new Date().toISOString(),
      });
    }
    if (resolvedUserId && resolvedUserId !== resolvedRow.id) {
      const localTrip = store.trips.find((t: any) => t.id === tripId);
      if (localTrip) {
        const nextIds = Array.from(
          new Set([
            ...(Array.isArray(localTrip.memberUserIds) ? localTrip.memberUserIds : []),
            ...(Array.isArray(localTrip.member_user_ids) ? localTrip.member_user_ids : []),
            resolvedUserId,
          ].filter(Boolean))
        );
        localTrip.memberUserIds = nextIds;
        localTrip.member_user_ids = nextIds;
      }
    }
  } else if (type === "DELETE_MEMBER") {
    const memberId = payload.memberId || payload.id;
    if (memberId) {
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
        for (const t of store.trips || []) {
          if (t.id !== tripId || t.owner_id === removedId || t.ownerId === removedId) continue;
          const key = Array.isArray(t.member_user_ids) ? "member_user_ids" : "memberUserIds";
          if (Array.isArray(t[key])) t[key] = t[key].filter((id: any) => String(id) !== removedId);
        }
      }
    }
  } else if (type === "SAVE_ACTIVITY") {
    store.activities.push({
      ...payload,
      ts: resolveActivityTimestamp(payload.ts),
      actor_id: userId,
      actorId: userId,
      trip_id: tripId,
    });
  } else if (type === "SAVE_TRIP_SNAPSHOT") {
    const idx = store.trips.findIndex((t: any) => t.id === tripId);
    if (idx < 0) {
      // Create path: confirmed absent and ownerId === userId
      const memberUserIds = Array.from(
        new Set(
          [
            userId,
            ...(payload.memberUserIds || []),
            ...(payload.members || []).map((m) => m.userId || m.user_id || m.id),
          ].filter(Boolean)
        )
      );
      store.trips.push({
        id: tripId,
        title: payload.title || payload.name || "Untitled Trip",
        location: payload.location || payload.destination || "Destination",
        destination: payload.destination || payload.location || "Destination",
        startDate: payload.startDate || new Date().toISOString().split("T")[0],
        endDate: payload.endDate || new Date().toISOString().split("T")[0],
        currency: payload.currency || "INR",
        status: payload.status || "ACTIVE",
        owner_id: userId,
        ownerId: userId,
        ownerName: payload.ownerName || "Traveler",
        member_user_ids: memberUserIds,
        memberUserIds,
        invite_code: payload.inviteCode || generateSecureInviteCode(),
        inviteCode: payload.inviteCode || generateSecureInviteCode(),
        invite_expires_at: payload.inviteExpiresAt || getDefaultInviteExpiryIso(),
        inviteExpiresAt: payload.inviteExpiresAt || getDefaultInviteExpiryIso(),
        created_at: new Date().toISOString(),
      });
    } else if (isTripAdmin) {
      const existing = store.trips[idx];
      const memberUserIds = Array.from(
        new Set(
          [
            existing.owner_id || existing.ownerId || userId,
            userId,
            ...(payload.memberUserIds || existing.member_user_ids || existing.memberUserIds || []),
            ...(payload.members || []).map((m) => m.userId || m.user_id || m.id),
          ].filter(Boolean)
        )
      );
      store.trips[idx] = {
        ...existing,
        title: payload.title || payload.name || existing.title,
        location: payload.location ?? existing.location,
        destination: payload.destination ?? existing.destination,
        startDate: payload.startDate ?? existing.startDate,
        endDate: payload.endDate ?? existing.endDate,
        currency: payload.currency ?? existing.currency,
        status: payload.status ?? existing.status,
        member_user_ids: memberUserIds,
        memberUserIds,
        id: tripId,
      };
    }

    if (isTripAdmin && Array.isArray(payload.members)) {
      for (const member of payload.members) {
        if (!member) continue;
        const desiredMemId =
          member.id || member.userId || member.user_id || generateTripMemberId();
        const memberUserId = String(member.userId || member.user_id || desiredMemId);
        const resolvedRow = resolveLocalTripMemberRow(
          store,
          tripId,
          desiredMemId,
          memberUserId
        );
        const existingRow =
          resolvedRow.index >= 0 ? store.trip_members[resolvedRow.index] : null;
        const rec = {
          id: resolvedRow.id,
          trip_id: tripId,
          user_id: memberUserId,
          name: member.name || "Member",
          role: member.role || "participant",
          avatar_color: member.avatarColor || "#0F6B65",
          phone: member.phone || "",
          email: member.email || "",
          status: member.status || "active",
          joined_at: existingRow?.joined_at || new Date().toISOString(),
        };
        if (resolvedRow.index >= 0) store.trip_members[resolvedRow.index] = { ...store.trip_members[resolvedRow.index], ...rec };
        else store.trip_members.push(rec);
      }
    }

    if (Array.isArray(payload.expenses)) {
      for (const expense of payload.expenses) {
        if (!expense || !expense.id) continue;
        if (!isTripAdmin) {
          const ownership = await checkExpenseOwnership(null, tripId, expense.id, userId);
          if (ownership.exists && !ownership.isOwner) {
            continue;
          }
        }
        const safeExp = { ...expense, trip_id: tripId, receiptUrl: sanitizeReceiptUrl(expense.receiptUrl) };
        const eIdx = store.expenses.findIndex((e: any) => e.id === expense.id && e.trip_id === tripId);
        if (eIdx >= 0) {
          store.expenses[eIdx] = { ...store.expenses[eIdx], ...safeExp };
        } else {
          store.expenses.push({ ...safeExp, created_by: userId, createdBy: userId });
        }
      }
    }
  } else if (type === "DELETE_TRIP") {
    store.trips = store.trips.filter((t: any) => t.id !== tripId);
    store.trip_members = store.trip_members.filter((m: any) => m.trip_id !== tripId);
    store.expenses = store.expenses.filter((e: any) => e.trip_id !== tripId);
    store.payments = store.payments.filter((p: any) => p.trip_id !== tripId);
    store.activities = store.activities.filter((a: any) => a.trip_id !== tripId);
  }
  saveLocalStore(store);

  return sendJson(res, 200, { success: true, processedVia: "local_store" });
}

export default withSentry(handler);
