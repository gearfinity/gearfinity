// Report a shared build (design 10.1). Always answers the same way, whatever happened.
import { useState } from "react";
import { cloud, type ReportReason } from "@/lib/cloud";
import { Dialog } from "./BuildBar";
import { btn, btnMain } from "./types";

const REASONS: [ReportReason, string][] = [
  ["inappropriate", "Rude, hateful or sexual"],
  ["personal_info", "Shows someone's personal or contact details"],
  ["spam", "Spam or advertising"],
  ["copyright", "Copies someone else's work"],
  ["other", "Something else"],
];

export function ReportDialog({ shareId, onClose }: { shareId: string; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Report this build" onClose={onClose} testid="report-dialog">
      {done ? (
        <div data-testid="report-done">
          <p className="text-white/80">Thanks. We will take a look.</p>
          <button className={`${btnMain} mt-4`} onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reason) return;
            setBusy(true);
            // the answer is the same whatever the server says
            await cloud.report(shareId, reason, note.trim() || undefined).catch(() => {});
            setDone(true);
          }}
        >
          <p className="text-white/60">What is wrong with it?</p>
          <div className="mt-2 space-y-1" role="radiogroup">
            {REASONS.map(([r, label]) => (
              <label key={r} className="flex items-center gap-2 rounded px-1 py-1.5 hover:bg-white/5">
                <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} data-testid={`report-${r}`} />
                <span className="text-white/80">{label}</span>
              </label>
            ))}
          </div>
          <label className="mt-3 block text-xs text-white/50" htmlFor="report-note">
            Anything else we should know (optional)
          </label>
          <textarea
            id="report-note"
            value={note}
            maxLength={500}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 w-full resize-none rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-white"
            data-testid="report-note"
          />
          <div className="mt-3 flex gap-2">
            <button className={btnMain} disabled={!reason || busy} data-testid="report-send">
              Send report
            </button>
            <button type="button" className={btn} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
