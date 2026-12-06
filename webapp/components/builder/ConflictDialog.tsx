// A save to the account found a newer version (409): the person decides (design 10).
import { Dialog } from "./BuildBar";
import { btn, btnMain } from "./types";

interface Props {
  name: string;
  /** when the other version was saved */
  at: string;
  busy: boolean;
  onKeepMine: () => void;
  onOpenOther: () => void;
  onSaveCopy: () => void;
  onClose: () => void;
}

export function ConflictDialog({ name, at, busy, onKeepMine, onOpenOther, onSaveCopy, onClose }: Props) {
  const when = new Date(at);
  const today = when.toDateString() === new Date().toDateString();
  const time = when.toLocaleString(undefined, today ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" });
  return (
    <Dialog title="This build changed somewhere else" onClose={onClose} testid="conflict-dialog">
      <p className="text-white/70" data-testid="conflict-text">
        &quot;{name}&quot; was changed somewhere else at {time}, maybe in another tab or on another device.
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button className={btnMain} disabled={busy} onClick={onKeepMine} data-testid="conflict-keep">
          Keep mine
        </button>
        <button className={btn} disabled={busy} onClick={onOpenOther} data-testid="conflict-other">
          Open the other version
        </button>
        <button className={btn} disabled={busy} onClick={onSaveCopy} data-testid="conflict-copy">
          Save mine as a copy
        </button>
      </div>
      <p className="mt-3 text-xs text-white/40">Keep mine replaces the other version. Open the other version keeps yours in this browser first, as &quot;My version of {name}&quot;.</p>
    </Dialog>
  );
}
