"""Which parts need re-exporting from SolidWorks?

For every part in parts.csv, compares the .SLDPRT in _all_parts/ with its STL and STEP
exports and reports any export that is missing or older than the part. This is the
staleness check the sync-export macro will use (docs/AUTOMATION.md, 3.1), runnable
on its own after a modeling session.

File dates are only meaningful on the machine where the parts are modeled: a fresh
git clone or checkout resets them. Run it on the SolidWorks machine.

    python scripts/check_exports.py            # table of parts needing work
    python scripts/check_exports.py --all      # every part
    python scripts/check_exports.py --json     # machine-readable
Exit status 1 when any part needs an export, so it can gate a commit or CI step.
"""
from __future__ import annotations
import argparse, csv, json, sys
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PARTS = REPO / "_all_parts"
SLACK_SECONDS = 60  # an export written within a minute of the save counts as current


def find(pid: str, exts: tuple[str, ...]) -> Path | None:
    hits = [p for p in PARTS.glob(f"{pid}_*") if p.suffix.lower() in exts]
    return max(hits, key=lambda p: p.stat().st_mtime) if hits else None


def check(pid: str) -> dict:
    src = find(pid, (".sldprt",))
    row = {"id": pid, "source": src.name if src else None, "problems": []}
    if not src:
        row["problems"].append("no SLDPRT in _all_parts")
        return row
    t = src.stat().st_mtime
    row["source_modified"] = datetime.fromtimestamp(t).isoformat(timespec="minutes")
    for label, exts in (("STL", (".stl",)), ("STEP", (".step", ".stp"))):
        out = find(pid, exts)
        if not out:
            row["problems"].append(f"{label} missing")
        elif out.stat().st_mtime + SLACK_SECONDS < t:
            row["problems"].append(f"{label} older than part ({datetime.fromtimestamp(out.stat().st_mtime):%Y-%m-%d %H:%M})")
    return row


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--all", action="store_true", help="list every part, not only those needing work")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    ids = []
    for r in csv.DictReader((REPO / "parts.csv").open(encoding="utf-8")):
        pid = (r.get("ID") or "").strip()
        if pid and pid not in ids:
            ids.append(pid)
    rows = [check(pid) for pid in ids]
    todo = [r for r in rows if r["problems"]]
    if a.json:
        print(json.dumps({"checked": len(rows), "needs_export": todo if not a.all else rows}, indent=2))
    else:
        for r in rows if a.all else todo:
            print(f"{r['id']:<10} {r.get('source_modified', '-'):<17} {'; '.join(r['problems']) or 'current'}")
        print(f"\n{len(todo)} of {len(rows)} parts need an export.")
    return 1 if todo else 0


if __name__ == "__main__":
    sys.exit(main())
