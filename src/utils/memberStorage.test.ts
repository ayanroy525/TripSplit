import { describe, it, expect, vi, afterEach } from "vitest";
import {
  addMemberToDatabase,
  updateMemberInDatabase,
  deleteMemberFromDatabase,
} from "./storage/members";
import { Member } from "../types";

function makeMember(overrides: Partial<Member> = {}): Member {
  return {
    id: "m_test_1",
    userId: "m_test_1",
    name: "Test Member",
    role: "participant",
    avatarColor: "#0F6B65",
    joinedAt: new Date().toISOString(),
    status: "active",
    ...overrides,
  };
}

function mockResponse(status: number, body: any) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as any;
}

describe("Member storage API error propagation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the persisted member (server-resolved id/userId) on a successful add", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(200, {
        success: true,
        member: {
          id: "m_server_resolved",
          tripId: "trip_1",
          userId: "u_linked_user",
          name: "Linked Member",
          role: "participant",
        },
      })
    );

    const saved = await addMemberToDatabase(
      "trip_1",
      makeMember({ id: "m_test_1", userId: "m_test_1" })
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/trips/trip_1/trip_members"),
      expect.objectContaining({ method: "POST" })
    );
    expect(saved.id).toBe("m_server_resolved");
    expect(saved.userId).toBe("u_linked_user");
  });

  it("throws the server error on a failed add instead of faking success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(403, { success: false, error: "Access denied: Only trip admins can add members." })
    );

    await expect(addMemberToDatabase("trip_1", makeMember())).rejects.toThrow(
      "Access denied: Only trip admins can add members."
    );
  });

  it("throws a useful error when add returns 503", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValue(
      mockResponse(503, { success: false, error: "Database unavailable" })
    );

    await expect(addMemberToDatabase("trip_1", makeMember())).rejects.toThrow(
      "Database unavailable"
    );
  });

  it("throws on failed update and on unauthorized sessions", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockResponse(403, { success: false, error: "Access denied: You can only edit your own member profile." })
    );
    await expect(updateMemberInDatabase("trip_1", makeMember())).rejects.toThrow(
      "Access denied: You can only edit your own member profile."
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockResponse(401, { success: false, error: "Session expired. Please log in again." })
    );
    await expect(updateMemberInDatabase("trip_1", makeMember())).rejects.toThrow(
      "Session expired. Please log in again."
    );
  });

  it("returns the server-resolved member from a successful update", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(200, {
        success: true,
        member: {
          id: "m_existing_row",
          tripId: "trip_1",
          userId: "u_existing",
          name: "Updated Name",
          role: "participant",
        },
      })
    );

    const saved = await updateMemberInDatabase(
      "trip_1",
      makeMember({ id: "u_stale_id", userId: "u_existing", name: "Updated Name" })
    );

    expect(saved.id).toBe("m_existing_row");
    expect(saved.userId).toBe("u_existing");
    expect(saved.name).toBe("Updated Name");
  });

  it("throws the server error on a failed delete instead of silently succeeding", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockResponse(403, { success: false, error: "Access denied: Only trip admins can remove members." })
    );

    await expect(deleteMemberFromDatabase("trip_1", "m_test_1")).rejects.toThrow(
      "Access denied: Only trip admins can remove members."
    );
  });
});
