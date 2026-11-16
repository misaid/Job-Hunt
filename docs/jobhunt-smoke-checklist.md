# jobhunt smoke checklist

Manual checks for what automated tests cannot cover: a real marketplace install, a real LinkedIn session, a real reboot, systemd and launchd, and Claude in Chrome. Run it on a clean user account (or a fresh VM) once per release, in order, and stop at the first failure. Tick each box as you go.

Use a throwaway or low-stakes LinkedIn account if you can. Nothing here submits an application or sends a message without your say-so.

Commands are written `jobhunt <command>`. If `jobhunt` is not on your `PATH`, use `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" <command>` (the plugin folder is under `~/.claude/plugins/cache/jobhunt/jobhunt/<version>/`). The wiki explains the form: [Getting started](https://github.com/misaid/linkedin-mcp/wiki/Getting-Started#the-jobhunt-command).

## A. Install and flow

- [ ] **A1. Install from the marketplace on a clean user.**
  Steps: with no `~/.jobhunt`, no `~/.local/share/linkedin-mcp` and no jobhunt plugin, run `/plugin marketplace add misaid/linkedin-mcp` then `/plugin install jobhunt@jobhunt` in Claude Code, then `/jobhunt:setup`.
  Expected: setup builds the plugin, creates `~/.jobhunt`, asks for resume variants, preferences and the work history, signs you in to LinkedIn, installs the service, registers it, and prints a dashboard address. Every missing optional piece (Indeed connector, Claude in Chrome, `pdflatex`) is listed as a gap with its fix, and none stopped setup.

- [ ] **A2. Search.**
  Steps: say "search for IT support jobs in Calgary" (any title and place you set in preferences).
  Expected: a ranked list with a source and a fit score on each row, and a line naming every source that was skipped and why. Running the same search again does not return the jobs already seen.

- [ ] **A3. Pick one apply-now and one campaign-first.**
  Steps: choose "apply now" for one job and "campaign first" for another.
  Expected: the campaign-first job starts a campaign; connection requests go out without a note (within 10 a day, 40 a week); messages are drafts in the approvals queue, none sent.

- [ ] **A4. Board column.**
  Steps: run `jobhunt open` and look at the Board tab.
  Expected: the campaign-first job is in the **Campaign started** column, not under Applied. Insights does not count it as applied.

- [ ] **A5. Apply stops at the review page.**
  Steps: run `/jobhunt:apply` for the apply-now job (Greenhouse, Lever or Workday).
  Expected: the form is filled in a new tab of your own Chrome and stops at the review page. Submit was not clicked and no privacy or consent box was ticked; the final message lists those boxes. Other tabs you had open were not touched.

- [ ] **A6. "Submitted" twice.**
  Steps: submit the application yourself, then say "submitted". Say "submitted" a second time.
  Expected: the first time, the job moves to Applied and its campaign starts (or continues). The second time the agent says it was already recorded. Board and `list_jobs` show one job and one campaign for it, no second round of connection requests, no new drafts.

- [ ] **A7. Campaign-first job, then submitted.**
  Steps: submit the application for the campaign-first job and say "submitted".
  Expected: it moves from Campaign started to Applied. No second round of connection requests was sent.

## B. The always-on service

- [ ] **B1. Reboot.**
  Steps: reboot the machine, log in, wait a minute, run `jobhunt open`.
  Expected: the dashboard opens at `http://127.0.0.1:8787/` with the same token as before, with nothing started by hand. `jobhunt service status` prints `installed: yes`, `running: yes`, `path matches: yes`.

- [ ] **B2. Survives logout (Linux).**
  Steps: run `loginctl enable-linger $USER`, log out of all sessions, log back in (or reboot and do not log in, then connect from another machine's SSH).
  Expected: `jobhunt service status` shows running without anyone logging in after boot. Without lingering, `jobhunt service install` printed a note about it.

- [ ] **B3. Kill the service and watch it return.**
  Steps: find the pid (`systemctl --user show -p MainPID jobhunt` on Linux, `launchctl list com.jobhunt.service` on macOS) and `kill -9` it. Reload the dashboard after about 10 seconds.
  Expected: the service is running again within seconds, with a new pid and the same dashboard address. `jobhunt service logs` shows the restart.

- [ ] **B4. Stop, start, restart, uninstall.**
  Steps: `jobhunt service stop`, check the dashboard is down, `jobhunt service start`, `jobhunt service restart`, then `jobhunt service uninstall` and `jobhunt service install` again.
  Expected: each command reports success. After `stop` the dashboard does not answer and does not come back by itself. After `uninstall` your data folders are still there, and `jobhunt service status` says it is not installed.

- [ ] **B5. `jobhunt open` exits promptly.**
  Steps: run `time jobhunt open` with a browser available.
  Expected: it prints the address and returns the shell prompt within about two seconds, even though the browser stays open. The address contains `?t=<token>` and loads the dashboard.

- [ ] **B6. `service status` after a simulated plugin update.**
  Steps: copy the plugin folder to a sibling named like a new version (`cp -r .../jobhunt/<version> .../jobhunt/<version>-test`), build it (`npm ci && npm run build`), then run `service status` using that copy's `dist/cli-main.js`.
  Expected: `installed: yes` and `path matches: no`, with a hint to run `jobhunt service install` again. After `jobhunt service install` from the new copy, status shows `path matches: yes` and the service is running the new code. Delete the copy afterwards.

- [ ] **B7. Generated unit is valid.**
  Steps: Linux: `systemd-analyze --user verify ~/.config/systemd/user/jobhunt.service`. macOS: `plutil -lint ~/Library/LaunchAgents/com.jobhunt.service.plist`.
  Expected: no errors (`systemd-analyze` may warn that the `ExecStart` binary path is absolute; that is fine). `plutil` prints `OK`.
  Already checked once on Linux (2026-11-09): a unit rendered with a space in a path, a quoted environment value and a log target passed `systemd-analyze --user verify` with no output. The macOS plist has not been checked with `plutil` yet.

## C. `jobhunt login`

- [ ] **C1. Login with the stop, start sequence.**
  Steps: with the service running, run `jobhunt login`. Expect a refusal. Then `jobhunt service stop`, `jobhunt login` (a visible Chromium opens; sign in), `jobhunt service start`.
  Expected: the first `login` refuses with `MCP_RUNNING`. The second prints `Session stored.` and exits by itself. After `service start`, the `auth_status` tool reports a valid session.

- [ ] **C2. Login failure still restarts the service.**
  Steps: stop the service, run `jobhunt login` and close the window without signing in (or let it time out after five minutes), then run `jobhunt service start`.
  Expected: login ends with an error, the service starts normally and the old session is unchanged.

- [ ] **C3. Headless Linux caveat.**
  Steps: on a machine with no display (SSH without X forwarding), run `jobhunt login`.
  Expected: it fails instead of hanging for the full five minutes, ideally with a readable message; record exactly what happens. Note whether `xvfb-run jobhunt login` works; the README says that is untested, so record the result here.

## D. One browser, many agents

- [ ] **D1. Two sessions ask for LinkedIn at once.**
  Steps: open two Claude Code sessions. In both, ask for a LinkedIn browser action at the same moment (for example "search LinkedIn jobs for IT support in Calgary" in one and "read my inbox with `check_inbox`" in the other). While they run, call `mcp_status` and watch the dashboard status strip.
  Expected: only one Chromium process exists (`pgrep -fa chrom` shows one browser tree for the profile). The second request waits, then runs. `mcp_status` shows `browserQueue` with the running action and one waiting, and the dashboard strip shows the same. Both finish; neither fails with `BROWSER_BUSY` inside 180 seconds.

- [ ] **D2. `BROWSER_BUSY` after the wait.**
  Steps: export `LINKEDIN_MCP_BROWSER_WAIT_MS=5000` and run `jobhunt service install` again (the install copies it into the unit and restarts the service), start a long browser action in one session, and ask for another in a second.
  Expected: the second fails after about 5 seconds with `BROWSER_BUSY` and a message naming what it was queued behind; nothing was started. Afterwards put the wait back: export the original value (`180000`) and run `jobhunt service install` again. Unsetting the variable is not enough, because a reinstall keeps the value the unit already has; `jobhunt service install --reset-env` also works but forgets every kept setting.

## E. Humanizer

- [ ] **E1. `prepare_message` is refused before `record_humanized`.**
  Steps: in Claude Code with the jobhunt tools, call `prepare_message` with a short unrecorded text for a stored person. Then call `record_humanized` with that exact text and call `prepare_message` again.
  Expected: the first call fails with `HUMANIZER_REQUIRED`. The second succeeds and returns a preview and an approval id; nothing is sent. Repeat once with `prepare_follow_up`.

- [ ] **E2. Skip is allowed only on the user's say-so.**
  Steps: tell the agent to skip the humanizer for a message, and watch which call it makes.
  Expected: it calls `record_humanized` with `skippedByUser` set to what you said, and tells you it was skipped. It does not do so without being told.

- [ ] **E3. Form hook blocks a 25-word answer.**
  Steps: with Claude in Chrome connected and the plugin built, ask the agent to type a 25-word unrecorded sentence into a field with `form_input` on any test form. Then record the same text and try again. Also type a short value such as an email.
  Expected: the 25-word call is blocked with the message "This answer is 20+ words and has not been through humanizer ..." and the field stays empty. After recording, it goes through. The short value is not blocked.

- [ ] **E4. Hook is inactive until the build exists.**
  Steps: temporarily rename `dist/cli-main.js` in the plugin folder, repeat the 25-word `form_input`, then rename it back.
  Expected: the call is not blocked (the hook cannot start and Claude Code treats that as a non-blocking error), and the browser keeps working.

- [ ] **E5. Compile is refused before the record.**
  Steps: write a `.tex` file with a new paragraph of text that is not from a registered resume variant. Run `skills/tailor-resume/scripts/compile-latex.sh <file>`. Then run `jobhunt humanize record <file>` and compile again. Repeat for `skills/cover-letter/scripts/compile-latex.sh`.
  Expected: the first run exits non-zero with "refusing to compile ... until it has passed the humanizer check" and no `pdflatex` run. After `record`, it compiles a PDF. An unedited registered resume variant compiles without a record.

- [ ] **E6. `JOBHUNT_REQUIRE_HUMANIZER=0`.**
  Steps: run `JOBHUNT_REQUIRE_HUMANIZER=0 jobhunt humanize check <unrecorded file>`.
  Expected: it reports that enforcement is off and exits 0. The default (variable unset) exits 1 for the same file.

## F. Claude in Chrome tool names

- [ ] **F1. `form_input` argument names.**
  Steps: in a session with Claude in Chrome connected, list its tools (`ToolSearch` for `claude-in-chrome`, or run `/mcp`) and read the schema of `mcp__claude-in-chrome__form_input`.
  Expected: the tool name matches the hook matcher in `hooks/hooks.json` exactly (`mcp__claude-in-chrome__form_input`), and the value argument is a string field. The hook takes the longest string among the arguments, so it does not depend on the field name, but record the real argument names here. If they differ from the matcher, fix the matcher and the hook before release.

## G. Cleanup

- [ ] **G1. Uninstall leaves data.**
  Steps: `jobhunt service uninstall`, then `/plugin uninstall jobhunt@jobhunt`.
  Expected: the unit is gone, `~/.jobhunt` and `~/.local/share/linkedin-mcp` are untouched. `claude mcp remove jobhunt` removes the registered endpoint.
