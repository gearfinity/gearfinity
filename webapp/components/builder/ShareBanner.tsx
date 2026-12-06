// Above the canvas on a /b/ share page: what the build is and who shared it, and what the
// visitor can do with it (design 10.1). All text is rendered as plain text.
import { btn, btnMain, type SharedInfo } from "./types";

interface Props {
  info: SharedInfo;
  onEditCopy: () => void;
  onSaveCopy: () => void;
  onReport: () => void;
  saving: boolean;
}

export function ShareBanner({ info, onEditCopy, onSaveCopy, onReport, saving }: Props) {
  return (
    <div className="mb-2 rounded-xl border border-white/10 bg-white/5 p-3" data-testid="share-banner">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="min-w-0 break-words text-base font-medium text-white" data-testid="share-banner-name">
          {info.name}
        </h2>
        {info.author && (
          <span className="text-sm text-white/55" data-testid="share-banner-author">
            by {info.author}
          </span>
        )}
        <span className="text-xs text-white/40">{info.partCount} parts</span>
      </div>
      {info.description && (
        <p className="mt-1 whitespace-pre-line break-words text-sm text-white/65" data-testid="share-banner-description">
          {info.description}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnMain} onClick={onEditCopy} data-testid="share-edit-copy">
          Edit a copy
        </button>
        <button className={btn} onClick={onSaveCopy} disabled={saving} data-testid="share-save-copy">
          Save to my builds
        </button>
        <button className={`${btn} ml-auto`} onClick={onReport} data-testid="share-report">
          Report
        </button>
      </div>
    </div>
  );
}
