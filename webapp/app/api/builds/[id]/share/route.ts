import { assertWrite, handle, json, noContent, readJson } from "@/lib/api";
import { requireTerms, requireUser, shareBuild, subjectOf, unshareBuild } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

export async function POST(req: Request, ctx: RouteContext<"/api/builds/[id]/share">) {
  return handle(async () => {
    const { id } = await ctx.params;
    assertWrite(req);
    const user = await requireUser(req);
    requireTerms(user);
    await limit("share", subjectOf(req, user));
    await readJson(req, 1024);
    return json(await shareBuild(user, id, new URL(req.url).origin));
  });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/builds/[id]/share">) {
  return handle(async () => {
    const { id } = await ctx.params;
    assertWrite(req);
    const user = await requireUser(req);
    await limit("share", subjectOf(req, user));
    await unshareBuild(user, id);
    return noContent();
  });
}
