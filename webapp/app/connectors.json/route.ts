import { readFileSync } from "node:fs";
import { join } from "node:path";

export const dynamic = "force-static";

export function GET() {
  const body = readFileSync(join(process.cwd(), "data", "connectors.json"), "utf-8");
  return new Response(body, { headers: { "content-type": "application/json" } });
}
