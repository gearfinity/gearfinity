import { ApiError, assertWrite, clientIp, handle, ipKey, isObj, json, readJson } from "@/lib/api";
import { fileReport, getViewer, REPORT_REASONS } from "@/lib/dal";
import { isBase62 } from "@/lib/ids";
import { limit } from "@/lib/ratelimit";

/** Anyone may report a shared build. A valid request always answers 202, also for unknown ids
 *  and repeats, so the answer says nothing about the build or earlier reports. */
export async function POST(req: Request) {
  return handle(async () => {
    assertWrite(req);
    const ipSubject = `ip:${ipKey(clientIp(req))}`;
    await limit(["report-hour", "report-day"], ipSubject);
    const body = await readJson(req, 4096);
    if (!isObj(body)) throw new ApiError(422, "bad_request", "The request body must be an object.");
    const { shareId, reason, note } = body;
    if (!isBase62(shareId, 10)) throw new ApiError(422, "bad_share_id", "That is not a share link id.");
    if (typeof reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(reason)) throw new ApiError(422, "bad_reason", "Choose one of the reasons.");
    if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 500)) throw new ApiError(422, "bad_note", "The note can be at most 500 characters.");
    const viewer = await getViewer(req);
    const cleanNote = typeof note === "string" ? note.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim() || null : null;
    await fileReport(shareId, reason, cleanNote, viewer ? `u:${viewer.id}` : ipSubject);
    return json({ ok: true }, 202);
  });
}
