import { handle, json, readJson } from "@/lib/api";
import { parseEnvelope, requireAdmin, runActions } from "@/lib/moderation/admin";

export async function POST(req: Request) {
  return handle(async () => {
    await requireAdmin(req);
    const { actor, actions } = parseEnvelope(await readJson(req, 256 * 1024));
    return json({ results: await runActions(actor, actions, new URL(req.url).origin) });
  });
}
