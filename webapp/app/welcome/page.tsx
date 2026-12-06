import type { Metadata } from "next";
import { WelcomeForm } from "@/components/account/WelcomeForm";
import { safeNext } from "@/lib/origins";

export const metadata: Metadata = { title: "Welcome", robots: { index: false, follow: false } };

export default async function WelcomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const n = (await searchParams).next;
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
      <h1 className="text-2xl font-medium text-white">Welcome to Gearfinity</h1>
      <p className="mt-2 text-white/55">One step before your builds can be kept in your account.</p>
      <div className="mt-6">
        <WelcomeForm next={safeNext(Array.isArray(n) ? n[0] : n)} />
      </div>
    </main>
  );
}
