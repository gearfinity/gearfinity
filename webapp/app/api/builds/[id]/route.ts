import { ApiError, assertWrite, handle, isObj, json, noContent, readJson } from "@/lib/api";
import { deleteBuild, getBuild, requireTerms, requireUser, subjectOf, updateBuild } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

const BUILD_BODY_MAX = 300 * 1024;

export async function GET(req: Request, ctx: RouteContext<"/api/builds/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    const user = await requireUser(req);
    await limit("read", subjectOf(req, user));
    return json({ build: await getBuild(user, id) });
  });
}

export async function PUT(req: Request, ctx: RouteContext<"/api/builds/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    assertWrite(req);
    const user = await requireUser(req);
    requireTerms(user);
    await limit(["write-min", "write-day"], subjectOf(req, user));
    const body = await readJson(req, BUILD_BODY_MAX);
    if (!isObj(body)) throw new ApiError(422, "bad_request", "The request body must be an object.");
    return json({ build: await updateBuild(user, id, body) });
  });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/builds/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    assertWrite(req);
    const user = await requireUser(req);
    await limit(["write-min", "write-day"], subjectOf(req, user));
    await deleteBuild(user, id);
    return noContent();
  });
}
