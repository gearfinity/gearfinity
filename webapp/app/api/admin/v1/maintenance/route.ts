import { handle, json } from "@/lib/api";
import { maintenance, requireAdmin } from "@/lib/moderation/admin";

export async function POST(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    return json(await maintenance());
  });
}
