import { ApiError, assertWrite, fail, handle, isObj, json, readJson } from "@/lib/api";
import { deleteMe, getMe, patchMe, requireUser, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    await limit("me-read", subjectOf(req, user));
    return json({ me: await getMe(user) });
  });
}

export async function PATCH(req: Request) {
  return handle(async () => {
    assertWrite(req);
    const user = await requireUser(req);
    await limit("me-patch", subjectOf(req, user));
    const body = await readJson(req, 4096);
    if (!isObj(body)) throw new ApiError(422, "bad_request", "The request body must be an object.");
    return json({ me: await patchMe(user, body) });
  });
}

/** Better Auth's cookies, in both the plain and the __Secure- spelling. */
const AUTH_COOKIES = ["better-auth.session_token", "better-auth.session_data", "better-auth.dont_remember", "better-auth.state"];

export async function DELETE(req: Request) {
  return handle(async () => {
    assertWrite(req);
    const user = await requireUser(req);
    await limit("me-delete", subjectOf(req, user));
    const body = await readJson(req, 1024);
    if (!isObj(body) || body.confirm !== "DELETE") return fail(422, "confirm_required", 'Type DELETE to confirm.');
    await deleteMe(user);
    const h = new Headers({ "Cache-Control": "no-store" });
    for (const name of AUTH_COOKIES) {
      h.append("Set-Cookie", `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
      h.append("Set-Cookie", `__Secure-${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
    }
    return new Response(null, { status: 204, headers: h });
  });
}
