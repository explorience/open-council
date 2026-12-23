#!/usr/bin/env python3
"""Check that names written after "RECUSED:" in the scraped minutes are read as recusals.

Older minutes (2011 to 2018) fuse a recusal onto the last name of a roll-call
row, for example:  "S.E. White (14) RECUSED: M. Brown (1)".
The name after "RECUSED:" declared an interest and did not vote. It must end
up in that motion's `recuse` list in data/votes/_all-motions.json, never in
its yeas or nays, and never dropped.

This script does not fix anything and does not change any file. It counts,
per meeting and surname, how many roll calls in the scraped data name someone
after "RECUSED:" and how many motions in the generated vote data record that
person as recused. Fewer recorded than scraped means the fault is present.

It compares by meeting and surname, not motion by motion, and only reads the
first name after "RECUSED:". It can miss a fault that moves a recusal between
motions of the same meeting.

Usage:  python3 scripts/verify-recused-read.py [--list]
Exit 0: every scraped recusal is recorded.  Exit 1: some are not.
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FUSED = re.compile(r"RECUSED:\s*([^()]+?)\s*(?:\(\d+\)|$)")


def surname(name: str) -> str:
    parts = re.sub(r"\(\d+\)", "", name).strip().split()
    if not parts:
        return ""
    # "Van Meerbergen", "van Holst": keep the particle with the last word.
    if len(parts) >= 2 and parts[-2].lower() in ("van", "de", "di", "mc"):
        return (parts[-2] + " " + parts[-1]).lower()
    return parts[-1].lower()


def scraped() -> Counter:
    want: Counter = Counter()
    for f in sorted((ROOT / "data").glob("[12][0-9][0-9][0-9]-[01][0-9]/*.json")):
        try:
            meeting = json.loads(f.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            continue
        slug = f"months/{f.parent.name}/{f.stem}"
        stack = [meeting]
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                voters = node.get("voters")
                if isinstance(voters, list):
                    for v in voters:
                        if isinstance(v, str):
                            m = FUSED.search(v)
                            if m and surname(m.group(1)):
                                want[(slug, surname(m.group(1)))] += 1
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)
    return want


def recorded() -> tuple[Counter, Counter]:
    data = json.loads((ROOT / "data/votes/_all-motions.json").read_text(encoding="utf-8"))
    got: Counter = Counter()
    motions_per_meeting: Counter = Counter()
    for m in data["motions"]:
        motions_per_meeting[m["meetingSlug"]] += 1
        for name in m.get("recuse") or []:
            got[(m["meetingSlug"], surname(name))] += 1
    return got, motions_per_meeting


def main() -> int:
    want = scraped()
    got, motions_per_meeting = recorded()
    short = {k: (n, got.get(k, 0)) for k, n in want.items() if got.get(k, 0) < n}
    total = sum(want.values())
    missing = sum(n - g for n, g in short.values())
    meetings = {slug for slug, _ in short}
    print(f"Scraped roll calls naming someone after RECUSED: {total} in {len({s for s, _ in want})} meetings")
    print(f"Not recorded as recused in data/votes: {missing} in {len(meetings)} meetings")
    if "--list" in sys.argv:
        for (slug, who), (n, g) in sorted(short.items()):
            print(f"  {slug} | {who}: scraped {n}, recorded {g} (meeting has {motions_per_meeting.get(slug, 0)} motions in data/votes)")
    if missing:
        print("FAIL: the vote data still drops or misplaces names after RECUSED:.")
        return 1
    print("OK: every scraped recusal after RECUSED: is recorded as a recusal.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
