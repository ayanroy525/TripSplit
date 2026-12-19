import { describe, it, expect } from "vitest";
import { isPaymentCreditorForUser } from "../api/_shared";

describe("Only the creditor can confirm a payment", () => {
  const pool = {
    query: async (_sql: string, params: any[]) => {
      const ids: string[] = params[2] || [];
      const userId: string = params[1];
      // Simulate a trip_members row linking this account to member "m_credit".
      const linkedIds = ["m_credit"];
      return { rows: linkedIds.some((id) => ids.includes(id)) && userId === "u_creditor" ? [{ 1: 1 }] : [] };
    },
  } as any;

  it("accepts the receiver's account id from the payment row", async () => {
    expect(
      await isPaymentCreditorForUser(pool, "trip_1", ["m_credit", "u_creditor"], "u_creditor")
    ).toBe(true);
  });

  it("accepts the receiver's member-row id linked to the acting account", async () => {
    expect(
      await isPaymentCreditorForUser(pool, "trip_1", ["m_credit"], "u_creditor")
    ).toBe(true);
  });

  it("rejects the debtor trying to confirm their own payment", async () => {
    expect(
      await isPaymentCreditorForUser(pool, "trip_1", ["m_debtor", "u_debtor"], "u_debtor")
    ).toBe(false);
  });

  it("fails closed when the receiver cannot be determined", async () => {
    expect(await isPaymentCreditorForUser(pool, "trip_1", [], "u_creditor")).toBe(false);
  });

  it("fails closed if the lookup errors", async () => {
    const broken = { query: async () => { throw new Error("db down"); } } as any;
    expect(
      await isPaymentCreditorForUser(broken, "trip_1", ["m_credit"], "u_creditor")
    ).toBe(false);
  });
});
