"use client";
// /account: display name, export my data, sign out, delete account (design 9).
import { useEffect, useState } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { cloud, CloudError, type Me } from "@/lib/cloud";
import { signOut } from "@/lib/sign-out";
import { clearCloudDraft, forgetLocal, setMigrateChoice, setNextNotice } from "@/lib/store";

const field = "w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2 text-white placeholder:text-white/35 focus:border-white/50 focus:outline-none";
const btn = "rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:border-white/40 hover:text-white disabled:opacity-40";
const card = "rounded-xl border border-white/10 bg-white/5 p-4";

export function AccountPanel() {
  const session = authClient.useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameMsg, setNameMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [alsoLocal, setAlsoLocal] = useState(false);
  const [delMsg, setDelMsg] = useState<string | null>(null);

  useEffect(() => {
    cloud.me().then(
      (m) => {
        if (!m.termsAccepted) return window.location.replace("/welcome?next=/account");
        setMe(m);
        setName(m.displayName ?? "");
      },
      (e) => {
        if (e instanceof CloudError && e.status === 401) window.location.replace("/sign-in?next=/account");
        else setFailed(e instanceof CloudError && e.code === "suspended" ? e.message : "Your account could not be reached. Reload the page to try again.");
      },
    );
  }, []);

  if (!me)
    return failed ? (
      <p className="text-amber-100" data-testid="account-error">
        {failed}
      </p>
    ) : (
      <div className="h-40" aria-busy="true" />
    );

  const saveName = async () => {
    setBusy(true);
    setNameMsg(null);
    try {
      const m = await cloud.updateMe({ displayName: name.trim() || null });
      setMe(m);
      setName(m.displayName ?? "");
      setNameMsg("Saved.");
      session.refetch();
    } catch (e) {
      setNameMsg(e instanceof CloudError ? e.message : "That did not save. Try again.");
    }
    setBusy(false);
  };

  return (
    <div className="space-y-5" data-testid="account-panel">
      <section className={card}>
        <h2 className="text-xs uppercase tracking-wide text-white/40">Signed in as</h2>
        <p className="mt-1 break-all text-white" data-testid="account-email">
          {me.email}
        </p>
      </section>

      <section className={card}>
        <h2 className="text-xs uppercase tracking-wide text-white/40">Display name</h2>
        <p className="mt-1 text-sm text-white/55">Shown on builds you share. Leave it empty to share without a name.</p>
        {me.displayNameHidden && (
          <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-100" data-testid="account-name-hidden">
            Your display name was hidden by a moderator, so it is not shown on shared builds. Choose another one to show a name again.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="No display name" className={`${field} min-w-0 flex-1 basis-48`} aria-label="Display name" data-testid="account-name" />
          <button className={btn} disabled={busy || name.trim() === (me.displayName ?? "")} onClick={saveName} data-testid="account-name-save">
            Save
          </button>
        </div>
        {nameMsg && (
          <p className="mt-2 text-sm text-white/60" data-testid="account-name-msg">
            {nameMsg}
          </p>
        )}
      </section>

      <section className={card}>
        <h2 className="text-xs uppercase tracking-wide text-white/40">Your data</h2>
        <p className="mt-1 text-sm text-white/55">A file with your account details and every build in your account, with its parts.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a className={btn} href={cloud.exportUrl} download data-testid="account-export">
            Export my data
          </a>
          <button className={btn} onClick={() => void signOut("/assemble")} data-testid="account-sign-out">
            Sign out
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-red-400/30 bg-red-500/5 p-4" data-testid="account-delete">
        <h2 className="text-xs uppercase tracking-wide text-red-200/70">Delete account</h2>
        <p className="mt-2 text-sm text-white/70">
          This deletes your account, every build saved in it, and every short link you shared. It cannot be undone.
        </p>
        <p className="mt-2 text-sm text-white/70">Builds saved in this browser stay, unless you tick the box below.</p>
        <label className="mt-3 flex items-start gap-3 text-sm text-white/80">
          <input type="checkbox" checked={alsoLocal} onChange={(e) => setAlsoLocal(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" data-testid="account-delete-local" />
          Also remove builds saved in this browser
        </label>
        <label className="mt-3 block text-sm text-white/70" htmlFor="delete-confirm">
          Type DELETE to confirm
        </label>
        <div className="mt-1 flex flex-wrap gap-2">
          <input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" className={`${field} min-w-0 flex-1 basis-40`} data-testid="account-delete-confirm" />
          <button
            className="rounded-lg border border-red-400 bg-red-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40"
            disabled={confirm !== "DELETE" || busy}
            onClick={async () => {
              setBusy(true);
              setDelMsg(null);
              try {
                await cloud.deleteAccount();
                clearCloudDraft();
                setMigrateChoice(me.id, null);
                if (alsoLocal) forgetLocal();
                setNextNotice("Your account and cloud builds are deleted.");
                window.location.assign("/assemble");
              } catch (e) {
                setBusy(false);
                setDelMsg(e instanceof CloudError ? e.message : "The account could not be deleted. Try again.");
              }
            }}
            data-testid="account-delete-button"
          >
            Delete my account
          </button>
        </div>
        {delMsg && <p className="mt-2 text-sm text-amber-100">{delMsg}</p>}
      </section>

      <p className="text-xs text-white/40">
        <Link href="/privacy" className="hover:text-white">
          Privacy policy
        </Link>{" "}
        ·{" "}
        <Link href="/terms" className="hover:text-white">
          Terms
        </Link>
      </p>
    </div>
  );
}
