# Prerequisites by Skill

Check that required data files exist before proceeding. If any required file is missing, show the failure message and stop.

## Required Files

| File | setup | search | tailor-resume | cover-letter | network-scan | apply |
|------|:-----:|:----------:|:------------:|:------------:|:------------:|:-----:|
| Resume: `DATA_DIR/resume/variants/*` (with `variants.md`), or one plain resume file in `DATA_DIR/resume/` | — | Required | Required | Required | Required | Required |
| `DATA_DIR/preferences.md` | — | Required | — | — | Required | — |
| `DATA_DIR/profile.md` | — | — | Recommended | Recommended | — | — |
| `DATA_DIR/linkedin-contacts.csv` | — | — | — | — | Required | — |
| `DATA_DIR/application-data.md` | — | — | — | — | — | Created if missing |

## Failure Messages

- **Resume missing**: "Run `/jobhunt:setup` first to upload your resume."
- **Preferences missing**: "Run `/jobhunt:setup` first to configure your resume and preferences."
- **LinkedIn contacts missing**: "No LinkedIn contacts found. Run `/jobhunt:setup` and import your contacts first."
- **Profile missing (tailor-resume)**: Warn that the resume will be based only on resume text and may require more corrections. Recommend running `/jobhunt:setup interview` first. Allow the user to proceed if they choose.
- **Profile missing (cover-letter)**: Warn that the cover letter will be based only on the resume. Recommend running `/jobhunt:setup interview` first. Proceed anyway.
