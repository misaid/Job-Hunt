# Data Directory Resolution

All user data lives in one jobhunt data folder. Follow these steps to find it:

## Resolution Algorithm

1. If the `JOBHUNT_DIR` environment variable is set, use that folder
2. Otherwise use `~/.jobhunt/`
3. If the folder does not exist:
   - **setup skill**: this is a fresh setup — create it in Step 1 (`~/.jobhunt/`, or `JOBHUNT_DIR` if set)
   - **all other skills**: tell the user to run `/jobhunt:setup` first, then stop

There is no per-project folder: the current working directory is never searched. The humanizer ledger (`humanized.json`) and the `jobhunt` CLI, MCP server and hooks use this same folder, so skills and tooling always read and write the same data. `jobhunt service install` copies `JOBHUNT_DIR` into the background service, so after you move the folder run `jobhunt service install` again.

## Ephemeral Session Warning

If no folder is selected (i.e. the working directory looks like an ephemeral session path such as `/sessions/...`), stop and tell the user:

> "Before we start, you need to select a folder so your data persists between sessions. Click 'Work in a folder' and select your home directory, then try again."

Do NOT proceed without a persistent folder.

## DATA_DIR Tree

All paths in skill instructions use `DATA_DIR` to mean whichever data folder was resolved or created.

```
DATA_DIR/
  resume/              # Resume: variants/ (one file per kind of role) + variants.md, or one plain resume file
  cover-letter/        # base-letter.tex (optional base cover letter template)
  application-data.md  # Answer bank for application forms
  preferences.md       # Job matching rules
  profile.md           # Work history from interview
  linkedin-contacts.csv # LinkedIn connections (optional)
  jobs/                # Per-job application folders
  job-history.md       # Running log from search
```
