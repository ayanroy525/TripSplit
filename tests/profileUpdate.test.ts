import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import loginHandler from "../api/auth/login";
import userTripsHandler from "../api/user-trips";
import {
  setPoolForTesting,
  resetPoolForTesting,
  generateSessionToken,
  SESSION_COOKIE_NAME,
  getLocalStore,
  saveLocalStore,
  hashPasswordNode,
} from "../api/_shared";
import { mapServerTripToClientTrip } from "../src/utils/storage/mappers";

const OWNER_ID = "u_profile_owner";
const OTHER_ID = "u_profile_other";
const TRIP_ID = "trip_profile_shared";
const PHOTO_V1 = "data:image/jpeg;base64,UFJPRklMRV9QSE9UT19WMQ==";
const PHOTO_V2 = "data:image/jpeg;base64,UFJPRklMRV9QSE9UT19WMg==";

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

function updateProfileAs(
  userId: string,
  email: string,
  name: string,
  body: any,
  extraHeaders: Record<string, string> = {}
) {
  const res = createMockRes();
  return loginHandler(
    createMockReq({
      method: "POST",
      url: "/api/auth/profile",
      query: { action: "profile" },
      headers: { ...authCookie(userId, email, name), ...extraHeaders },
      body,
    }),
    res
  ).then(() => res);
}

