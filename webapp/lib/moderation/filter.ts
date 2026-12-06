// The text filter (design 8.1). Pure, so Node can unit test it. checkText never returns or
// logs the matched word; user-facing messages say only which field must change.
import { basic, compact, joined, spaced } from "./normalize.ts";
import { ALLOW, BLOCK, CONTACT, FLAG, RESERVED, TLDS } from "./words.ts";

export type Field = "BUILD_NAME" | "BUILD_DESCRIPTION" | "BUILD_TREE_NAMES" | "DISPLAY_NAME" | "COMMENT";
export type Verdict = "OK" | "FLAG" | "BLOCK";
export interface FilterResult {
  verdict: Verdict;
  rules: string[];
}

interface Entry {
  /** normalised, words separated by single spaces ("" for symbol-only entries such as an emoji) */
  norm: string;
  /** whole-word match (4 letters or fewer) or substring */
  whole: boolean;
  raw: string;
}
// An entry that normalises to a single letter (e.g. "xxx", since repeated letters collapse) would
// match any lone letter, so it is dropped; symbol-only entries (norm "") match the raw text.
const prep = (list: string[]): Entry[] =>
  list
    .map((raw) => {
      const norm = spaced(raw);
      return { raw: basic(raw), norm, whole: compact(norm).length <= 4 };
    })
    .filter((e) => e.norm === "" || compact(e.norm).length >= 2);

const BLOCK_E = prep(BLOCK);
const FLAG_E = prep(FLAG);
const CONTACT_E = prep(CONTACT).map((e) => ({ ...e, whole: true }));
const ALLOW_N = ALLOW.map((w) => spaced(w)).sort((a, b) => b.length - a.length);
const RESERVED_C = RESERVED.map((w) => compact(spaced(w)));

const LINK_RES = [
  /https?/,
  /www\./,
  new RegExp(`[a-z0-9-]\\.(?:${TLDS.join("|")})(?![a-z0-9])`),
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/,
  /[([]\s*dot\s*[)\]]/,
];
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/;
const HANDLE_RE = /(?:^|[^a-z0-9])@[a-z0-9_.]{2,}/;

function hits(e: Entry, forms: string[], raw: string): boolean {
  if (!e.norm) return raw.includes(e.raw);
  for (const f of forms) {
    if (e.whole ? ` ${f} `.includes(` ${e.norm} `) : f.includes(e.norm)) return true;
  }
  return false;
}

/** Removes ALLOW matches (as substrings of the spaced form), leaving word gaps. */
function stripAllowed(sp: string): string {
  let out = sp;
  for (const a of ALLOW_N) if (a && out.includes(a)) out = out.split(a).join(" ");
  return out.replace(/ +/g, " ").trim();
}

export function checkText(text: string, field: Field): FilterResult {
  const rules = new Set<string>();
  let verdict: Verdict = "OK";
  const block = (r: string) => {
    rules.add(r);
    verdict = "BLOCK";
  };
  const raw = basic(text);

  if (LINK_RES.some((re) => re.test(raw))) block("link");

  const digits = raw.replace(/[\s-]+/g, "");
  const sp = spaced(text);
  const sp2 = stripAllowed(sp);
  const forms = [sp2, joined(sp2)];
  if (EMAIL_RE.test(raw) || HANDLE_RE.test(raw) || /\d{7,}/.test(digits) || CONTACT_E.some((e) => hits(e, forms, raw))) block("contact");

  if (BLOCK_E.some((e) => hits(e, forms, raw))) block("block-word");
  if (FLAG_E.some((e) => hits(e, forms, raw))) {
    rules.add("flag-word");
    if (verdict === "OK") verdict = "FLAG";
  }

  if (field === "DISPLAY_NAME") {
    const name = String(text).normalize("NFKC").trim();
    const len = [...name].length;
    if (len < 2 || len > 30 || !/\p{L}/u.test(name) || !/^[\p{L}\p{N} ._'-]+$/u.test(name)) block("shape");
    const c = compact(sp);
    if (c && RESERVED_C.some((r) => c === r || c.includes(r))) block("reserved");
  }
  return { verdict, rules: [...rules].sort() };
}

const FIELD_LABEL: Record<string, string> = { name: "build name", description: "description", tree: "an assembly name" };

/** "This build cannot be shared until these are changed: build name, an assembly name." */
export function blockedMessage(fields: string[]): string {
  return `This build cannot be shared until these are changed: ${fields.map((f) => FIELD_LABEL[f] ?? f).join(", ")}.`;
}

export const NAME_BLOCKED_MESSAGE = "That name cannot be used. Try another.";
