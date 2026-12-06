// Random ids: base62 from crypto random bytes with rejection sampling (no modulo bias).
import { randomBytes } from "node:crypto";

export const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function newId(n: number): string {
  let out = "";
  while (out.length < n) {
    const buf = randomBytes(Math.max(16, (n - out.length) * 2));
    for (const b of buf) {
      if (b >= 248) continue; // 248 = 62 * 4: accept 0..247 only
      out += BASE62[b % 62];
      if (out.length === n) break;
    }
  }
  return out;
}

export const isBase62 = (s: unknown, n: number): s is string => typeof s === "string" && s.length === n && /^[0-9A-Za-z]+$/.test(s);
