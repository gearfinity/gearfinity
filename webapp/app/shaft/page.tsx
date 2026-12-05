import type { Metadata } from "next";
import ShaftBuilder from "@/components/ShaftBuilder";
import { SHAFT_TEMPLATES, type ShaftKind } from "@/lib/shaft";

export const metadata: Metadata = {
  title: "Drive shaft builder",
  description: "Make a Gearfinity 5:1 drive shaft at any length: four designs, a 3D preview and a free STL download.",
};

export default async function ShaftPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; length?: string }>;
}) {
  const sp = await searchParams;
  const kind = SHAFT_TEMPLATES.some((t) => t.kind === sp.kind) ? (sp.kind as ShaftKind) : undefined;
  const length = sp.length ? parseFloat(sp.length) : undefined;
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <h1 className="text-3xl font-medium tracking-tight text-white">Drive shaft builder</h1>
      <p className="mt-3 max-w-2xl text-white/55">
        Need a shaft that isn&apos;t in the kit? Pick a design, set the length and download it. Every shaft keeps the official
        5:1 profile, so it fits every stage, bevel gear and crank.
      </p>
      <div className="mt-8">
        <ShaftBuilder initialKind={kind} initialLength={Number.isFinite(length) ? length : undefined} />
      </div>
    </main>
  );
}
