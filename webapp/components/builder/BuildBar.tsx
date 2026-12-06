// The bar above the 3D view: the build's name, Save, Open, Share, New; and the Open and
// Share dialogs. Builds are kept in this browser (lib/store) and, signed in, in the account
// (lib/cloud); shared as links that hold the whole build (lib/share) or as short /b/ links.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { BuildSummary } from "@/lib/cloud";
import type { SavedBuild } from "@/lib/store";
import { btn, btnMain } from "./types";

interface BuildBarProps {
  name: string;
  onRename: (name: string) => void;
  /** "saved" once the build matches what was last saved */
  status: string | null;
  onSave: () => void;
  onOpen: () => void;
  onShare: () => void;
  onNew: () => void;
  /** asks before throwing away unsaved work */
  confirmNew: boolean;
  empty: boolean;
}

export function BuildBar({ name, onRename, status, onSave, onOpen, onShare, onNew, confirmNew, empty }: BuildBarProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const commit = () => {
    setEditing(false);
    if (text.trim() && text.trim() !== name) onRename(text);
  };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2" data-testid="build-bar">
      <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
        {editing ? (
          <input
            ref={input}
            value={text}
            maxLength={80}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") {
                setText(name);
                setEditing(false);
              }
            }}
            aria-label="Build name"
            className="min-w-0 flex-1 rounded-lg border border-white/30 bg-white/5 px-2 py-1 text-base text-white focus:outline-none"
            data-testid="build-name-input"
          />
        ) : (
          <button
            className="min-w-0 truncate rounded px-1 text-left text-base font-medium text-white hover:bg-white/5"
            title="Rename this build"
            onClick={() => {
              setText(name);
              setEditing(true);
            }}
            data-testid="build-name"
          >
            {name}
          </button>
        )}
        {status && <span className="shrink-0 text-xs text-white/40" data-testid="build-status">{status}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={btn} onClick={onSave} disabled={empty} data-testid="build-save">
          Save
        </button>
        <button className={btn} onClick={onOpen} data-testid="build-open">
          Open
        </button>
        <button className={btn} onClick={onShare} disabled={empty} data-testid="build-share">
          Share
        </button>
        <button className={`${btn} ${confirmNew ? "border-red-400 text-red-200" : ""}`} onClick={onNew} data-testid="build-new">
          {confirmNew ? "Not saved. New anyway?" : "New"}
        </button>
      </div>
    </div>
  );
}

