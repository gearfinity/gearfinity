import { handle, json } from "@/lib/api";
import { health, requireAdmin } from "@/lib/moderation/admin";

export async function GET(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    return json(await health());
  });
}
