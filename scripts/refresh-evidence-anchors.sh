#!/usr/bin/env bash
# Bring the evidence-anchors branch up to date with main, in one command.
#
#   bash scripts/refresh-evidence-anchors.sh
#
# Run it on the anchors branch, on the day it is to be merged, AFTER the fix
# for how names after "RECUSED:" are read has landed on main. Main's nightly
# jobs rewrite data/votes and the meeting pages every day, so this branch
# conflicts with main again within a day of any refresh. That is expected:
# run this again.
#
# What it does, in order:
#   1. Merges main. Generated files (meeting pages, summary pages, vote data)
#      are taken from main as they are. A conflict in any other file stops
#      the run and undoes the merge.
#   2. Re-runs scripts/add-votes-to-pages.ts, which puts one Votes section
#      with per-motion anchors on every meeting page, and
#      scripts/election/generate-hub-pages.ts.
#   3. Checks the result: no conflict markers, no page with two Votes
#      sections, no anchor that is live on main retired, tests pass, and no
#      roll call with a fused "RECUSED:" is published without its recusal
#      (scripts/verify-recused-read.py).
#   4. Commits the merge. It never pushes.
#
# If a check fails nothing is committed. `git reset --hard HEAD` puts the branch
# back exactly as it was (the run starts only from a clean tree, so that loses nothing).
#
# Options (environment):
#   MAIN_REF=origin/main   what to merge
#   NO_FETCH=1             do not fetch first
#   RECUSED_CHECK=report   dry run: print the RECUSED count and carry on, but
#                          never commit. For rehearsing only.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
MAIN_REF="${MAIN_REF:-origin/main}"
RECUSED_CHECK="${RECUSED_CHECK:-enforce}"

# Generated on main by the nightly jobs; main's copy always wins.
GENERATED=(content/months content/committees content/years content/councillors data/votes data/stats)
# Made only on this branch by add-votes-to-pages.ts; kept across the merge.
KEEP=(data/votes/_motion-anchors.json data/votes/_heading-id-baseline.json)

say() { printf '\n== %s\n' "$*"; }
fail() { printf '\nSTOPPED: %s\nNothing was committed. To undo: git reset --hard HEAD\n' "$*" >&2; exit 1; }

branch="$(git rev-parse --abbrev-ref HEAD)"
case "$branch" in main|master|HEAD) echo "Run this on the anchors branch, not on $branch." >&2; exit 1;; esac
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "The working tree has uncommitted changes. Commit or discard them first." >&2; exit 1
fi

if [ "${NO_FETCH:-0}" != "1" ]; then
  say "Fetching main"
  git fetch origin main
fi
main_sha="$(git rev-parse "$MAIN_REF")"

say "Merging $MAIN_REF ($(git rev-parse --short "$main_sha"))"
if git merge-base --is-ancestor "$main_sha" HEAD; then
  echo "main is already merged; regenerating only."
  merging=0
