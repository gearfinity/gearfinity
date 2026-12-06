import { fail, handle, json } from "@/lib/api";
import { getSharedBuild, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

/** A shared build for anyone with the link. Unknown, stopped, hidden and suspended all answer
 *  the same 404. */
export async function GET(req: Request, ctx: RouteContext<"/api/shared/[shareId]">) {
  return handle(async () => {
    const { shareId } = await ctx.params;
    await limit("shared-read", subjectOf(req, null));
    const b = await getSharedBuild(shareId);
    if (!b) return fail(404, "not_found", "This build is not shared any more.");
    return json(b);
  });
}
