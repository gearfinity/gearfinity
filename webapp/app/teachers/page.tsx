import type { Metadata } from "next";
import { Markdown, loadMarkdown } from "@/lib/simple-md";

export const metadata: Metadata = { title: "Gearfinity for teachers" };

export default function Page() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <Markdown source={loadMarkdown("legal/teachers.md")} />
    </main>
  );
}