else
  merging=1
  git merge --no-ff --no-commit "$MAIN_REF" >/dev/null 2>"$(git rev-parse --git-dir)/refresh-merge.err" || true
  if ! git rev-parse -q --verify MERGE_HEAD >/dev/null; then
    cat "$(git rev-parse --git-dir)/refresh-merge.err" >&2
    echo "git refused to start the merge (see above). Nothing was changed." >&2
    exit 1
  fi
  bad=""
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    ok=0
    for g in "${GENERATED[@]}"; do case "$f" in "$g"/*) ok=1;; esac; done
    [ "$ok" = 1 ] || bad="$bad $f"
  done < <(git diff --name-only --diff-filter=U)
  if [ -n "$bad" ]; then
    git merge --abort
    echo "Conflict in files that are not generated:$bad" >&2
    echo "The merge was undone. These need a person." >&2
    exit 1
  fi
  for g in "${GENERATED[@]}"; do
    git cat-file -e "$main_sha:$g" 2>/dev/null || continue
    # Files main no longer has (but keep the two this branch owns).
    comm -23 <(git ls-files -- "$g" | sort -u) <(git ls-tree -r --name-only "$main_sha" -- "$g" | sort -u) |
      while IFS= read -r f; do
        keep=0; for k in "${KEEP[@]}"; do [ "$f" = "$k" ] && keep=1; done
        if [ "$keep" = 0 ]; then git rm -q -f -- "$f"; fi
      done
    git checkout "$main_sha" -- "$g"
  done
  for k in "${KEEP[@]}"; do git checkout HEAD -- "$k"; done
  [ -z "$(git diff --name-only --diff-filter=U)" ] || fail "unresolved conflicts remain"
fi

say "Regenerating Votes sections and anchors"
npx tsx scripts/add-votes-to-pages.ts | tail -8
say "Regenerating election hub pages"
npx tsx scripts/election/generate-hub-pages.ts | tail -4

say "Checking the result"
if git grep -n -E '^(<<<<<<<|>>>>>>>) ' -- content data/votes >/dev/null 2>&1 ||
   grep -rlE '^(<<<<<<<|>>>>>>>) ' content data/votes >/dev/null 2>&1; then
  fail "conflict markers found under content/ or data/votes/"
fi
dupes="$(grep -rc '^## Votes$' content/months | awk -F: '$NF>1' | wc -l | tr -d ' ')"
[ "$dupes" = 0 ] || fail "$dupes meeting pages have more than one Votes section"
# An anchor is "retired" when its motion is no longer in the vote data. That
# only breaks a link if the anchor was already live on main.
retired="$({ git show "$main_sha:data/votes/_motion-anchors.json" 2>/dev/null || true; } | python3 -c '
import json, sys
now = json.load(open("data/votes/_motion-anchors.json"))
raw = sys.stdin.read()
live_on_main = {(a["meetingSlug"], a["anchorId"]) for a in json.loads(raw)["anchors"]} if raw.strip() else set()
gone = [a for a in now.get("retired", []) if (a["meetingSlug"], a["anchorId"]) in live_on_main]
print(len(gone), len(now.get("retired", [])))
')"
[ "${retired%% *}" = 0 ] || fail "${retired%% *} anchors that are live on main were retired (links to them would break); read data/votes/_motion-anchors.json"
echo "No conflict markers, no doubled Votes sections. Anchors retired: ${retired##* } in all, 0 of them live on main."

say "Tests (local files only; not the live chat tests)"
npx tsx --test lib/councillors/*.test.ts lib/meetings/*.test.ts lib/votes/*.test.ts scripts/*.test.ts scripts/election/*.test.ts 2>&1 | tail -9 | tee /dev/stderr | grep -q '^# fail 0$' || fail "tests failed"

say "RECUSED check"
recused_ok=1
python3 scripts/verify-recused-read.py || recused_ok=0
if [ "$recused_ok" = 0 ]; then
  if [ "$RECUSED_CHECK" = "report" ]; then
    printf '\nDRY RUN finished. The RECUSED check failed, so nothing was committed and this must not be pushed.\nTo undo: git reset --hard HEAD\n'
    exit 3
  fi
  fail "the vote data on main still misreads names after RECUSED:. Wait for that fix to land on main, then run this again."
fi
[ "$RECUSED_CHECK" = "report" ] && { printf '\nDRY RUN finished, all checks passed. Nothing committed. To undo: git reset --hard HEAD\n'; exit 0; }

say "Committing"
git add -u -- content data
if [ "$merging" = 1 ]; then
  git commit -q -m "Merge main ($(git rev-parse --short "$main_sha")) and regenerate Votes sections with anchors" -m "Made by scripts/refresh-evidence-anchors.sh. Generated files taken from main, then add-votes-to-pages.ts and generate-hub-pages.ts re-run. All checks passed, including the RECUSED check."
elif ! git diff --cached --quiet; then
  git commit -q -m "Regenerate Votes sections with anchors" -m "Made by scripts/refresh-evidence-anchors.sh."
else
  echo "Nothing changed."
fi
git log -1 --format='Done: %h %s'
echo "Not pushed. Look at the diff, then push when ready."
