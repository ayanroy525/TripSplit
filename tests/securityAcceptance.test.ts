import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import { spawnSync } from "child_process";
import path from "path";
import syncMutationHandler from "../api/sync/mutation";
import tripHandler from "../api/trips/[tripId]";
import userTripsHandler from "../api/user-trips";
import loginHandler from "../api/auth/login";
import updatePasswordHandler from "../api/auth/update-password";
import {
  setPoolForTesting,
  resetPoolForTesting,
  generateSessionToken,
  verifySessionToken,
  verifyAdminRequest,
  hashPasswordNode,
  verifyPasswordMatchNode,
  validateProductionSecrets,
  resolveSafeRequestId,
  generateSecureInviteCode,
  INVITE_CODE_ALPHABET,
  getLocalStore,
  saveLocalStore,
  getValidatedSessionSecret,
  SESSION_COOKIE_NAME,
} from "../api/_shared";

function createMockReq(opts: {
  method?: string;
  url?: string;
  body?: any;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}) {
  return {
    method: opts.method || "POST",
    url: opts.url || "/",
    body: opts.body,
    query: opts.query || {},
    headers: {
      "x-requested-with": "XMLHttpRequest",
      "x-vercel-forwarded-for": `198.51.100.${crypto.randomInt(2, 250)}`,
      ...(opts.headers || {}),
    },
    socket: { remoteAddress: "127.0.0.1" },
  };
}

function createMockRes() {
  const headers: Record<string, string | string[]> = {};
  let statusCode = 200;
  let body: any = undefined;
  let ended = false;

  const res: any = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(key: string, val: string | string[]) {
      headers[key.toLowerCase()] = val;
    },
    getHeader(key: string) {
      return headers[key.toLowerCase()];
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      ended = true;
      return res;
    },
    end(chunk?: string) {
      if (chunk !== undefined) {
        try {
          body = JSON.parse(chunk);
        } catch {
          body = chunk;
        }
      }
      ended = true;
      return res;
    },
    get _status() {
      return statusCode;
    },
    get _body() {
      return body;
    },
    get _headers() {
      return headers;
    },
    get writableEnded() {
      return ended;
    },
  };
  return res;
}

