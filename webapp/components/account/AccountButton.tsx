"use client";
// The header's account control: "Sign in", or the display name (or "Account") with a small
// menu. A client component reading the session, so every layout stays static.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { signOut } from "@/lib/sign-out";

export function AccountButton() {
  const { data, isPending } = authClient.useSession();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  if (isPending) return <span className="inline-block w-16 shrink-0" aria-hidden data-testid="account-pending" />;
  const user = data?.user as { displayName?: string | null } | undefined;
  if (!user) {
    const next = path && !path.startsWith("/sign-in") && !path.startsWith("/welcome") ? `?next=${encodeURIComponent(path)}` : "";
    return (
      <Link href={`/sign-in${next}`} className="shrink-0 rounded-lg border border-white/20 px-3 py-1 text-sm text-white/80 hover:border-white/50 hover:text-white" data-testid="account-sign-in">
        Sign in
      </Link>
    );
  }
  const label = user.displayName || "Account";
  return (
    <div ref={box} className="relative shrink-0">
      <button
        className="flex max-w-[9rem] items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1 text-sm text-white/90 hover:border-white/50"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="account-button"
      >
        <span className="truncate">{label}</span>
        <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-44 overflow-hidden rounded-lg border border-white/15 bg-[#1b1d24] py-1 text-sm shadow-xl" data-testid="account-menu">
          <Link role="menuitem" href="/account" className="block px-3 py-2 text-white/80 hover:bg-white/10 hover:text-white" onClick={() => setOpen(false)} data-testid="account-menu-account">
            Account
          </Link>
          <button
            role="menuitem"
            className="block w-full px-3 py-2 text-left text-white/80 hover:bg-white/10 hover:text-white"
            onClick={() => {
              setOpen(false);
              void signOut(path === "/account" ? "/assemble" : undefined);
            }}
            data-testid="account-menu-sign-out"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
