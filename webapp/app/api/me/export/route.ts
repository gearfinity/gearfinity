import { handle } from "@/lib/api";
import { exportMe, requireUser, subjectOf } from "@/lib/dal";
import { limit } from "@/lib/ratelimit";

/** Access and portability: the profile and every build with its document, as a JSON download. */
export async function GET(req: Request) {
  return handle(async () => {
    const user = await requireUser(req);
    await limit("me-export", subjectOf(req, user));
    const data = await exportMe(user);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="gearfinity-account.json"',
        "Cache-Control": "no-store",
      },
    });
  });
}
