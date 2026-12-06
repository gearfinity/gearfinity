import { assertWrite, handle, isObj, json, readJson, ApiError } from "@/lib/api";
import { createBuild, listBuilds, parseKind, parseNewBuild, requireTerms, requireUser, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

const BUILD_BODY_MAX = 300 * 1024;

export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    await limit("read", subjectOf(req, user));
    const k = new URL(req.url).searchParams.get("kind");
    return json({ builds: await listBuilds(user, k ? parseKind(k) : null) });
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    assertWrite(req);
    const user = await requireUser(req);
    requireTerms(user);
    await limit(["write-min", "write-day"], subjectOf(req, user));
    const body = await readJson(req, BUILD_BODY_MAX);
    if (!isObj(body)) throw new ApiError(422, "bad_request", "The request body must be an object.");
    const [build, created] = await createBuild(user, parseNewBuild(body));
    return json({ build }, created ? 201 : 200);
  });
}
