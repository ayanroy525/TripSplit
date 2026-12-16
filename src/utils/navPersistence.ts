import type { NavTab } from "../types";

/**
 * Persists the user's place in the app (inside a trip + active tab) so a
 * reload — service-worker update, browser tab discard, or a crash — returns
 * them there instead of dumping them back on the Trips hub.
 */

const VALID_TABS: NavTab[] = [
  "home",
  "expenses",
  "settlement",
  "balances",
  "settlements",
  "analytics",
  "people",
  "members",
  "activity",
];

export interface SavedNavState {
  tripId: string;
  inside: boolean;
  tab: NavTab;
}

interface NavStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function navStorageKey(userId: string): string {
  return `tripsplit_nav_v1:${userId}`;
}

export function parseSavedNavState(raw: string | null): SavedNavState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.tripId !== "string" || !parsed.tripId) return null;
    const tab = VALID_TABS.includes(parsed.tab) ? (parsed.tab as NavTab) : "home";
    return {
      tripId: parsed.tripId,
      inside: parsed.inside === true,
      tab,
    };
  } catch {
    return null;
  }
}

export function loadSavedNavState(storage: NavStorage, userId: string): SavedNavState | null {
  if (!userId) return null;
  try {
    return parseSavedNavState(storage.getItem(navStorageKey(userId)));
  } catch {
    return null;
  }
}

export function saveNavState(storage: NavStorage, userId: string, state: SavedNavState): void {
  if (!userId) return;
  try {
    storage.setItem(navStorageKey(userId), JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode/quota) — navigation persistence is best-effort.
  }
}
