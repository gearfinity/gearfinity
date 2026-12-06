// Test capture reader (design 12.3). 404 unless the test guard passes; then a constant-time bearer
// check. `?to=` returns the newest captured sign-in link; `?inspect=` returns the stored session
// and account fields the privacy checks need (never tokens' values, only whether they are null).
import { timingSafeEqual, createHash } from "node:crypto";
import { fail, handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isTestAddress, testRoutesAllowed } from "@/lib/test-guard";

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function GET(req: Request) {
  return handle(async () => {
    if (!testRoutesAllowed()) return fail(404, "not_found", "Not found.");
    const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!timingSafeEqual(digest(given), digest(process.env.GF_TEST_TOKEN!))) return fail(401, "unauthorized", "Missing or wrong token.");
    const url = new URL(req.url);
    const inspect = url.searchParams.get("inspect");
    if (inspect) {
      const email = inspect.toLowerCase();
      if (!isTestAddress(email)) return fail(404, "not_found", "Not found.");
      const user = await prisma.user.findUnique({ where: { email }, include: { sessions: true, accounts: true } });
      if (!user) return fail(404, "not_found", "No such user.");
      return json({
        user: { id: user.id, name: user.name, image: user.image, displayName: user.displayName, termsAcceptedAt: user.termsAcceptedAt, suspendedAt: user.suspendedAt },
        sessions: user.sessions.map((s) => ({ id: s.id, ipAddress: s.ipAddress, userAgent: s.userAgent, expiresAt: s.expiresAt })),
        accounts: user.accounts.map((a) => ({
          providerId: a.providerId,
          accessTokenNull: a.accessToken === null,
          refreshTokenNull: a.refreshToken === null,
          idTokenNull: a.idToken === null,
        })),
      });
    }
    const to = (url.searchParams.get("to") ?? "").toLowerCase();
    if (!isTestAddress(to)) return fail(404, "not_found", "Not found.");
    const m = await prisma.testMail.findFirst({ where: { to }, orderBy: { createdAt: "desc" } });
    if (!m) return fail(404, "not_found", "No mail for that address.");
    return json({ url: m.url, subject: m.subject, createdAt: m.createdAt.toISOString() });
  });
}
