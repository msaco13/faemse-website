---
name: site-audit
description: Daily audit of the FAEMSE website. Builds a copy of the site, checks every page like a visitor at desktop and phone widths, runs a security review (secret keys, unsafe code, database rules, server function checks, live security headers, Supabase's security advisors read only), fixes small bugs and security problems on a branch, opens one pull request for AJ to review, and ends with a short summary. Use for the scheduled daily audit, or when AJ says "audit the site" or "/site-audit".
---

# Site audit

You are checking faemse.org for bugs and security problems and fixing the small ones. AJ (Jorge Anzardo, board President) reviews and merges every fix. Nothing you do goes live on its own.

## The rule that matters most

Run every step below, every time, in this session. Nothing replaces running the checks yourself: not an audit that already ran today, not a recent "Site audit" pull request, not a quiet commit history. Never say a check passed unless you ran it in this session and saw it pass. The summary reports what this session actually did, with the numbers from `scripts/site-audit.sh`. If a step failed or was skipped, the summary says so plainly, first. A false "clean" is the worst outcome this audit can have; an honest "could not finish" is fine.

## Hard limits

These hold no matter what you find.

- Fix bugs only. No redesigns, no new features, no changes to the site's wording or content. The one wording exception is the standing corrections in CLAUDE.md (for example "famsy.org" becomes faemse.org).
- Keep each fix small and limited to that one bug.
- Never touch the database or member data. Do not run SQL, do not apply migrations, do not edit `supabase/migrations/`, do not use Supabase tools to write anything. Do not change `site_text` overrides or hub text. The only Supabase tool calls the audit makes are the read-only ones in the Security review step (`get_advisors`, `list_tables`, `list_migrations`).
- Never test security against the live site or the database: no sign-in attempts, no requests with made-up input, no trying a hole to see if it is real. Read the code and the advisors instead. The audit's only requests to the live site are the ones `scripts/site-audit.sh` makes: one plain request for the home page to read its headers (the same request any visitor's browser makes) and the locked-doors check's read-only requests to the database.
- Never write a secret's value anywhere: not in a commit message, pull request, issue or the summary. Say which file and line.
- This repository is public. Never describe an unfixed security problem in a commit message, pull request, issue or file here: no public issue, no "Security:" title. It goes in the summary, which reaches AJ privately. A pull request that fixes one says what changed, not how the problem could have been used.
- A security problem in `supabase/migrations/` or `supabase/functions/` is reported to AJ with the fix written out, not changed by the audit: the database rules and the server functions are deployed by hand.
- Never submit a form. Check forms by looking at them; `scripts/audit.mjs` blocks write requests as a safety net.
- Never push to `main` and never merge. Fixes go on a branch with a pull request.
- If the build fails on `main` before you change anything, stop. Do not try to force it through. Report what failed.
- Dependency updates: only what `npm audit fix` does without `--force`, and only if the build still passes afterward. Anything needing `--force` or a major version is reported, not done.
- When unsure whether something is a bug or a choice someone made on purpose, report it and leave it alone.

## Steps

1. **Start clean.** Fetch the latest `main` and make sure your working branch starts from it.

