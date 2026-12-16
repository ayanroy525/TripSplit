import { describe, it, expect } from "vitest";
import {
  loadSavedNavState,
  navStorageKey,
  parseSavedNavState,
  saveNavState,
} from "./navPersistence";

function makeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("navigation persistence (reload returns to same trip/tab)", () => {
  it("round-trips inside-trip state per user", () => {
    const storage = makeStorage();
    saveNavState(storage, "u1", { tripId: "trip_a", inside: true, tab: "expenses" });

    expect(loadSavedNavState(storage, "u1")).toEqual({
      tripId: "trip_a",
      inside: true,
      tab: "expenses",
    });
    // Different user on the same browser does not inherit the place.
    expect(loadSavedNavState(storage, "u2")).toBeNull();
  });

  it("round-trips hub state (inside=false)", () => {
    const storage = makeStorage();
    saveNavState(storage, "u1", { tripId: "trip_a", inside: false, tab: "home" });
    expect(loadSavedNavState(storage, "u1")?.inside).toBe(false);
  });

  it("returns null for missing/corrupt data and defaults invalid tabs to home", () => {
    expect(parseSavedNavState(null)).toBeNull();
    expect(parseSavedNavState("not-json")).toBeNull();
    expect(parseSavedNavState(JSON.stringify({ inside: true }))).toBeNull();
    expect(
      parseSavedNavState(JSON.stringify({ tripId: "t1", inside: true, tab: "bogus" }))
    ).toEqual({ tripId: "t1", inside: true, tab: "home" });
  });

  it("storage keys are namespaced per user", () => {
    expect(navStorageKey("u1")).toContain("u1");
    expect(navStorageKey("u1")).not.toBe(navStorageKey("u2"));
  });
});
