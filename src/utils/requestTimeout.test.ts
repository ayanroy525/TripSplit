import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout } from "./requestTimeout";

describe("fetchWithTimeout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the response when fetch completes before the timeout", async () => {
    const fakeResponse = { ok: true, status: 200 } as any;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(fakeResponse);

    await expect(fetchWithTimeout("http://example.invalid/save", {}, 500)).resolves.toBe(fakeResponse);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("aborts a stalled request once the timeout elapses", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input: any, init?: any) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted by timeout")));
        })
    );

    await expect(fetchWithTimeout("http://example.invalid/save", {}, 20)).rejects.toThrow(/aborted/i);
  });
});