describe("TripSplit Security & Reliability Acceptance Tests", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowLocal = process.env.ALLOW_LOCAL_STORE;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevPasswordSalt = process.env.PASSWORD_SALT;

  let snapshotStore: string;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.ALLOW_LOCAL_STORE = "true";
    process.env.SESSION_SECRET = "test_session_secret_with_more_than_32_characters_ok";
    process.env.PASSWORD_SALT = "test_password_salt_with_more_than_32_characters_ok";
    snapshotStore = JSON.stringify(getLocalStore());
    setPoolForTesting(null);
  });

  afterEach(() => {
    resetPoolForTesting();
    process.env.NODE_ENV = "test";
    process.env.ALLOW_LOCAL_STORE = "true";
    saveLocalStore(JSON.parse(snapshotStore));

    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;

    if (prevAllowLocal === undefined) delete process.env.ALLOW_LOCAL_STORE;
    else process.env.ALLOW_LOCAL_STORE = prevAllowLocal;

    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;

    if (prevPasswordSalt === undefined) delete process.env.PASSWORD_SALT;
    else process.env.PASSWORD_SALT = prevPasswordSalt;
  });

  // =========================================================================
  // ACCEPTANCE TEST 1:
  // A DB error in the trip existence check returns 503, not a snapshot write.
  // =========================================================================
  it("AT1: returns 503 when trip existence lookup throws in /api/sync/mutation (never takes create path)", async () => {
    const writes: string[] = [];
    const mockPool: any = {
      query: async (sql: string) => {
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("SELECT id, owner_id, member_user_ids FROM public.trips")) {
          throw new Error("simulated postgres connection drop");
        }
        if (/INSERT|UPDATE|DELETE/i.test(sql)) {
          writes.push(sql);
        }
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);

    const token = generateSessionToken("u_attacker", "attacker@example.com", "Attacker", 1);
    const res = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: {
          type: "SAVE_TRIP_SNAPSHOT",
          tripId: "trip_existing_123",
          payload: {
            id: "trip_existing_123",
            title: "Hijacked Trip",
            ownerId: "u_attacker",
          },
        },
      }),
      res
    );

    expect(res._status).toBe(503);
    expect(res._body?.success).toBe(false);
    expect(writes).toHaveLength(0);
  });

  // =========================================================================
  // ACCEPTANCE TEST 2:
  // A non-admin cannot change ownerId or roles through SAVE_TRIP_SNAPSHOT.
  // =========================================================================
  it("AT2: blocks a non-admin participant from changing ownerId or member roles via SAVE_TRIP_SNAPSHOT", async () => {
    const store = getLocalStore();
    const tripId = "trip_rbac_snapshot";
    store.trips.push({
      id: tripId,
      title: "Alps Trip",
      owner_id: "u_owner",
      ownerId: "u_owner",
      member_user_ids: ["u_owner", "u_part"],
      memberUserIds: ["u_owner", "u_part"],
      invite_code: "TRIP-ALPS2345",
      currency: "EUR",
      status: "ACTIVE",
    });
    store.trip_members.push(
      { id: "m_owner", trip_id: tripId, user_id: "u_owner", name: "Owner", role: "owner" },
      { id: "m_part", trip_id: tripId, user_id: "u_part", name: "Participant", role: "participant" }
    );
    store.users.push({
      id: "u_part",
      email: "part@example.com",
      name: "Participant",
      phone: null,
      avatar_color: "#0F6B65",
      password_hash: hashPasswordNode("Password123!"),
      token_version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    saveLocalStore(store);

    const partToken = generateSessionToken("u_part", "part@example.com", "Participant", 1);

    // Attempt 1: Try to hijack ownerId
    const ownerHijackRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(partToken)}` },
        body: {
          type: "SAVE_TRIP_SNAPSHOT",
          tripId,
          payload: {
            id: tripId,
            title: "Alps Trip",
            ownerId: "u_part",
            members: [
              { id: "m_owner", userId: "u_owner", name: "Owner", role: "owner" },
              { id: "m_part", userId: "u_part", name: "Participant", role: "participant" },
            ],
          },
        },
      }),
      ownerHijackRes
    );
    expect(ownerHijackRes._status).toBe(403);

    // Attempt 2: Try to escalate own role to admin
    const roleEscalationRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(partToken)}` },
        body: {
          type: "SAVE_TRIP_SNAPSHOT",
          tripId,
          payload: {
            id: tripId,
            title: "Alps Trip",
            ownerId: "u_owner",
            members: [
              { id: "m_owner", userId: "u_owner", name: "Owner", role: "owner" },
              { id: "m_part", userId: "u_part", name: "Participant", role: "admin" },
            ],
          },
        },
      }),
      roleEscalationRes
    );
    expect(roleEscalationRes._status).toBe(403);

    // Verify stored ownerId and roles remain intact
    const afterStore = getLocalStore();
    const trip = afterStore.trips.find((t) => t.id === tripId);
    const partMember = afterStore.trip_members.find((m) => m.id === "m_part");
    expect(trip.owner_id).toBe("u_owner");
    expect(partMember?.role).toBe("participant");
  });

  // =========================================================================
  // ACCEPTANCE TEST 3:
  // A participant cannot edit or delete another member's expense, with or without a DB pool.
  // =========================================================================
  it("AT3a: prevents participant from editing or deleting another member's expense WITHOUT a DB pool (local-store mode)", async () => {
    const store = getLocalStore();
    const tripId = "trip_exp_local";
    store.trips.push({
      id: tripId,
      title: "Local Expense Trip",
      owner_id: "u_owner",
      ownerId: "u_owner",
      member_user_ids: ["u_owner", "u_part_a", "u_part_b"],
      memberUserIds: ["u_owner", "u_part_a", "u_part_b"],
    });
    store.trip_members.push(
      { id: "m_owner", trip_id: tripId, user_id: "u_owner", name: "Owner", role: "owner" },
      { id: "m_part_a", trip_id: tripId, user_id: "u_part_a", name: "Alice", role: "participant" },
      { id: "m_part_b", trip_id: tripId, user_id: "u_part_b", name: "Bob", role: "participant" }
    );
    store.expenses.push({
      id: "exp_alice_1",
      trip_id: tripId,
      title: "Alice Dinner",
      amount: 1200,
      paid_by: "m_part_a",
      paidBy: "m_part_a",
      created_by: "u_part_a",
      createdBy: "u_part_a",
    });
    store.users.push({
      id: "u_part_b",
      email: "bob@example.com",
      name: "Bob",
      phone: null,
      avatar_color: "#0F6B65",
      password_hash: hashPasswordNode("Password123!"),
      token_version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    saveLocalStore(store);

    const bobToken = generateSessionToken("u_part_b", "bob@example.com", "Bob", 1);

    // Edit attempt via SAVE_EXPENSE
    const editRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(bobToken)}` },
        body: {
          type: "SAVE_EXPENSE",
          tripId,
          payload: {
            id: "exp_alice_1",
            title: "Tampered by Bob",
            amount: 1,
            paidBy: "m_part_a",
          },
        },
      }),
      editRes
    );
    expect(editRes._status).toBe(403);

    // Delete attempt via DELETE_EXPENSE
    const deleteRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(bobToken)}` },
        body: {
          type: "DELETE_EXPENSE",
          tripId,
          payload: { id: "exp_alice_1" },
        },
      }),
      deleteRes
    );
    expect(deleteRes._status).toBe(403);

    // Ensure expense was untouched
    const unchanged = getLocalStore().expenses.find((e) => e.id === "exp_alice_1");
    expect(unchanged?.title).toBe("Alice Dinner");
    expect(unchanged?.amount).toBe(1200);
  });

  it("AT3b: prevents participant from editing or deleting another member's expense WITH a DB pool", async () => {
    const tripId = "trip_exp_pg";
    const mockPool: any = {
      query: async (sql: string, params?: any[]) => {
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("SELECT id, owner_id, member_user_ids FROM public.trips")) {
          return { rows: [{ id: tripId, owner_id: "u_owner", member_user_ids: ["u_owner", "u_part_a", "u_part_b"] }] };
        }
        if (sql.includes("SELECT owner_id, member_user_ids FROM public.trips")) {
          return { rows: [{ owner_id: "u_owner", member_user_ids: ["u_owner", "u_part_a", "u_part_b"] }] };
        }
        if (sql.includes("SELECT tm.role FROM public.trip_members")) {
          return { rows: [{ role: "participant" }] };
        }
        if (sql.includes("FROM public.expenses e")) {
          return {
            rows: [{ created_by: "u_part_a", paid_by: "m_part_a", is_member_owner: false }],
          };
        }
        throw new Error(`Unexpected SQL write attempted: ${sql} params=${JSON.stringify(params)}`);
      },
    };
    setPoolForTesting(mockPool);

    const bobToken = generateSessionToken("u_part_b", "bob@example.com", "Bob", 1);

    const editRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(bobToken)}` },
        body: {
          type: "SAVE_EXPENSE",
          tripId,
          payload: { id: "exp_alice_pg", title: "Tampered", amount: 5, paidBy: "m_part_a" },
        },
      }),
      editRes
    );
    expect(editRes._status).toBe(403);

    const deleteRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(bobToken)}` },
        body: {
          type: "DELETE_EXPENSE",
          tripId,
          payload: { id: "exp_alice_pg" },
        },
      }),
      deleteRes
    );
    expect(deleteRes._status).toBe(403);
  });

  // =========================================================================
  // ACCEPTANCE TEST 4:
  // /api/trips/invite/join without a token returns 401.
  // =========================================================================
  it("AT4: returns 401 on /api/trips/invite/join without a valid session token", async () => {
    const res = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/join",
        query: { action: "invite-join", tripId: "invite-join" },
        body: {
          inviteCode: "TRIP-F25K4S",
          user: { id: "u_spoof", name: "Spoofer", email: "spoof@example.com" },
        },
      }),
      res
    );

    expect(res._status).toBe(401);
    expect(res._body?.success).toBe(false);
  });

  // =========================================================================
  // ACCEPTANCE TEST 5:
  // Joining with someone else's email or phone in the body does not claim their placeholder member.
  // =========================================================================
  it("AT5: ignores spoofed email/phone in join body and never claims another person's placeholder member", async () => {
    const tripId = "trip_claim_guard";
    const inviteCode = "TRIP-CLMG2345";
    const store = getLocalStore();

    store.trips.push({
      id: tripId,
      title: "Claim Guard Trip",
      owner_id: "u_owner",
      ownerId: "u_owner",
      invite_code: inviteCode,
      inviteCode,
      invite_expires_at: new Date(Date.now() + 86400_000).toISOString(),
      member_user_ids: ["u_owner"],
      memberUserIds: ["u_owner"],
    });
    // Victim placeholder member waiting to be claimed by victim@example.com / +19998887777
    store.trip_members.push(
      { id: "m_owner_cg", trip_id: tripId, user_id: "u_owner", name: "Owner", role: "owner" },
      {
        id: "m_victim_placeholder",
        trip_id: tripId,
        user_id: undefined,
        name: "Victim Placeholder",
        email: "victim@example.com",
        phone: "+19998887777",
        role: "participant",
      }
    );
    // Authenticated attacker DB record has completely different email/phone
    store.users.push({
      id: "u_attacker_cg",
      email: "attacker@example.com",
      name: "Real Attacker",
      phone: "+12223334444",
      avatar_color: "#FF0000",
      password_hash: hashPasswordNode("Password123!"),
      token_version: 1,
      email_verified: true,
      phone_verified: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    saveLocalStore(store);

    const attackerToken = generateSessionToken("u_attacker_cg", "attacker@example.com", "Real Attacker", 1);

    const res = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/join",
        query: { action: "invite-join", tripId: "invite-join" },
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(attackerToken)}` },
        body: {
          inviteCode,
          // Attacker tries to spoof victim's email, phone, and userId in the body
          userId: "u_victim",
          email: "victim@example.com",
          phone: "+19998887777",
          name: "Victim Placeholder",
          user: {
            id: "u_victim",
            email: "victim@example.com",
            phone: "+19998887777",
            name: "Victim Placeholder",
          },
        },
      }),
      res
    );

    expect(res._status).toBe(200);
    expect(res._body?.success).toBe(true);

    const after = getLocalStore();
    const victimPlaceholder = after.trip_members.find((m) => m.id === "m_victim_placeholder");
    // Victim's placeholder MUST remain unclaimed!
    expect(victimPlaceholder?.user_id).toBeUndefined();

    // Attacker was added under their own DB identity, not the spoofed body
    const attackerMember = after.trip_members.find((m) => m.trip_id === tripId && m.user_id === "u_attacker_cg");
    expect(attackerMember).toBeDefined();
    expect(attackerMember?.name).toBe("Real Attacker");
    expect(attackerMember?.email).toBe("attacker@example.com");
    expect(attackerMember?.phone).toBe("+12223334444");
  });

  // =========================================================================
  // ACCEPTANCE TEST 6:
  // A malformed code=%E0%A4%A returns 400 without crashing.
  // =========================================================================
  it("AT6: returns 400 without crashing for malformed percent-encoded invite code=%E0%A4%A", async () => {
    const getRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "GET",
        url: "/api/trips/invite/lookup?code=%E0%A4%A",
        query: { action: "invite-lookup", tripId: "invite-lookup", code: "%E0%A4%A" },
      }),
      getRes
    );
    expect(getRes._status).toBe(400);
    expect(getRes._body?.success).toBe(false);

    const postRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/lookup",
        query: { action: "invite-lookup", tripId: "invite-lookup" },
        body: { inviteCode: "%E0%A4%A" },
      }),
      postRes
    );
    expect(postRes._status).toBe(400);
    expect(postRes._body?.success).toBe(false);
  });

  // =========================================================================
  // ACCEPTANCE TEST 7:
  // Two simultaneous joins leave both users in the trip.
  // =========================================================================
  it("AT7: two simultaneous transactional joins leave both users in trip_members and member_user_ids", async () => {
    const tripId = "trip_concurrent_join";
    const inviteCode = "TRIP-CONC2345";

    // Simulate Postgres transactional state with row-level lock serialization (SELECT ... FOR UPDATE)
    const dbUsers = new Map<string, any>([
      [
        "u_joiner_a",
        {
          id: "u_joiner_a",
          name: "Joiner A",
          email: "joinera@example.com",
          phone: "+15551112222",
          avatar_color: "#111111",
          token_version: 1,
          email_verified: true,
          phone_verified: false,
        },
      ],
      [
        "u_joiner_b",
        {
          id: "u_joiner_b",
          name: "Joiner B",
          email: "joinerb@example.com",
          phone: "+15553334444",
          avatar_color: "#222222",
          token_version: 1,
          email_verified: true,
          phone_verified: false,
        },
      ],
    ]);

    const dbTrip: any = {
      id: tripId,
      title: "Concurrent Trip",
      owner_id: "u_owner",
      invite_code: inviteCode,
      invite_expires_at: new Date(Date.now() + 86400_000).toISOString(),
      member_user_ids: ["u_owner"],
      currency: "INR",
      status: "ACTIVE",
    };
    const dbMembers: any[] = [
      { id: "m_owner_c", trip_id: tripId, user_id: "u_owner", name: "Owner", role: "owner" },
    ];
    const dbActivities: any[] = [];
    const rateLimits = new Map<string, number>();

    let lockChain = Promise.resolve();

    const makeClient = () => {
      let releaseLock: (() => void) | null = null;
      return {
        query: async (sql: string, params: any[] = []) => {
          if (sql === "BEGIN") {
            let resolvePrev!: () => void;
            const prev = lockChain;
            lockChain = new Promise<void>((r) => {
              resolvePrev = r;
            });
            await prev;
            releaseLock = resolvePrev;
            return { rows: [] };
          }
          if (sql === "COMMIT" || sql === "ROLLBACK") {
            if (releaseLock) {
              const fn = releaseLock;
              releaseLock = null;
              fn();
            }
            return { rows: [] };
          }
          if (sql.includes("FROM public.users") && sql.includes("WHERE id = $1")) {
            const u = dbUsers.get(params[0]);
            return { rows: u ? [u] : [] };
          }
          if (sql.includes("FROM public.trips") && sql.includes("FOR UPDATE")) {
            return { rows: params[0] === dbTrip.invite_code ? [{ ...dbTrip }] : [] };
          }
          if (sql.includes("SELECT id, user_id, name, role, email, phone FROM public.trip_members")) {
            const found = dbMembers.find(
              (m) => m.trip_id === params[0] && (m.user_id === params[1] || m.id === params[1])
            );
            return { rows: found ? [found] : [] };
          }
          if (sql.includes("AND user_id IS NULL")) {
            return { rows: [] };
          }
          if (sql.includes("INSERT INTO public.trip_members")) {
            // Simulate async latency during concurrent insert
            await new Promise((r) => setTimeout(r, 15));
            dbMembers.push({
              id: params[0],
              trip_id: params[1],
              user_id: params[2],
              name: params[3],
              role: "participant",
              avatar_color: params[4],
              email: params[5],
              phone: params[6],
              status: "active",
            });
            return { rows: [] };
          }
          if (sql.includes("UPDATE public.trips") && sql.includes("member_user_ids")) {
            const uid = params[0];
            if (!dbTrip.member_user_ids.includes(uid)) {
              dbTrip.member_user_ids = [...dbTrip.member_user_ids, uid];
            }
            return { rows: [{ member_user_ids: dbTrip.member_user_ids }] };
          }
          if (sql.includes("INSERT INTO public.activities")) {
            dbActivities.push({
              id: params[0],
              trip_id: params[1],
              ts: params[2],
              user_name: params[3],
              detail: params[4],
              actor_id: params[5],
            });
            return { rows: [] };
          }
          if (sql.includes("FROM public.trip_members") && sql.includes("ORDER BY joined_at")) {
            return { rows: dbMembers.filter((m) => m.trip_id === params[0]) };
          }
          return { rows: [] };
        },
        release: () => {
          if (releaseLock) {
            const fn = releaseLock;
            releaseLock = null;
            fn();
          }
        },
      };
    };

    const mockPool: any = {
      connect: async () => makeClient(),
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes("public.rate_limits")) {
          if (sql.includes("INSERT INTO public.rate_limits")) {
            const key = params[0];
            const next = (rateLimits.get(key) || 0) + 1;
            rateLimits.set(key, next);
            return { rows: [{ count: next, retry_after_sec: 60 }] };
          }
          return { rows: [] };
        }
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          const u = dbUsers.get(params[0]);
          return { rows: u ? [{ token_version: u.token_version }] : [] };
        }
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);

    const tokenA = generateSessionToken("u_joiner_a", "joinera@example.com", "Joiner A", 1);
    const tokenB = generateSessionToken("u_joiner_b", "joinerb@example.com", "Joiner B", 1);

    const resA = createMockRes();
    const resB = createMockRes();

    await Promise.all([
      tripHandler(
        createMockReq({
          method: "POST",
          url: "/api/trips/invite/join",
          query: { action: "invite-join", tripId: "invite-join" },
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(tokenA)}`,
            "x-vercel-forwarded-for": "198.51.100.51",
          },
          body: { inviteCode },
        }),
        resA
      ),
      tripHandler(
        createMockReq({
          method: "POST",
          url: "/api/trips/invite/join",
          query: { action: "invite-join", tripId: "invite-join" },
          headers: {
            cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(tokenB)}`,
            "x-vercel-forwarded-for": "198.51.100.52",
          },
          body: { inviteCode },
        }),
        resB
      ),
    ]);

    expect(resA._status).toBe(200);
    expect(resB._status).toBe(200);

    // Both users MUST be present in trip_members AND member_user_ids
    expect(dbTrip.member_user_ids).toContain("u_owner");
    expect(dbTrip.member_user_ids).toContain("u_joiner_a");
    expect(dbTrip.member_user_ids).toContain("u_joiner_b");
    expect(dbMembers.some((m) => m.user_id === "u_joiner_a")).toBe(true);
    expect(dbMembers.some((m) => m.user_id === "u_joiner_b")).toBe(true);

    // Fix 9: Verify activity timestamps are real ISO strings, not "Just now"
    expect(dbActivities).toHaveLength(2);
    for (const act of dbActivities) {
      expect(act.ts).not.toBe("Just now");
      expect(Number.isNaN(Date.parse(act.ts))).toBe(false);
    }
  });

  // =========================================================================
  // ACCEPTANCE TEST 8:
  // revoke-all-sessions returns 500 when the DB write fails.
  // =========================================================================
  it("AT8: returns 500 on /api/auth/revoke-all-sessions when Postgres UPDATE fails", async () => {
    const mockPool: any = {
      query: async (sql: string) => {
        if (sql.includes("SELECT COALESCE(token_version, 1)")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("UPDATE public.users SET token_version")) {
          throw new Error("simulated DB write failure");
        }
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);

    const token = generateSessionToken("u_revoke_fail", "revoke@example.com", "Revoke User", 1);
    const res = createMockRes();
    await loginHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/revoke-all-sessions",
        query: { action: "revoke-all-sessions" },
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: {},
      }),
      res
    );

    expect(res._status).toBe(500);
    expect(res._body?.success).toBe(false);
  });

  // =========================================================================
  // ACCEPTANCE TEST 9:
  // Startup fails in production without SESSION_SECRET.
  // =========================================================================
  it("AT9: fails startup in production when SESSION_SECRET is unset or shorter than 32 chars", () => {
    process.env.NODE_ENV = "production";
    delete process.env.SESSION_SECRET;
    process.env.PASSWORD_SALT = "a_valid_production_password_salt_over_32_characters";

    expect(() => validateProductionSecrets()).toThrow(/SESSION_SECRET/i);

    // Also verify short secret (< 32 chars) fails
    process.env.SESSION_SECRET = "too_short_secret";
    expect(() => validateProductionSecrets()).toThrow(/SESSION_SECRET/i);

    // Spawn an actual Node/tsx process importing api/_shared.ts in production without SESSION_SECRET
    const envCopy = { ...process.env };
    envCopy.NODE_ENV = "production";
    delete envCopy.SESSION_SECRET;
    delete envCopy.PASSWORD_SALT;
    delete envCopy.DATABASE_URL;
    delete envCopy.POSTGRES_URL;

    const proc = spawnSync(
      process.execPath,
      [
        path.resolve(process.cwd(), "node_modules/tsx/dist/cli.mjs"),
        "-e",
        'import("./api/_shared.ts")',
      ],
      {
        cwd: process.cwd(),
        env: envCopy,
        encoding: "utf8",
        timeout: 15000,
      }
    );

    expect(proc.status).not.toBe(0);
    expect(`${proc.stderr}${proc.stdout}`).toMatch(/SESSION_SECRET/i);
  }, 20000);

  // =========================================================================
  // Additional Verification for Fixes 3, 5, 6, 8, 9
  // =========================================================================
  it("Fix 3: blocks local store when ALLOW_LOCAL_STORE is not 'true' and returns 503", async () => {
    delete process.env.ALLOW_LOCAL_STORE;
    setPoolForTesting(null);

    const token = generateSessionToken("u_any", "any@example.com", "Any", 1);
    const res = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      }),
      res
    );
    expect(res._status).toBe(503);
  });

  it("Fix 5: generates 8+ char invite codes from the 32-char unambiguous alphabet and rejects non-exact code variants", async () => {
    for (let i = 0; i < 20; i++) {
      const code = generateSecureInviteCode();
      expect(code.startsWith("TRIP-")).toBe(true);
      const bodyPart = code.slice(5);
      expect(bodyPart.length).toBeGreaterThanOrEqual(8);
      for (const ch of bodyPart) {
        expect(INVITE_CODE_ALPHABET.includes(ch)).toBe(true);
      }
    }

    // Store trip with exact code TRIP-EXACT999; lookup with stripped prefix EXACT999 must NOT match (404)
    const store = getLocalStore();
    store.trips.push({
      id: "trip_exact_only",
      title: "Exact Match Trip",
      owner_id: "u_owner",
      invite_code: "TRIP-EXACT999",
      inviteCode: "TRIP-EXACT999",
      invite_expires_at: new Date(Date.now() + 86400_000).toISOString(),
    });
    saveLocalStore(store);

    const fuzzyRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/lookup",
        query: { action: "invite-lookup", tripId: "invite-lookup" },
        body: { inviteCode: "EXACT999" },
      }),
      fuzzyRes
    );
    expect(fuzzyRes._status).toBe(404);
  });

  it("Fix 6: /api/user-trips does not match unverified email/phone or substring phone matches", async () => {
    const store = getLocalStore();
    store.users.push({
      id: "u_unverified",
      email: "target@example.com",
      name: "Unverified User",
      phone: "+19876543210",
      avatar_color: "#0F6B65",
      password_hash: hashPasswordNode("Password123!"),
      token_version: 1,
      email_verified: false,
      phone_verified: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    store.trips.push({
      id: "trip_private_target",
      title: "Private Target Trip",
      owner_id: "u_other_owner",
      ownerId: "u_other_owner",
      member_user_ids: ["u_other_owner"],
    });
    store.trip_members.push({
      id: "m_target_unlinked",
      trip_id: "trip_private_target",
      name: "Target Member",
      email: "target@example.com",
      phone: "+19876543210",
      role: "participant",
    });
    saveLocalStore(store);

    const token = generateSessionToken("u_unverified", "target@example.com", "Unverified User", 1);
    const res = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      }),
      res
    );

    expect(res._status).toBe(200);
    const tripIds = (res._body?.trips || []).map((t: any) => t.id);
    expect(tripIds).not.toContain("trip_private_target");
  });

  it("Fix 8: /api/auth/update-password requires currentPassword and rotates token_version", async () => {
    const store = getLocalStore();
    store.users.push({
      id: "u_pw_change",
      email: "pwchange@example.com",
      name: "PW User",
      phone: null,
      avatar_color: "#0F6B65",
      password_hash: hashPasswordNode("OldSecurePass123!"),
      token_version: 1,
      email_verified: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    saveLocalStore(store);

    const token = generateSessionToken("u_pw_change", "pwchange@example.com", "PW User", 1);

    // Missing currentPassword -> 400
    const missingRes = createMockRes();
    await updatePasswordHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/update-password",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: { newPassword: "NewSecurePass456!" },
      }),
      missingRes
    );
    expect(missingRes._status).toBe(400);

    // Wrong currentPassword -> 401
    const wrongRes = createMockRes();
    await updatePasswordHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/update-password",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: { currentPassword: "WrongPassword999!", newPassword: "NewSecurePass456!" },
      }),
      wrongRes
    );
    expect(wrongRes._status).toBe(401);

    // Correct currentPassword -> 200, scrypt hash updated, token_version incremented
    const okRes = createMockRes();
    await updatePasswordHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/update-password",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: { currentPassword: "OldSecurePass123!", newPassword: "NewSecurePass456!" },
      }),
      okRes
    );
    expect(okRes._status).toBe(200);

    const updatedUser = getLocalStore().users.find((u) => u.id === "u_pw_change");
    expect(updatedUser?.token_version).toBe(2);
    expect(updatedUser?.password_hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPasswordMatchNode("NewSecurePass456!", updatedUser?.password_hash).valid).toBe(true);
  });

  it("Fix 8 & 9: enforces HS256-only JWTs, verified-only ADMIN_EMAILS, and safe x-request-id validation", async () => {
    const secret = getValidatedSessionSecret();

    // Reject alg=none even with matching HMAC
    const noneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ userId: "u_1", exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString("base64url");
    const forgedSig = crypto.createHmac("sha256", secret).update(`${noneHeader}.${payload}`).digest("base64url");
    expect(verifySessionToken(`${noneHeader}.${payload}.${forgedSig}`)).toBeNull();

    // Reject HS256 token missing exp
    const hsHeader = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const noExpPayload = Buffer.from(JSON.stringify({ userId: "u_1" })).toString("base64url");
    const noExpSig = crypto.createHmac("sha256", secret).update(`${hsHeader}.${noExpPayload}`).digest("base64url");
    expect(verifySessionToken(`${hsHeader}.${noExpPayload}.${noExpSig}`)).toBeNull();

    // ADMIN_EMAILS must NOT grant admin access to unverified accounts
    const store = getLocalStore();
    store.users.push({
      id: "u_unverified_admin",
      email: "ayanroy525@gmail.com",
      name: "Unverified Admin",
      phone: null,
      avatar_color: "#0F6B65",
      password_hash: hashPasswordNode("Password123!"),
      token_version: 1,
      email_verified: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    saveLocalStore(store);

    const adminToken = generateSessionToken("u_unverified_admin", "ayanroy525@gmail.com", "Unverified Admin", 1);
    const adminCheck = await verifyAdminRequest(
      createMockReq({
        method: "GET",
        url: "/api/health/history",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminToken)}` },
      })
    );
    expect(adminCheck.authorized).toBe(false);
    expect(adminCheck.statusCode).toBe(403);

    // Fix 9: x-request-id validation
    expect(resolveSafeRequestId("valid_req-ID_123")).toBe("valid_req-ID_123");
    const badReqId = resolveSafeRequestId("bad\r\ninjection<script>");
    expect(badReqId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    const tooLongId = resolveSafeRequestId("a".repeat(65));
    expect(tooLongId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });
});
