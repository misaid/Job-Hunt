# Humanizer gate (resumes and cover letters)

Prose you write for a resume or letter has to pass through the full `humanizer` skill and be recorded before it compiles. `compile-latex.sh` runs `jobhunt humanize check` and exits 1 without compiling if any line is neither recorded nor registered.

`jobhunt` means `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"` when the command is not on `PATH`.

## Steps

1. Run the full humanizer once over all the prose you edited, in one pass (one per file, not one per bullet or paragraph). All 25 patterns; a self-critique or a light pass does not count.
2. Record the final wording: `jobhunt humanize record <file>`. Any wording change after that needs another pass and another record.
3. Compile with `"${CLAUDE_PLUGIN_ROOT}/skills/shared/scripts/compile-latex.sh" <file.tex> <Firstname_Lastname_Name.pdf>`. Use the first and last name from the user's profile, no spaces, accents removed (`Jane_Doe_Resume.pdf`, `Jane_Doe_Cover_Letter.pdf`).

If the user explicitly says to skip the humanizer, record with `jobhunt humanize record <file> --skipped-by-user "<what the user said>"` and tell them it was skipped. Never skip on your own judgment.

## Exempt

Facts (names, dates, employers, titles, degrees, contact details), placeholders, choosing a variant, and recompiling with no wording change. When only fills changed, write just the changed lines into a small file and run `jobhunt humanize register-source <that file>`.

Never run `register-source` or `record` on a file that holds reworded prose to get past a failed check. A failed check means humanize and record the failing text, or ask the user whether to skip.

## How the ledger reads LaTeX

It works on the raw text of the file: the whole file, each blank-line paragraph, and each line with its `\item` marker stripped. Lines under 20 characters (`\begin{itemize}`, `\section{Skills}`) are ignored. Longer lines must match something recorded or registered, character for character apart from whitespace and curly quotes. So:

- Keep all prose in the file you pass to the script. `\input` and `\include` are not followed.
- Put each `\item` and each body paragraph on one line; do not hard-wrap.
- Humanize the words, never the markup. Keep commands, braces, `\&`, `\%` and macros as they were, and keep the file compiling.
- Untouched lines come from a registered source and pass. Edited lines pass because `record` stores every line of the final file.

A user without LaTeX who has a plain file follows the same steps with that file; only the compile step is skipped.
