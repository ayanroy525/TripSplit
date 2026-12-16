import { describe, it, expect, vi } from "vitest";
import {
  createSubmitLock,
  getOrCreateStableId,
  upsertExpenseLocally,
} from "./doubleSubmitGuard";
import type { Expense } from "../types";

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: "exp_test_1",
    title: "600",
    amount: 600,
    category: "Food",
    date: "2026-12-16",
    paidBy: "u1",
    createdBy: "u1",
    method: "equal",
    participants: ["u1"],
    splits: { u1: 600 },
    ...overrides,
  } as Expense;
}

describe("double-submit guard (duplicate expense regression)", () => {
  it("reuses one stable id per form attempt instead of minting a new id per click", () => {
    const store = new Map<string, string>();
    const gen = vi.fn(() => "exp_generated_once");

    const first = getOrCreateStableId(store, "__new_expense__", gen);
    const second = getOrCreateStableId(store, "__new_expense__", gen);
    const third = getOrCreateStableId(store, "__new_expense__", gen);

    expect(first).toBe("exp_generated_once");
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(gen).toHaveBeenCalledTimes(1);
  });

  it("gives different attempts different ids", () => {
    const store = new Map<string, string>();
    let n = 0;
    const gen = () => `exp_${++n}`;

    const a = getOrCreateStableId(store, "attempt_a", gen);
    const b = getOrCreateStableId(store, "attempt_b", gen);

    expect(a).not.toBe(b);
    expect(n).toBe(2);
  });

  it("submit lock blocks overlapping submissions until unlocked (failure/retry path)", () => {
    const lock = createSubmitLock();

    expect(lock.tryLock()).toBe(true);
    // Rapid extra clicks while the first save is in flight:
    expect(lock.tryLock()).toBe(false);
    expect(lock.tryLock()).toBe(false);

    lock.unlock();
    expect(lock.tryLock()).toBe(true);
    expect(lock.isLocked()).toBe(true);
  });

  it("upserting the same expense twice (double-click + stable id) yields one local row", () => {
    const expense = makeExpense({ id: "exp_dup_check" });

    let list = upsertExpenseLocally([], expense);
    // Simulated second click / retry with the SAME stable id:
    list = upsertExpenseLocally(list, { ...expense, title: "600" });
    list = upsertExpenseLocally(list, expense);

    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("exp_dup_check");
  });

  it("upsert replaces an existing row by id and prepends genuinely new expenses", () => {
    const a = makeExpense({ id: "exp_a", amount: 100 });
    const b = makeExpense({ id: "exp_b", amount: 600 });

    let list = upsertExpenseLocally([], a);
    list = upsertExpenseLocally(list, b);
    expect(list.map((e) => e.id)).toEqual(["exp_b", "exp_a"]);

    // Edit/retry of b stays in place, still one row per id.
    list = upsertExpenseLocally(list, { ...b, amount: 650 });
    expect(list).toHaveLength(2);
    expect(list.find((e) => e.id === "exp_b")?.amount).toBe(650);
  });
});
