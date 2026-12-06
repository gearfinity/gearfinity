"use client";
// /sign-in: the age question first (judged here, never sent), then Google (only on hosts
// registered with Google) and the emailed link. Design 4 and 11.1.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { oldEnough, readAge, writeAge, type AgeState } from "@/lib/age";
import { GOOGLE_HOSTS, PREVIEW_ALIAS } from "@/lib/origins";

const field = "w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-white placeholder:text-white/35 focus:border-white/50 focus:outline-none";
const main = "w-full rounded-lg bg-[#4659BD] px-4 py-2.5 font-medium text-white hover:bg-[#5568cf] disabled:opacity-50";

const BLOCKED_TEXT = "Accounts are for people 13 and older (16 in some countries). You can still build, save in this browser, and share with a link, with no account.";

const ERRORS: Record<string, string> = {
  INVALID_TOKEN: "That sign-in link has expired or was already used. Ask for a new one below.",
  EXPIRED_TOKEN: "That sign-in link has expired. Ask for a new one below.",
  google: "Google sign-in did not finish. Try again, or use the email link.",
  suspended: "This account is suspended. Write to privacy@gearfinity.xyz if you think that is a mistake.",
};

export function SignInForm({ strict, next, error }: { strict: boolean; next: string; error: string | null }) {
  const router = useRouter();
  const session = authClient.useSession();
  const [age, setAge] = useState<AgeState | null>(null);
  const [year, setYear] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(error ? (ERRORS[error] ?? ERRORS.INVALID_TOKEN) : null);
  const [google, setGoogle] = useState<boolean | null>(null);

  useEffect(() => {
    // browser-only facts, read once after the first paint
    /* eslint-disable react-hooks/set-state-in-effect */
    setAge(readAge());
    setGoogle(GOOGLE_HOSTS.includes(window.location.host));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  // already signed in: straight on
  useEffect(() => {
    if (session.data?.user) router.replace(`/welcome?next=${encodeURIComponent(next)}`);
  }, [session.data, next, router]);

  const after = `/welcome?next=${encodeURIComponent(next)}`;
  const back = `/sign-in?next=${encodeURIComponent(next)}`;
  const years = Array.from({ length: 100 }, (_, i) => new Date().getFullYear() - i);

  if (age === null) return <div className="h-40" aria-busy="true" />;

  if (age === "ask")
    return (
      <form
        className="space-y-4"
        data-testid="age-form"
        onSubmit={(e) => {
          e.preventDefault();
          const ok = oldEnough(Number(year), strict);
          writeAge(ok);
          setAge(ok ? "ok" : "blocked");
        }}
      >
        <label className="block text-white/80" htmlFor="birth-year">
          What year were you born?
        </label>
        <select id="birth-year" value={year} onChange={(e) => setYear(e.target.value)} className={field} data-testid="age-year" required>
          <option value="">Choose a year</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <p className="text-xs text-white/45">Your answer stays in this browser. It is not sent to us or stored with an account.</p>
        <button className={main} disabled={!year} data-testid="age-continue">
          Continue
        </button>
      </form>
    );

  if (age === "blocked")
    return (
      <div className="space-y-4" data-testid="age-blocked">
        <p className="text-white/80">{BLOCKED_TEXT}</p>
        <Link href="/assemble" className="inline-block rounded-lg bg-[#4659BD] px-4 py-2.5 font-medium text-white hover:bg-[#5568cf]">
          Go to the build tool
        </Link>
      </div>
    );

  if (sent)
    return (
      <div className="space-y-3" data-testid="sign-in-sent">
        <p className="text-white">Check your email.</p>
        <p className="text-white/70">
          We sent a sign-in link to <b className="text-white">{sent}</b>. It works once, for 10 minutes. You can close this tab and open the link from the email.
        </p>
        <button className="text-sm text-[#9aa8ff] hover:underline" onClick={() => setSent(null)}>
          Use a different address
        </button>
      </div>
    );

  return (
    <div className="space-y-6" data-testid="sign-in-options">
      {msg && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-100" data-testid="sign-in-error">
          {msg}
        </p>
      )}
      {google ? (
        <button
          className="flex w-full items-center justify-center gap-3 rounded-lg border border-white/20 bg-white px-4 py-2.5 font-medium text-[#1f1f1f] hover:bg-white/90 disabled:opacity-50"
          disabled={busy}
          data-testid="google"
          onClick={async () => {
            setBusy(true);
            const r = await authClient.signIn.social({ provider: "google", callbackURL: after, newUserCallbackURL: after, errorCallbackURL: `${back}&error=google` });
            if (r.error) {
              setBusy(false);
              setMsg(r.error.status === 429 ? "Too many tries from this network. Wait a minute and try again." : ERRORS.google);
            }
          }}
        >
          <svg aria-hidden viewBox="0 0 48 48" className="h-5 w-5">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
          </svg>
          Continue with Google
        </button>
      ) : (
        google === false && (
          <p className="text-sm text-white/55" data-testid="google-elsewhere">
            Google sign-in works on{" "}
            <a className="text-[#9aa8ff] hover:underline" href={`https://${PREVIEW_ALIAS}/sign-in`} data-testid="alias-link">
              {PREVIEW_ALIAS}
            </a>
            . Here, use the email link.
          </p>
        )
      )}
      <form
        className="space-y-3"
        data-testid="email-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const to = email.trim();
          if (!to) return;
          setBusy(true);
          setMsg(null);
          const r = await authClient.signIn.magicLink({ email: to, callbackURL: after, newUserCallbackURL: after, errorCallbackURL: back });
          setBusy(false);
          if (r.error) setMsg(r.error.status === 429 ? "Too many sign-in links were asked for. Wait a minute and try again." : "That did not work. Check the address and try again.");
          else setSent(to);
        }}
      >
        <label className="block text-sm text-white/70" htmlFor="email">
          {google ? "Or get a sign-in link by email" : "Get a sign-in link by email"}
        </label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={field} data-testid="email" />
        <button className={main} disabled={busy} data-testid="email-send">
          Email me a link
        </button>
      </form>
      <p className="text-xs text-white/45">
        No account is needed to build, save in this browser, or share a link. An account keeps your builds online so they follow you to other devices. See the{" "}
        <Link className="text-[#9aa8ff] hover:underline" href="/privacy">
          privacy policy
        </Link>
        .
      </p>
    </div>
  );
}
