// Text normalisation for the word filter (design 8.1). Pure.

const ZERO_WIDTH = /[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁯︀-️﻿]/g;
const LOOKALIKE: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/** NFKC, lower case, accents and zero-width characters stripped. Keeps digits and symbols. */
export function basic(text: string): string {
  return String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(ZERO_WIDTH, "")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC");
}

/** `basic`, then look-alikes mapped, a letter repeated 3+ times collapsed to one, and every
 *  run of non-letters turned into one space. Words are separated by single spaces. */
export function spaced(text: string): string {
  return basic(text)
    .replace(/[013457@$!]/g, (c) => LOOKALIKE[c])
    .replace(/([a-z])\1{2,}/g, "$1")
    .replace(/[^a-zà-ɏͰ-ϿЀ-ӿ]+/g, " ")
    .trim();
}

/** `spaced` with separators removed between single letters: "f u c k" (from "f.u.c.k") -> "fuck". */
export function joined(sp: string): string {
  const out: string[] = [];
  let run = "";
  for (const w of sp.split(" ")) {
    if (w.length === 1) run += w;
    else {
      if (run) out.push(run);
      run = "";
      if (w) out.push(w);
    }
  }
  if (run) out.push(run);
  return out.join(" ");
}

/** Everything that is not a letter removed. */
export const compact = (sp: string) => sp.replace(/ /g, "");
