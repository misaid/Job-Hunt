# Local edits to the vendored skills

This file lives in `docs/` (not `skills/`) because the tests that guard `skills/` forbid the old names it quotes.

The files under `skills/` started as verbatim copies of two MIT-licensed projects (commits in `UPSTREAM.json`):
the Proficiently Claude skills and the humanizer. They have been changed on purpose. When
`npm run vendor:upstream -- --update` writes an `upstream-<name>.patch`, expect conflicts in the places
below and resolve them by hand, keeping the local behavior.

## Applied to nearly every Proficiently file (the rename)

- `.proficiently` / `~/.proficiently` became `.jobhunt` / `~/.jobhunt` (or `JOBHUNT_DIR`).
- `/proficiently:<skill>` became `/jobhunt:<skill>`; the `job-search` skill is now `search`.
- `shared/...` references became `skills/shared/...`.
- The "Built by Proficiently ... Visit proficiently.com" blocks, and the instructions to print them, were removed.

## Behavior changes

| File | Change | Why |
|---|---|---|
| `shared/references/data-directory.md` | Data folder is `JOBHUNT_DIR`, then `~/.jobhunt/`. No current-directory lookup, no "Work in a folder" warning. | The CLI, MCP server and hook only read those two places; a third would split the humanizer ledger from the skills' data. |
| `search/SKILL.md` | Rewritten around several titles and locations per request, source availability, `save_discovered_job`, `score_job_fit`, and the apply / campaign first / skip choice. | The owner's flow. |
| `apply/SKILL.md`, `apply/scripts/fill-page.md` | Fixed rules block (never click Submit, never tick privacy or consent boxes, parallel applications, blocked jobs parked, own tabs only, humanize once). Removed the `current` mode (the user's open tab) and the post-submit logging steps. | The owner's rules; logging moved to the `submitted` skill. |
| `tailor-resume/SKILL.md`, `cover-letter/SKILL.md` | LaTeX variants and base letter, humanizer gate before compile, `compile-latex.sh` script (new file, shared), fills-only registration. | Resumes and letters are LaTeX; enforcement of the humanizer step. |
| `search/SKILL.md`, `tailor-resume/SKILL.md`, `cover-letter/SKILL.md`, `apply/SKILL.md`, `apply-queue/SKILL.md`, `shared/references/job-description-gate.md` (new) | Hard gate: the job's description must be saved (`save_job_description`) before a posting is handed on, a resume or letter is tailored, or a form is filled. The server also refuses to queue written answers (409 `JOB_DESCRIPTION_MISSING`) and the apply panel shows a hint. | Tailoring without the posting text is guesswork. |
| `tailor-resume/SKILL.md`, `cover-letter/SKILL.md` (later trim) | The "Step 3b: Critique and Rewrite" self-critique of the resume was removed (the Writing rules and the full humanizer cover it), the steps after it were renumbered (3b is now humanize, record, compile), and the humanizer gate text moved to `shared/references/humanizer-gate.md`. Both skills point to the one `shared/scripts/compile-latex.sh`. | One copy of the gate rules and the script; a self-critique that the skill itself said did not count was wasted tokens. |
| `search/SKILL.md`, `setup/SKILL.md`, `apply/SKILL.md`, `network-scan/SKILL.md`, `tailor-resume/SKILL.md`, `cover-letter/SKILL.md`, `campaign/SKILL.md`, `submitted/SKILL.md` (later trim) | "Quick Start" or "File Structure" and "Response Format" sections dropped where they repeated the workflow, and the identical "Permissions Required" JSON block replaced by a pointer to `shared/references/permissions.md` (new). `search/scripts/evaluate-jobs.md` and `search/assets/templates/matching-rules.md` deleted (nothing referenced them; scoring uses `score_job_fit`). | Less text loaded on every skill run; one copy of the permissions block. |
| `network-scan/SKILL.md` | Steps 4 and 5 shortened (history table and posting templates, result layout), and a High-fit match is now stored with `save_discovered_job` and the description gate, with a `posting.md` that carries `Store job id`, then offered apply now / campaign first / skip like the search skill does. | Matches enter the same pipeline as search results. |
| `setup/SKILL.md` | First-run build, bootstrap, service install, LinkedIn sign-in check, register, import offer, humanizer sources. | One-command setup. |

## Added (not from upstream)

`campaign/SKILL.md`, `submitted/SKILL.md`, `shared/scripts/compile-latex.sh`,
`shared/references/humanizer-gate.md`, `shared/references/permissions.md`, `UPSTREAM.json`, this file.
