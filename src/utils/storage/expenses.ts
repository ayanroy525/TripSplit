import { Expense, Activity } from "../../types";
import {
  enqueueMutation,
  getAuthHeaders,
  getApiUrl,
  handleApiUnauthorized,
  notifyTripMutated,
} from "../offlineSync";
import { fetchWithTimeout } from "../requestTimeout";

async function readApiError(res: any, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
  } catch {}
  return fallback;
}

export async function addExpenseToDatabase(tripId: string, expense: Expense): Promise<void> {
  if (!tripId || !expense) return;

  let res: any;
  try {
    res = await fetch(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/expenses`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(expense),
    });
  } catch (err) {
    console.warn("Network error adding expense, queueing offline mutation:", err);
    enqueueMutation("SAVE_EXPENSE", tripId, expense);
    throw new Error("Network error while adding expense. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to add expense (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_EXPENSE", tripId, expense);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function updateExpenseInDatabase(tripId: string, expense: Expense): Promise<void> {
  if (!tripId || !expense) return;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(expense.id)}`),
      {
        method: "PUT",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify(expense),
      }
    );
  } catch (err) {
    console.warn("Network error updating expense, queueing offline mutation:", err);
    enqueueMutation("SAVE_EXPENSE", tripId, expense);
    throw new Error("Network error while updating expense. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to update expense (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_EXPENSE", tripId, expense);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function deleteExpenseFromDatabase(tripId: string, expenseId: string): Promise<void> {
  if (!tripId || !expenseId) return;

  let res: any;
  try {
    res = await fetch(
      getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/expenses/${encodeURIComponent(expenseId)}`),
      {
        method: "DELETE",
        credentials: "include",
        headers: getAuthHeaders(true),
        body: JSON.stringify({ expenseId }),
      }
    );
  } catch (err) {
    console.warn("Network error deleting expense, queueing offline mutation:", err);
    enqueueMutation("DELETE_EXPENSE", tripId, { expenseId });
    throw new Error("Network error while deleting expense. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to delete expense (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("DELETE_EXPENSE", tripId, { expenseId });
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export async function saveExpenseAtomic(
  tripId: string,
  expense: Expense,
  activity?: Activity
): Promise<void> {
  if (!tripId || !expense) return;

  const payload = { ...expense, activity };

  let res: any;
  try {
    res = await fetchWithTimeout(getApiUrl(`/api/trips/${encodeURIComponent(tripId)}/expenses`), {
      method: "POST",
      credentials: "include",
      headers: getAuthHeaders(true),
      body: JSON.stringify(payload),
    });
  } catch (err) {
    // Includes network failures and stalled requests aborted by the timeout:
    // park the write so it retries in the background instead of hanging the form.
    console.warn("Network error in saveExpenseAtomic, queueing offline mutation:", err);
    enqueueMutation("SAVE_EXPENSE", tripId, payload);
    throw new Error("Network error while saving expense. Please check your connection and try again.");
  }

  if (handleApiUnauthorized(res)) {
    const message = await readApiError(res, "Your session has expired. Please log in again.");
    throw new Error(message);
  }

  if (!res.ok) {
    const message = await readApiError(res, `Failed to save expense (HTTP ${res.status}).`);
    if (res.status >= 500) {
      enqueueMutation("SAVE_EXPENSE", tripId, payload);
    }
    throw new Error(message);
  }

  notifyTripMutated(tripId);
}

export const addExpenseToFirestore = addExpenseToDatabase;
export const updateExpenseInFirestore = updateExpenseInDatabase;
export const deleteExpenseFromFirestore = deleteExpenseFromDatabase;
