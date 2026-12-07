#!/usr/bin/env bash
# Copies docs/wiki/*.md to the GitHub wiki repo and pushes. The pages link to screenshots in the main repo by raw GitHub URL, so no images go to the wiki repo.
# Usage: scripts/sync-wiki.sh [path-to-wiki-clone]   (clones to a temp dir when omitted)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="${1:-$(mktemp -d)/wiki}"
[ -d "$dir/.git" ] || git clone "https://github.com/misaid/linkedin-mcp.wiki.git" "$dir"
find "$dir" -maxdepth 1 -name '*.md' -delete
cp "$root"/docs/wiki/*.md "$dir"/
rm "$dir/README.md"
cd "$dir"
git add -A
if git diff --cached --quiet; then echo "wiki already up to date"; else git commit -m "Sync wiki from docs/wiki" && git push; fi
