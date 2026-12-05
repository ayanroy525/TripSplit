// Fix 11: Migrated from root test-auth.ts into tests/ as a self-contained Vitest suite
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import signupHandler from "../api/auth/signup";
import loginHandler from "../api/auth/login";
import userTripsHandler from "../api/user-trips";
import tripHandler from "../api/trips/[tripId]";
import {
  setPoolForTesting,
  resetPoolForTesting,
  getLocalStore,
  saveLocalStore,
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
    method: opts.method || "GET",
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

function extractSessionCookie(res: any): string {
  const raw = res._headers["set-cookie"];
  const cookieStr = Array.isArray(raw) ? raw[0] : String(raw || "");
  const match = cookieStr.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match ? `${SESSION_COOKIE_NAME}=${match[1]}` : "";
}

describe("TripSplit Auth Endpoints (migrated from test-auth.ts)", () => {
  const prevAllowLocal = process.env.ALLOW_LOCAL_STORE;
  const prevNodeEnv = process.env.NODE_ENV;
  const createdEmails: string[] = [];

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.ALLOW_LOCAL_STORE = "true";
    setPoolForTesting(null);
  });

  afterEach(() => {
    const store = getLocalStore();
    store.users = store.users.filter((u) => !createdEmails.includes(u.email || ""));
    saveLocalStore(store);
    createdEmails.length = 0;

    resetPoolForTesting();
    if (prevAllowLocal === undefined) delete process.env.ALLOW_LOCAL_STORE;
    else process.env.ALLOW_LOCAL_STORE = prevAllowLocal;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  });

  it("signs up a new user, logs in, rejects invalid password, and enforces auth on protected endpoints", async () => {
    const testEmail = `test-${crypto.randomUUID()}@example.com`;
    const testPhone = `+1555${crypto.randomInt(1000000, 9999999)}`;
    const testPassword = "SecurePassword123!";
    createdEmails.push(testEmail);

    // 1. Signup
    const signupRes = createMockRes();
    await signupHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/signup",
        body: {
          name: "Test User",
          email: testEmail,
          phone: testPhone,
          password: testPassword,
          avatarColor: "#0F6B65",
          bio: "Test Account",
        },
      }),
      signupRes
    );
    expect(signupRes._status).toBe(200);
    expect(signupRes._body?.success).toBe(true);
    expect(signupRes._body?.user?.email).toBe(testEmail);
    const signupCookie = extractSessionCookie(signupRes);
    expect(signupCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    // 2. Login with valid credentials
    const loginRes = createMockRes();
    await loginHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/login",
        body: { emailOrPhone: testEmail, password: testPassword },
      }),
      loginRes
    );
    expect(loginRes._status).toBe(200);
    expect(loginRes._body?.success).toBe(true);
    const loginCookie = extractSessionCookie(loginRes);
    expect(loginCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    // 3. Login rejects invalid password with 401
    const badLoginRes = createMockRes();
    await loginHandler(
      createMockReq({
        method: "POST",
        url: "/api/auth/login",
        body: { emailOrPhone: testEmail, password: "WrongPassword999!" },
      }),
      badLoginRes
    );
    expect(badLoginRes._status).toBe(401);

    // 4. Protected /api/user-trips rejects missing token (401)
    const noTokenRes = createMockRes();
    await userTripsHandler(createMockReq({ method: "GET", url: "/api/user-trips" }), noTokenRes);
    expect(noTokenRes._status).toBe(401);

    // 5. Protected /api/user-trips rejects invalid token (401)
    const badTokenRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: { authorization: "Bearer invalid.token.here" },
      }),
      badTokenRes
    );
    expect(badTokenRes._status).toBe(401);

    // 6. Protected /api/user-trips returns trips with valid session cookie (200)
    const authedTripsRes = createMockRes();
    await userTripsHandler(
      createMockReq({
        method: "GET",
        url: "/api/user-trips",
        headers: { cookie: loginCookie },
      }),
      authedTripsRes
    );
    expect(authedTripsRes._status).toBe(200);
    expect(authedTripsRes._body?.success).toBe(true);
    expect(Array.isArray(authedTripsRes._body?.trips)).toBe(true);

    // 7. Single trip endpoint rejects unauthenticated request (401)
    const noAuthTripRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "GET",
        url: "/api/trips/nonexistent-trip-id",
        query: { tripId: "nonexistent-trip-id" },
      }),
      noAuthTripRes
    );
    expect(noAuthTripRes._status).toBe(401);

    // 8. Single trip endpoint accepts valid token and denies/404s unknown trip
    const authedTripRes = createMockRes();
    await tripHandler(
      createMockReq({
        method: "GET",
        url: "/api/trips/nonexistent-trip-id",
        query: { tripId: "nonexistent-trip-id" },
        headers: { cookie: loginCookie },
      }),
      authedTripRes
    );
    expect([403, 404]).toContain(authedTripRes._status);
  });
});
