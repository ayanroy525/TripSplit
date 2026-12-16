import { afterEach, describe, expect, it, vi } from "vitest";
import { recordPaymentAtomic, confirmPaymentAtomic, deletePaymentFromDatabase } from "../src/utils/storage/members";
import { saveExpenseAtomic, deleteExpenseFromDatabase } from "../src/utils/storage/expenses";
import { saveTripToDatabase } from "../src/utils/storage/trips";

function mockResponse(status: number, body: any) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as any;
}

const payment = {
  id: "pay_1",
  tripId: "trip_1",
  from: "u1",
  to: "u2",
  fromUserId: "u1",
  toUserId: "u2",
  amount: 100,
  currency: "INR",
  status: "pending_confirmation" as const,
  method: "UPI",
  note: "",
  ts: new Date().toISOString(),
  createdAt: new Date().toISOString(),
};

const expense = {
  id: "exp_1",
  tripId: "trip_1",
  title: "Dinner",
  amount: 100,
  category: "Food",
  date: "2026-12-16",
  paidBy: "u1",
  createdBy: "u1",
  method: "equal" as const,
  participants: ["u1", "u2"],
  splits: { u1: 50, u2: 50 },
};

describe("payment/expense/trip storage error propagation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws (does not silently succeed) when recording a pending_confirmation payment gets 400", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(400, { success: false, error: "Invalid payment status" })
    );
    await expect(recordPaymentAtomic("trip_1", payment as any)).rejects.toThrow(/Invalid payment status/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("throws on 401 unauthorized for expense save", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(401, { success: false, error: "Session expired" })
    );
    await expect(saveExpenseAtomic("trip_1", expense as any)).rejects.toThrow(/Session expired|session/i);
  });

  it("throws on 500 for expense save (server error, no fake success)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(500, { success: false, error: "Database unavailable" })
    );
    await expect(saveExpenseAtomic("trip_1", expense as any)).rejects.toThrow(/Database unavailable|Failed|Network/i);
  });

  it("throws on network error for payment confirm (no fake success)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    await expect(confirmPaymentAtomic("trip_1", "pay_1", "u2")).rejects.toThrow(/Network|offline|connection/i);
  });

  it("throws on 4xx delete expense (no silent swallow)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(403, { success: false, error: "Forbidden" })
    );
    await expect(deleteExpenseFromDatabase("trip_1", "exp_1")).rejects.toThrow(/Forbidden/);
  });

  it("throws on 4xx delete payment (no silent swallow)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(404, { success: false, error: "Payment not found" })
    );
    await expect(deletePaymentFromDatabase("trip_1", "pay_1")).rejects.toThrow(/Payment not found/);
  });

  it("throws on 4xx save trip (no fake success)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(409, { success: false, error: "Trip already exists." })
    );
    await expect(saveTripToDatabase({ id: "trip_1", title: "T", currency: "INR", members: [], expenses: [], payments: [], activities: [] } as any)).rejects.toThrow(/Trip already exists/);
  });
});
