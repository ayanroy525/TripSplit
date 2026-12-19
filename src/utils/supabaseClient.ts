import { createClient } from "@supabase/supabase-js";
import { Trip, Member, Expense, Payment, Activity, UserAccount } from "../types";

const metaEnv: Record<string, any> = {
  ...(typeof process !== "undefined" && process.env ? process.env : {}),
  ...((import.meta as any).env || {}),
};

const isProduction =
  metaEnv.PROD === true ||
  metaEnv.NODE_ENV === "production" ||
  metaEnv.MODE === "production";

export function resolveSupabaseConfig(overrides?: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  isProduction?: boolean;
}): { url: string; anonKey: string } {
  const isProd = overrides?.isProduction !== undefined ? overrides.isProduction : isProduction;
  const urlCandidate =
    overrides?.supabaseUrl !== undefined
      ? overrides.supabaseUrl
      : metaEnv.VITE_SUPABASE_URL ||
        metaEnv.NEXT_PUBLIC_SUPABASE_URL ||
        metaEnv.SUPABASE_URL;

  const keyCandidates =
    overrides?.supabaseAnonKey !== undefined
      ? [overrides.supabaseAnonKey]
      : [
          metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY,
          metaEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
          metaEnv.SUPABASE_PUBLISHABLE_KEY,
          metaEnv.VITE_SUPABASE_ANON_KEY,
          metaEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
          metaEnv.SUPABASE_ANON_KEY,
        ];

  let resolvedKey = "";
  for (const candidate of keyCandidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      let cleanKey = candidate.trim().replace(/^["']|["']$/g, "");
      // Discard secret / service_role keys immediately to prevent browser privilege leaks
      if (
        cleanKey.startsWith("sb_secret_") ||
        cleanKey.toLowerCase().includes("service_role") ||
        cleanKey.toLowerCase().includes("secret")
      ) {
        if (overrides) {
          throw new Error("FATAL SECURITY ERROR: service_role or secret key detected in frontend configuration.");
        }
        console.error("SECURITY ALERT: Attempted use of secret service_role key in frontend client rejected.");
        continue;
      }
      if (
        cleanKey.startsWith("sb_publishable_") ||
        cleanKey.startsWith("eyJ")
      ) {
        resolvedKey = cleanKey;
        break;
      }
    }
  }

  if (
    isProd &&
    (overrides?.isProduction !== undefined || metaEnv.VITE_STRICT_SUPABASE_ENV === "true") &&
    (!urlCandidate || !resolvedKey)
  ) {
    throw new Error(
      "SECURITY ERROR: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are required in production. Fallback defaults are disabled."
    );
  }

  return {
    url: urlCandidate || "",
    anonKey: resolvedKey || "",
  };
}

const SUPABASE_CONFIG_ERROR =
  "SECURITY ERROR: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are required. " +
  "Copy .env.example to .env and set the Supabase project credentials.";

function createSupabaseClient() {
  const { url, anonKey } = resolveSupabaseConfig();

  if (!url || !anonKey) {
    // Unit tests import this module without a real project configured; use an
    // inert local endpoint so importing the module never performs network I/O.
    const isTest = metaEnv.NODE_ENV === "test" || metaEnv.MODE === "test";
    if (!isTest) {
      throw new Error(SUPABASE_CONFIG_ERROR);
    }
    return createClient("http://127.0.0.1:54321", "test-anon-key-not-configured", {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export const supabase = createSupabaseClient();

function generateCryptoInviteCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis !== "undefined" && globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `TRIP-${hex}`;
}

export function mapTripRowToTrip(
  row: any,
  members: Member[] = [],
  expenses: Expense[] = [],
  payments: Payment[] = [],
  activities: Activity[] = []
): Trip {
  return {
    id: row.id,
    title: row.title || "Untitled Trip",
    location: row.location || row.destination || "",
    destination: row.destination || row.location || "",
    startDate: row.start_date || "",
    endDate: row.end_date || "",
    currency: row.currency || "INR",
    status: row.status || "ACTIVE",
    ownerId: row.owner_id || "",
    ownerName: row.owner_name || "",
    memberUserIds: Array.isArray(row.member_user_ids) ? row.member_user_ids : [],
    inviteCode: row.invite_code || generateCryptoInviteCode(),
    inviteExpiresAt: row.invite_expires_at || undefined,
    createdAt: row.created_at || new Date().toISOString(),
    completedAt: row.completed_at || undefined,
    completedBy: row.completed_by || undefined,
    members,
    expenses,
    payments,
    activities,
  };
}

export function mapTripToRow(trip: Trip): Record<string, any> {
  const memberUserIds = Array.from(
    new Set([
      trip.ownerId,
      ...(trip.memberUserIds || []),
      ...(trip.members || []).map((m) => m.userId || m.id),
    ].filter(Boolean))
  );

  return {
    id: trip.id,
    title: trip.title || "Untitled Trip",
    location: trip.location || trip.destination || "Destination",
    destination: trip.destination || trip.location || "Destination",
    start_date: trip.startDate || new Date().toISOString().split("T")[0],
    end_date: trip.endDate || new Date().toISOString().split("T")[0],
    currency: trip.currency || "INR",
    status: trip.status || "ACTIVE",
    owner_id: trip.ownerId || "",
    owner_name: trip.ownerName || "Traveler",
    member_user_ids: memberUserIds,
    invite_code: trip.inviteCode || generateCryptoInviteCode(),
    invite_expires_at: trip.inviteExpiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    created_at: trip.createdAt || new Date().toISOString(),
    completed_at: trip.completedAt || null,
    completed_by: trip.completedBy || null,
    updated_at: new Date().toISOString(),
  };
}

export function mapMemberRowToMember(row: any): Member {
  return {
    id: row.id,
    userId: row.user_id || row.id,
    tripId: row.trip_id,
    name: row.name || "Traveler",
    role: row.role || "member",
    avatarColor: row.avatar_color || row.avatarColor || "#1F6259",
    avatarUrl: row.avatar_url || row.avatarUrl || undefined,
    phone: row.phone || "",
    email: row.email || "",
    joinedAt: row.joined_at || new Date().toISOString(),
    status: row.status || "active",
  };
}

export function mapMemberToRow(tripId: string, member: Member): Record<string, any> {
  const memId = member.id || member.userId || `m_${Date.now()}`;
  return {
    id: memId,
    trip_id: tripId,
    user_id: member.userId || memId,
    name: member.name || "Member",
    role: member.role || "member",
    avatar_color: member.avatarColor || "#1F6259",
    phone: member.phone || "",
    email: member.email || "",
    joined_at: member.joinedAt || new Date().toISOString(),
    status: member.status || "active",
  };
}

export function mapExpenseRowToExpense(row: any): Expense {
  return {
    id: row.id,
    expenseId: row.id,
    tripId: row.trip_id,
    title: row.title,
    amount: Number(row.amount) || 0,
    currency: row.original_currency || undefined,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : undefined,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : undefined,
    category: row.category || "General",
    date: row.date || "",
    paidBy: row.paid_by || "",
    payers: row.payers || null,
    createdBy: row.created_by || "",
    method: row.method || "equal",
    splitType: row.split_type || row.method || "equal",
    participants: Array.isArray(row.participants) ? row.participants : [],
    splits: typeof row.splits === "object" && row.splits !== null ? row.splits : {},
    splitPercentages: row.split_percentages || null,
    splitShares: row.split_shares || null,
    items: Array.isArray(row.items) ? row.items : undefined,
    notes: row.notes || "",
    receiptUrl: row.receipt_url || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deleted: Boolean(row.deleted),
    deletedAt: row.deleted_at || null,
    deletedBy: row.deleted_by || null,
    auditLogs: Array.isArray(row.audit_logs) ? row.audit_logs : [],
  };
}

export function mapExpenseToRow(tripId: string, expense: Expense): Record<string, any> {
  return {
    id: expense.id,
    trip_id: tripId,
    title: expense.title || "Expense",
    amount: Number(expense.amount) || 0,
    original_amount: expense.originalAmount != null ? Number(expense.originalAmount) : null,
    original_currency: expense.currency || null,
    exchange_rate: expense.exchangeRate != null ? Number(expense.exchangeRate) : null,
    category: expense.category || "General",
    date: expense.date || new Date().toISOString().split("T")[0],
    paid_by: expense.paidBy || "",
    payers: expense.payers || null,
    created_by: expense.createdBy || "",
    method: expense.method || "equal",
    split_type: expense.splitType || expense.method || "equal",
    participants: expense.participants || [],
    splits: expense.splits || {},
    split_percentages: expense.splitPercentages || null,
    split_shares: expense.splitShares || null,
    items: expense.items || null,
    notes: expense.notes || "",
    receipt_url: expense.receiptUrl || "",
    created_at: expense.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted: Boolean(expense.deleted),
    deleted_at: expense.deletedAt || null,
    deleted_by: expense.deletedBy || null,
    audit_logs: expense.auditLogs || [],
  };
}

export function mapPaymentRowToPayment(row: any): Payment {
  return {
    id: row.id,
    settlementId: row.id,
    tripId: row.trip_id,
    from: row.from_member_id || row.from_user_id || "",
    to: row.to_member_id || row.to_user_id || "",
    fromUserId: row.from_user_id || row.from_member_id || "",
    toUserId: row.to_user_id || row.to_member_id || "",
    amount: Number(row.amount) || 0,
    currency: row.original_currency || undefined,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : undefined,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : undefined,
    status: row.status || "confirmed",
    method: row.method || "Cash",
    ts: row.ts || "",
    note: row.note || "",
    createdAt: row.created_at,
    paidAt: row.paid_at || null,
    markedPaidBy: row.marked_paid_by || null,
    confirmedBy: row.confirmed_by || null,
    confirmedAt: row.confirmed_at || null,
    cancelledBy: row.cancelled_by || null,
    cancelledAt: row.cancelled_at || null,
    cancellationReason: row.cancellation_reason || null,
    disputedBy: row.disputed_by || null,
    disputedAt: row.disputed_at || null,
    disputeReason: row.dispute_reason || null,
    updatedAt: row.updated_at,
    auditLogs: Array.isArray(row.audit_logs) ? row.audit_logs : [],
  };
}

export function mapPaymentToRow(tripId: string, payment: Payment): Record<string, any> {
  return {
    id: payment.id,
    trip_id: tripId,
    from_member_id: payment.from || payment.fromUserId || "",
    to_member_id: payment.to || payment.toUserId || "",
    from_user_id: payment.fromUserId || payment.from || "",
    to_user_id: payment.toUserId || payment.to || "",
    amount: Number(payment.amount) || 0,
    original_amount: payment.originalAmount != null ? Number(payment.originalAmount) : null,
    original_currency: payment.currency || null,
    exchange_rate: payment.exchangeRate != null ? Number(payment.exchangeRate) : null,
    status: payment.status || "confirmed",
    method: payment.method || "Cash",
    ts: payment.ts || "",
    note: payment.note || "",
    created_at: payment.createdAt || new Date().toISOString(),
    paid_at: payment.paidAt || null,
    marked_paid_by: payment.markedPaidBy || null,
    confirmed_by: payment.confirmedBy || null,
    confirmed_at: payment.confirmedAt || null,
    cancelled_by: payment.cancelledBy || null,
    cancelled_at: payment.cancelledAt || null,
    cancellation_reason: payment.cancellationReason || null,
    disputed_by: payment.disputedBy || null,
    disputed_at: payment.disputedAt || null,
    dispute_reason: payment.disputeReason || null,
    updated_at: new Date().toISOString(),
    audit_logs: payment.auditLogs || [],
  };
}

export function mapActivityRowToActivity(row: any): Activity {
  return {
    id: row.id,
    ts: row.ts && row.ts !== "Just now" ? row.ts : row.created_at || new Date().toISOString(),
    user: row.user_name || "Someone",
    action: row.action || "",
    detail: row.detail || "",
    actorId: row.actor_id || undefined,
  };
}

export function mapActivityToRow(tripId: string, activity: Activity): Record<string, any> {
  const nowIso = new Date().toISOString();
  return {
    id: activity.id,
    trip_id: tripId,
    // Fix 9: Store a real ISO timestamp instead of "Just now"
    ts: activity.ts && activity.ts !== "Just now" ? activity.ts : nowIso,
    user_name: activity.user || "Someone",
    action: activity.action || "action",
    detail: activity.detail || "",
    actor_id: activity.actorId || null,
    created_at: nowIso,
  };
}

export function mapUserRowToUser(row: any): UserAccount {
  return {
    id: row.id,
    name: row.name || "Traveler",
    email: row.email || "",
    phone: row.phone || "",
    avatarColor: row.avatar_color || "#1F6259",
    avatarUrl: row.avatar_url || "",
    bio: row.bio || "",
    createdAt: row.created_at || new Date().toISOString(),
  };
}
