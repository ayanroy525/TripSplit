/**
 * Fetch wrapper that aborts a stalled request after `timeoutMs`.
 *
 * Mobile networks sometimes leave a request hanging indefinitely (no error,
 * no response). Without a timeout the UI can remain stuck in "Saving..."
 * forever. Callers handle the rejection by queueing the write for offline
 * retry or surfacing an error.
 */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  if (typeof AbortController === "undefined") {
    return fetch(input, init);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
