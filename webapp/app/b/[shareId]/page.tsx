import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Builder3D from "@/components/Builder3D";
import { loadBuilderProps } from "@/lib/builder-data";
import { getSharedBuild } from "@/lib/dal";
import { isBase62 } from "@/lib/ids";

// Never cached: a stopped, hidden or suspended share must disappear at once.
export const dynamic = "force-dynamic";

const shared = cache(async (shareId: string) => (isBase62(shareId, 10) ? getSharedBuild(shareId) : null));

export async function generateMetadata({ params }: { params: Promise<{ shareId: string }> }): Promise<Metadata> {
  const b = await shared((await params).shareId);
  if (!b) return { title: "Not shared any more", robots: { index: false, follow: false } };
  return {
    title: b.name,
    description: b.description || `A Gearfinity build with ${b.partCount} parts`,
    robots: { index: false, follow: false },
  };
}

export default async function SharedBuildPage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await params;
  const b = await shared(shareId);
  if (!b) notFound();
  return (
    <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 sm:px-6">
      <Builder3D
        {...loadBuilderProps()}
        initialDoc={b.doc}
        shared={{ shareId: b.shareId, name: b.name, description: b.description, author: b.author, partCount: b.partCount }}
      />
    </main>
  );
}
