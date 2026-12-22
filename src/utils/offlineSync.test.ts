import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

class MemStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

const ACTIVE_USER_KEY = "trip_expense_splitter_active_user_v1";
const GLOBAL_QUEUE_KEY = "tripsplit_offline_mutation_queue_v1";

function installWindow(storage: MemStorage, onLine = false) {
  vi.stubGlobal("window", { localStorage: storage, addEventListener: () => {} });
  vi.stubGlobal("navigator", { onLine });
}

let offline: typeof import("./offlineSync");

describe("offline mutation queue scoping + 4xx handling", () => {
  let storage: MemStorage;

  beforeEach(() => {
    storage = new MemStorage();
    installWindow(storage, false);
    storage.setItem(ACTIVE_USER_KEY, JSON.stringify({ id: "u1" }));
  });

  it("scopes the queue per active user (no cross-user flush of queued mutations)", async () => {
    offline = await import("./offlineSync");

    offline.enqueueMutation("SAVE_MEMBER", "trip_1", { id: "m1", userId: "u1", name: "A" });

    // Queued under the active user key
    const userKey = `${GLOBAL_QUEUE_KEY}:u1`;
    expect(storage.getItem(userKey)).toContain("m1");

    // Other account on same browser does not see it
    storage.setItem(ACTIVE_USER_KEY, JSON.stringify({ id: "u2" }));
    const other = offline.getQueuedMutations();
    expect(other).toHaveLength(0);

    // Original user still sees their own queue
    storage.setItem(ACTIVE_USER_KEY, JSON.stringify({ id: "u1" }));
    expect(offline.getQueuedMutations()).toHaveLength(1);
  });

  it("reports whether a specific failed write was parked in the queue", async () => {
    offline = await import("./offlineSync");

    expect(offline.isMutationQueued("SAVE_EXPENSE", "trip_1", "exp_1")).toBe(false);
    offline.enqueueMutation("SAVE_EXPENSE", "trip_1", { id: "exp_1", title: "Tea" });

    expect(offline.isMutationQueued("SAVE_EXPENSE", "trip_1", "exp_1")).toBe(true);
    expect(offline.isMutationQueued("SAVE_EXPENSE", "trip_1", "exp_other")).toBe(false);
    expect(offline.isMutationQueued("SAVE_EXPENSE", "trip_other", "exp_1")).toBe(false);
    expect(offline.isMutationQueued("RECORD_PAYMENT", "trip_1", "exp_1")).toBe(false);
  });

  it("drops a 4xx-rejected mutation from the queue and surfaces the server error", async () => {
    offline = await import("./offlineSync");

    // Queue while offline
    offline.enqueueMutation("SAVE_MEMBER", "trip_1", { id: "m1", userId: "u1", name: "A" });
    expect(offline.getQueuedMutations()).toHaveLength(1);

    // Go online and mock the server rejecting with 403
    vi.stubGlobal("navigator", { onLine: true });
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ success: false, error: "Access denied: Only trip admins can add members manually." }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await offline.flushMutationQueue();
    expect(res.flushed).toBe(0);
    expect(res.remaining).toBe(0);
    // Item was permanently rejected: dropped from queue
    expect(offline.getQueuedMutations()).toHaveLength(0);
    // ...but the reason is surfaced via sync state
    expect(offline.getSyncState().lastError).toBe(
      "Access denied: Only trip admins can add members manually."
    );

  });

  it("keeps a 5xx item queued for retry (transient failure)", async () => {
    offline = await import("./offlineSync");

    offline.enqueueMutation("SAVE_MEMBER", "trip_1", { id: "m1", userId: "u1", name: "A" });
    vi.stubGlobal("navigator", { onLine: true });
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ success: false, error: "Internal" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await offline.flushMutationQueue();
    expect(res.flushed).toBe(0);
    expect(res.remaining).toBe(1);
    const queue = offline.getQueuedMutations();
    expect(queue).toHaveLength(1);
    expect(queue[0].retryCount).toBe(1);

  });
});
