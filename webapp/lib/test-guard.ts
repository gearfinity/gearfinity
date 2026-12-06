// The test mail capture can only exist outside production (design section 12.3). Pure; unit tested.
type Env = Record<string, string | undefined>;

export const TEST_DOMAIN = "@test.gearfinity.invalid"; // .invalid can never receive mail (RFC 2606)

export function testRoutesAllowed(env: Env = process.env): boolean {
  return env.VERCEL_ENV !== "production" && env.GF_TEST_MAIL === "1" && (env.GF_TEST_TOKEN?.length ?? 0) >= 32;
}

export function captureAllowed(to: string, env: Env = process.env): boolean {
  return testRoutesAllowed(env) && typeof to === "string" && to.toLowerCase().endsWith(TEST_DOMAIN);
}

export const isTestAddress = (to: string) => typeof to === "string" && to.toLowerCase().endsWith(TEST_DOMAIN);
