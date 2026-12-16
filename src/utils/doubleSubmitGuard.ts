import type { Expense } from "../types";

/**
 * Guards against duplicate records from repeated Save clicks.
 *
 * Forms must (a) reuse one stable record id for a single form submission
 * attempt until it succeeds, and (b) refuse overlapping submissions.
 * The server upserts by id, so a retry with the same id converges to one
 * row instead of creating duplicates.
 */
export function getOrCreateStableId(
  store: Map<string, string>,
  key: string,
  generate: () => string
): string {
  const existing = store.get(key);
  if (existing) return existing;
  const id = generate();
  store.set(key, id);
  return id;
}

export function createSubmitLock() {
  let locked = false;
  return {
    tryLock(): boolean {
      if (locked) return false;
      locked = true;
      return true;
    },
    unlock(): void {
      locked = false;
    },
    isLocked(): boolean {
      return locked;
    },
  };
}

/**
 * Insert a new expense or replace the existing one with the same id.
 * Guarantees the local list never contains two rows with the same id,
 * even if a save is submitted/retried more than once.
 */
export function upsertExpenseLocally(expenses: Expense[], expense: Expense): Expense[] {
  if (!expense?.id) return [expense, ...expenses];
  const idx = expenses.findIndex((e) => e.id === expense.id);
  if (idx < 0) return [expense, ...expenses];
  const next = [...expenses];
  next[idx] = expense;
  return next;
}
