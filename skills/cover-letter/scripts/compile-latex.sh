#!/bin/sh
# Compile a LaTeX file, but only after the jobhunt humanizer check passes.
#
# Usage: compile-latex.sh <file.tex> [Firstname_Lastname_Resume.pdf]
#
# With the second argument the finished PDF is renamed to that name (letters, digits, _ and - only), so the file an
# employer receives carries the applicant's name.
#
# The check is `jobhunt humanize check <file>`: it exits 0 only when the file's text was recorded as
# having been through the full humanizer skill (or matches a registered resume variant). If it fails,
# this script exits 1 and nothing is compiled. Output (.pdf, .aux, .log) is written next to the source.
#
# Environment:
#   JOBHUNT_CLI  path to the jobhunt CLI entry point (default: <plugin root>/dist/cli-main.js)
set -eu

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "Usage: compile-latex.sh <file.tex> [OutputName.pdf]" >&2
  exit 2
fi

FILE=$1
OUT=${2:-}
if [ -n "$OUT" ] && ! printf '%s' "$OUT" | grep -Eq '^[A-Za-z0-9_-]+\.pdf$'; then
  echo "compile-latex: the output name must be letters, digits, _ and - followed by .pdf (got $OUT)." >&2
  exit 2
fi
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
PLUGIN_ROOT=$(cd "$SCRIPT_DIR/../../.." && pwd)
CLI=${JOBHUNT_CLI:-"$PLUGIN_ROOT/dist/cli-main.js"}

if [ ! -f "$FILE" ]; then
  echo "compile-latex: cannot find $FILE" >&2
  exit 1
fi

# The check is never skipped: a missing CLI is an error, not a pass.
if [ ! -f "$CLI" ]; then
  echo "compile-latex: the jobhunt CLI is not built ($CLI is missing)." >&2
  echo "Run the first-run build (npm install && npm run build in $PLUGIN_ROOT, or /jobhunt:setup), then try again." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "compile-latex: node is not installed, so the humanizer check cannot run." >&2
  exit 1
fi

if ! node "$CLI" humanize check "$FILE"; then
  echo "compile-latex: refusing to compile $FILE until it has passed the humanizer check." >&2
  exit 1
fi

if ! command -v pdflatex >/dev/null 2>&1; then
  echo "compile-latex: pdflatex is not installed." >&2
  echo "Install a TeX distribution (for example TeX Live: the texlive packages on Linux, MacTeX or BasicTeX on macOS, MiKTeX on Windows), then try again." >&2
  exit 1
fi

DIR=$(cd "$(dirname -- "$FILE")" && pwd)
BASE=$(basename -- "$FILE")
cd "$DIR"

# Twice, so cross-references and page numbers settle.
for pass in 1 2; do
  if ! pdflatex -interaction=nonstopmode -halt-on-error "./$BASE" >/dev/null; then
    echo "compile-latex: the LaTeX compiler failed on pass $pass. See ${BASE%.*}.log in $DIR." >&2
    exit 1
  fi
done

if [ -n "$OUT" ]; then
  mv -f "$DIR/${BASE%.*}.pdf" "$DIR/$OUT"
  echo "compile-latex: wrote $DIR/$OUT"
else
  echo "compile-latex: wrote $DIR/${BASE%.*}.pdf"
fi
