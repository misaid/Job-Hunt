# The jobhunt flow

Say it in plain words: "search for backend developer jobs in Edmonton and Calgary". The first time, `/jobhunt:setup` runs inline. Then:

1. **Search.** One request can name several titles and locations. Available sources run (the Indeed connector, the Indeed "Jobs for you" feed and hiring.cafe through Claude in Chrome, LinkedIn through the service) and every skipped source is listed with its reason. Each job is saved, fit-scored with `score_job_fit` and ranked, with its source and score on every row.
2. **Pick per job:** apply now, campaign first (look for a referral before applying), or skip.
3. **Campaign** (`/jobhunt:campaign`, if you chose campaign first): the job moves to the Campaign started stage on the dashboard Board, connection requests go out without a note within the caps (10 a day, 40 a week), and messages are drafted but sent only when you approve them.
4. **Apply** (`/jobhunt:apply`): the closest resume variant is tailored, a cover letter is written if the form wants one, and the form is filled in a tab the agent opens in your Chrome, up to the review page. You submit (see [Fixed apply rules](#fixed-apply-rules)).
5. **Say "submitted".** `/jobhunt:submitted` records the job as applied (saying it twice duplicates nothing), starts the campaign if there was none, and leaves messages as drafts.

Prose written for you (resume edits, the cover letter body, open-ended answers, outreach messages) goes through the full humanizer once before use; facts and template fill-ins do not ([Humanizer](Humanizer-and-Variants#humanizer)).

| Skill | Use it to |
|---|---|
| `/jobhunt:setup` | first-run setup, checks, service install |
| `/jobhunt:search` | find, score and rank jobs |
| `/jobhunt:campaign` | start outreach before applying |
| `/jobhunt:apply` | fill applications up to the review page |
| `/jobhunt:submitted` | log a submitted application and start its outreach |
| `/jobhunt:tailor-resume`, `/jobhunt:cover-letter` | run those steps on their own |
| `/jobhunt:humanizer` | the humanizer pass the others call |
| `/jobhunt:network-scan`, `/jobhunt:jobsearch-telegram` | carried over from the upstream skills, not part of the guided flow |

## Fixed apply rules

These are rules in the apply skill (and in the Telegram skill, which fills to the review page and hands over), not judgment calls:

- The agent never clicks Submit. You do.
- The agent never ticks a privacy, consent, arbitration or acknowledgement box. It leaves each one unticked and lists them for you.
- Applications run in parallel, each in its own tab.
- A blocked job (sign-in, captcha, a consent screen that blocks Continue) is parked, and the agent moves on and returns to it after the others reach their review pages.
- The agent works in tabs it opened itself and never reads, uses or closes any other tab, including other sessions' tabs.

## Importing from the Proficiently plugin

If you used the Proficiently plugin before, `jobhunt import-proficiently` copies `~/.proficiently` into the jobhunt data folder (`--from` and `--to` choose other folders). It never overwrites an existing file and never deletes the old folder. `/jobhunt:setup` offers it when it finds the old folder. jobhunt replaces the Proficiently plugin; uninstall that one when you are happy. Their command names differ (`/proficiently:...` and `/jobhunt:...`), so nothing collides in the meantime.
