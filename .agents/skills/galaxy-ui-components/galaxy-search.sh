#!/usr/bin/env bash
# galaxy-search.sh — search the Galaxy UI library (uiverse.io mirror).
#
# Usage:
#   galaxy-search.sh [CATEGORY] KEYWORD [KEYWORD ...]   # filter files whose Tags: line contains EVERY keyword
#   galaxy-search.sh KEYWORD                            # keyword search across all categories
#   galaxy-search.sh --categories                       # per-category counts
#   galaxy-search.sh --tags CATEGORY                    # ranked distinct tags in one category
#
# The library defaults to $GALAXY_UI_LIB; set it to point at another checkout.
set -euo pipefail

GALAXY="${GALAXY_UI_LIB:-/Users/jason/Documents/Dev/Codes/OpenSource/galaxy}"
# Category names MUST NOT contain whitespace: the string doubles as a word-list whitelist.
CATEGORIES="Buttons Cards Checkboxes Forms Inputs Notifications Patterns Radio-buttons Toggle-switches Tooltips loaders"

if [[ ! -d "$GALAXY" ]]; then
  echo "galaxy-search.sh: galaxy library not found at $GALAXY" >&2
  echo "Set GALAXY_UI_LIB to the repo root (contains Buttons/, Cards/, ...)." >&2
  exit 1
fi

[[ $# -eq 0 ]] && { echo "Usage: galaxy-search.sh [CATEGORY] KEYWORD [...]" >&2; exit 1; }

case "$1" in
  --categories)
    for d in $CATEGORIES; do
      n=$((ls "$GALAXY/$d"/*.html 2>/dev/null || true) | wc -l | tr -d ' ')
      printf '%-16s %s\n' "$d" "$n"
    done
    exit 0
    ;;
  --tags)
    cat="${2:-}"
    [[ -z "$cat" ]] && { echo "usage: galaxy-search.sh --tags CATEGORY" >&2; exit 1; }
    # Absorb grep's no-match exit (1) so an empty result is a normal empty output, not a failure.
    pool=$(grep -rhoiE "Tags:[^*/]*" "$GALAXY/$cat"/*.html 2>/dev/null || true)
    sed -E 's/^.*[Tt]ags:[[:space:]]*//' <<<"$pool" \
      | tr ',' '\n' | tr -d ' ' | tr -d '*/' \
      | sed -E 's/-+$//' | awk 'NF' \
      | sort | uniq -c | sort -rn
    exit 0
    ;;
esac

# First argument is a category only when it names one of the category dirs.
case " $CATEGORIES " in
  *" $1 "*)
    CAT="$1"; shift
    ;;
  *)
    CAT=""
    ;;
esac
[[ $# -eq 0 ]] && { echo "at least one keyword required" >&2; exit 1; }

# Build the directory list to scan.
if [[ -n "$CAT" ]]; then
  scan_dirs=("$GALAXY/$CAT")
else
  scan_dirs=()
  for d in $CATEGORIES; do scan_dirs+=("$GALAXY/$d"); done
fi

hits=()
n=0
for dir in "${scan_dirs[@]}"; do
  # One grep per directory (not per file), then shrink the pool per keyword.
  pool=$(grep -HiE "From Uiverse\.io" "$dir"/*.html 2>/dev/null || true)
  [[ -z "$pool" ]] && continue
  for kw in "$@"; do
    pool=$(grep -Fi -- "$kw" <<<"$pool" || true)
    [[ -z "$pool" ]] && break
  done
  [[ -z "$pool" ]] && continue
  # Keep the first matching line per file (same semantics as `head -1` per file).
  while IFS= read -r line; do
    f="${line%%:*}"
    [[ -n "$f" ]] || continue
    hits+=("$f"); n=$((n + 1))
  done < <(awk -F: '!seen[$1]++' <<<"$pool")
done

echo "Found $n match(es) in ${CAT:-all categories}"
for f in "${hits[@]+"${hits[@]}"}"; do
  rel="${f#"$GALAXY"/}"
  tag=$(awk '/From Uiverse\.io/{sub(/^.*[Tt]ags:[[:space:]]*/, ""); print; exit}' "$f" | cut -c1-120)
  printf '%s  |  %s\n' "$rel" "$tag"
done