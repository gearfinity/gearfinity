// Shared plumbing for the JSON API routes. Plain Web Request/Response (no next/server), so Node
// can unit test it. Errors are `{ error: { code, message } }`; every response is `no-store`.
import { createHash, createHmac } from "node:crypto";

export class ApiError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  headers?: Record<string, string>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = headers;
  }
}

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: { ...(status === 204 ? {} : { "Content-Type": "application/json; charset=utf-8" }), ...NO_STORE, ...headers },
  });
}

export function noContent(headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set("Cache-Control", "no-store");
  return new Response(null, { status: 204, headers: h });
}

export function fail(status: number, code: string, message: string, extra?: Record<string, unknown>, headers?: Record<string, string>): Response {
  return json({ error: { code, message }, ...extra }, status, headers);
}

/** Runs a route body; an ApiError becomes its error response, anything else a 500. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) return fail(e.status, e.code, e.message, e.extra, e.headers);
    console.error("api: unhandled error", e);
    return fail(500, "internal", "Something went wrong on our side. Try again.");
  }
}

/** Reads the body as text with a hard cap (Content-Length and the real length), then parses it. */
export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, "too_large", "The request is too large.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ApiError(413, "too_large", "The request is too large.");
      }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "bad_json", "The request body is not valid JSON.");
  }
}

/** True when the Origin header names this request's own origin. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(req.url).origin && origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

/** Every cookie-authenticated POST, PUT, PATCH, DELETE: JSON content type and our own Origin. */
export function assertWrite(req: Request): void {
  const ct = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (ct !== "application/json" || !sameOrigin(req)) throw new ApiError(403, "bad_origin", "This request was refused because it did not come from the build tool.");
}

/** The caller's address as Vercel reports it (one address, not client-settable there). */
export function clientIp(req: Request): string {
  return (req.headers.get("x-real-ip") ?? "").trim() || "local";
}

let ipSecret: Buffer | null = null;
/** A one-way code for an address: HMAC-SHA256 under a key derived from BETTER_AUTH_SECRET, 16 hex. */
export function ipKey(ip: string, secret = process.env.BETTER_AUTH_SECRET ?? ""): string {
  const key = secret === process.env.BETTER_AUTH_SECRET && ipSecret ? ipSecret : createHash("sha256").update("gf-ip-key:" + secret).digest();
  if (secret === process.env.BETTER_AUTH_SECRET) ipSecret = key;
  return createHmac("sha256", key).update(ip).digest("hex").slice(0, 16);
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf-8").digest("hex");

export const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
