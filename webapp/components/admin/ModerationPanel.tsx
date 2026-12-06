"use client";
// /admin/moderation: the operator's page over the same admin API Luna's review job uses
// (design 8.4). The token is pasted once and kept in this tab only (sessionStorage).
import { useCallback, useEffect, useState } from "react";

const TOKEN_KEY = "gf.admin.v1";
const REVIEW_TYPES = "CONTENT_EXPOSED,CONTENT_CHANGED,FILTER_FLAGGED,REPORTED,AUTO_HIDDEN";
const btn = "rounded-lg border border-white/15 px-2.5 py-1 text-xs text-white/80 hover:border-white/40 hover:text-white disabled:opacity-40";
const field = "w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-white placeholder:text-white/35 focus:border-white/50 focus:outline-none";

interface Item {
  id: string;
  field: string;
  text: string;
  textHash: string;
  status: string;
  verdict: string;
  rules: string[];
  reportCount: number;
  exposed: boolean;
  updatedAt: string;
  authorId: string;
  build: { id: string; shareId: string | null; name: string; url: string | null } | null;
}
interface Author {
  id: string;
  displayName: string | null;
  suspended: boolean;
  createdAt: string;
  sharedBuilds: number;
  hiddenItems: number;
}
interface FeedEvent {
  seq: string;
  type: string;
  at: string;
  reason?: string;
  report?: { reason: string; note: string | null };
  item: Item | null;
  author: Author | null;
}
interface Row {
  item: Item;
  author: Author | null;
  last: string;
  events: { type: string; at: string; note?: string }[];
}

const STATUS_STYLE: Record<string, string> = {
  HIDDEN: "bg-red-500/20 text-red-200",
  FLAGGED: "bg-amber-400/15 text-amber-100",
  APPROVED: "bg-emerald-500/15 text-emerald-200",
};

