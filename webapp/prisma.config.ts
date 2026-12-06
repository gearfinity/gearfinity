// Prisma CLI config (migrate, generate). The CLI connects over the UNPOOLED url: migrations need a
// direct session (advisory locks, DDL). The runtime client uses the pooled url through the
// driver adapter in lib/prisma.ts. Locally the CLI does not read .env.local, so load it here
// (Node's own loader; no dotenv, no .env file with secrets).
import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (!process.env.DATABASE_URL_UNPOOLED && existsSync(".env.local")) process.loadEnvFile(".env.local");

/** The schema engine's default 5 s connect timeout is too short for a Neon compute waking from
 *  idle (it fails with P1001), so give it 30 s unless the url already says otherwise. */
function cliUrl(raw: string | undefined): string {
  if (!raw) return ""; // `prisma generate` (postinstall, prebuild) needs no database; only migrate does
  const u = new URL(raw);
  if (!u.searchParams.has("connect_timeout")) u.searchParams.set("connect_timeout", "30");
  return u.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: cliUrl(process.env.DATABASE_URL_UNPOOLED) },
});