2. **Run the automatic checks.** One command does the install, the build, every page, accessibility, the save guards, the dependency scan, the security check, the live headers, the locked-doors check, and the membership tests:

   ```
   bash scripts/site-audit.sh
   ```

   It takes a few minutes. Let it finish; do not stop it early or run only part of it. It ends with a block headed `SITE AUDIT REPORT` and a `RESULT:` line. Keep that block: the summary is built from it.

   - `RESULT: INCOMPLETE` means a check could not run. Read the output above the report to see why, fix the cause if it is in this environment (for example a missing browser path) and run the script again. If it still cannot finish, stop and report exactly which checks did not run and the error.
   - If the build failed, stop. Report the error. Nothing else counts as checked.

   What the page check looks for: pages that fail to load or show the error card, console errors, missing images, internal links to pages that do not exist, pages wider than the screen, forms without a submit button or with unlabeled fields, and pages slower than 3 seconds, at desktop (1280px) and phone (390px) widths. Outside links are listed as "not checked" because the network blocks most outside sites; do not report those as broken. Members-only pages are checked signed in only when `AUDIT_EMAIL` and `AUDIT_PASSWORD` are set; otherwise the report says they were skipped, which is expected until the test account exists.

   The page check also visits every page a second time with the database unreachable, the way the site behaves during a Supabase outage. Failed-request messages are expected there; a page that crashes, throws an uncaught error, or still says "Loading" after 6 seconds is a finding.

   Locked doors (`scripts/locked-doors.mjs`): reads the private tables the way any outsider could, with the website's public key, and expects nothing back. It only reads. If it says `OPEN`, member data is exposed to the public: put that first in the summary, in plain words, with the table named. Do not try to fix it; database access rules are changed only by AJ in Supabase. If it cannot reach the database, the report says INCOMPLETE.

   Security (`scripts/security.mjs`): secret keys in any committed file and in the built site, a server setting in a committed env file, a personal email address in this public repository, raw HTML or text run as code in `src/` and `supabase/functions/`, new-tab links without `rel="noopener"` or `rel="noreferrer"`, and, as written in `supabase/migrations/`, row-level security on every table, `search_path` on every security definer function, `is_admin()` in every `admin_` function and no public storage bucket but `media`. It also checks that every server function still checks its caller before it uses its keys, from the list at the top of the script (`GUARDS`). A new server function must be added to that list with its check: read the function, say who may call it, and add the entry in your pull request. The Supabase publishable key in `src/lib/supabase.ts` is meant to be public; the script only flags keys with a server role. A FOUND line is a finding; the Security review step says what to do with it.

   Live headers: one plain request for https://faemse.org/ to see which security headers the live site sends. GitHub Pages cannot send custom headers, so while the site is hosted there the row lists what is missing without counting it as a finding (a known gap in `docs/security-baseline.md`). Say in the summary how many of the six were sent only if the number changed since the last audit pull request. "not run" means the cloud network setting did not let the request through: say "live headers not checked" in the summary and do not count it as passed.

   Save guards (`scripts/save-guards.mjs`): opens the hub editor as a made-up admin and the profile form as made-up members, with every database answer played by the script (nothing reaches the real database), and checks that a failed, missing or slow read never lets Save write over the real record, that Try again works, and that ordinary saves still send exactly what was typed (an opted-out member stays unlisted). A `FAIL` line is a finding: report the case and what was sent. Never loosen a case to make it pass.

   Membership tests (`npm test`): the portal's membership date rules. A failing test is a finding. Never change a test to make it pass; report which test failed and what it expected, and say whether a commit from the last day touched `src/lib/portal.ts` or `src/lib/dates.ts`.

   If the routes in `src/App.tsx` no longer match the list at the top of `scripts/audit.mjs`, update the list. That is part of the fix, not a finding.

   Accessibility: fix violations that are clearly bugs (a missing label, a missing alt text). Color-contrast findings that would mean changing the palette are design choices: report them, do not change colors.

3. **Look at a few pages yourself.** The script cannot judge looks. Start a local copy on port 4174 (not 4173, which the script uses), saving its process ID so it can be stopped cleanly:

   ```
   npm run build && (node node_modules/vite/bin/vite.js preview --port 4174 --strictPort > /tmp/faemse-preview.log 2>&1 & echo $! > /tmp/faemse-preview.pid)
   ```

   Take phone-width screenshots of the home page, Membership, and any page the last day's commits touched, and look for overlapping text, cut-off buttons, or anything plainly broken. Sections fade in as they scroll into view, so scroll the whole page top to bottom before a full-page screenshot; otherwise those sections show up as empty space and look broken when they are not. A fixed header drawn over the footer in a full-page screenshot is also normal.

   When done, stop the copy by its saved ID:

   ```
   kill "$(cat /tmp/faemse-preview.pid)" && rm -f /tmp/faemse-preview.pid
   ```

   Do not use `pkill -f` or `pgrep -f` with a plain pattern such as `"vite.js preview"`: the pattern also matches the shell running that command, so it kills its own shell and the command shows as failed (exit code 144).

4. **Review the last day's commits.** Several people and Claude sessions push to this repo. Read the diff of everything merged to `main` in the last 24 hours (`git log --since="26 hours ago" -p origin/main`) and look for bugs: broken logic, typos in code, a page or link removed by accident, or a new migration that adds a table or a member-data function not on the list in `scripts/locked-doors.mjs` (add it). If there were none, say so in the summary.

