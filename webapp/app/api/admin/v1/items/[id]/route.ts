import { fail, handle, json } from "@/lib/api";
import { getItem, requireAdmin } from "@/lib/moderation/admin";

export async function GET(req: Request, ctx: RouteContext<"/api/admin/v1/items/[id]">) {
  return handle(async () => {
    await requireAdmin(req);
    const { id } = await ctx.params;
    const r = await getItem(id, new URL(req.url).origin);
    if (!r) return fail(404, "not_found", "No such item.");
    return json(r);
  });
}
