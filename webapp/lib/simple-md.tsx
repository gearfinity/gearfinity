// Tiny markdown renderer for our own legal pages (headings, paragraphs, lists, tables, **bold**).
// Not for user content.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";

function inline(s: string, key: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith("**") ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong> : part,
  );
}

export function loadMarkdown(file: string): string {
  return readFileSync(path.join(process.cwd(), "content", file), "utf8");
}

export function Markdown({ source }: { source: string }) {
  const out: ReactNode[] = [];
  const lines = source.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `b${i}`;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("# ")) { out.push(<h1 key={k} className="text-3xl font-bold mb-2">{line.slice(2)}</h1>); i++; continue; }
    if (line.startsWith("## ")) { out.push(<h2 key={k} className="text-xl font-semibold mt-8 mb-2">{line.slice(3)}</h2>); i++; continue; }
    if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) items.push(lines[i++].slice(2));
      out.push(<ul key={k} className="list-disc pl-6 space-y-1 my-3">{items.map((t, j) => <li key={j}>{inline(t, `${k}-${j}`)}</li>)}</ul>);
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        const cells = lines[i++].split("|").slice(1, -1).map((c) => c.trim());
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
      }
      const [head, ...body] = rows;
      out.push(
        <div key={k} className="overflow-x-auto my-4">
          <table className="text-sm border-collapse w-full">
            <thead><tr>{head.map((c, j) => <th key={j} className="text-left border-b border-white/20 py-1 pr-4">{c}</th>)}</tr></thead>
            <tbody>{body.map((r, j) => <tr key={j}>{r.map((c, m) => <td key={m} className="border-b border-white/10 py-1 pr-4 align-top">{inline(c, `${k}-${j}-${m}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|- |\|)/.test(lines[i])) para.push(lines[i++]);
    out.push(<p key={k} className="my-3 leading-relaxed">{inline(para.join(" "), k)}</p>);
  }
  return <>{out}</>;
}
