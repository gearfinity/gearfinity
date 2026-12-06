// The run bar: a pill at the bottom of the view that turns the build (lib/kin). Play, reset,
// reverse, which part drives, the ratio, the input and output ends of the chain (click to show,
// swap), the input speed on a slider with the output speed beside it, and what does not move or
// cannot turn.
import type { RunNote, RunPlan } from "@/lib/kin";

export interface RunChoice {
  /** "uid" or "uid:body" */
  value: string;
  label: string;
}

/** one end of the turning chain: the drive (input) or the part farthest from it (output) */
export interface RunEnd {
  uid: number;
  /** "uid" or "uid:body", as RunChoice.value */
  value: string;
  label: string;
}

export interface RunEnds {
  input: RunEnd;
  output: RunEnd | null;
  /** output turns per input turn, signed: negative when it turns the other way */
  rate: number | null;
  /** said plainly when there is no single clear output */
  note: string | null;
}

interface RunBarProps {
  plan: RunPlan;
  playing: boolean;
  rpm: number;
  /** the slider's top speed */
  maxRpm: number;
  ends: RunEnds | null;
  onMax: (rpm: number) => void;
  onSwap: () => void;
  onShow: (uid: number) => void;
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

/** slider top speeds offered; any other number can be typed */
export const MAX_PRESETS = [60, 300, 1000, 3000];
/** common speeds marked on the slider where they fall in its range */
export const SPEED_MARKS: { rpm: number; label: string; title: string }[] = [
  { rpm: 10, label: "10", title: "10 rpm" },
  { rpm: 30, label: "30", title: "30 rpm" },
  { rpm: 60, label: "60 hand", title: "60 rpm: about a hand crank" },
  { rpm: 100, label: "100", title: "100 rpm" },
  { rpm: 300, label: "300", title: "300 rpm" },
  { rpm: 1000, label: "1k", title: "1000 rpm" },
];
/** the slider runs from 1 rpm to the top speed on a log scale, 0..SLIDER_STEPS */
export const SLIDER_STEPS = 1000;
export const MIN_RPM = 1;
/** slider position of a speed */
export function rpmToPos(rpm: number, max: number): number {
  if (max <= MIN_RPM) return SLIDER_STEPS;
  const r = Math.min(max, Math.max(MIN_RPM, rpm));
  return Math.round((SLIDER_STEPS * Math.log(r / MIN_RPM)) / Math.log(max / MIN_RPM));
}
/** speed at a slider position: snapped to a marked speed close by, rounded to a readable number */
export function posToRpm(pos: number, max: number): number {
  if (pos >= SLIDER_STEPS) return max;
  const r = MIN_RPM * Math.exp((pos / SLIDER_STEPS) * Math.log(max / MIN_RPM));
  for (const m of SPEED_MARKS) if (m.rpm < max && Math.abs(rpmToPos(m.rpm, max) - pos) <= 12) return m.rpm;
  return r < 10 ? Math.max(MIN_RPM, Math.round(r * 10) / 10) : Math.round(r);
}
/** "61.7", "2,315" */
export function rpmText(r: number): string {
  const a = Math.abs(r);
  return a < 10 ? `${+a.toFixed(2)}` : a < 100 ? `${+a.toFixed(1)}` : Math.round(a).toLocaleString("en-US");
}

const icon = (d: string) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PLAY = "M7 5l12 7-12 7z";
const PAUSE = "M8 5v14M16 5v14";
const RESET = "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4";
const REVERSE = "M7 7h12l-3-3M17 17H5l3 3";
/** two arrows trading places, not the turning-direction arrows of Reverse */
const SWAP = "M8 20V4L5 7M8 4l3 3M16 4v16l-3-3M16 20l3-3";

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
          {plan.ratio && !(compact && p.ends) && <Ratio r={plan.ratio} />}
          {p.ends && <EndsRow ends={p.ends} compact={compact} onShow={p.onShow} onSwap={p.onSwap} ratio={compact && plan.ratio ? <Ratio r={plan.ratio} /> : null} />}
          <SpeedRow rpm={rpm} max={p.maxRpm} rate={p.ends?.rate ?? null} compact={compact} onSpeed={p.onSpeed} onMax={p.onMax} />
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

const endBtn = "max-w-[9.5rem] truncate rounded-md border border-white/20 px-1.5 py-0.5 text-left text-xs text-white hover:border-white/50";

/** Input and output of the chain: each a button that shows the part; Swap drives from the output. */
function Ratio({ r }: { r: NonNullable<RunPlan["ratio"]> }) {
  return (
    <span className="whitespace-nowrap text-xs text-white/70" title="How fast the far end turns for one turn of the input" data-testid="run-ratio">
      {ratioText(r)}
    </span>
  );
}

/** on a phone the ratio rides on this row, so the bar stays a row shorter */
function EndsRow({ ends, compact, onShow, onSwap, ratio }: { ends: RunEnds; compact: boolean; onShow: (uid: number) => void; onSwap: () => void; ratio: React.ReactNode }) {
  return (
    <div className="flex basis-full flex-wrap items-center justify-center gap-1.5 text-xs text-white/60" title={ends.note ?? undefined} data-testid="run-ends" data-note={ends.note ?? ""}>
      <span>{compact ? "In" : "Input"}</span>
      <button className={endBtn} onClick={() => onShow(ends.input.uid)} title="Show this part" data-testid="run-end-input" data-uid={ends.input.uid}>
        {ends.input.label}
      </button>
      {ends.output && (
        <>
          <button className={pill} onClick={onSwap} title="Drive from the output instead" aria-label="Swap input and output" data-testid="run-swap">
            {icon(SWAP)}
            {!compact && "Swap"}
          </button>
          <span>{compact ? "Out" : "Output"}</span>
          <button className={endBtn} onClick={() => onShow(ends.output!.uid)} title="Show this part" data-testid="run-end-output" data-uid={ends.output.uid}>
            {ends.output.label}
          </button>
        </>
      )}
      {ratio}
      {/* a phone keeps the bar short: the note is the row's title there, and "N parts are not driven" still shows */}
      {ends.note && !compact && (
        <span className="text-white/50" data-testid="run-ends-note">
          {ends.note}
        </span>
      )}
    </div>
  );
}

/** The input speed on a log slider from 1 rpm to a top speed the person picks, marked at common
 *  speeds, with the output speed (input x ratio, direction kept) beside it. */
function SpeedRow({ rpm, max, rate, compact, onSpeed, onMax }: { rpm: number; max: number; rate: number | null; compact: boolean; onSpeed: (r: number) => void; onMax: (r: number) => void }) {
  const preset = MAX_PRESETS.includes(max);
  const marks = SPEED_MARKS.filter((m) => m.rpm > MIN_RPM && m.rpm < max);
  const out = rate === null ? null : rpm * rate;
  return (
    <div className="flex basis-full flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-white/70" data-testid="run-speed-row">
      <span className="whitespace-nowrap text-white" data-testid="run-rpm">
        {rpmText(rpm)} rpm
      </span>
      <span className="relative inline-block min-w-[9rem] flex-1 pb-3.5 sm:min-w-[12rem]">
        <input
          type="range"
          min={0}
          max={SLIDER_STEPS}
          step={1}
          value={rpmToPos(rpm, max)}
          onChange={(e) => onSpeed(posToRpm(Number(e.target.value), max))}
          className="w-full accent-[#4659BD]"
          aria-label="Speed of the input, turns a minute"
          aria-valuetext={`${rpmText(rpm)} rpm`}
          data-testid="run-speed"
          data-rpm={rpm}
        />
        {marks.map((m) => (
          <button
            key={m.rpm}
            type="button"
            className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap text-[10px] leading-none text-white/45 hover:text-white"
            style={{ left: `calc(${(rpmToPos(m.rpm, max) / SLIDER_STEPS) * 100}% + ${8 - (rpmToPos(m.rpm, max) / SLIDER_STEPS) * 16}px)` }}
            title={m.title}
            onClick={() => onSpeed(m.rpm)}
            data-testid={`run-mark-${m.rpm}`}
          >
            {compact && m.rpm === 60 ? "60" : m.label}
          </button>
        ))}
      </span>
      <span className="flex items-center gap-1">
        <span className="text-white/50">max</span>
        <select
          className="rounded-md border border-white/20 bg-[#1d2030] px-1 py-0.5 text-xs text-white"
          value={preset ? String(max) : "other"}
          onChange={(e) => {
            if (e.target.value !== "other") onMax(Number(e.target.value));
            else onMax(max === 120 ? 150 : 120);
          }}
          aria-label="Top speed of the slider"
          data-testid="run-max"
        >
          {MAX_PRESETS.map((m) => (
            <option key={m} value={m}>
              {m >= 1000 ? `${m / 1000}k` : m}
            </option>
          ))}
          <option value="other">other</option>
        </select>
        {!preset && (
          <input
            type="number"
            min={2}
            max={100000}
            className="w-16 rounded-md border border-white/20 bg-[#1d2030] px-1 py-0.5 text-xs text-white"
            defaultValue={max}
            key={max}
            onBlur={(e) => onMax(Number(e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && onMax(Number((e.target as HTMLInputElement).value))}
            aria-label="Top speed, rpm"
            data-testid="run-max-number"
          />
        )}
      </span>
      {out !== null && (
        <span className="whitespace-nowrap" title="How fast the output turns at this input speed" data-testid="run-out-rpm" data-rpm={out}>
          {compact ? "Out" : "Output"} {rpmText(out)} rpm{out < 0 ? (compact ? ", other way" : ", turning the other way") : ""}
        </span>
      )}
    </div>
  );
}
