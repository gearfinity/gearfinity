import { fail, handle, json } from "@/lib/api";
import { getUserDetail, requireAdmin } from "@/lib/moderation/admin";

/** The only admin response that carries an email address. */
export async function GET(req: Request, ctx: RouteContext<"/api/admin/v1/users/[id]">) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await ctx.params;
    const user = await getUserDetail(id);
    if (!user) return fail(404, "not_found", "No such user.");
    return json({ user });
  });
}
