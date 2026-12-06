import "server-only";
// The sign-in email. One fetch to Resend (no SDK). Test addresses are captured outside production
// (lib/test-guard.ts) and never reach Resend.
import { sha256 } from "@/lib/api";
import { newId } from "@/lib/ids";
import { prisma } from "@/lib/prisma";
import { hit } from "@/lib/ratelimit";
import { captureAllowed, isTestAddress } from "@/lib/test-guard";

const SUBJECT = "Your Gearfinity sign-in link";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function sendSignInEmail(to: string, url: string): Promise<void> {
  const addr = to.trim().toLowerCase();
  // Per-address limit. Over it: return silently, so the caller's answer says nothing about the address.
  const subject = sha256("mail:" + addr).slice(0, 32);
  const hour = await hit("mail-hour", subject);
  const day = await hit("mail-day", subject);
  if (!hour.ok || !day.ok) return;

  if (captureAllowed(addr)) {
    await prisma.testMail.create({ data: { id: newId(16), to: addr, subject: SUBJECT, url } });
    return;
  }
  if (isTestAddress(addr)) return; // could not be delivered anyway

  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw new Error("mail: RESEND_API_KEY or EMAIL_FROM is not set");
  const text = `Sign in to Gearfinity:\n\n${url}\n\nThis link works once and expires in 10 minutes. If you did not ask for it, ignore this email.\n`;
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#111;max-width:520px;margin:0 auto;padding:24px">
<p style="font-size:16px">Sign in to Gearfinity:</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#4f5bd5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Sign in</a></p>
<p style="font-size:13px;color:#555;word-break:break-all">${esc(url)}</p>
<p style="font-size:13px;color:#555">This link works once and expires in 10 minutes. If you did not ask for it, ignore this email.</p>
</body></html>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [addr], subject: SUBJECT, text, html }),
  });
  if (!res.ok) throw new Error(`mail: Resend answered ${res.status}`);
}
