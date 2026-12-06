// After the first sign-in in a browser: add the builds kept here to the account (design 10).
import { useState } from "react";
import type { SavedBuild } from "@/lib/store";
import { Dialog } from "./BuildBar";
import { btn, btnMain } from "./types";

interface Props {
  builds: SavedBuild[];
  assemblies: SavedBuild[];
  onUpload: (items: SavedBuild[]) => Promise<{ ok: number; failed: { name: string; reason: string }[] }>;
  onClose: (choice: "done" | "later") => void;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function MigrateDialog({ builds, assemblies, onUpload, onClose }: Props) {
  const all = [...builds, ...assemblies];
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(all.map((b) => b.id)));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: number; failed: { name: string; reason: string }[] } | null>(null);
  const what = [builds.length && count(builds.length, "build", "builds"), assemblies.length && count(assemblies.length, "assembly", "assemblies")].filter(Boolean).join(" and ");
  const run = async (items: SavedBuild[]) => {
    setBusy(true);
    setResult(await onUpload(items));
    setBusy(false);
  };
  return (
    <Dialog title="Add your builds to your account?" onClose={() => onClose(result ? "done" : "later")} testid="migrate-dialog">
      {result ? (
        <div data-testid="migrate-result">
          <p className="text-white/80">{result.ok ? `Added ${count(result.ok, "item", "items")} to your account. They also stay in this browser.` : "Nothing was added."}</p>
          {result.failed.length > 0 && (
            <>
              <p className="mt-3 text-white/70">These stay in this browser only:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-white/60" data-testid="migrate-failed">
                {result.failed.map((f, i) => (
                  <li key={i}>
                    <b className="text-white/80">{f.name}</b>: {f.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="mt-4">
            <button className={btnMain} onClick={() => onClose("done")} data-testid="migrate-close">
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-white/70" data-testid="migrate-text">
            You have {what} saved in this browser. Add them to your account so they follow you to other devices? They also stay in this browser.
          </p>
          {choosing && (
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto" data-testid="migrate-list">
              {all.map((b) => (
                <li key={b.id}>
                  <label className="flex items-center gap-2 rounded px-1 py-1 hover:bg-white/5">
                    <input
                      type="checkbox"
                      checked={picked.has(b.id)}
                      onChange={() =>
                        setPicked((cur) => {
                          const n = new Set(cur);
                          if (n.has(b.id)) n.delete(b.id);
                          else n.add(b.id);
                          return n;
                        })
                      }
                    />
                    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-white/80">{b.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-white/40">{assemblies.includes(b) ? "assembly" : `${b.doc.parts.length} parts`}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {choosing ? (
              <button className={btnMain} disabled={busy || !picked.size} onClick={() => run(all.filter((b) => picked.has(b.id)))} data-testid="migrate-add-picked">
                {busy ? "Adding..." : `Add ${picked.size}`}
              </button>
            ) : (
              <>
                <button className={btnMain} disabled={busy} onClick={() => run(all)} data-testid="migrate-add-all">
                  {busy ? "Adding..." : "Add all"}
                </button>
                <button className={btn} disabled={busy} onClick={() => setChoosing(true)} data-testid="migrate-choose">
                  Choose
                </button>
              </>
            )}
            <button className={btn} disabled={busy} onClick={() => onClose("later")} data-testid="migrate-later">
              Not now
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
