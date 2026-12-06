"use client";
// The header's site links. Wide screens show them in a row; narrower ones get a Menu button
// with the same links, so nothing is clipped and the account button always has room.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export const NAV_LINKS: [string, string][] = [
  ["Planetary", "/build/planetary_stage"],
  ["Crank", "/build/crank"],
  ["Fan", "/build/fan"],
  ["Parts", "/parts"],
  ["Plates", "/plates"],
  ["Shafts", "/shaft"],
  ["Build", "/assemble"],
  ["GitHub", "https://github.com/gearfinity/gearfinity"],
];

const item = (label: string, href: string, cls: string, onClick?: () => void) =>
  href.startsWith("http") ? (
    <a key={href} href={href} target="_blank" rel="noreferrer" className={cls} onClick={onClick}>
      {label}
    </a>
  ) : (
    <Link key={href} href={href} className={cls} onClick={onClick}>
      {label}
    </Link>
  );

export function NavMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const path = usePathname();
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
  return (
    <>
      <nav className="ml-auto hidden items-center gap-4 whitespace-nowrap text-sm text-white/60 lg:flex" data-testid="nav-row">
        {NAV_LINKS.map(([l, h]) => item(l, h, `hover:text-white ${path === h ? "text-white" : ""}`))}
      </nav>
      <div ref={box} className="relative ml-auto shrink-0 lg:hidden">
        <button
          className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-white/75 hover:text-white"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          data-testid="nav-menu-button"
        >
          <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          Menu
        </button>
        {open && (
          <nav className="absolute right-0 top-full z-40 mt-1 w-44 overflow-hidden rounded-lg border border-white/15 bg-[#1b1d24] py-1 text-sm shadow-xl" data-testid="nav-menu">
            {NAV_LINKS.map(([l, h]) => item(l, h, `block px-3 py-2 hover:bg-white/10 hover:text-white ${path === h ? "text-white" : "text-white/75"}`, () => setOpen(false)))}
          </nav>
        )}
      </div>
    </>
  );
}