export function Dialog({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-[8vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[84vh] w-full max-w-lg overflow-y-auto rounded-xl border border-white/15 bg-[#1b1d24] p-4 text-sm text-white/80 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        data-testid={testid}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-medium text-white">{title}</h2>
          <button className="rounded px-2 text-white/50 hover:text-white" onClick={onClose} aria-label="Close" data-testid="dialog-close">
            x
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const when = (t: number | string) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** one row of the Open dialog: name (renamable), a line of facts, the buttons */
function Row({
  name,
  facts,
  tags,
  onOpen,
  onRename,
  onDelete,
  extra,
  testid,
}: {
  name: string;
  facts: string;
  tags?: React.ReactNode;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  extra?: React.ReactNode;
  testid: string;
}) {
  const [renaming, setRenaming] = useState(false);
  const [text, setText] = useState("");
  const [deleting, setDeleting] = useState(false);
  return (
    <li className="rounded-lg border border-white/10 bg-white/5 p-2" data-testid={testid}>
      {renaming ? (
        <input
          autoFocus
          value={text}
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onRename(text);
              setRenaming(false);
            }
            if (e.key === "Escape") setRenaming(false);
          }}
          onBlur={() => setRenaming(false)}
          aria-label="New name"
          className="w-full rounded border border-white/30 bg-white/5 px-2 py-1 text-white"
        />
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-white" data-testid={`${testid}-name`}>
            {name}
          </span>
          {tags}
        </div>
      )}
      <div className="text-xs text-white/45">{facts}</div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={btnMain} onClick={onOpen} data-testid={`${testid}-open`}>
          Open
        </button>
        <button
          className={btn}
          onClick={() => {
            setText(name);
            setRenaming(true);
          }}
          data-testid={`${testid}-rename`}
        >
          Rename
        </button>
        {extra}
        <button
          className={`${btn} ${deleting ? "border-red-400 text-red-200" : ""}`}
          onClick={() => {
            if (!deleting) {
              setDeleting(true);
              return;
            }
            setDeleting(false);
            onDelete();
          }}
          data-testid={`${testid}-delete`}
        >
          {deleting ? "Click again to delete" : "Delete"}
        </button>
      </div>
    </li>
  );
}

const tag = (text: string, testid: string, warn = false) => (
  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${warn ? "bg-amber-400/15 text-amber-100" : "bg-white/10 text-white/60"}`} data-testid={testid}>
    {text}
  </span>
);

interface OpenDialogProps {
  builds: SavedBuild[];
  onOpen: (b: SavedBuild) => void;
  onRename: (b: SavedBuild, name: string) => void;
  onDelete: (b: SavedBuild) => void;
  onExport: (b: SavedBuild) => void;
  onImport: (file: File) => void;
  onClose: () => void;
  /** the account's builds; null when signed out */
  cloud?: BuildSummary[] | null;
  cloudLoading?: boolean;
  onCloudOpen?: (b: BuildSummary) => void;
  onCloudRename?: (b: BuildSummary, name: string) => void;
  onCloudDelete?: (b: BuildSummary) => void;
  /** signed in: upload one local build, or every one not uploaded yet */
  onAddToAccount?: (b: SavedBuild) => void;
  onAddAll?: () => void;
}

export function OpenDialog(props: OpenDialogProps) {
  const { builds, onOpen, onRename, onDelete, onExport, onImport, onClose, cloud, cloudLoading, onCloudOpen, onCloudRename, onCloudDelete, onAddToAccount, onAddAll } = props;
  const file = useRef<HTMLInputElement>(null);
  const signedIn = !!cloud;
  const notUploaded = builds.filter((b) => !b.cloud).length;
  return (
    <Dialog title="Open a build" onClose={onClose} testid="open-dialog">
      {signedIn && (
        <section className="mb-4" data-testid="open-cloud">
          <h3 className="mb-2 text-xs uppercase tracking-wide text-white/40">My account</h3>
          {cloud.length === 0 && <p className="text-white/50">{cloudLoading ? "Loading..." : "No builds in your account yet. Save one while signed in."}</p>}
          <ul className="space-y-2">
            {cloud.map((b) => (
              <Row
                key={b.id}
                testid="cloud-build"
                name={b.name}
                facts={`${b.partCount} parts, saved ${when(b.updatedAt)}`}
                tags={
                  <>
                    {b.shareId && b.moderation === "ok" && tag("Shared", "cloud-build-shared")}
                    {b.moderation === "hidden" && tag("Hidden by a moderator", "cloud-build-hidden", true)}
                  </>
                }
                onOpen={() => onCloudOpen?.(b)}
                onRename={(n) => onCloudRename?.(b, n)}
                onDelete={() => onCloudDelete?.(b)}
              />
            ))}
          </ul>
        </section>
      )}
      <section data-testid="open-local">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs uppercase tracking-wide text-white/40">This browser</h3>
          {signedIn && onAddAll && notUploaded > 0 && (
            <button className="text-xs text-[#9aa8ff] hover:underline" onClick={onAddAll} data-testid="local-add-all">
              Add all to my account
            </button>
          )}
        </div>
        {builds.length === 0 && <p className="text-white/50">No builds are saved in this browser yet. Save one, or import a file.</p>}
        <ul className="space-y-2">
          {builds.map((b) => (
            <Row
              key={b.id}
              testid="saved-build"
              name={b.name}
              facts={`${b.doc.parts.length} parts, saved ${when(b.updated)}`}
              tags={signedIn && b.cloud ? tag("In your account", "saved-build-in-account") : undefined}
              onOpen={() => onOpen(b)}
              onRename={(n) => onRename(b, n)}
              onDelete={() => onDelete(b)}
              extra={
                <>
                  <button className={btn} onClick={() => onExport(b)} data-testid="saved-build-export">
                    Export
                  </button>
                  {signedIn && !b.cloud && onAddToAccount && (
                    <button className={btn} onClick={() => onAddToAccount(b)} data-testid="saved-build-add">
                      Add to my account
                    </button>
                  )}
                </>
              }
            />
          ))}
        </ul>
      </section>
      <div className="mt-4 border-t border-white/10 pt-3">
        <button className={btn} onClick={() => file.current?.click()} data-testid="import">
          Import a file
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,.gfbuild.json,application/json"
          className="hidden"
          data-testid="import-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onImport(f);
          }}
        />
        <p className="mt-2 text-xs text-white/40">
          {signedIn ? "Builds in your account follow you to other devices. " : ""}Builds in this browser stay on this device. Export a build to keep a copy or move it.
          {!signedIn && cloud === null && (
            <>
              {" "}
              <Link href="/sign-in?next=/assemble" className="text-[#9aa8ff] hover:underline" data-testid="open-sign-in">
                Sign in
              </Link>{" "}
              to keep builds in an account.
            </>
          )}
        </p>
      </div>
    </Dialog>
  );
}

/** the short-link part of the Share dialog */
export type ShortLink =
  | { state: "signed-out" }
  | { state: "terms" }
  | { state: "unsaved"; dirty: boolean }
  | { state: "ready"; url: string | null; busy: boolean; error: string | null; dirty: boolean };

function CopyButton({ text, testid, main = true }: { text: string | null; testid: string; main?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={main ? btnMain : btn}
      disabled={!text}
      onClick={async () => {
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
      data-testid={testid}
    >
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

interface ShareDialogProps {
  url: string | null;
  limit: number;
  onExport: () => void;
  onClose: () => void;
  /** absent: no short-link section (the share page) */
  short?: ShortLink;
  onMakeShort?: () => void;
  onStopShort?: () => void;
  onSaveFirst?: () => void;
}

export function ShareDialog({ url, limit, onExport, onClose, short, onMakeShort, onStopShort, onSaveFirst }: ShareDialogProps) {
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const long = !!url && url.length > limit;
  const [stopping, setStopping] = useState(false);
  return (
    <Dialog title="Share this build" onClose={onClose} testid="share-dialog">
      {short && (
        <section className="mb-4 border-b border-white/10 pb-4" data-testid="share-short">
          <h3 className="text-xs uppercase tracking-wide text-white/40">Short link</h3>
          {short.state === "signed-out" && (
            <p className="mt-1 text-white/60">
              <Link href="/sign-in?next=/assemble" className="text-[#9aa8ff] hover:underline" data-testid="share-short-sign-in">
                Sign in
              </Link>{" "}
              to get a short link that always shows the latest version you save.
            </p>
          )}
          {short.state === "terms" && (
            <p className="mt-1 text-white/60">
              <Link href="/welcome?next=/assemble" className="text-[#9aa8ff] hover:underline">
                Accept the terms
              </Link>{" "}
              to save builds to your account and get short links.
            </p>
          )}
          {short.state === "unsaved" && (
            <div className="mt-1">
              <p className="text-white/60">Save this build to your account first. The short link shows the version saved there.</p>
              <button className={`${btnMain} mt-2`} onClick={onSaveFirst} data-testid="share-short-save">
                Save to my account
              </button>
            </div>
          )}
          {short.state === "ready" && (
            <div className="mt-1">
              {short.url ? (
                <>
                  <input
                    readOnly
                    value={short.url}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 font-mono text-xs text-white/80"
                    data-testid="share-short-url"
                  />
                  <p className="mt-1 text-xs text-white/45">People with the link see the latest version you save.</p>
                  {short.dirty && (
                    <p className="mt-1 text-xs text-amber-100" data-testid="share-short-dirty">
                      You have unsaved changes; the link shows the last saved version.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <CopyButton text={short.url} testid="share-short-copy" />
                    <button
                      className={`${btn} ${stopping ? "border-red-400 text-red-200" : ""}`}
                      disabled={short.busy}
                      onClick={() => {
                        if (!stopping) {
                          setStopping(true);
                          return;
                        }
                        setStopping(false);
                        onStopShort?.();
                      }}
                      data-testid="share-short-stop"
                    >
                      {stopping ? "Click again to stop sharing" : "Stop sharing"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-white/60">A short link to the version saved in your account. You can stop sharing at any time.</p>
                  <button className={`${btnMain} mt-2`} disabled={short.busy} onClick={onMakeShort} data-testid="share-short-make">
                    {short.busy ? "Making the link..." : "Make a short link"}
                  </button>
                </>
              )}
              {short.error && (
                <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2 py-1.5 text-amber-100" data-testid="share-short-error">
                  {short.error}
                </p>
              )}
            </div>
          )}
        </section>
      )}
      <h3 className="text-xs uppercase tracking-wide text-white/40">{short ? "Link that contains the build" : "Link"}</h3>
      <p className="mt-1 text-white/60">
        The link holds the whole build, so nothing is stored anywhere. Whoever opens it gets their own copy to work on; your build stays as it is.
      </p>
      <textarea
        readOnly
        value={url ?? "Making the link..."}
        onFocus={(e) => e.currentTarget.select()}
        rows={3}
        className="mt-3 w-full resize-none break-all rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 font-mono text-xs text-white/80"
        data-testid="share-url"
      />
      {url && <p className="mt-1 text-xs text-white/40" data-testid="share-length">{url.length.toLocaleString()} characters</p>}
      {long && (
        <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2 py-1.5 text-amber-100" data-testid="share-too-long">
          This link is long ({url.length.toLocaleString()} characters), and some apps cut long links short. Exporting the build as a file is safer for a build this size.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <CopyButton text={url} testid="share-copy" main={!short || short.state !== "ready" || !short.url} />
        {canShare && (
          <button className={btn} disabled={!url} onClick={() => url && navigator.share({ title: "Gearfinity build", url }).catch(() => {})}>
            Share...
          </button>
        )}
        <button className={btn} onClick={onExport} data-testid="share-export">
          Export as a file
        </button>
      </div>
    </Dialog>
  );
}
