import { describe, it, expect } from "vitest";
import {
  cleanStoredNotifications,
  isDuplicateNotification,
  isNotificationEnabledByPreferences,
  MAX_NOTIFICATIONS,
} from "../context/NotificationContext";
import { AppNotification } from "../types";

function notif(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: "n1",
    tripId: "trip_real",
    tripTitle: "Rajasthan Trip",
    type: "expense_added",
    title: "New Expense Logged",
    body: "Ayan added 'Dinner' for ₹500",
    actorName: "Ayan",
    read: false,
    timestamp: new Date("2026-12-16T10:00:00.000Z").toISOString(),
    ...overrides,
  };
}

describe("Notification inbox hygiene", () => {
  it("drops fake seed notifications, system alerts and malformed entries", () => {
    const raw = [
      notif({ id: "notif_init_1", tripId: "trip_puri_2026", actorName: "Alex" }),
      notif({ id: "n_real", actorName: "Sneha" }),
      notif({ id: "n_sys", type: "system", title: "Notice" }),
      { id: "n_bad", title: "Broken" },
      null,
    ];
    const cleaned = cleanStoredNotifications(raw, "Ayan");
    expect(cleaned.map((n) => n.id)).toEqual(["n_real"]);
  });

  it("keeps your own real activity but marks it read (no fake unread badge)", () => {
    const raw = [
      notif({ id: "n_self", actorName: "Ayan Roy", read: false }),
      notif({ id: "n_other", actorName: "Sneha", read: false, body: "Sneha added 'Tea' for ₹50" }),
    ];
    const cleaned = cleanStoredNotifications(raw, "  ayan roy ");
    expect(cleaned.find((n) => n.id === "n_self")?.read).toBe(true);
    expect(cleaned.find((n) => n.id === "n_other")?.read).toBe(false);
  });

  it("collapses exact duplicates and same-record repeats, newest first, capped", () => {
    const raw = Array.from({ length: MAX_NOTIFICATIONS + 10 }, (_, i) =>
      notif({
        id: `n_${i}`,
        relatedId: "exp_1",
        body: "Sneha added 'Dinner' for ₹500",
        actorName: "Sneha",
        timestamp: new Date(Date.UTC(2026, 11, 16, 0, 0, i)).toISOString(),
      })
    );
    const cleaned = cleanStoredNotifications(raw, "Ayan");
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].id).toBe(`n_${MAX_NOTIFICATIONS + 9}`);
  });

  it("caps the inbox at MAX_NOTIFICATIONS for distinct entries", () => {
    const raw = Array.from({ length: MAX_NOTIFICATIONS + 5 }, (_, i) =>
      notif({
        id: `d_${i}`,
        body: `Sneha added 'Item ${i}' for ₹${i}`,
        actorName: "Sneha",
      })
    );
    expect(cleanStoredNotifications(raw, "Ayan")).toHaveLength(MAX_NOTIFICATIONS);
  });

  it("preference toggles gate only categories the app actually emits", () => {
    const prefs = {
      browserPush: false,
      inAppToasts: false,
      soundEnabled: false,
      notifyOnExpense: false,
      notifyOnSettlement: false,
    };
    expect(isNotificationEnabledByPreferences(prefs, "expense_added")).toBe(false);
    expect(isNotificationEnabledByPreferences(prefs, "expense_updated")).toBe(false);
    expect(isNotificationEnabledByPreferences(prefs, "payment_recorded")).toBe(false);
    expect(isNotificationEnabledByPreferences(prefs, "settlement_confirmed")).toBe(false);
    // No toggles exist for these: the app never emits them via notify().
    expect(isNotificationEnabledByPreferences(prefs, "member_joined")).toBe(true);
    expect(isNotificationEnabledByPreferences(prefs, "debt_reminder")).toBe(true);
    expect(isNotificationEnabledByPreferences(prefs, "system")).toBe(true);
  });

  it("isDuplicateNotification matches relatedId+type or identical content", () => {
    const existing = [notif({ relatedId: "pay_1", type: "payment_recorded" })];
    expect(
      isDuplicateNotification(existing, {
        type: "payment_recorded",
        title: "Manual Payment Recorded",
        body: "whatever",
        tripId: "trip_other",
        relatedId: "pay_1",
      })
    ).toBe(true);
    expect(
      isDuplicateNotification(existing, {
        type: "payment_recorded",
        title: "Manual Payment Recorded",
        body: "whatever",
        tripId: "trip_other",
        relatedId: "pay_2",
      })
    ).toBe(false);
    expect(
      isDuplicateNotification([notif({ title: "X", body: "Y", tripId: "Z" })], {
        type: "expense_added",
        title: "X",
        body: "Y",
        tripId: "Z",
      })
    ).toBe(true);
  });
});
