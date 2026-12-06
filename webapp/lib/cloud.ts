// Browser-side typed wrappers for the account API (/api/builds*, /api/shared*, /api/me*, /api/reports).
// Every call is same-origin JSON; the browser adds the Origin header the server checks. Errors come
// back as CloudError with the server's code (e.g. "conflict", "text_blocked", "quota").
import type { BuildDoc } from "@/lib/doc";

export type BuildSummary = {
  id: string;
  kind: "build" | "assembly";
  name: string;
  description: string | null;
  partCount: number;
  rev: number;
  updatedAt: string;
  visibility: "private" | "unlisted";
  shareId: string | null;
  moderation: "ok" | "hidden";
};
export type BuildFull = BuildSummary & { doc: BuildDoc; forkedFrom: string | null };
export type Me = { id: string; email: string; displayName: string | null; termsAccepted: boolean; displayNameHidden: boolean };
export type SharedBuild = { shareId: string; name: string; description: string | null; author: string | null; partCount: number; updatedAt: string; doc: BuildDoc };
export type ReportReason = "inappropriate" | "personal_info" | "spam" | "copyright" | "other";
export type ImportItem = { clientKey: string; kind: "build" | "assembly"; name: string; doc: BuildDoc };
export type ImportResult = { clientKey: string; id?: string; error?: { code: string; message: string } };

export const TERMS_VERSION = "2026-12";

export class CloudError extends Error {
  status: number;
  code: string;
  data: Record<string, unknown>;
  constructor(status: number, code: string, message: string, data: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
  /** offline, or the server failed: the caller saves locally instead */
  get unreachable() {
    return this.status === 0 || this.status >= 500;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new CloudError(0, "offline", "Could not reach your account.", {});
  }
  if (res.status === 204) return undefined as T;
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = (data.error ?? {}) as { code?: string; message?: string };
    throw new CloudError(res.status, err.code ?? "error", err.message ?? "Something went wrong.", data);
  }
  return data as T;
}

export const cloud = {
  listBuilds: (kind?: "build" | "assembly") => call<{ builds: BuildSummary[] }>("GET", `/api/builds${kind ? `?kind=${kind}` : ""}`).then((r) => r.builds),
  createBuild: (b: { kind: "build" | "assembly"; name: string; description?: string | null; doc: BuildDoc; clientKey?: string }) =>
    call<{ build: BuildSummary }>("POST", "/api/builds", b).then((r) => r.build),
  getBuild: (id: string) => call<{ build: BuildFull }>("GET", `/api/builds/${encodeURIComponent(id)}`).then((r) => r.build),
  /** 409 CloudError code "conflict" carries data.current (BuildSummary) */
  updateBuild: (id: string, b: { rev: number; name?: string; description?: string | null; doc?: BuildDoc }) =>
    call<{ build: BuildSummary }>("PUT", `/api/builds/${encodeURIComponent(id)}`, b).then((r) => r.build),
  deleteBuild: (id: string) => call<void>("DELETE", `/api/builds/${encodeURIComponent(id)}`),
  share: (id: string) => call<{ shareId: string; url: string }>("POST", `/api/builds/${encodeURIComponent(id)}/share`, {}),
  stopSharing: (id: string) => call<void>("DELETE", `/api/builds/${encodeURIComponent(id)}/share`),
  importBuilds: (items: ImportItem[]) => call<{ results: ImportResult[] }>("POST", "/api/builds/import", { items }).then((r) => r.results),
  getShared: (shareId: string) => call<SharedBuild>("GET", `/api/shared/${encodeURIComponent(shareId)}`),
  fork: (shareId: string) => call<{ build: BuildSummary }>("POST", `/api/shared/${encodeURIComponent(shareId)}/fork`, {}).then((r) => r.build),
  report: (shareId: string, reason: ReportReason, note?: string) => call<{ ok: true }>("POST", "/api/reports", { shareId, reason, note }),
  me: () => call<{ me: Me }>("GET", "/api/me").then((r) => r.me),
  updateMe: (p: { displayName?: string | null; acceptTerms?: typeof TERMS_VERSION }) => call<{ me: Me }>("PATCH", "/api/me", p).then((r) => r.me),
  exportUrl: "/api/me/export",
  deleteAccount: () => call<void>("DELETE", "/api/me", { confirm: "DELETE" }),
};
