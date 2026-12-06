// Host lists. No secrets: importable by client and server code.
export const PROD_HOSTS = ["gearfinity.xyz", "app.gearfinity.xyz"];
export const PREVIEW_ALIAS = "gf-app-preview.vercel.app";
/** The staging site: its own Vercel project (gearfinity-stage), own database, hidden from search. */
export const STAGE_HOST = "stage.gearfinity.xyz";
/** Origins registered as Google redirect origins. The Google button shows only on these. */
export const GOOGLE_HOSTS = [...PROD_HOSTS, STAGE_HOST, PREVIEW_ALIAS];

/** The `next` parameter of /sign-in, used only when it is a same-site path: starts with exactly
 *  one "/", has no "//" and no backslash. Anything else falls back to `fallback`. */
export function safeNext(next: string | null | undefined, fallback = "/assemble"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith("/") || next.includes("//") || next.includes("\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
