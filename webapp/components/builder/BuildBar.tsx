// The bar above the 3D view: the build's name, Save, Open, Share, New; and the Open and
// Share dialogs. Builds are kept in this browser (lib/store) and shared as links that
// hold the whole build (lib/share).
import { useEffect, useRef, useState } from "react";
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

function Dialog({ title, onClose, children, testid }: { title: string; onClose: () => void; children: React.ReactNode; testid: string }) {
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

interface OpenDialogProps {
  builds: SavedBuild[];
  onOpen: (b: SavedBuild) => void;
  onRename: (b: SavedBuild, name: string) => void;
  onDelete: (b: SavedBuild) => void;
  onExport: (b: SavedBuild) => void;
  onImport: (file: File) => void;
  onClose: () => void;
}

export function OpenDialog({ builds, onOpen, onRename, onDelete, onExport, onImport, onClose }: OpenDialogProps) {
  const file = useRef<HTMLInputElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  return (
    <Dialog title="Open a build" onClose={onClose} testid="open-dialog">
      {builds.length === 0 && <p className="text-white/50">No builds are saved in this browser yet. Save one, or import a file.</p>}
      <ul className="space-y-2">
        {builds.map((b) => (
          <li key={b.id} className="rounded-lg border border-white/10 bg-white/5 p-2" data-testid="saved-build">
            {renaming === b.id ? (
              <input
                autoFocus
                value={text}
                maxLength={80}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    onRename(b, text);
                    setRenaming(null);
                  }
                  if (e.key === "Escape") setRenaming(null);
                }}
                onBlur={() => setRenaming(null)}
                aria-label="New name"
                className="w-full rounded border border-white/30 bg-white/5 px-2 py-1 text-white"
              />
            ) : (
              <div className="truncate text-white" data-testid="saved-build-name">
                {b.name}
              </div>
            )}
            <div className="text-xs text-white/45">
              {b.doc.parts.length} parts, saved {new Date(b.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button className={btnMain} onClick={() => onOpen(b)} data-testid="saved-build-open">
                Open
              </button>
              <button
                className={btn}
                onClick={() => {
                  setText(b.name);
                  setRenaming(b.id);
                }}
              >
                Rename
              </button>
              <button className={btn} onClick={() => onExport(b)} data-testid="saved-build-export">
                Export
              </button>
              <button
                className={`${btn} ${deleting === b.id ? "border-red-400 text-red-200" : ""}`}
                onClick={() => {
                  if (deleting !== b.id) {
                    setDeleting(b.id);
                    return;
                  }
                  setDeleting(null);
                  onDelete(b);
                }}
                data-testid="saved-build-delete"
              >
                {deleting === b.id ? "Click again to delete" : "Delete"}
              </button>
            </div>
          </li>
        ))}
      </ul>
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
        <p className="mt-2 text-xs text-white/40">Builds are kept in this browser only. Export a build to keep a copy or move it to another device.</p>
      </div>
    </Dialog>
  );
}

interface ShareDialogProps {
  url: string | null;
  limit: number;
  onExport: () => void;
  onClose: () => void;
}

export function ShareDialog({ url, limit, onExport, onClose }: ShareDialogProps) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const long = !!url && url.length > limit;
  return (
    <Dialog title="Share this build" onClose={onClose} testid="share-dialog">
      <p className="text-white/60">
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
        <button
          className={btnMain}
          disabled={!url}
          onClick={async () => {
            if (!url) return;
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setCopied(false);
            }
          }}
          data-testid="share-copy"
        >
          {copied ? "Copied" : "Copy link"}
        </button>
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