describe("Profile update endpoint", () => {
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
    store.trips = [
      {
        id: TRIP_ID,
        title: "Shared Trip",
        destination: "Goa",
        owner_id: OWNER_ID,
        owner_name: "Owner A",
        member_user_ids: [OWNER_ID, OTHER_ID],
        memberUserIds: [OWNER_ID, OTHER_ID],
        invite_code: "TRIP-PROFILE1",
        created_at: new Date().toISOString(),
      },
    ];
    store.trip_members = [
      {
        id: "m_profile_owner",
        trip_id: TRIP_ID,
        user_id: OWNER_ID,
        name: "Owner A",
        role: "owner",
        avatar_color: "#0F6B65",
        status: "active",
      },
      {
        id: "m_profile_other",
        trip_id: TRIP_ID,
        user_id: OTHER_ID,
        name: "Other B",
        role: "participant",
        avatar_color: "#E39A2D",
        status: "active",
      },
    ];
    store.expenses = [];
    store.payments = [];
    store.activities = [];
    saveLocalStore(store);
  });

  afterEach(() => {
    resetPoolForTesting();
    if (prevAllowLocal === undefined) delete process.env.ALLOW_LOCAL_STORE;
    else process.env.ALLOW_LOCAL_STORE = prevAllowLocal;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    if (prevPasswordSalt === undefined) delete process.env.PASSWORD_SALT;
    else process.env.PASSWORD_SALT = prevPasswordSalt;
  });

  it("persists a profile photo for the cookie-authenticated user and exposes it to other trip members", async () => {
    const res = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      avatarUrl: PHOTO_V1,
    });
    expect(res._status).toBe(200);
    expect(res._body?.success).toBe(true);
    expect(res._body?.user?.avatarUrl).toBe(PHOTO_V1);

    const store = getLocalStore();
    const other = store.users.find((u) => u.id === OTHER_ID);
    expect(other?.avatar_url).toBe(PHOTO_V1);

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
    const trip = listRes._body?.trips?.find((t: any) => t.id === TRIP_ID);
    const listedMember = trip?.members?.find((m: any) => m.user_id === OTHER_ID);
    expect(listedMember?.avatar_url).toBe(PHOTO_V1);
    const mapped = mapServerTripToClientTrip(trip);
    expect(mapped.members.find((m) => m.userId === OTHER_ID)?.avatarUrl).toBe(PHOTO_V1);

    // Replacing then removing the photo propagates without touching trip_members.
    const replaceRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      avatarUrl: PHOTO_V2,
    });
    expect(replaceRes._status).toBe(200);
    expect(getLocalStore().users.find((u) => u.id === OTHER_ID)?.avatar_url).toBe(PHOTO_V2);
    expect(
      getLocalStore().trip_members.find((m) => m.user_id === OTHER_ID)?.avatar_url
    ).toBeUndefined();

    const clearRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      avatarUrl: null,
    });
    expect(clearRes._status).toBe(200);
    expect(clearRes._body?.user?.avatarUrl).toBeUndefined();
    expect(getLocalStore().users.find((u) => u.id === OTHER_ID)?.avatar_url).toBeNull();

    const listRes2 = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
      }),
      listRes2
    );
    expect(
      listRes2._body?.trips
        ?.find((t: any) => t.id === TRIP_ID)
        ?.members?.find((m: any) => m.user_id === OTHER_ID)?.avatar_url
    ).toBeNull();
  });

  it("shows the photo when the member row links to a stale id but matches by email or phone", async () => {
    // Fragmented legacy identity: the photo lives on the real account row,
    // while the trip member row still points at an old random user_id.
    await updateProfileAs(OTHER_ID, "other@example.com", "Other B", { avatarUrl: PHOTO_V1 });

    const store = getLocalStore();
    const other = store.users.find((u) => u.id === OTHER_ID) as any;
    other.phone = "+91 99999 00000";
    const member = store.trip_members.find((m) => m.user_id === OTHER_ID) as any;
    member.user_id = "u_stale_random_id";
    member.email = "other@example.com";
    member.phone = null;
    saveLocalStore(store);

    const fetchListedAvatar = async () => {
      const res = createMockRes();
      await userTripsHandler(
        createMockReq({
          method: "GET",
          url: "/api/user-trips",
          headers: authCookie(OWNER_ID, "owner@example.com", "Owner A"),
        }),
        res
      );
      expect(res._status).toBe(200);
      const trip = res._body?.trips?.find((t: any) => t.id === TRIP_ID);
      return trip?.members?.find((m: any) => m.id === member.id);
    };

    // Email fallback finds the photo despite the stale user_id.
    expect((await fetchListedAvatar())?.avatar_url).toBe(PHOTO_V1);

    // Phone fallback works when the email no longer matches.
    member.email = "someone-else@example.com";
    member.phone = "+91 99999 00000";
    saveLocalStore(store);
    expect((await fetchListedAvatar())?.avatar_url).toBe(PHOTO_V1);

    // No id/email/phone match -> no photo (initials fallback downstream).
    member.email = "nobody@example.com";
    member.phone = "+91 00000 11111";
    saveLocalStore(store);
    expect((await fetchListedAvatar())?.avatar_url ?? null).toBeNull();
  });

  it("supports partial profile edits and preserves unrelated fields", async () => {
    await updateProfileAs(OTHER_ID, "other@example.com", "Other B", { avatarUrl: PHOTO_V1 });

    const res = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      name: "Other B Updated",
      phone: " +91 99999 00000 ",
      bio: "New bio",
      avatarColor: "#123ABC",
    });
    expect(res._status).toBe(200);
    expect(res._body?.user).toMatchObject({
      id: OTHER_ID,
      name: "Other B Updated",
      phone: "+91 99999 00000",
      bio: "New bio",
      avatarColor: "#123ABC",
      avatarUrl: PHOTO_V1,
    });

    const clearRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      phone: "",
      bio: null,
    });
    expect(clearRes._status).toBe(200);
    expect(clearRes._body?.user?.phone).toBeUndefined();
    expect(clearRes._body?.user?.bio).toBeUndefined();
    expect(clearRes._body?.user?.avatarUrl).toBe(PHOTO_V1);
  });

  it("rejects unauthenticated, CSRF-invalid, malformed, and identity-injection updates", async () => {
    const unauthRes = createMockRes();
    await loginHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/profile",
        query: { action: "profile" },
        body: { avatarUrl: PHOTO_V1 },
      }),
      unauthRes
    );
    expect(unauthRes._status).toBe(401);

    const csrfRes = createMockRes();
    await loginHandler(
      {
        ...createMockReq({
          method: "POST",
          url: "/api/auth/profile",
          query: { action: "profile" },
          headers: authCookie(OTHER_ID, "other@example.com", "Other B"),
          body: { avatarUrl: PHOTO_V1 },
        }),
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(
            generateSessionToken(OTHER_ID, "other@example.com", "Other B", 1)
          )}`,
        },
      },
      csrfRes
    );
    expect(csrfRes._status).toBe(403);

    const injectRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      userId: OWNER_ID,
      avatarUrl: PHOTO_V1,
    });
    expect(injectRes._status).toBe(400);
    expect(getLocalStore().users.find((u) => u.id === OWNER_ID)?.avatar_url).toBeUndefined();

    const badUrlRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      avatarUrl: "javascript:alert(1)",
    });
    expect(badUrlRes._status).toBe(400);
    expect(getLocalStore().users.find((u) => u.id === OTHER_ID)?.avatar_url).toBeUndefined();

    const emptyRes = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {});
    expect(emptyRes._status).toBe(400);
  });

  it("updates the database user scoped to the verified session id", async () => {
    const calls: Array<{ sql: string; params: any[] }> = [];
    const mockPool: any = {
      query: async (sql: string, params: any[] = []) => {
        calls.push({ sql, params });
        if (sql.includes("FROM public.users") && sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        if (sql.includes("UPDATE public.users") && sql.includes("avatar_url")) {
          return {
            rows: [
              {
                id: OTHER_ID,
                name: "Other B",
                email: "other@example.com",
                phone: null,
                avatar_color: "#0F6B65",
                avatar_url: PHOTO_V1,
                bio: "Travel Enthusiast",
                created_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);

    const res = await updateProfileAs(OTHER_ID, "other@example.com", "Other B", {
      avatarUrl: PHOTO_V1,
    });
    expect(res._status).toBe(200);
    expect(res._body?.user?.avatarUrl).toBe(PHOTO_V1);

    const updateCall = calls.find(
      (c) => c.sql.includes("UPDATE public.users") && c.sql.includes("avatar_url")
    );
    expect(updateCall).toBeTruthy();
    expect(updateCall?.params[0]).toBe(OTHER_ID);
    expect(updateCall?.params).toContain(PHOTO_V1);
    expect(updateCall?.sql).toContain("WHERE id = $1");
  });
});
