#!/usr/bin/env python3
"""Check that roll calls with a fused "RECUSED:" are read as recusals.

Minutes from 2011 to mid-2018 can fuse a recusal onto a roll-call cell, for
example:  "S.E. White (14) RECUSED: M. Brown (1)".
The name after "RECUSED:" declared an interest and did not vote. The motion
built from that roll call must carry a `recuse` list in
data/votes/_all-motions.json, or be left out altogether when the minutes are
unclear. It must never be published with the recusal missing.

This script does not fix anything and does not change any file. For each
agenda item of each meeting it counts:
  scraped   roll calls in data/YYYY-MM/*.json with a fused RECUSED:/RECUSE:
  recorded  motions in data/votes for that item that have a recuse list
  left out  scraped roll calls for that item with no motion in data/votes
An item fails when scraped is more than recorded plus left out.

Limits: it works item by item, not roll call by roll call, and does not
compare names. A roll call left out for another reason can hide a missed
recusal in the same item. It tells "the fix is in the data" from "it is
not"; it is not a full audit of every vote.

Usage:  python3 scripts/verify-recused-read.py [--list]
Exit 0: no item fails.  Exit 1: some do.
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FUSED = re.compile(r"RECUSED?:", re.I)


def scraped() -> tuple[Counter, Counter]:
    fused: Counter = Counter()
    roll_calls: Counter = Counter()
    for f in sorted((ROOT / "data").glob("[12][0-9][0-9][0-9]-[01][0-9]/*.json")):
        try:
            meeting = json.loads(f.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            continue
        slug = f"months/{f.parent.name}/{f.stem}"
        items = meeting.get("items")
        pairs = items.items() if isinstance(items, dict) else enumerate(items or [])
        for number, item in pairs:
            key = (slug, str(number))
            stack = [item]
            while stack:
                node = stack.pop()
                if isinstance(node, dict):
                    vote = node.get("vote")
                    if isinstance(vote, dict) and isinstance(vote.get("rows"), list):
                        roll_calls[key] += 1
                        if any(
                            isinstance(v, str) and FUSED.search(v)
                            for row in vote["rows"]
                            if isinstance(row, dict)
                            for v in (row.get("voters") or [])
                        ):
                            fused[key] += 1
                    stack.extend(node.values())
                elif isinstance(node, list):
                    stack.extend(node)
    return fused, roll_calls


def recorded() -> tuple[Counter, Counter]:
    data = json.loads((ROOT / "data/votes/_all-motions.json").read_text(encoding="utf-8"))
    motions: Counter = Counter()
    with_recusal: Counter = Counter()
    for m in data["motions"]:
        key = (m["meetingSlug"], str(m["itemNumber"]))
        motions[key] += 1
        if m.get("recuse"):
            with_recusal[key] += 1
    return motions, with_recusal


def main() -> int:
    fused, roll_calls = scraped()
    motions, with_recusal = recorded()
    failing = {}
    short_total = 0
    for key, n in fused.items():
        short = max(0, n - with_recusal.get(key, 0))
        left_out = max(0, roll_calls[key] - motions.get(key, 0))
        short_total += short
        if short > left_out:
            failing[key] = (n, with_recusal.get(key, 0), left_out)
    missing = sum(n - r - o for n, r, o in failing.values())
    print(f"Scraped roll calls with a fused RECUSED: {sum(fused.values())} in {len({s for s, _ in fused})} meetings")
    print(f"Without a recorded recusal: {short_total} (of which left out of data/votes or otherwise explained: {short_total - missing})")
    print(f"Published without their recusal: {missing} in {len({s for s, _ in failing})} meetings")
    if "--list" in sys.argv:
        for (slug, item), (n, r, o) in sorted(failing.items()):
            print(f"  {slug} | item {item}: scraped {n}, recorded {r}, left out {o}")
    if missing:
        print("FAIL: the vote data still publishes roll calls with the names after RECUSED: missing or misplaced.")
        return 1
    print("OK: no roll call with a fused RECUSED: is published without a recusal.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
