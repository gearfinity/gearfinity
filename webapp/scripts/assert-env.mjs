// Fails the build when the environment is unsafe or incomplete. The unit test runs this file as a
// child process with a crafted environment.
const env = process.env;
const set = (k) => env[k] !== undefined && env[k] !== "";
const problems = [];
if (env.VERCEL_ENV === "production") {
  for (const k of ["GF_TEST_MAIL", "GF_TEST_TOKEN"]) if (set(k)) problems.push(`${k} must not be set in production`);
}
if (env.VERCEL === "1" || set("VERCEL_ENV")) {
  for (const k of ["BETTER_AUTH_SECRET", "DATABASE_URL", "DATABASE_URL_UNPOOLED"]) if (!set(k)) problems.push(`${k} is missing`);
}
if (set("MODERATION_ADMIN_TOKEN") && env.MODERATION_ADMIN_TOKEN.length < 32) problems.push("MODERATION_ADMIN_TOKEN is shorter than 32 characters");
if (problems.length) {
  for (const p of problems) console.error(`assert-env: ${p}`);
  process.exit(1);
}
console.log("assert-env: ok");
