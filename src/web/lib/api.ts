import type { ApiErrorBody } from "@shared/types";
import { t, tMaybe } from "../i18n";

/** CSRF token lives in memory only (no Web Storage). Set from /api/me. */
let csrfToken = "";
export function setCsrfToken(t: string) {
  csrfToken = t;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const UNAUTHENTICATED_EVENT = "filenest:unauthenticated";

export async function api<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  // Ids from the address bar end up in paths. "..", encoded or not, must never turn one request into another.
  if (new URL(path, location.origin).pathname !== path.split(/[?#]/)[0]) throw new ApiError(404, "not_found", t("Not found"));
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET" && method !== "HEAD") headers["X-CSRF-Token"] = csrfToken;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network", navigator.onLine ? t("Could not reach FileNest. Check your connection.") : t("You are offline."));
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    // Other 401s (wrong code or password when confirming an action) do not end the session.
    if (res.status === 401 && err?.code === "unauthenticated") window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
    throw new ApiError(res.status, err?.code ?? "http_error", err?.message ?? t("Request failed ({status})", { status: res.status }));
  }
  return data as T;
}

export function errorMessage(e: unknown): string {
  // Server messages are English; show the Thai text when the exact message is in the dictionary.
  if (e instanceof ApiError) return tMaybe(e.message, e.message);
  if (e instanceof Error) return e.message;
  return t("Something went wrong");
}