export function ModerationPanel() {
  const [token, setToken] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(sessionStorage.getItem(TOKEN_KEY));
  }, []);

  const api = useCallback(
    async (path: string, body?: unknown) => {
      const res = await fetch(`/api/admin/v1${path}`, {
        method: body ? "POST" : "GET",
        cache: "no-store",
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error("The token was not accepted.");
      if (res.status === 429) throw new Error("Too many tries. Wait a minute.");
      if (res.status === 503) throw new Error("Moderation is switched off on this server.");
      if (!res.ok) throw new Error(data?.error?.message ?? `The server answered ${res.status}.`);
      return data;
    },
    [token],
  );

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setMsg(null);
    try {
      const byId = new Map<string, Row>();
      let after = "0";
      for (let page = 0; page < 50; page++) {
        const f = await api(`/feed?after=${after}&limit=200&types=${REVIEW_TYPES}`);
        for (const e of f.events as FeedEvent[]) {
          if (!e.item) continue;
          const r = byId.get(e.item.id) ?? { item: e.item, author: e.author, last: e.at, events: [] };
          r.item = e.item;
          r.author = e.author ?? r.author;
          r.last = e.at;
          r.events.push({ type: e.type, at: e.at, note: e.report ? `${e.report.reason}${e.report.note ? `: ${e.report.note}` : ""}` : e.reason });
          byId.set(e.item.id, r);
        }
        after = f.nextAfter ?? after;
        if (!f.more) break;
      }
      setRows([...byId.values()].sort((a, b) => (a.last < b.last ? 1 : -1)));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "The feed could not be read.");
      if (e instanceof Error && e.message.startsWith("The token")) {
        sessionStorage.removeItem(TOKEN_KEY);
        setToken(null);
      }
    }
    setLoading(false);
  }, [api, token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (token) void load();
  }, [token, load]);

  const act = async (r: Row, action: "hide" | "restore" | "approve" | "suspend" | "unsuspend") => {
    const user = action === "suspend" || action === "unsuspend";
    const target = user ? { type: "user", id: r.item.authorId } : { type: "item", id: r.item.id };
    setBusy(`${r.item.id}:${action}`);
    setMsg(null);
    try {
      const res = await api("/actions", {
        actor: "operator-page",
        actions: [{ key: `page:${crypto.randomUUID()}:${action}`, target, action, reason: "operator page", ...(user ? {} : { ifTextHash: r.item.textHash }) }],
      });
      const out = res.results?.[0];
      // reload first: a reload clears the message line
      await load();
      if (out?.status === 409) setMsg("The text changed since this list was loaded. The list is reloaded; check the new text.");
      else if (out?.status !== 200) setMsg(out?.error?.message ?? "That did not work.");
      else setMsg(`Done: ${action}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That did not work.");
    }
    setBusy(null);
  };

  if (!token)
    return (
      <form
        className="max-w-md space-y-3"
        data-testid="mod-token-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          sessionStorage.setItem(TOKEN_KEY, draft.trim());
          setToken(draft.trim());
          setDraft("");
        }}
      >
        <label className="block text-white/70" htmlFor="mod-token">
          Moderation token
        </label>
        <input id="mod-token" type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} className={field} data-testid="mod-token" />
        <p className="text-xs text-white/45">Kept in this tab only, until it is closed.</p>
        {msg && <p className="text-sm text-amber-100">{msg}</p>}
        <button className="rounded-lg bg-[#4659BD] px-4 py-2 font-medium text-white hover:bg-[#5568cf]" data-testid="mod-token-save">
          Open the feed
        </button>
      </form>
    );

  const shown = (rows ?? []).filter((r) => filter === "all" || (r.item.status !== "APPROVED" && (r.item.status !== "HIDDEN" || r.events.some((e) => e.type === "AUTO_HIDDEN"))));
  return (
    <div data-testid="mod-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span role="tablist" className="inline-flex overflow-hidden rounded-lg border border-white/15 text-xs">
          {(
            [
              ["open", "Needs a look"],
              ["all", "Everything"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} role="tab" aria-selected={filter === v} onClick={() => setFilter(v)} className={`px-3 py-1.5 ${filter === v ? "bg-[#4659BD] text-white" : "text-white/60 hover:bg-white/10"}`} data-testid={`mod-filter-${v}`}>
              {label}
            </button>
          ))}
        </span>
        <button className={btn} onClick={() => void load()} disabled={loading} data-testid="mod-reload">
          {loading ? "Loading..." : "Reload"}
        </button>
        <button
          className={`${btn} ml-auto`}
          onClick={() => {
            sessionStorage.removeItem(TOKEN_KEY);
            setToken(null);
            setRows(null);
          }}
        >
          Forget the token
        </button>
      </div>
      <p className="mt-2 text-xs text-white/40">New reports and edits show up here about 10 seconds after they happen.</p>
      {msg && (
        <p className="mt-3 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/75" data-testid="mod-msg">
          {msg}
        </p>
      )}
      {rows && shown.length === 0 && <p className="mt-6 text-white/50">Nothing to look at.</p>}
      <ul className="mt-4 space-y-3">
        {shown.map((r) => (
          <li key={r.item.id} className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="mod-item" data-item={r.item.id} data-share={r.item.build?.shareId ?? ""}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded px-1.5 py-0.5 ${STATUS_STYLE[r.item.status] ?? "bg-white/10 text-white/60"}`} data-testid="mod-item-status">
                {r.item.status}
              </span>
              <span className="text-white/50">{r.item.field.replace(/_/g, " ").toLowerCase()}</span>
              {r.item.reportCount > 0 && <span className="text-amber-100">{r.item.reportCount} reports</span>}
              {r.item.rules.length > 0 && <span className="text-white/45">filter: {r.item.rules.join(", ")}</span>}
              <span className="ml-auto text-white/35">{new Date(r.last).toLocaleString()}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-white" data-testid="mod-item-text">
              {r.item.text}
            </p>
            <div className="mt-1 text-xs text-white/45">
              {r.item.build && (
                <>
                  Build &quot;{r.item.build.name}&quot;
                  {r.item.build.shareId && (
                    <>
                      {" "}
                      ·{" "}
                      <a className="text-[#9aa8ff] hover:underline" href={`/b/${r.item.build.shareId}`} target="_blank" rel="noreferrer">
                        open the share page
                      </a>
                    </>
                  )}
                  {" · "}
                </>
              )}
              Author {r.author?.displayName ? `"${r.author.displayName}"` : r.item.authorId}
              {r.author?.suspended && <span className="text-red-200"> (suspended)</span>}
              {r.author && ` · ${r.author.sharedBuilds} shared, ${r.author.hiddenItems} hidden`}
            </div>
            <details className="mt-1 text-xs text-white/45">
              <summary className="cursor-pointer">History ({r.events.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {r.events.map((e, i) => (
                  <li key={i}>
                    {new Date(e.at).toLocaleString()} {e.type.replace(/_/g, " ").toLowerCase()}
                    {e.note ? `: ${e.note}` : ""}
                  </li>
                ))}
              </ul>
            </details>
            <div className="mt-2 flex flex-wrap gap-2">
              {r.item.status !== "HIDDEN" ? (
                <button className={btn} disabled={!!busy} onClick={() => void act(r, "hide")} data-testid="mod-hide">
                  Hide
                </button>
              ) : (
                <button className={btn} disabled={!!busy} onClick={() => void act(r, "restore")} data-testid="mod-restore">
                  Restore
                </button>
              )}
              {r.item.status !== "HIDDEN" && r.item.status !== "APPROVED" && (
                <button className={btn} disabled={!!busy} onClick={() => void act(r, "approve")} data-testid="mod-approve">
                  Approve
                </button>
              )}
              {r.author?.suspended ? (
                <button className={btn} disabled={!!busy} onClick={() => void act(r, "unsuspend")} data-testid="mod-unsuspend">
                  Unsuspend author
                </button>
              ) : (
                <button className={`${btn} border-red-400/40 text-red-200`} disabled={!!busy} onClick={() => void act(r, "suspend")} data-testid="mod-suspend">
                  Suspend author
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
