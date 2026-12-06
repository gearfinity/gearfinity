import type { Metadata } from "next";
import { ModerationPanel } from "@/components/admin/ModerationPanel";

export const metadata: Metadata = { title: "Moderation", robots: { index: false, follow: false } };

export default function ModerationPage() {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
      <h1 className="text-2xl font-medium text-white">Moderation</h1>
      <div className="mt-6">
        <ModerationPanel />
      </div>
    </main>
  );
}
