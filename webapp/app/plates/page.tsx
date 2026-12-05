import type { Metadata } from "next";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import PlatesPicker, { type PlateInfo, type PlateSet } from "@/components/PlatesPicker";

export const metadata: Metadata = {
  title: "Print plates",
  description:
    "Ready-to-slice print plates for every Gearfinity module: pick a module and download exactly the plates it needs.",
};

export default function PlatesPage() {
  const p = join(process.cwd(), "data", "plates.json");
  const data = existsSync(p)
    ? (JSON.parse(readFileSync(p, "utf-8")) as { sets: PlateSet[]; plates: Record<string, PlateInfo> })
    : { sets: [], plates: {} };
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-10">
      <h1 className="text-3xl font-medium tracking-tight text-white">Print plates</h1>
      <p className="mt-3 max-w-2xl text-white/55">
        Pick a module and get exactly the plates that print all of its parts. Each plate is one colour
        and carries its own print settings, so you open it in PrusaSlicer and print. They are set up for an Elegoo Neptune 3 Pro (220 × 220 mm bed).
      </p>
      <div className="mt-8">
        <PlatesPicker sets={data.sets} plates={data.plates} />
      </div>
    </main>
  );
}
