import type { Metadata } from "next";
import PartsBrowser from "@/components/PartsBrowser";
import { catalog, GROUP_ORDER } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "Parts catalogue",
  description:
    "Every official Gearfinity part: printing notes, a 3D view and a free download for each one.",
};

export default function PartsPage() {
  const parts = catalog();
  const groups = GROUP_ORDER.filter((g) => parts.some((p) => p.group === g));
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <h1 className="text-3xl font-medium tracking-tight text-white">Parts catalogue</h1>
      <p className="mt-3 max-w-2xl text-white/55">
        Every official Gearfinity part, with its printing notes, a 3D view and a free download.
        Need a set of parts for a whole module? The <a className="text-[#9aa8ff] hover:underline" href="/plates">print plates</a> page has
        them laid out ready to slice.
      </p>
      <div className="mt-8">
        <PartsBrowser
          groups={groups}
          parts={parts.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            group: p.group,
            family: p.family,
            hasFile: !!p.file,
            file: p.file,
            interfaces: p.interfaces.map((i) => i.name),
          }))}
        />
      </div>
    </main>
  );
}
