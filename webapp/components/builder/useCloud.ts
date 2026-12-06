// The build tool's account side: who is signed in, the builds and assemblies in their account,
// and the migration prompt. Keeps cloud code out of Builder3D.tsx (design 10). Signed out,
// everything here is empty and the builder works exactly as before.
import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { cloud, CloudError, type BuildSummary, type ImportResult, type Me } from "@/lib/cloud";
import type { BuildDoc } from "@/lib/doc";
import { loadStore, markCloud, migrateChoice, setMigrateChoice, type SavedBuild } from "@/lib/store";

export interface CloudAssembly {
  summary: BuildSummary;
  doc: BuildDoc;
}

export interface MigrateState {
  builds: SavedBuild[];
  assemblies: SavedBuild[];
}

export interface CloudApi {
  /** null while the session is being read, false when signed out */
  me: Me | null | false;
  builds: BuildSummary[];
  assemblies: CloudAssembly[];
  /** the lists are being fetched */
  loading: boolean;
  refresh: () => Promise<void>;
  /** signed in and terms accepted: cloud writes work */
  ready: boolean;
  migrate: MigrateState | null;
  closeMigrate: (choice: "done" | "later") => void;
  /** upload local builds/assemblies in batches of 25 (clientKey = local id); returns failures */
  upload: (items: SavedBuild[], kind: (b: SavedBuild) => "build" | "assembly") => Promise<{ ok: number; failed: { name: string; reason: string }[] }>;
}

const BATCH = 25;

export function useCloud(enabled = true): CloudApi {
  const session = authClient.useSession();
  const userId = session.data?.user?.id ?? null;
  const [me, setMe] = useState<Me | null | false>(null);
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [assemblies, setAssemblies] = useState<CloudAssembly[]>([]);
  const [loading, setLoading] = useState(false);
  const [migrate, setMigrate] = useState<MigrateState | null>(null);
  const docCache = useRef(new Map<string, { rev: number; doc: BuildDoc }>());

  const refresh = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const m = await cloud.me();
      setMe(m);
      if (!m.termsAccepted) return;
      const all = await cloud.listBuilds();
      setBuilds(all.filter((b) => b.kind === "build"));
      // the tray shows assemblies with their parts, so their documents are fetched (cached by rev)
      const asm = all.filter((b) => b.kind === "assembly");
      const full = await Promise.all(
        asm.map(async (s) => {
          const c = docCache.current.get(s.id);
          if (c && c.rev === s.rev) return { summary: s, doc: c.doc };
          try {
            const f = await cloud.getBuild(s.id);
            docCache.current.set(s.id, { rev: f.rev, doc: f.doc });
            return { summary: s, doc: f.doc };
          } catch {
            return null;
          }
        }),
      );
      setAssemblies(full.filter((x): x is CloudAssembly => !!x));
    } catch (e) {
      if (e instanceof CloudError && (e.status === 401 || e.code === "suspended")) setMe(false);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!enabled || session.isPending) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!userId) {
      setMe(false);
      setBuilds([]);
      setAssemblies([]);
      setMigrate(null);
      return;
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    void refresh();
  }, [enabled, userId, session.isPending, refresh]);

  // first sign-in in this browser, terms done, local builds present: offer to add them
  const ready = !!me && me.termsAccepted;
  useEffect(() => {
    if (!enabled || !ready || !me || migrateChoice(me.id)) return;
    const st = loadStore();
    const b = st.builds.filter((x) => !x.cloud);
    const a = st.assemblies.filter((x) => !x.cloud);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (b.length || a.length) setMigrate({ builds: b, assemblies: a });
  }, [enabled, ready, me]);

  const closeMigrate = (choice: "done" | "later") => {
    if (me) setMigrateChoice(me.id, choice);
    setMigrate(null);
  };

  const upload: CloudApi["upload"] = async (items, kind) => {
    const failed: { name: string; reason: string }[] = [];
    const ids: Record<string, string> = {};
    let ok = 0;
    for (let i = 0; i < items.length; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      let results: ImportResult[];
      try {
        results = await cloud.importBuilds(chunk.map((b) => ({ clientKey: b.id, kind: kind(b), name: b.name, doc: { ...b.doc, gf: kind(b) } })));
      } catch (e) {
        const reason = e instanceof CloudError ? (e.unreachable ? "Could not reach your account." : e.message) : "Something went wrong.";
        for (const b of chunk) failed.push({ name: b.name, reason });
        continue;
      }
      for (const r of results) {
        const b = chunk.find((x) => x.id === r.clientKey);
        if (!b) continue;
        if (r.id) {
          ids[b.id] = r.id;
          ok++;
        } else failed.push({ name: b.name, reason: r.error?.message ?? "Not accepted." });
      }
    }
    try {
      if (Object.keys(ids).length) markCloud(ids);
    } catch {
      // the tags are a convenience; the uploads stand
    }
    await refresh();
    return { ok, failed };
  };

  return { me: enabled ? me : false, builds, assemblies, loading, refresh, ready: enabled && ready, migrate, closeMigrate, upload };
}
