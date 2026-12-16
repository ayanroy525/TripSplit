import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import userTripsHandler from "../api/user-trips";
import {
  setPoolForTesting,
  resetPoolForTesting,
  generateSessionToken,
  SESSION_COOKIE_NAME,
} from "../api/_shared";

function createMockReq(opts: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}) {
  return {
    method: opts.method || "GET",
    url: opts.url || "/",
    body: undefined,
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
  let statusCode = 200;
  let body: any = undefined;
  const res: any = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader() {},
    json(payload: any) {
      body = payload;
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
      return res;
    },
    get _status() {
      return statusCode;
    },
    get _body() {
      return body;
    },
  };
  return res;
}

const TRIP_A = { id: "trip_a", title: "A", owner_id: "u_query_test", member_user_ids: ["u_query_test"], created_at: "2026-01-01" };
const TRIP_B = { id: "trip_b", title: "B", owner_id: "u_query_other", member_user_ids: [], created_at: "2026-01-02" };

describe("user-trips DB query formulation (index-friendly) + pagination", () => {
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevPasswordSalt = process.env.PASSWORD_SALT;
  let recordedSql: string[] = [];

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.ALLOW_LOCAL_STORE = "false";
    process.env.SESSION_SECRET = "test_session_secret_with_more_than_32_characters_ok";
    process.env.PASSWORD_SALT = "test_password_salt_with_more_than_32_characters_ok";

    const mockPool: any = {
      query: async (sql: string) => {
        if (sql.includes("token_version")) {
          return { rows: [{ token_version: 1 }] };
        }
        recordedSql.push(sql);
        if (sql.includes("FROM public.trips")) {
          return { rows: [TRIP_A, TRIP_B] };
        }
        return { rows: [] };
      },
    };
    setPoolForTesting(mockPool);
  });

  afterEach(() => {
    resetPoolForTesting();
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    if (prevPasswordSalt === undefined) delete process.env.PASSWORD_SALT;
    else process.env.PASSWORD_SALT = prevPasswordSalt;
  });

  async function callUserTrips(query?: Record<string, string>) {
    const userId = "u_query_test";
    const token = generateSessionToken(userId, "u_query_test@example.com", "Query Test", 1);
    const req = createMockReq({
      method: "GET",
      url: "/api/user-trips",
      headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      query,
    });
    const res = createMockRes();
    await userTripsHandler(req, res);
    return res;
  }

  it("uses UNION branches (index-friendly) instead of a scan + LEFT JOIN", async () => {
    const res = await callUserTrips();
    expect(res._status).toBe(200);
    expect(recordedSql.length).toBeGreaterThan(0);
    const firstSql = recordedSql[0];
    // Old formulation scanned trips with LEFT JOINs; new one unions
    // index-friendly branches.
    expect(firstSql).toContain("UNION");
    expect(firstSql).not.toContain("LEFT JOIN public.trip_members");
    expect(firstSql).toContain("public.trips WHERE owner_id = $1");
    expect(firstSql).toContain("member_user_ids @> to_jsonb($1::text)");
  });

  it("caps the payload with ?limit=1 and fetches children only for the returned trips", async () => {
    const res = await callUserTrips({ limit: "1" });
    expect(res._status).toBe(200);
    const body = res._body;
    expect(Array.isArray(body.trips)).toBe(true);
    expect(body.trips).toHaveLength(1);
    expect(body.trips[0].id).toBe(TRIP_A.id);
    // Child queries were batched only for the returned trip
    const childQueries = recordedSql.filter((sql) => !sql.includes("FROM public.trips"));
    for (const q of childQueries) {
      expect(q).toContain("trip_id = ANY");
    }
  });
});
