import { handle, json } from "@/lib/api";
import { feed, requireAdmin } from "@/lib/moderation/admin";

export async function GET(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const url = new URL(req.url);
    return json(await feed(url.searchParams, url.origin));
  });
}
