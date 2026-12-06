import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ConfiguratorShell from "@/components/ConfiguratorShell";
import { config, isPreviewModule, MODULE_IDS } from "@/lib/config";
import { PREVIEW_PART_NAMES } from "@/lib/preview-modules";
import { partsCatalog } from "@/lib/parts-server";
import { builderModulesFor } from "@/lib/builder-data";

export function generateStaticParams() {
  return MODULE_IDS.map((id) => ({ module: id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ module: string }>;
}): Promise<Metadata> {
  const { module: id } = await params;
  const mod = config.modules[id];
  return {
    title: mod ? mod.name : "Module",
    // preview modules stay out of search engines
    ...(isPreviewModule(id) ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function BuildPage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const { module: id } = await params;
  if (!config.modules[id]) notFound();
  if (!isPreviewModule(id))
    return <ConfiguratorShell moduleId={id} parts={partsCatalog()} builderModules={builderModulesFor(id, Object.keys(config.modules[id].variants))} />;
  // provisional parts have no catalogue row yet: give them a name for the print-settings list
  const parts = { ...partsCatalog() };
  for (const [pid, name] of Object.entries(PREVIEW_PART_NAMES))
    if (!parts[pid]) parts[pid] = { name, notes: "" };
  return <ConfiguratorShell moduleId={id} parts={parts} preview />;
}
