import type { Metadata } from "next";
import { headers } from "next/headers";
import { SignInForm } from "@/components/account/SignInForm";
import { STRICT_COUNTRIES } from "@/lib/age";
import { safeNext } from "@/lib/origins";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: true } };

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  // only a yes/no reaches the page: the country itself is not used or kept
  const strict = STRICT_COUNTRIES.has((await headers()).get("x-vercel-ip-country")?.toUpperCase() ?? "");
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
      <h1 className="text-2xl font-medium text-white">Sign in to Gearfinity</h1>
      <div className="mt-6">
        <SignInForm strict={strict} next={safeNext(one(sp.next))} error={one(sp.error)} />
      </div>
    </main>
  );
}
