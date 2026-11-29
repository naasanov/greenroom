import type { ZodType } from "zod";
import { takeEarlyResponse } from "@/lib/early-fetch";

/** Resolves the API origin in the browser; `NEXT_PUBLIC_API_URL` wins when set. */
export function getApiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/$/, "");
  if (typeof window === "undefined") {
    throw new Error("The API URL can only be resolved in the browser");
  }
  const { protocol, hostname, port } = window.location;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    const webPort = Number(port || (protocol === "https:" ? 443 : 80));
    return `${protocol}//${hostname}:${webPort + 1000}`;
  }
  return `https://api.${hostname}`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    /** The parsed JSON error body, for endpoint-specific fields. */
    readonly body: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Parses the API error envelope (`{ message, code, ...extras }`) from a failed
 * response. A non-JSON body or missing message falls back to the status text,
 * then `fallback`.
 */
export async function readApiError(
  res: Response,
  fallback = "Request failed",
): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    const data: unknown = await res.json();
    if (data && typeof data === "object" && !Array.isArray(data)) {
      body = data as Record<string, unknown>;
    }
  } catch {
    // Non-JSON error body: the envelope fields stay empty.
  }
  const message =
    typeof body.message === "string"
      ? body.message
      : res.statusText || fallback;
  const code = typeof body.code === "string" ? body.code : undefined;
  return new ApiError(res.status, message, code, body);
}

export const isApiError = (e: unknown, status?: number): e is ApiError =>
  e instanceof ApiError && (status === undefined || e.status === status);

interface RequestOptions<T> {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Parses the JSON response; omit for 204 responses. */
  schema?: ZodType<T>;
}

/** Typed fetch against the API with the session cookie attached. */
export async function api<T = void>(
  path: string,
  { method = "GET", body, schema }: RequestOptions<T> = {},
): Promise<T> {
  const send = () =>
    fetch(`${getApiUrl()}${path}`, {
      method,
      credentials: "include",
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  // A response the head script already started replaces the first GET; failures fall back to a fresh request.
  const early = method === "GET" ? takeEarlyResponse(path) : undefined;
  const res = early ? await early.catch(send) : await send();
  if (!res.ok) throw await readApiError(res);
  if (!schema) return undefined as T;
  return schema.parse(await res.json());
}
