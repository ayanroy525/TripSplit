import { Member, Payment, Activity } from "../../types";
import {
  enqueueMutation,
  getAuthHeaders,
  getApiUrl,
  handleApiUnauthorized,
  notifyTripMutated,
} from "../offlineSync";

async function readApiError(res: any, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
  } catch {}
  return fallback;
}

export async function recordPaymentAtomic(
  tripId: string,
  payment: Payment,
  activity?: Activity
): Promise<void> {
  if (!tripId || !payment) return;

  const payload = { ...payment, activity };

  let res: any;
  try {
    res = await fetch(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/payments`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn("Network error in recordPaymentAtomic, queueing offline mutation:", err);
    enqueueMutation("RECORD_PAYMENT", tripId, payload);
    throw new Error("Network error while recording payment. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to record payment (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("RECORD_PAYMENT", tripId, payload);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function confirmPaymentAtomic(
  tripId: string,
  paymentId: string,
  confirmedBy: string,
  activity?: Activity
): Promise<void> {
  if (!tripId || !paymentId) return;

  const payload = {
    id: paymentId,
    status: "confirmed",
    confirmedBy,
    confirmedAt: new Date().toISOString(),
    activity,
  };

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/payments/${encodeURIComponent(paymentId)}`),
      {
        method: "PUT",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify(payload),
      }
    );
  } catch (err) {
    console.warn("Network error in confirmPaymentAtomic, queueing offline mutation:", err);
    enqueueMutation("RECORD_PAYMENT", tripId, payload);
    throw new Error("Network error while confirming payment. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to confirm payment (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("RECORD_PAYMENT", tripId, payload);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function addPaymentToDatabase(tripId: string, payment: Payment): Promise<void> {
  if (!tripId || !payment) return;

  let res: any;
  try {
    res = await fetch(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/payments`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(payment),
    });
  } catch (err) {
    console.warn("Network error adding payment, queueing offline mutation:", err);
    enqueueMutation("RECORD_PAYMENT", tripId, payment);
    throw new Error("Network error while adding payment. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to add payment (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("RECORD_PAYMENT", tripId, payment);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function updatePaymentInDatabase(tripId: string, payment: Payment): Promise<void> {
  if (!tripId || !payment) return;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/payments/${encodeURIComponent(payment.id)}`),
      {
        method: "PUT",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify(payment),
      }
    );
  } catch (err) {
    console.warn("Network error updating payment, queueing offline mutation:", err);
    enqueueMutation("RECORD_PAYMENT", tripId, payment);
    throw new Error("Network error while updating payment. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to update payment (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("RECORD_PAYMENT", tripId, payment);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function deletePaymentFromDatabase(tripId: string, paymentId: string): Promise<void> {
  if (!tripId || !paymentId) return;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/payments/${encodeURIComponent(paymentId)}`),
      {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify({ paymentId }),
      }
    );
  } catch (err) {
    console.warn("Network error deleting payment, queueing offline mutation:", err);
    enqueueMutation("DELETE_PAYMENT", tripId, { paymentId });
    throw new Error("Network error while deleting payment. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to delete payment (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("DELETE_PAYMENT", tripId, { paymentId });
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function addMemberToDatabase(tripId: string, member: Member): Promise<Member> {
  if (!tripId || !member) return member;

  const fallbackMember: Member = {
    ...member,
    userId: member.userId || member.id,
  };

  let res: any;
  try {
    res = await fetch(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/trip_members`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(fallbackMember),
    });
  } catch (err) {
    console.warn("Network error adding member, queueing offline mutation:", err);
    enqueueMutation("SAVE_MEMBER", tripId, fallbackMember);
    throw new Error("Network error while adding member. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to add member (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_MEMBER", tripId, fallbackMember);
    }
    throw new Error(message);
  }

  let data: { member?: Member & { user_id?: string } } = {};
  try {
    data = (await res.json()) as { member?: Member & { user_id?: string } };
  } catch {}
  notifyTripMutated(tripId);
  if (data?.member) {
    const savedMember: Member = {
      ...fallbackMember,
      ...data.member,
      id: data.member.id || fallbackMember.id,
      userId: data.member.userId || data.member.user_id || fallbackMember.userId,
    };
    return savedMember;
  }
  return fallbackMember;
}

export async function updateMemberInDatabase(tripId: string, member: Member): Promise<Member> {
  if (!tripId || !member) return member;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/trip_members/${encodeURIComponent(member.id)}`),
      {
        method: "PUT",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify(member),
      }
    );
  } catch (err) {
    console.warn("Network error updating member, queueing offline mutation:", err);
    enqueueMutation("SAVE_MEMBER", tripId, member);
    throw new Error("Network error while updating member. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to update member (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_MEMBER", tripId, member);
    }
    throw new Error(message);
  }

  let data: { member?: Member & { user_id?: string } } = {};
  try {
    data = (await res.json()) as { member?: Member & { user_id?: string } };
  } catch {}
  notifyTripMutated(tripId);
  if (data?.member) {
    return {
      ...member,
      ...data.member,
      id: data.member.id || member.id,
      userId: data.member.userId || data.member.user_id || member.userId || member.id,
    };
  }
  return member;
}

export async function deleteMemberFromDatabase(tripId: string, memberId: string): Promise<void> {
  if (!tripId || !memberId) return;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/trip_members/${encodeURIComponent(memberId)}`),
      {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify({ memberId }),
      }
    );
  } catch (err) {
    console.warn("Network error deleting member, queueing offline mutation:", err);
    enqueueMutation("DELETE_MEMBER", tripId, { memberId });
    throw new Error("Network error while removing member. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to remove member (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("DELETE_MEMBER", tripId, { memberId });
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function addActivityToDatabase(tripId: string, activity: Activity): Promise<void> {
  if (!tripId || !activity) return;

  let res: any;
  try {
    res = await fetch(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/activities`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(activity),
    });
  } catch (err) {
    console.warn("Network error adding activity, queueing offline mutation:", err);
    enqueueMutation("SAVE_ACTIVITY", tripId, activity);
    throw new Error("Network error while saving activity. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to save activity (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_ACTIVITY", tripId, activity);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export const addPaymentToFirestore = addPaymentToDatabase;
export const updatePaymentInFirestore = updatePaymentInDatabase;
export const deletePaymentFromFirestore = deletePaymentFromDatabase;
export const addMemberToFirestore = addMemberToDatabase;
export const updateMemberInFirestore = updateMemberInDatabase;
export const deleteMemberFromFirestore = deleteMemberFromDatabase;
export const addActivityToFirestore = addActivityToDatabase;