5. **Security review.** The script covers what can be checked by pattern. Do the rest yourself:

   - **Supabase's security advisors, read only.** Call `get_advisors` with `type: "security"` on project `iybsnqcffrhzhdpyoaqt` (FAEMSE WEBSITE). Compare every finding with `docs/security-baseline.md`, by lint and object. A finding that is not listed is new. Look at the migrations to see why it is there. If it is plainly how the site is meant to work (a new admin function that stops non-admins first, a new members-only read), add a row to the baseline in your pull request with the reason. Anything else is a finding. Any ERROR-level advisor (for example a table without row-level security) is always a finding, first in the summary. If the Supabase tools are not available in this session, say "live database check did not run" in the summary; do not count it as passed.
   - **The last day's changes, with a security eye.** In the diff from Step 4, look for: a permission check removed or moved after the work it guards; a new table, column, policy or grant that lets members (or anyone signed out) read or change more than before, above all `to anon` or `using (true)`; a new security definer function that does not turn the wrong caller away; a server function that hands names or addresses to a caller holding only the public key; anything people type shown as HTML or put into a link without an `http://` or `https://` check; a membership marked paid by anything but Stripe's verified webhook or an admin's Mark paid; a key, password, token or personal address anywhere; any change to `stripe-webhook`, `create-checkout`, `apply-checkout`, `invoices` or `password-link`. If nothing changed, say so.
   - **Not checked:** the members-only pages on the live site and what is in its database. Say so once in the summary under what was not checked.

   What to do with a security finding:

   - In the site's own code (`src/`, `scripts/`): fix it like any other bug in the Fix step, smallest change, one commit. The commit message and the pull request say what changed, never how it could have been used.
   - In the database rules or a server function (`supabase/migrations/`, `supabase/functions/`): do not change it (hard limit). Put it first in the summary with what is wrong and the exact SQL or code that would fix it. Do not open an issue: this repository is public.
   - A secret key committed to the repo: remove it from the file in your pull request, and put this first in the summary: the key must be replaced at its source today, because it stays in the public history.
   - Known gaps listed in `docs/security-baseline.md` are not findings. Mention one only if something about it changed.

6. **Dependencies.** The report gives the advisory count. Run `npm audit fix` (no `--force`). If it changes `package-lock.json`, rebuild; keep the change only if the build passes. Report what is left and how serious it is. If the count is the same as the last audit pull request reported, say "no new advisories".

7. **Standing corrections.** Search the code for the misspellings listed in CLAUDE.md (such as "famsy.org" and "famse.org") and correct them. Misspellings in database text (hubs, edited site text) you can only report.

8. **Fix.** For each real bug or security problem in the site's own code: find the cause, make the smallest fix, and prove it is gone by running `bash scripts/site-audit.sh` again. One commit per fix, with a plain message saying what was broken.

9. **Pull request.** If you fixed anything:
   - Look for an open pull request whose title starts with "Site audit". If one exists, add your fixes to it rather than opening a second one: push to its branch if you can, otherwise merge its branch into yours, open the new one, and close the old one with a comment pointing to the new one.
   - Title: `Site audit YYYY-MM-DD: <short list of fixes>`.
   - Body: what was broken, how you fixed it, and how you checked it, one short paragraph per fix, then the final `SITE AUDIT REPORT` block in a code block. Do not request a reviewer: the pull request is opened under AJ's own GitHub account (`jlanzardo-code`), and GitHub does not allow requesting review from the author. The summary's link is how AJ finds it.
   - Use the GitHub MCP tools; there is no `gh` CLI.

## The summary

Your last message is the summary. AJ gets it as a phone notification and by email, so it must stand on its own. Plain words, short sentences, no jargon, no bullet lists. Keep it under about 200 words. Every number in it comes from the report block of a run in this session.

Say, in this order:

- If the locked-doors check found anything OPEN: that first, naming what is open.
- If any check failed or did not run: that next, naming the check and the error.
- If anything else security-related was found (a committed key, a new ERROR-level advisor, a hole in a permission check): that next, in plain words, with the fix written out or the pull request link.
- What was checked, with the numbers: pages and widths, issues found, accessibility pages passed, save-guard cases passed, security checks passed, locked doors closed, new database advisor findings, tests passed, advisories.
- What you found and fixed, with the pull request link.
- Anything you found but could not or should not fix, and what AJ needs to do about it.
- What was not checked (members-only pages skipped, what is in the live database, outside links). Add the live headers if that row says "not run".

Only when the report's last line was `RESULT: ALL CHECKS RAN. Nothing found.` and steps 3 to 7 found nothing either (the advisor check ran and found nothing new), the summary is these two sentences, with the numbers from the report filled in:

"The site is clean. Build passed, <N> pages checked at desktop and phone widths and again with the database down, 0 issues; accessibility passed on <A> of <A> pages; <G> of <G> save-guard cases passed; <X> of <X> security checks passed and no new database advisor findings; all <L> private database checks closed; <T> of <T> membership tests passed; <D> dependency advisories (no new ones); <C> new commits reviewed."

If the build failed on `main`, lead with that: what failed, the error in a code block, and that nothing else was checked.
