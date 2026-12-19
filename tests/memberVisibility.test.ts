import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import tripHandler from "../api/trips/[tripId]";
import userTripsHandler from "../api/user-trips";
import syncMutationHandler from "../api/sync/mutation";
import {
  setPoolForTesting,
  resetPoolForTesting,
  generateSessionToken,
  SESSION_COOKIE_NAME,
  getLocalStore,
  saveLocalStore,
  resolveTripMemberRowId,
  hashPasswordNode,
} from "../api/_shared";
import { mapServerTripToClientTrip } from "../src/utils/storage/mappers";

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
    get writableEnded() {
      return ended;
    },
  };
  return res;
}

const OWNER_ID = "u_reg_owner";
const OTHER_ID = "u_reg_other";

function makeUser(id: string, email: string, name: string) {
  return {
    id,
    email,
    name,
    phone: null,
    avatar_color: "#0F6B65",
    password_hash: hashPasswordNode("Password123!"),
    token_version: 1,
    email_verified: true,
    phone_verified: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function authCookie(userId: string, email: string, name: string) {
  const token = generateSessionToken(userId, email, name, 1);
  return { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` };
}

async function createTripAs(
  userId: string,
  email: string,
  name: string,
  trip: Record<string, any>
) {
  const res = createMockRes();
  await tripHandler(
    createMockReq({
      method: "POST",
      url: "/api/trips",
      headers: authCookie(userId, email, name),
      body: trip,
    }),
    res
  );
  return res;
}

describe("Member visibility regression tests", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowLocal = process.env.ALLOW_LOCAL_STORE;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevPasswordSalt = process.env.PASSWORD_SALT;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.ALLOW_LOCAL_STORE = "true";
    process.env.SESSION_SECRET = "test_session_secret_with_more_than_32_characters_ok";
    process.env.PASSWORD_SALT = "test_password_salt_with_more_than_32_characters_ok";
    setPoolForTesting(null);

    const store = getLocalStore();
    store.users = [
      makeUser(OWNER_ID, "owner@example.com", "Owner A"),
      makeUser(OTHER_ID, "other@example.com", "Other B"),
    ];
    store.trips = [];
    store.trip_members = [];
    store.expenses = [];
    store.payments = [];
    store.activities = [];
    saveLocalStore(store);
  });

  afterEach(() => {
    resetPoolForTesting();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAllowLocal === undefined) delete process.env.ALLOW_LOCAL_STORE;
    else process.env.ALLOW_LOCAL_STORE = prevAllowLocal;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    if (prevPasswordSalt === undefined) delete process.env.PASSWORD_SALT;
    else process.env.PASSWORD_SALT = prevPasswordSalt;
  });

  it("keeps the owner member row visible when the same user creates a second trip (local store)", async () => {
    const trip1Res = await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_owner_first",
      title: "First Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-FIRST111",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
      ],
    });
    expect(trip1Res._status).toBe(200);

    const trip2Res = await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_owner_second",
      title: "Second Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-SECND222",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
        { id: "m_extra_friend", userId: "m_extra_friend", name: "Extra Friend", role: "participant" },
      ],
    });
    expect(trip2Res._status).toBe(200);

    const store = getLocalStore();
    const firstOwnerRows = store.trip_members.filter(
      (m) => m.trip_id === "trip_owner_first" && m.user_id === OWNER_ID
    );
    const secondOwnerRows = store.trip_members.filter(
      (m) => m.trip_id === "trip_owner_second" && m.user_id === OWNER_ID
    );
    expect(firstOwnerRows).toHaveLength(1);
    expect(secondOwnerRows).toHaveLength(1);
    expect(secondOwnerRows[0].id).not.toBe(firstOwnerRows[0].id);
    expect(
      store.trip_members.some(
        (m) => m.trip_id === "trip_owner_second" && m.id === "m_extra_friend"
      )
    ).toBe(true);

    // /api/user-trips must show both trips, each with the owner member row visible
    const userTripsRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      userTripsRes
    );
    expect(userTripsRes._status).toBe(200);
    const returnedTrips = userTripsRes._body?.trips || [];
    const secondTrip = returnedTrips.find((t: any) => t.id === "trip_owner_second");
    expect(secondTrip).toBeTruthy();
    expect(secondTrip.members.some((m: any) => m.user_id === OWNER_ID)).toBe(true);
    expect(secondTrip.members.some((m: any) => m.id === "m_extra_friend")).toBe(true);
    expect(secondTrip.member_user_ids).toContain(OWNER_ID);
    expect(secondTrip.member_user_ids).toContain("m_extra_friend");
  });

  it("shows a user who joins via invite code even when they already own another trip (local store)", async () => {
    const ownerTripRes = await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_invite_target",
      title: "Banaras",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-BANARAS1",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
      ],
    });
    expect(ownerTripRes._status).toBe(200);

    const otherOwnTripRes = await createTripAs(OTHER_ID, "other@example.com", "Other B", {
      id: "trip_other_home",
      title: "Other Home",
      ownerId: OTHER_ID,
      ownerName: "Other B",
      inviteCode: "TRIP-OTHERB99",
      members: [
        { id: OTHER_ID, userId: OTHER_ID, name: "Other B", role: "owner", status: "active" },
      ],
    });
    expect(otherOwnTripRes._status).toBe(200);

    const joinRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/join",
        query: { action: "invite-join", tripId: "invite-join" },
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: { inviteCode: "TRIP-BANARAS1" },
      }),
      joinRes
    );
    expect(joinRes._status).toBe(200);
    expect(joinRes._body?.success).toBe(true);

    const store = getLocalStore();
    const joinedMembers = store.trip_members.filter(
      (m) => m.trip_id === "trip_invite_target" && m.user_id === OTHER_ID
    );
    expect(joinedMembers).toHaveLength(1);
    expect(joinedMembers[0].id).not.toBe(OTHER_ID);
    expect(joinedMembers[0].id.startsWith("m_")).toBe(true);
    // Existing owner row in the joiner's own trip must remain untouched
    const ownOwnerRow = store.trip_members.find(
      (m) => m.trip_id === "trip_other_home" && m.id === OTHER_ID
    );
    expect(ownOwnerRow?.user_id).toBe(OTHER_ID);

    const joinedUserTripsRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
      }),
      joinedUserTripsRes
    );
    const tripped = joinedUserTripsRes._body?.trips || [];
    const banaras = tripped.find((t: any) => t.id === "trip_invite_target");
    expect(banaras).toBeTruthy();
    expect(banaras.members.some((m: any) => m.user_id === OTHER_ID)).toBe(true);
    expect(banaras.member_user_ids).toContain(OTHER_ID);
  });

  it("adds and updates members through the API even when a supplied id collides with another trip's row (local store)", async () => {
    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_members_api",
      title: "Members API Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-MEMAPI44",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
      ],
    });
    await createTripAs(OTHER_ID, "other@example.com", "Other B", {
      id: "trip_other_api",
      title: "Other API Trip",
      ownerId: OTHER_ID,
      ownerName: "Other B",
      inviteCode: "TRIP-OTHAPI55",
      members: [
        { id: OTHER_ID, userId: OTHER_ID, name: "Other B", role: "owner", status: "active" },
      ],
    });

    const addRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_members_api/trip_members",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: {
          id: "m_manual_test",
          userId: "m_manual_test",
          name: "Test Added User",
          role: "participant",
          status: "active",
        },
      }),
      addRes
    );
    expect(addRes._status).toBe(200);
    expect(addRes._body?.member?.id).toBe("m_manual_test");

    const collisionAddRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_members_api/trip_members",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: {
          id: OTHER_ID,
          userId: OTHER_ID,
          name: "Colliding Member",
          role: "participant",
          status: "active",
        },
      }),
      collisionAddRes
    );
    expect(collisionAddRes._status).toBe(200);
    const persistedId = collisionAddRes._body?.member?.id;
    expect(persistedId).not.toBe(OTHER_ID);
    expect(persistedId.startsWith("m_")).toBe(true);
    expect(collisionAddRes._body?.member?.userId).toBe(OTHER_ID);

    let store = getLocalStore();
    const addedRows = store.trip_members.filter(
      (m) => m.trip_id === "trip_members_api" && m.user_id === OTHER_ID
    );
    expect(addedRows).toHaveLength(1);
    expect(addedRows[0].id).toBe(persistedId);
    // Source row in other trip must not be stolen or overwritten
    expect(
      store.trip_members.find((m) => m.id === OTHER_ID)?.trip_id
    ).toBe("trip_other_api");

    // Non-admin updating their own membership with a stale id resolves to their row
    const updatedRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "PUT",
        url: `/api/trips/trip_members_api/trip_members/${OTHER_ID}`,
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: {
          id: OTHER_ID,
          userId: OTHER_ID,
          name: "Other B Updated",
          role: "participant",
          phone: "+915551112222",
        },
      }),
      updatedRes
    );
    expect(updatedRes._status).toBe(200);
    expect(updatedRes._body?.member?.id).toBe(persistedId);
    expect(updatedRes._body?.member?.name).toBe("Other B Updated");

    store = getLocalStore();
    const updatedRow = store.trip_members.find(
      (m) => m.trip_id === "trip_members_api" && m.user_id === OTHER_ID
    );
    expect(updatedRow?.id).toBe(persistedId);
    expect(updatedRow?.name).toBe("Other B Updated");
    expect(updatedRow?.role).toBe("participant");

    const userTripsRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      userTripsRes
    );
    const trip = (userTripsRes._body?.trips || []).find(
      (t: any) => t.id === "trip_members_api"
    );
    expect(trip.members.some((m: any) => m.id === "m_manual_test")).toBe(true);
    expect(trip.members.some((m: any) => m.id === persistedId)).toBe(true);
  });

  it("resolves member id collisions in sync mutations SAVE_MEMBER and SAVE_TRIP_SNAPSHOT (local store)", async () => {
    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_sync_first",
      title: "Sync First",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-SYNCF111",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
      ],
    });
    await createTripAs(OTHER_ID, "other@example.com", "Other B", {
      id: "trip_sync_other",
      title: "Sync Other",
      ownerId: OTHER_ID,
      ownerName: "Other B",
      inviteCode: "TRIP-SYNCO222",
      members: [
        { id: OTHER_ID, userId: OTHER_ID, name: "Other B", role: "owner", status: "active" },
      ],
    });

    const saveMemberRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: {
          type: "SAVE_MEMBER",
          tripId: "trip_sync_first",
          payload: {
            id: OTHER_ID,
            userId: OTHER_ID,
            name: "Sync Collision Member",
            role: "participant",
          },
        },
      }),
      saveMemberRes
    );
    expect(saveMemberRes._status).toBe(200);

    let store = getLocalStore();
    const syncMemberRow = store.trip_members.find(
      (m) => m.trip_id === "trip_sync_first" && m.user_id === OTHER_ID
    );
    expect(syncMemberRow).toBeTruthy();
    expect(syncMemberRow?.id).not.toBe(OTHER_ID);
    expect(
      store.trip_members.find((m) => m.id === OTHER_ID)?.trip_id
    ).toBe("trip_sync_other");

    const snapshotRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: {
          type: "SAVE_TRIP_SNAPSHOT",
          tripId: "trip_sync_second",
          payload: {
            id: "trip_sync_second",
            title: "Sync Second",
            ownerId: OWNER_ID,
            ownerName: "Owner A",
            members: [
              { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner" },
            ],
          },
        },
      }),
      snapshotRes
    );
    expect(snapshotRes._status).toBe(200);

    store = getLocalStore();
    const secondOwnerRow = store.trip_members.find(
      (m) => m.trip_id === "trip_sync_second" && m.user_id === OWNER_ID
    );
    expect(secondOwnerRow).toBeTruthy();
    expect(secondOwnerRow?.id).not.toBe(OWNER_ID);
    // Original owner row in first trip remains intact
    expect(
      store.trip_members.find((m) => m.trip_id === "trip_sync_first" && m.id === OWNER_ID)
        ?.user_id
    ).toBe(OWNER_ID);
  });

  it("resolveTripMemberRowId handles exact match, existing user row, cross-trip collision, and free id", async () => {
    const makePool = (state: { sameTrip: any[]; sameUser: any[]; collision: any[] }) => ({
      query: async (sql: string, _params: any[]) => {
        if (sql.includes("WHERE id = $1 AND trip_id = $2")) return { rows: state.sameTrip };
        if (sql.includes("WHERE trip_id = $1 AND user_id = $2")) return { rows: state.sameUser };
        if (sql.includes("WHERE id = $1 AND trip_id <> $2")) return { rows: state.collision };
        return { rows: [] };
      },
    });

    expect(
      await resolveTripMemberRowId(
        makePool({ sameTrip: [{ id: "m_existing" }], sameUser: [], collision: [] }),
        "trip_a",
        "m_existing",
        "u_a"
      )
    ).toBe("m_existing");

    expect(
      await resolveTripMemberRowId(
        makePool({ sameTrip: [], sameUser: [{ id: "m_same_user" }], collision: [] }),
        "trip_a",
        "u_a",
        "u_a"
      )
    ).toBe("m_same_user");

    const resolvedCollision = await resolveTripMemberRowId(
      makePool({ sameTrip: [], sameUser: [], collision: [{ id: "u_a" }] }),
      "trip_a",
      "u_a",
      "u_a"
    );
    expect(resolvedCollision).not.toBe("u_a");
    expect(resolvedCollision.startsWith("m_")).toBe(true);

    expect(
      await resolveTripMemberRowId(
        makePool({ sameTrip: [], sameUser: [], collision: [] }),
        "trip_a",
        "m_free_id",
        "u_new"
      )
    ).toBe("m_free_id");
  });

  it("persists a DB member POST even when the requested member id is the global PK of another trip", async () => {
    const dbTrips = new Map<string, any>([
      [
        "trip_db_a",
        { id: "trip_db_a", owner_id: "u_db_owner", member_user_ids: ["u_db_owner"] },
      ],
      [
        "trip_db_b",
        { id: "trip_db_b", owner_id: "u_db_other", member_user_ids: ["u_db_other"] },
      ],
    ]);
    const dbMembers: any[] = [
      { id: "u_db_owner", trip_id: "trip_db_a", user_id: "u_db_owner", role: "owner", name: "Owner" },
      { id: "u_db_other", trip_id: "trip_db_b", user_id: "u_db_other", role: "owner", name: "Other" },
    ];

    const mockPool: any = {
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("SELECT owner_id, member_user_ids FROM public.trips WHERE id = $1")) {
          const trip = dbTrips.get(params[0]);
          return { rows: trip ? [trip] : [] };
        }
        if (sql.includes("SELECT id, user_id, role FROM public.trip_members WHERE id = $1 AND trip_id = $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id === params[1]);
          return { rows: row ? [row] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE id = $1 AND trip_id = $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id === params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE trip_id = $1 AND user_id = $2")) {
          const row = dbMembers.find((m) => m.trip_id === params[0] && m.user_id === params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE id = $1 AND trip_id <> $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id !== params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("INSERT INTO public.trip_members")) {
          const [id, tripId, userId, name, role, avatarColor, phone, email, status] = params;
          const existingIdx = dbMembers.findIndex((m) => m.id === id);
          if (existingIdx >= 0) {
            if (dbMembers[existingIdx].trip_id !== tripId) {
              // Global PRIMARY KEY conflict with another trip's row (conditional upsert no-ops)
              return { rows: [], rowCount: 0 };
            }
            dbMembers[existingIdx] = {
              ...dbMembers[existingIdx],
              user_id: params[9] ? userId : dbMembers[existingIdx].user_id,
              name,
              role: params[9] ? role : dbMembers[existingIdx].role,
              avatar_color: avatarColor,
              phone,
              email,
              status,
            };
            return { rows: [], rowCount: 1 };
          }
          dbMembers.push({
            id,
            trip_id: tripId,
            user_id: userId,
            name,
            role,
            avatar_color: avatarColor,
            phone,
            email,
            status,
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE public.trips") && sql.includes("member_user_ids")) {
          const trip = dbTrips.get(params[1]);
          if (trip && !trip.member_user_ids.includes(params[0])) {
            trip.member_user_ids = [...trip.member_user_ids, params[0]];
          }
          return { rows: [], rowCount: 1 };
        }
        return { rows: [] };
      },
    };
    mockPool.connect = async () => ({ query: mockPool.query.bind(mockPool), release() {} });
    setPoolForTesting(mockPool);

    const token = generateSessionToken("u_db_owner", "owner@example.com", "Owner", 1);
    const res = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_db_a/trip_members",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: {
          id: "u_db_other",
          userId: "u_db_other",
          name: "DB Colliding Member",
          role: "participant",
        },
      }),
      res
    );
    expect(res._status).toBe(200);
    const savedId = res._body?.member?.id;
    expect(savedId).not.toBe("u_db_other");
    expect(savedId.startsWith("m_")).toBe(true);
    expect(res._body?.member?.userId).toBe("u_db_other");

    const rowInNewTrip = dbMembers.filter(
      (m) => m.trip_id === "trip_db_a" && m.user_id === "u_db_other"
    );
    expect(rowInNewTrip).toHaveLength(1);
    expect(rowInNewTrip[0].id).toBe(savedId);
    expect(dbMembers.find((m) => m.id === "u_db_other")?.trip_id).toBe("trip_db_b");
    expect(dbTrips.get("trip_db_a").member_user_ids).toContain("u_db_other");
  });

  it("persists a DB sync SAVE_MEMBER and SAVE_TRIP_SNAPSHOT member row when ids collide with another trip's global PK", async () => {
    const dbTrips = new Map<string, any>([
      [
        "trip_sync_db_first",
        { id: "trip_sync_db_first", owner_id: "u_sync_db_owner", member_user_ids: ["u_sync_db_owner"] },
      ],
      [
        "trip_sync_db_other",
        { id: "trip_sync_db_other", owner_id: "u_sync_db_other", member_user_ids: ["u_sync_db_other"] },
      ],
    ]);
    const dbMembers: any[] = [
      {
        id: "u_sync_db_owner",
        trip_id: "trip_sync_db_first",
        user_id: "u_sync_db_owner",
        role: "owner",
        name: "Owner",
      },
      {
        id: "u_sync_db_other",
        trip_id: "trip_sync_db_other",
        user_id: "u_sync_db_other",
        role: "owner",
        name: "Other",
      },
    ];

    const mockPool: any = {
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("FROM public.trips WHERE id = $1")) {
          const trip = dbTrips.get(params[0]);
          return { rows: trip ? [trip] : [] };
        }
        if (sql.includes("INSERT INTO public.trips")) {
          const tripId = params[0];
          dbTrips.set(tripId, {
            id: tripId,
            owner_id: params[8],
            member_user_ids: [],
          });
          return { rows: [{ id: tripId }], rowCount: 1 };
        }
        if (sql.includes("SELECT id, user_id, role FROM public.trip_members WHERE id = $1 AND trip_id = $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id === params[1]);
          return { rows: row ? [row] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE id = $1 AND trip_id = $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id === params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE trip_id = $1 AND user_id = $2")) {
          const row = dbMembers.find((m) => m.trip_id === params[0] && m.user_id === params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("SELECT id FROM public.trip_members WHERE id = $1 AND trip_id <> $2")) {
          const row = dbMembers.find((m) => m.id === params[0] && m.trip_id !== params[1]);
          return { rows: row ? [{ id: row.id }] : [] };
        }
        if (sql.includes("INSERT INTO public.trip_members")) {
          const [id, tripId, userId, name, role, avatarColor, phone, email, status] = params;
          if (dbMembers.some((m) => m.id === id)) {
            const existing = dbMembers.find((m) => m.id === id);
            if (existing.trip_id !== tripId) return { rows: [], rowCount: 0 };
            Object.assign(existing, { name, role, avatar_color: avatarColor, phone, email, status });
            return { rows: [], rowCount: 1 };
          }
          dbMembers.push({
            id,
            trip_id: tripId,
            user_id: userId,
            name,
            role,
            avatar_color: avatarColor,
            phone,
            email,
            status,
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE public.trips") && sql.includes("member_user_ids")) {
          const trip = dbTrips.get(params[1] || params[0]);
          return { rows: trip ? [trip] : [], rowCount: 1 };
        }
        return { rows: [] };
      },
    };
    mockPool.connect = async () => ({ query: mockPool.query.bind(mockPool), release() {} });
    setPoolForTesting(mockPool);

    const token = generateSessionToken("u_sync_db_owner", "owner@example.com", "Owner", 1);

    // SAVE_MEMBER collision against the other trip's owner row
    const saveMemberRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: {
          type: "SAVE_MEMBER",
          tripId: "trip_sync_db_first",
          payload: {
            id: "u_sync_db_other",
            userId: "u_sync_db_other",
            name: "DB Sync Member",
            role: "participant",
          },
        },
      }),
      saveMemberRes
    );
    expect(saveMemberRes._status).toBe(200);
    const syncedRow = dbMembers.find(
      (m) => m.trip_id === "trip_sync_db_first" && m.user_id === "u_sync_db_other"
    );
    expect(syncedRow).toBeTruthy();
    expect(syncedRow?.id).not.toBe("u_sync_db_other");
    expect(dbMembers.find((m) => m.id === "u_sync_db_other")?.trip_id).toBe("trip_sync_db_other");

    // SAVE_TRIP_SNAPSHOT second trip for an owner who already has a row with id === userId
    const snapshotRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: {
          type: "SAVE_TRIP_SNAPSHOT",
          tripId: "trip_sync_db_second",
          payload: {
            id: "trip_sync_db_second",
            title: "DB Second Trip",
            ownerId: "u_sync_db_owner",
            ownerName: "Owner",
            members: [
              { id: "u_sync_db_owner", userId: "u_sync_db_owner", name: "Owner", role: "owner" },
            ],
          },
        },
      }),
      snapshotRes
    );
    expect(snapshotRes._status).toBe(200);
    const secondTripOwner = dbMembers.find(
      (m) => m.trip_id === "trip_sync_db_second" && m.user_id === "u_sync_db_owner"
    );
    expect(secondTripOwner).toBeTruthy();
    expect(secondTripOwner?.id).not.toBe("u_sync_db_owner");
    expect(
      dbMembers.find((m) => m.id === "u_sync_db_owner" && m.trip_id === "trip_sync_db_first")
    ).toBeTruthy();
  });

  it("DB invite join creates a visible member row when the joiner already owns a trip with id === userId", async () => {
    const inviteCode = "TRIP-DBJOIN88";
    const dbUsers = new Map<string, any>([
      [
        "u_db_joiner",
        {
          id: "u_db_joiner",
          name: "Joiner",
          email: "joiner@example.com",
          phone: "+15550001111",
          avatar_color: "#123456",
          token_version: 1,
          email_verified: false,
          phone_verified: false,
        },
      ],
    ]);
    const dbMembers: any[] = [
      // Joiner already owns another trip with legacy id === userId
      { id: "u_db_joiner", trip_id: "trip_joiner_home", user_id: "u_db_joiner", name: "Joiner", role: "owner" },
      { id: "m_target_owner", trip_id: "trip_join_target", user_id: "u_db_owner", name: "Owner", role: "owner" },
    ];
    const dbTrip: any = {
      id: "trip_join_target",
      title: "Banaras",
      owner_id: "u_db_owner",
      invite_code: inviteCode,
      invite_expires_at: new Date(Date.now() + 86400_000).toISOString(),
      member_user_ids: ["u_db_owner"],
      currency: "INR",
      status: "ACTIVE",
    };
    const dbActivities: any[] = [];
    const rateLimits = new Map<string, number>();

    const makeClient = () => ({
      query: async (sql: string, params: any[] = []) => {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return { rows: [] };
        }
        if (sql.includes("FROM public.users") && sql.includes("WHERE id = $1")) {
          const u = dbUsers.get(params[0]);
          return { rows: u ? [u] : [] };
        }
        if (sql.includes("FROM public.trips") && sql.includes("FOR UPDATE")) {
          return { rows: params[0] === dbTrip.invite_code ? [{ ...dbTrip }] : [] };
        }
        if (sql.includes("SELECT * FROM public.trip_members WHERE trip_id = $1 AND (user_id = $2 OR id = $2)")) {
          const found = dbMembers.find(
            (m) => m.trip_id === params[0] && (m.user_id === params[1] || m.id === params[1])
          );
          return { rows: found ? [found] : [] };
        }
        if (sql.includes("SELECT tm.* FROM public.trip_members tm")) {
          return { rows: [] };
        }
        if (sql.includes("INSERT INTO public.trip_members")) {
          const [id, tripId, userId, name, role, avatarColor, phone, email] = params;
          if (dbMembers.some((m) => m.id === id)) {
            throw new Error("duplicate key value violates unique constraint trip_members_pkey");
          }
          dbMembers.push({
            id,
            trip_id: tripId,
            user_id: userId,
            name,
            role: role || "participant",
            avatar_color: avatarColor,
            phone,
            email,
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
          dbActivities.push({ id: params[0], trip_id: params[1], ts: params[2] });
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    });

    const mockPool: any = {
      connect: async () => makeClient(),
      query: async (sql: string, params: any[] = []) => {
        if (sql.includes("public.rate_limits")) {
          if (sql.includes("INSERT INTO public.rate_limits")) {
            const next = (rateLimits.get(params[0]) || 0) + 1;
            rateLimits.set(params[0], next);
            return { rows: [{ count: next, retry_after_sec: 60 }] };
          }
          return { rows: [] };
        }
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("FROM public.trip_members") && sql.includes("ORDER BY joined_at")) {
          return { rows: dbMembers.filter((m) => m.trip_id === params[0]) };
        }
        if (sql.includes("SELECT * FROM public.expenses")) return { rows: [] };
        if (sql.includes("SELECT * FROM public.payments")) return { rows: [] };
        if (sql.includes("SELECT * FROM public.activities")) return { rows: dbActivities };
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);

    const token = generateSessionToken("u_db_joiner", "joiner@example.com", "Joiner", 1);
    const res = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/invite/join",
        query: { action: "invite-join", tripId: "invite-join" },
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
        body: { inviteCode },
      }),
      res
    );
    expect(res._status).toBe(200);
    expect(res._body?.success).toBe(true);

    const joinedRow = dbMembers.find(
      (m) => m.trip_id === "trip_join_target" && m.user_id === "u_db_joiner"
    );
    expect(joinedRow).toBeTruthy();
    expect(joinedRow?.id).not.toBe("u_db_joiner");
    // Existing owner row for joiner's own trip survives
    expect(dbMembers.find((m) => m.id === "u_db_joiner")?.trip_id).toBe("trip_joiner_home");
    expect(dbTrip.member_user_ids).toContain("u_db_joiner");
  });

  it("manual add member is admin-only via member POST (participant 403, admin 200, own-row edit still allowed)", async () => {
    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_admin_add",
      title: "Admin Add Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-ADMINADD",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
        { id: OTHER_ID, userId: OTHER_ID, name: "Other B", role: "participant", status: "active" },
      ],
    });

    // Participant tries to manually add someone else -> 403, nothing persisted
    const participantAddRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_admin_add/trip_members",
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: { id: "m_manual_new", userId: "m_manual_new", name: "Manual New", role: "participant", status: "active" },
      }),
      participantAddRes
    );
    expect(participantAddRes._status).toBe(403);
    expect(participantAddRes._body?.error).toMatch(/Only trip admins can add members manually/);
    expect(
      getLocalStore().trip_members.some((m: any) => m.id === "m_manual_new")
    ).toBe(false);

    // Participant with NO existing member row in a trip (only listed in
    // member_user_ids) tries to create their own new row via manual add -> 403
    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_admin_add_norow",
      title: "No Row Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-NOROW111",
      memberUserIds: [OWNER_ID, OTHER_ID],
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
      ],
    });
    const ownCreateRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_admin_add_norow/trip_members",
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: { id: "m_own_new_row", userId: OTHER_ID, name: "Other B Clone", role: "participant", status: "active" },
      }),
      ownCreateRes
    );
    expect(ownCreateRes._status).toBe(403);
    expect(
      getLocalStore().trip_members.some((m: any) => m.id === "m_own_new_row")
    ).toBe(false);

    // Participant editing their EXISTING row still works
    const ownEditRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "PUT",
        url: `/api/trips/trip_admin_add/trip_members/${OTHER_ID}`,
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: { id: OTHER_ID, userId: OTHER_ID, name: "Other B Updated", role: "participant", phone: "+919999999999" },
      }),
      ownEditRes
    );
    expect(ownEditRes._status).toBe(200);
    expect(
      getLocalStore().trip_members.find((m: any) => m.trip_id === "trip_admin_add" && m.user_id === OTHER_ID)?.name
    ).toBe("Other B Updated");

    // Admin manually adds a new member -> 200 and visible
    const adminAddRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "POST",
        url: "/api/trips/trip_admin_add/trip_members",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: { id: "m_admin_added", userId: "m_admin_added", name: "Admin Added", role: "participant", phone: "+918888888888", status: "active" },
      }),
      adminAddRes
    );
    expect(adminAddRes._status).toBe(200);
    expect(
      getLocalStore().trip_members.some((m: any) => m.trip_id === "trip_admin_add" && m.name === "Admin Added")
    ).toBe(true);
  });

  it("manual add member is admin-only via sync SAVE_MEMBER (participant 403, admin 200)", async () => {
    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_sync_admin_add",
      title: "Sync Admin Add Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-SYNCADD1",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
        { id: OTHER_ID, userId: OTHER_ID, name: "Other B", role: "participant", status: "active" },
      ],
    });

    const participantRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
        body: {
          type: "SAVE_MEMBER",
          tripId: "trip_sync_admin_add",
          payload: { id: "m_sync_manual", userId: "m_sync_manual", name: "Sync Manual", role: "participant" },
        },
      }),
      participantRes
    );
    expect(participantRes._status).toBe(403);
    expect(
      getLocalStore().trip_members.some((m: any) => m.id === "m_sync_manual")
    ).toBe(false);

    const adminRes = createMockRes();
    await syncMutationHandler(
      createMockReq({
        method: "POST",
        url: "/api/sync/mutation",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        body: {
          type: "SAVE_MEMBER",
          tripId: "trip_sync_admin_add",
          payload: { id: "m_sync_admin", userId: "m_sync_admin", name: "Sync Admin Added", role: "participant" },
        },
      }),
      adminRes
    );
    expect(adminRes._status).toBe(200);
    expect(
      getLocalStore().trip_members.some((m: any) => m.trip_id === "trip_sync_admin_add" && m.name === "Sync Admin Added")
    ).toBe(true);
  });

  it("returns linked members' profile photos to other users in trips (local store + client mapper)", async () => {
    const store = getLocalStore();
    const other = store.users.find((u: any) => u.id === OTHER_ID);
    expect(other).toBeTruthy();
    (other as any).avatar_url = "data:image/jpeg;base64,OTHER_PHOTO_V1";

    await createTripAs(OWNER_ID, "owner@example.com", "Owner A", {
      id: "trip_avatar_visibility",
      title: "Avatar Trip",
      ownerId: OWNER_ID,
      ownerName: "Owner A",
      inviteCode: "TRIP-AVATAR01",
      members: [
        { id: OWNER_ID, userId: OWNER_ID, name: "Owner A", role: "owner", status: "active" },
        { id: "m_other_avatar", userId: OTHER_ID, name: "Other B", role: "participant", status: "active" },
      ],
    });

    // Owner's /api/user-trips payload must include Other B's profile photo.
    const listRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      listRes
    );
    expect(listRes._status).toBe(200);
    const listedTrip = listRes._body?.trips?.find((t: any) => t.id === "trip_avatar_visibility");
    expect(listedTrip).toBeTruthy();
    const listedMember = listedTrip.members.find((m: any) => m.user_id === OTHER_ID);
    expect(listedMember?.avatar_url).toBe("data:image/jpeg;base64,OTHER_PHOTO_V1");

    // Client mapper exposes it as avatarUrl for the Avatar component.
    const mapped = mapServerTripToClientTrip(listedTrip);
    const mappedMember = mapped.members.find((m) => m.userId === OTHER_ID);
    expect(mappedMember?.avatarUrl).toBe("data:image/jpeg;base64,OTHER_PHOTO_V1");

    // Single-trip GET must include it too.
    const detailRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "GET",
        url: "/api/trips/trip_avatar_visibility",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      detailRes
    );
    expect(detailRes._status).toBe(200);
    const detailMember = detailRes._body?.trip?.members?.find((m: any) => m.user_id === OTHER_ID);
    expect(detailMember?.avatar_url).toBe("data:image/jpeg;base64,OTHER_PHOTO_V1");
    expect(mapServerTripToClientTrip(detailRes._body.trip).members.find((m) => m.userId === OTHER_ID)?.avatarUrl)
      .toBe("data:image/jpeg;base64,OTHER_PHOTO_V1");

    // Profile photo changes propagate without rewriting trip_members.
    (other as any).avatar_url = "data:image/jpeg;base64,OTHER_PHOTO_V2";
    const detailRes2 = createMockRes();
    await tripHandler(
      createMockReq({
        method: "GET",
        url: "/api/trips/trip_avatar_visibility",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      detailRes2
    );
    expect(detailRes2._body?.trip?.members?.find((m: any) => m.user_id === OTHER_ID)?.avatar_url)
      .toBe("data:image/jpeg;base64,OTHER_PHOTO_V2");
  });
});
