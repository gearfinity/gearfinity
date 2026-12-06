"use client";
// First sign-in: accept the terms (stored with their version) and, if wanted, a display name.
// No cloud write works before this. Design 11.1 point 4.
import { useEffect, useState } from "react";
import Link from "next/link";
import { cloud, CloudError, TERMS_VERSION, type Me } from "@/lib/cloud";

const field = "w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-white placeholder:text-white/35 focus:border-white/50 focus:outline-none";

export function WelcomeForm({ next }: { next: string }) {
  const [me, setMe] = useState<Me | null>(null);
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    cloud.me().then(
      (m) => {
        // terms already accepted: nothing to ask
        if (m.termsAccepted) window.location.replace(next);
        else setMe(m);
      },
      (e) => {
        if (e instanceof CloudError && e.status === 401) window.location.replace(`/sign-in?next=${encodeURIComponent(next)}`);
        else setMsg(e instanceof CloudError && e.code === "suspended" ? e.message : "Your account could not be reached. Reload the page to try again.");
      },
    );
  }, [next]);

  if (!me)
    return msg ? (
      <p className="text-amber-100" data-testid="welcome-error">
        {msg}
      </p>
    ) : (
      <div className="h-40" aria-busy="true" />
    );

  return (
    <form
      className="space-y-5"
      data-testid="welcome-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!agree) return;
        setBusy(true);
        setMsg(null);
        try {
          await cloud.updateMe({ acceptTerms: TERMS_VERSION, ...(name.trim() ? { displayName: name.trim() } : {}) });
          window.location.replace(next);
        } catch (err) {
          setBusy(false);
          setMsg(err instanceof CloudError ? err.message : "That did not save. Try again.");
        }
      }}
    >
      <p className="text-white/70">
        Signed in as <b className="text-white">{me.email}</b>.
      </p>
      <div>
        <label className="block text-sm text-white/70" htmlFor="display-name">
          Display name (optional)
        </label>
        <input id="display-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Shown on builds you share" className={`mt-1 ${field}`} data-testid="welcome-name" />
        <p className="mt-1 text-xs text-white/45">Leave it empty to share builds without a name. Do not use your full name or contact details.</p>
      </div>
      <label className="flex items-start gap-3 text-white/80">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 h-4 w-4 shrink-0" data-testid="welcome-agree" />
        <span>
          I am old enough to have an account under the{" "}
          <Link href="/terms" target="_blank" className="text-[#9aa8ff] hover:underline" data-testid="welcome-terms">
            terms
          </Link>
          , and I accept the terms and{" "}
          <Link href="/privacy" target="_blank" className="text-[#9aa8ff] hover:underline" data-testid="welcome-privacy">
            privacy policy
          </Link>
          .
        </span>
      </label>
      {msg && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-100" data-testid="welcome-error">
          {msg}
        </p>
      )}
      <button className="w-full rounded-lg bg-[#4659BD] px-4 py-2.5 font-medium text-white hover:bg-[#5568cf] disabled:opacity-50" disabled={!agree || busy} data-testid="welcome-continue">
        Continue
      </button>
    </form>
  );
}
