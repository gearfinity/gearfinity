// Applies committed migrations only on Vercel preview and production builds. Locally
// (VERCEL_ENV unset) it does nothing: local schema changes go through `npm run db:migrate`.
import { execFileSync } from "node:child_process";

const env = process.env.VERCEL_ENV;
if (env === "preview" || env === "production") {
  console.log(`db-deploy: VERCEL_ENV=${env}, applying migrations`);
  execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
} else {
  console.log("db-deploy: not a Vercel preview or production build, skipping");
}
