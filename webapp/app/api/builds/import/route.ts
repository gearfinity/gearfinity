import { ApiError, assertWrite, handle, isObj, json, readJson } from "@/lib/api";
import { createBuild, LIMITS, parseNewBuild, requireTerms, requireUser, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

/** Uploads builds saved in the browser. Each item is independent; the local id (clientKey) makes a
 *  retry or a second tab return the existing row instead of a duplicate. */
export async function POST(req: Request) {
  return handle(async () => {
    assertWrite(req);
    const user = await requireUser(req);
    requireTerms(user);
    await limit("import", subjectOf(req, user));
    const body = await readJson(req, 2 * 1024 * 1024);
    const items = isObj(body) ? body.items : undefined;
    if (!Array.isArray(items) || items.length === 0) throw new ApiError(422, "bad_request", "Send a list of builds to add.");
    if (items.length > LIMITS.importItems) throw new ApiError(422, "too_many", `Send at most ${LIMITS.importItems} builds at a time.`);
    const results: { clientKey: unknown; id?: string; error?: { code: string; message: string } }[] = [];
    for (const item of items) {
      const clientKey = isObj(item) ? item.clientKey : undefined;
      try {
        if (!isObj(item) || typeof item.clientKey !== "string") throw new ApiError(422, "bad_client_key", "Each build needs its local id.");
        const [b] = await createBuild(user, parseNewBuild({ ...item, description: undefined }));
        results.push({ clientKey, id: b.id });
      } catch (e) {
        if (e instanceof ApiError) results.push({ clientKey, error: { code: e.code, message: e.message } });
        else {
          console.error("import: item failed", e);
          results.push({ clientKey, error: { code: "internal", message: "This build could not be added. Try again." } });
        }
      }
    }
    return json({ results });
  });
}
