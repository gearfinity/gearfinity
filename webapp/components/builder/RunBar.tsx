// The run bar: a pill at the bottom of the view that turns the build (lib/kin). Play, reset,
// reverse, speed, which part drives, the ratio, and what does not move or cannot turn.
import type { RunNote, RunPlan } from "@/lib/kin";

export interface RunChoice {
  /** "uid" or "uid:body" */
  value: string;
  label: string;
}

interface RunBarProps {
  plan: RunPlan;
  playing: boolean;
  rpm: number;
  inputs: RunChoice[];
  inputValue: string;
  /** narrow screen: icons instead of words */
  compact: boolean;
  onPlay: () => void;
  onReset: () => void;
  onReverse: () => void;
  onSpeed: (rpm: number) => void;
  onInput: (value: string) => void;
  onSelect: (uids: number[]) => void;
}

export const SPEEDS = [2, 6, 12, 30, 60];

const icon = (d: string) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PLAY = "M7 5l12 7-12 7z";
const PAUSE = "M8 5v14M16 5v14";
const RESET = "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4";
const REVERSE = "M7 7h12l-3-3M17 17H5l3 3";

/** "26.45 : 1 (1296/49)", or "1 : 5.14 (7/36)" when the far end turns slower than the input */
export function ratioText(r: NonNullable<RunPlan["ratio"]>): string {
  const exact = r.d === "1" ? "" : ` (${r.n}/${r.d})`;
  const v = r.value;
  if (v >= 1) return `${+v.toFixed(2)} : 1${exact}`;
  return `1 : ${+(1 / v).toFixed(2)}${exact}`;
}

function noteText(notes: RunNote[]): { text: string; uids: number[] } | null {
  if (!notes.length) return null;
  const und = notes.filter((n) => n.kind === "undriven");
  const uids = [...new Set(notes.flatMap((n) => n.uids))];
  if (und.length && und.length === notes.length) {
    const n = new Set(und.flatMap((x) => x.uids)).size;
    return { text: `${n} ${n === 1 ? "part is" : "parts are"} not driven`, uids };
  }
  if (notes.length === 1) return { text: notes[0].message, uids };
  return { text: `${notes.length} things to check`, uids };
}

const pill = "flex items-center gap-1 rounded-md border border-white/20 px-2 py-1 text-xs text-white/85 hover:border-white/50 hover:text-white disabled:opacity-40 disabled:hover:border-white/20";

export function RunBar(p: RunBarProps) {
  const { plan, playing, rpm, inputs, inputValue, compact } = p;
  const can = plan.ok;
  const note = noteText(plan.notes);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div
      className="flex w-fit max-w-full flex-wrap items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#15171c]/90 px-2 py-1.5 text-sm text-white/80"
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      data-testid="run-bar"
    >
      <button
        className={`${pill} ${playing ? "" : "border-[#4659BD] bg-[#4659BD] text-white hover:bg-[#5568cf]"}`}
        disabled={!can}
        title={!can ? (plan.reason === "nothing" ? "Nothing in this build turns" : plan.message) : playing ? "Pause" : "Run the build"}
        aria-label={playing ? "Pause" : "Run"}
        onClick={p.onPlay}
        data-testid="run-play"
      >
        {icon(playing ? PAUSE : PLAY)}
        {!compact && (playing ? "Pause" : "Run")}
      </button>
      {can && (
        <>
          <button className={pill} title="Back to the start" aria-label="Reset" onClick={p.onReset} data-testid="run-reset">
            {icon(RESET)}
            {!compact && "Reset"}
          </button>
          <button className={pill} title="Turn the other way" aria-label="Reverse" onClick={p.onReverse} data-testid="run-reverse">
            {icon(REVERSE)}
            {!compact && "Reverse"}
          </button>
          <select
            className="rounded-md border border-white/20 bg-[#1d2030] px-1 py-1 text-xs text-white"
            value={rpm}
            onChange={(e) => p.onSpeed(Number(e.target.value))}
            aria-label="Speed of the input, turns a minute"
            data-testid="run-speed"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s} rpm
              </option>
            ))}
          </select>
          {inputs.length > 1 && (
            <select
              className="max-w-[11rem] rounded-md border border-white/20 bg-[#1d2030] px-1 py-1 text-xs text-white"
              value={inputValue}
              onChange={(e) => p.onInput(e.target.value)}
              aria-label="Drive from"
              data-testid="run-input"
            >
              {inputs.map((c) => (
                <option key={c.value} value={c.value}>
                  {compact ? c.label : `Drive: ${c.label}`}
                </option>
              ))}
            </select>
          )}
          {plan.ratio && (
            <span className="whitespace-nowrap text-xs text-white/70" title="How fast the far end turns for one turn of the input" data-testid="run-ratio">
              {ratioText(plan.ratio)}
            </span>
          )}
        </>
      )}
      {note && (
        <button className="rounded-md px-1.5 py-1 text-xs text-amber-200 underline decoration-dotted hover:text-amber-100" onClick={() => p.onSelect(note.uids)} title="Select them" data-testid="run-note">
          {note.text}
        </button>
      )}
      {plan.reason === "locked" && (
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-red-200" data-testid="run-error">
          <span data-testid="run-error-text">{plan.message?.startsWith("This build cannot turn") ? plan.message : `This build cannot turn: ${plan.message}`}</span>
          {plan.conflict && plan.conflict.length > 0 && (
            <button className="rounded-md border border-red-300/50 px-1.5 py-0.5 text-red-100 hover:border-red-200" onClick={() => p.onSelect(plan.conflict!)} data-testid="run-error-show">
              Show
            </button>
          )}
        </span>
      )}
    </div>
  );
}
