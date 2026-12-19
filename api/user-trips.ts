import {
  getDbPool,
  isLocalStoreAllowed,
  verifyAuthRequest,
  setCorsHeaders,
  sendJson,
  getFullTripsForUser,
  withSentry,
} from "./_shared.js";
import type { ApiRequest, ApiResponse, DbRecord, DbTripChildRow } from "./_types.js";

async function handler(req: ApiRequest, res: ApiResponse) {
  setCorsHeaders(res, req);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  const authResult = await verifyAuthRequest(req);
  if (!authResult.authorized || !authResult.userId) {
    return sendJson(res, authResult.statusCode || 401, {
      success: false,
      error: authResult.error || "Authentication required",
    });
  }

  const userId = authResult.userId;
  const dbPool = getDbPool();

  // Fix 3: Local store is strictly opt-in in non-production via ALLOW_LOCAL_STORE=true
  if (!dbPool) {
    if (!isLocalStoreAllowed()) {
      return sendJson(res, 503, { success: false, error: "Database unavailable" });
    }
    return sendJson(res, 200, { success: true, trips: getFullTripsForUser(userId) });
  }

  try {
    // Fix 6: Exact last-10-digit phone matching (no LIKE substring) and verified-only email/phone matching
    // Index-friendly formulation: each match source uses its own index
    // (owner_id btree, GIN on member_user_ids, members user_id/id lookups,
    // users email/phone via new indexes) instead of a scan + LEFT JOIN.
    const verifiedTripsQuery = `
      SELECT * FROM (
        SELECT * FROM public.trips WHERE owner_id = $1
        UNION
        SELECT * FROM public.trips WHERE member_user_ids @> to_jsonb($1::text)
        UNION
        SELECT t.* FROM public.trip_members tm JOIN public.trips t ON t.id = tm.trip_id WHERE tm.user_id = $1 OR tm.id = $1
        UNION
        SELECT t.* FROM public.trip_members tm JOIN public.trips t ON t.id = tm.trip_id JOIN public.users u ON u.id = tm.user_id
        WHERE (COALESCE(u.email_verified, false) = true
               AND u.email IS NOT NULL AND u.email <> ''
               AND LOWER(TRIM(COALESCE(tm.email, ''))) = LOWER(TRIM(u.email)))
           OR (COALESCE(u.phone_verified, false) = true
               AND u.phone IS NOT NULL
               AND LENGTH(regexp_replace(u.phone, '\\D', '', 'g')) >= 10
               AND LENGTH(regexp_replace(COALESCE(tm.phone, ''), '\\D', '', 'g')) >= 10
               AND RIGHT(regexp_replace(COALESCE(tm.phone, ''), '\\D', '', 'g'), 10)
                   = RIGHT(regexp_replace(u.phone, '\\D', '', 'g'), 10))
      ) combined
      ORDER BY created_at DESC;
    `;

    let tripsRes;
    try {
      tripsRes = await dbPool.query(verifiedTripsQuery, [userId]);
    } catch (qErr: any) {
      if (qErr?.code === "42703") {
        // Unmigrated DB without email_verified/phone_verified -> treat email and phone as unverified (no match)
        tripsRes = await dbPool.query(
          `SELECT * FROM (
             SELECT * FROM public.trips WHERE owner_id = $1
             UNION
             SELECT * FROM public.trips WHERE member_user_ids @> to_jsonb($1::text)
             UNION
             SELECT t.* FROM public.trip_members tm JOIN public.trips t ON t.id = tm.trip_id WHERE tm.user_id = $1 OR tm.id = $1
           ) combined
           ORDER BY created_at DESC;`,
          [userId]
        );
      } else {
        throw qErr;
      }
    }

    let trips = tripsRes.rows as DbRecord[];

    if (trips.length === 0) {
      return sendJson(res, 200, { success: true, trips: [] });
    }

    // Optional server-side pagination: ?limit=&offset= caps the response
    // payload (relational children are fetched only for the returned trips).
    // Without params the endpoint returns everything (backwards compatible).
    const limitParam = Number(req.query?.limit);
    if (Number.isFinite(limitParam) && limitParam > 0) {
      const rawOffset = Number(req.query?.offset);
      const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
      trips = trips.slice(offset, offset + Math.floor(limitParam));
    }

    // Batch-fetch all relational rows in 4 parallel queries instead of 4 * N queries
    const tripIds = trips.map((t) => t.id);
    const [membersRes, expensesRes, paymentsRes, activitiesRes] = await Promise.all([
      dbPool.query<DbTripChildRow>(
        `SELECT tm.*, NULLIF(u.avatar_url, '') AS avatar_url
         FROM public.trip_members tm
         LEFT JOIN public.users u
           ON u.id = COALESCE(NULLIF(tm.user_id, ''), tm.id)
         WHERE tm.trip_id = ANY($1::text[])
         ORDER BY tm.joined_at ASC;`,
        [tripIds]
      ),
      dbPool.query<DbTripChildRow>(
        "SELECT * FROM public.expenses WHERE trip_id = ANY($1::text[]) AND COALESCE(deleted, false) = false ORDER BY created_at DESC;",
        [tripIds]
      ),
      dbPool.query<DbTripChildRow>(
        "SELECT * FROM public.payments WHERE trip_id = ANY($1::text[]) ORDER BY created_at DESC;",
        [tripIds]
      ),
      dbPool.query<DbTripChildRow>(
        "SELECT * FROM public.activities WHERE trip_id = ANY($1::text[]) ORDER BY created_at DESC;",
        [tripIds]
      ),
    ]);

    const membersByTrip = new Map<string, DbTripChildRow[]>();
    const expensesByTrip = new Map<string, DbTripChildRow[]>();
    const paymentsByTrip = new Map<string, DbTripChildRow[]>();
    const activitiesByTrip = new Map<string, DbTripChildRow[]>();

    for (const m of membersRes.rows) {
      const list = membersByTrip.get(m.trip_id) || [];
      list.push(m);
      membersByTrip.set(m.trip_id, list);
    }
    for (const e of expensesRes.rows) {
      const list = expensesByTrip.get(e.trip_id) || [];
      list.push(e);
      expensesByTrip.set(e.trip_id, list);
    }
    for (const p of paymentsRes.rows) {
      const list = paymentsByTrip.get(p.trip_id) || [];
      list.push(p);
      paymentsByTrip.set(p.trip_id, list);
    }
    for (const a of activitiesRes.rows) {
      const list = activitiesByTrip.get(a.trip_id) || [];
      if (list.length < 50) {
        list.push(a);
        activitiesByTrip.set(a.trip_id, list);
      }
    }

    const fullTrips = trips.map((trip) => ({
      ...trip,
      members: membersByTrip.get(trip.id) || [],
      expenses: expensesByTrip.get(trip.id) || [],
      payments: paymentsByTrip.get(trip.id) || [],
      activities: activitiesByTrip.get(trip.id) || [],
    }));

    return sendJson(res, 200, { success: true, trips: fullTrips });
  } catch {
    console.error("Error in /api/user-trips");
    return sendJson(res, 503, { success: false, error: "Database unavailable" });
  }
}

export default withSentry(handler);
