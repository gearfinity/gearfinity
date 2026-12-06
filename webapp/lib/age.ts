// The age question before sign-in (design 11.1). The answer is judged in the browser and never
// sent or stored; only "ok" or a dated block marker is kept under gf.age.v1. Pure apart from
// the two storage helpers, so the server page can import STRICT_COUNTRIES.

/** EEA (EU 27 plus Iceland, Liechtenstein, Norway), the UK and Switzerland: accounts from 16. */
export const STRICT_COUNTRIES = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "IS", "LI", "NO", "GB", "CH",
]);

export const AGE_KEY = "gf.age.v1";
export const BLOCK_DAYS = 30;

/** Old enough for an account for certain: a birth year that only might qualify does not. */
export function oldEnough(year: number, strict: boolean, now = new Date()): boolean {
  if (!Number.isInteger(year)) return false;
  return now.getFullYear() - year - 1 >= (strict ? 16 : 13);
}

export type AgeState = "ask" | "ok" | "blocked";

export function readAge(now = Date.now()): AgeState {
  try {
    const v = window.localStorage.getItem(AGE_KEY);
    if (v === "ok") return "ok";
    const m = v?.match(/^blocked:(\d+)$/);
    if (m && now - Number(m[1]) < BLOCK_DAYS * 86400_000) return "blocked";
  } catch {
    // storage blocked: ask every time
  }
  return "ask";
}

export function writeAge(ok: boolean, now = Date.now()): void {
  try {
    window.localStorage.setItem(AGE_KEY, ok ? "ok" : `blocked:${now}`);
  } catch {
    // nothing kept; the question comes back next time
  }
}
