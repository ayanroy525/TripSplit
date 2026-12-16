import { describe, it, expect } from "vitest";
import { getExpenseParticipantError } from "./expenseValidation";

describe("expense participant validation (at least 2 participants)", () => {
  it("blocks zero participants", () => {
    expect(getExpenseParticipantError([])).toMatch(/at least 2 participants/);
    expect(getExpenseParticipantError(undefined as any)).toMatch(/at least 2 participants/);
  });

  it("blocks a single participant (no split occurs)", () => {
    expect(getExpenseParticipantError(["neha"])).toMatch(/at least 2 participants/);
    expect(getExpenseParticipantError(["ayan"])).toMatch(/at least 2 participants/);
  });

  it("allows two or more participants", () => {
    expect(getExpenseParticipantError(["ayan", "neha"])).toBeNull();
    expect(getExpenseParticipantError(["a", "b", "c"])).toBeNull();
  });
});
