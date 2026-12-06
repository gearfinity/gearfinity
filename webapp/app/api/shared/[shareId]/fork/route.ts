import { assertWrite, handle, json, readJson } from "@/lib/api";
import { forkShared, requireTerms, requireUser, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

/** "Save to my builds" on a shared build: a private copy named "Copy of NAME". */
export async function POST(req: Request, ctx: RouteContext<"/api/shared/[shareId]/fork">) {
  return handle(async () => {
    const { shareId } = await ctx.params;
    assertWrite(req);
    const user = await requireUser(req);
    requireTerms(user);
    await limit(["write-min", "write-day"], subjectOf(req, user));
    await readJson(req, 1024);
    return json({ build: await forkShared(user, shareId) }, 201);
  });
}
