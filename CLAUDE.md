# Notes for Claude

## Standing corrections

- **"famsy.org" means faemse.org.** The board drafts by voice, and
  voice-to-text turns the domain into "famsy.org", "famse.org" and similar.
  Wherever a misspelled version appears (site text, drafts the board hands
  over, the program hubs in the `admin_documents` table), correct it to
  faemse.org without asking, and mention the fix in your reply. Board
  request, 2026-10-13.

## Program hubs (`admin_documents`, shown at /hubs)

- Members-only content; admins edit. The hub text lives only in the
  database, never in this public repository.
- Leave out each draft's "How to use this hub" section, the italic
  "Companion hub to ..." paragraph under the title, and the "Draft for
  faemse.org · <date> · @<name>" byline when loading or updating a hub
  (board decisions, 2026-10-13). Section numbers on the site are
  generated, so nothing needs renumbering by hand.
- Each draft's "Maintenance notes" section stays in the text: the site shows
  it to admins only (`forViewer` in `src/lib/hubs.ts`).
- Once a month (the 1st) a scheduled session follows
  `.claude/skills/hub-check/SKILL.md`: it checks every fact in the five hubs
  against the official sources (AJ, 2026-11-07). Since 2026-12-28 its fixes
  go in by themselves (AJ: "I want it to make the changes because it's
  coming from the official site"): `hub_check_apply_one()` puts a fix into
  the hub when its source and every link it adds are on the official sites
  (`hub_check_official()`), the hub editor's rules wouldn't change its
  wording, and the text it replaces is there exactly once
  (`supabase/migrations/20261228_hub_check_applies.sql`). Anything else waits
  for an admin, with the reason. Every change stays in `hub_check_items`
  with what it replaced and its source; Admin → Program hubs → Monthly hub
  check lists them with Undo (refuses if that passage was edited since), and
  the check never makes an undone or dismissed change again. Each run sets
  `admin_documents.reviewed_on` for the hubs it finished, which the cards
  and hub pages show as "Last reviewed <date>" (`lastReviewed()` in
  `src/lib/hubCheck.ts`); there is no "Draft" label. Admin's Apply and Undo
  use the hub editor's rules (`swapOnce()`, tested in
  `tests/hubCheck.test.ts`) and refuse if the hub changed since it was read.
  The check reads and writes only through the `hub-check` edge function
  (same key as the sweeps), which calls only `hub_check_state()` and
  `hub_check_apply()`; those write only the hubs' body and `reviewed_on`,
  `hub_check_items` and `hub_check_runs` (both in locked-doors' PRIVATE
  list). Keep it that way. A change to the official-site list changes
  `hub_check_official()` and the skill's list together.
- The hubs always say what the official sites say now (AJ, 2026-12-29:
  "I want everything to always reflect what is currently on their websites
  because it's coming from them"). The check checks the hubs against the
  newest version of each document they cite, and when official documents
  disagree, the governing one wins: the statute and rule text for Florida;
  for CAAHEP and CoAEMSP, the Standards, Interpretations and Policies and
  Procedures Manual over FAQs and guides; newer over older. A
  couldn't-verify note is only for a true tie or a document it couldn't
  read (rule 8 in the skill).
- Nothing the check leaves for an admin sits unseen (AJ, 2026-12-28, after
  83 items waited two months with none applied): Admin's menu shows a red
  count on Program hubs while anything waits, and each monthly phone
  summary opens with what is still waiting from earlier checks and how old
  it is.
- Admins edit hubs themselves in Admin → Program hubs, which applies the two
  rules above and the faemse.org spelling fix on every save
  (`src/lib/hubDraft.ts`, tested in `tests/hubDraft.test.ts`). A change to
  these rules changes that file and its tests too.

## Flyers and PDFs on homepage slides (AJ, 2026-12-14 and 12-15)

- Every announcement that comes with a flyer or a PDF (a contest flyer, the
  EMSAC meeting schedule) shows it in place of the Florida map while its
  slide is up; the map comes back with the next slide. `spotlights.flyer_url`
  is the picture and `flyer_link` where a tap goes (the PDF itself; blank
  opens the picture). Rules in `flyerTarget()` in `src/lib/slideBody.ts`,
  tested in `tests/slideBody.test.ts`; the database takes only a web address
  or a file on this site (`spotlights_flyer_url_check`, `_link_check`).
- A PDF can't show as a picture: save the page that matters (for a meeting
  schedule, the day FAEMSE meets) as a JPG in `public/flyers/` and put the
  PDF's address in `flyer_link`. Admins can upload a picture in Admin →
  Homepage spotlights → Flyer.
- When a slide's button moves to a different link and the flyer was that
  link's PDF, the database takes the flyer off (`spotlights_flyer_follows_link`,
  `supabase/migrations/20261215_spotlight_flyer_link.sql`), so a revised
  schedule never shows the old page. The monthly meeting sweep can't add
  pictures; its summary says when a new schedule's picture needs adding.

## Announcement emails (AJ, 2026-12-18)

- Right after a new homepage slide is published in Admin, the site asks
  "Email this announcement to the members?" (Send or Not now, with a
  preview and "Send me a test first"). Editing a slide, taking it down or
  letting it expire never sends anything, and the sweeps' slides never send
  by themselves. A slide that shows today and hasn't gone out has an "Email
  members" button on its row. Each slide goes out once (the
  `announcement_sends_once` index). Prompt: `src/components/admin/AnnouncePrompt.tsx`.
- Members only: paid up or within the 90-day grace window (the
  `is_current_member()` rule), minus listserv opt-outs, to the member's
  listserv address when one is set; not the listserv-only contacts
  (`announcement_recipients()`, `supabase/migrations/20261218_announcements.sql`).
  A change to the membership terms changes this function too.
- Sent as a Resend Broadcast by the `announce` edge function: free (up to
  1,000 contacts) and outside the 100-emails-a-day limit, so it never
  crowds out password links. It needs a full-access Resend key in the
  `RESEND_BROADCAST_KEY` secret (the site's `RESEND_API_KEY` is send-only).
  Each send first makes Resend's "FAEMSE members" segment match the current
  members; only email addresses go to Resend, no names. Its unsubscribe link
  stops announcements only. A test goes to the admin alone through the
  "FAEMSE announcement test" segment, five a day.
- The email is built in `supabase/functions/announce/email.ts`, which copies
  the slide-text rules from `src/lib/slideBody.ts` (an edge function can't
  import the site's code); `tests/announce.test.ts` checks the copies agree,
  so a change to one changes both. Its button opens
  `faemse.org/?slide=<id>`: the homepage starts on that slide and holds it
  (`src/lib/announce.ts`).
- `announcement_sends` and `announcement_recipients()` are in locked-doors'
  PRIVATE list. The function's `check` action also takes the sweep key and
  answers only whether the Resend key can run Broadcasts.

## Member resources on hold (AJ, 2026-12-28)

- The Q&A archive, teaching videos, member library and committees aren't
  running yet. They are hidden, not deleted: `memberResources` in
  `src/content/data.ts` has a switch for each. While off, the membership
  cards, the homepage's reasons to join and the FAQ leave them out, and say
  "serve on future committees". When AJ says one has started, set its
  switch to true. Wording in `tierPerks()`, `homeReasons()` and
  `involvedWays()`, tested in `tests/memberResources.test.ts`.

## Membership rules have tests

- `tests/membership.test.ts` pins down the membership date rules the
  portal shows: the paid-through date, the 90-day grace window (bylaws 2.05),
  and current / grace / lapsed. Any change to a membership term updates
  those tests in the same change, and `npm test` must pass before it is
  pushed. The nightly site audit runs them; a failing test means the code or
  the rule is wrong, never that the test should be loosened to pass.
- The same rules also live in the database (`is_current_member()` and
  `announcement_recipients()`) and the renewal reminders
  (`supabase/functions/renewal-reminders`). A change to a term changes all
  four.
- Seats per organization, the coordinator included: institutional 5,
  corporate 3 (board, 2026-11-04: the person who pays plus two; corporate
  seats never vote). The database enforces them (`org_seat_cap()`); the same
  numbers are in `seatCap()`/`repRows()` in `src/lib/portal.ts` (pinned in
  `tests/membership.test.ts`), `stripe-webhook` and `renewal-reminders`. A
  change to a seat count changes all four.

## Last-attempt email to lapsed members (AJ, 2027-01-02)

- Anyone, person or organization, who still hasn't renewed gets one last
  email 91 days after the paid-through date: about 3 months, and the first
  day the 90-day grace window is over, because the email says member access
  has ended. The daily `renewal-reminders` job sends it, once
  (`reminder_log.days_before` = -91), and the Renewal reminder emails switch
  holds it too. `lapsed_last_attempt()` decides who and leaves out honorary
  members, people seated by a current organization and people paid up on
  another record (`supabase/migrations/20270102_last_attempt.sql`, in
  locked-doors' PRIVATE list). It looks back one week only, so a failed send
  is tried again and old records are never emailed.
- The wording is in `supabase/functions/renewal-reminders/lastAttempt.ts`,
  tested in `tests/lastAttempt.test.ts`. A change to the grace window or a
  seat count changes it too.

## Editors never save a record that didn't load

- The hub editor and the member profile form show their fields, and Save
  sends anything, only after that record has loaded (`src/lib/loadGuard.ts`,
  tested in `tests/loadGuard.test.ts`). A failed or missing read shows an
  error with Try again; nothing is saved. `update_my_profile` writes all
  five values as given, so the page is the only guard. `scripts/save-guards.mjs`
  drives both screens with the database played (nightly, in the site audit).
  A new editor that loads one record before saving follows the same rule.

## Password links

- Every email with a password link (`password-link`, `stripe-webhook`) links
  to `faemse.org/set-password?token_hash=…&type=recovery`, built from
  `generateLink`'s `hashed_token`, never its `action_link` (AJ, 2026-11-10).
  The page spends the one-time code only when the person presses "Set my
  password" (`src/pages/SetPassword.tsx`). Microsoft 365's link scanner opens
  every link in an email and used up the old `/verify` links before members
  clicked. A new email with a password link follows the same rule.

## Pay by invoice (AJ, 2026-11-30)

- The membership form offers "Pay by invoice (check)" beside the card
  payment; the portal's renewal card links to it. The application is saved as
  usual, then the `invoices` edge function makes the invoice
  (`create_invoice()`, `supabase/migrations/20261130_invoices.sql`) and emails
  it to the applicant and the billing email. The page
  `faemse.org/invoice?t=<token>` shows it, and once paid, the receipt
  (`get_invoice()` answers only for the 32-character token).
- Due on receipt. Checks are payable to the legal name on the bank account,
  Florida Association of Emergency Medical Services Educators, Inc., mailed to
  7901 4th St N #9219, St. Petersburg, FL 33702. Payee, address and EIN live
  in `invoice_settings` (Admin → Inbox → Invoices → Invoice details), never in
  this repository. No W-9 on the invoice until the tax status is cleared up.
- A first-time member gets no login or access until an admin presses Mark
  paid; a renewing member keeps access through the paid-through date plus the
  90-day grace window. Mark paid makes the logins and seats people as a card
  payment does (`complete_invoice()` runs the same
  `complete_paid_application` / `complete_paid_org_application`, and the
  function copies stripe-webhook's login steps: a change to one changes the
  other), records the payment as a check, and asks "Send a receipt now?"; a
  paid row keeps Send receipt for later, to any address. No board email on
  Mark paid. Open invoices stay open until voided (`admin_void_invoice()`).
- `create_invoice()` refuses after 3 invoices in an hour or 5 in a day: with
  the board's application notice that is at most 20 emails a day.
- `invoices` and `invoice_settings` are in locked-doors' PRIVATE list. The
  shared rules are in `src/lib/invoices.ts`, tested in `tests/invoices.test.ts`.

## Database access rules

- `scripts/locked-doors.mjs` (run nightly by the site audit) checks that an
  outsider gets nothing from the private tables. When a migration adds a
  table or function that holds member data, add it to that script's PRIVATE
  list in the same change.

## Board addresses and what functions hand back (security review, 2026-11-20)

- The board's email addresses live only in the `NOTIFY_TO` secret
  (comma-separated, Supabase → Edge Functions → Secrets), never in code: this
  repository is public. notify-board, stripe-webhook, password-link and
  renewal-reminders read it for board emails and for the reply-to on member
  emails. Without it notify-board answers 500 and the others log an error.
- A function anyone can call with the public anon key (renewal-reminders)
  answers with counts only, never member addresses or names.
- The contact form: anonymous visitors and signed-in people can both send
  it; the database refuses a message once 10 arrived in the last hour or 20
  in the last day (`contact_messages_cap()`,
  `supabase/migrations/20261120_contact_messages_limits_2.sql`).
- Email goes through Resend's free plan: 100 emails a day for everything
  (password links, renewal reminders, board notices, receipts), and an email
  to both board members counts twice (AJ, 2026-11-20). A change that sends
  more mail, or raises the contact cap, keeps the day's total well under 100.

## Weekly job sweep (Job board)

- Every job on the board has a link to apply, whoever adds it: the sweep, a
  member, or the board by hand in Admin (board, 2026-11-06). The database
  refuses a job without one (`jobs_apply_url_check`); the forms say so
  (`applyLinkProblem()` in `src/lib/jobs.ts`, tested in `tests/jobs.test.ts`).

- Once a week a scheduled session follows `.claude/skills/job-sweep/SKILL.md`:
  it finds Fire/EMS, EMS and EMS education jobs in Florida and posts them on
  the Job board by itself (board, 2026-11-06). Jobs that closed come down.
- The sweep never gets database access. It writes only through the
  `job-sweep` edge function (its own key, header `x-sweep-key`), which calls
  only `job_sweep_state()` and `job_sweep_apply()`
  (`supabase/migrations/20261106_job_sweep.sql`). Those touch only jobs with
  source = sweep and the `job_sweep_runs` log. Keep it that way.
- It reads pages only through `scripts/job-sweep/fetch.mjs`, which obeys
  robots.txt (`scripts/job-sweep/robots.mjs`, tested in
  `tests/robots.test.ts`) and never reads job aggregators or
  governmentjobs.com. Never add a way around a block.
- The Job board has three tabs, Fire/EMS first, then EMS and Education, and
  no All tab. On each tab an employer's openings share one card with a
  dropdown, matched by employer name (`groupByEmployer()` in
  `src/lib/jobs.ts`, tested in `tests/jobs.test.ts`), so the sweep writes one
  name per employer. Members reach it from Jobs in the main menu; visitors
  don't see that link, and the portal has no jobs tab (board, 2026-11-06).
- The listings are members-only in the database too (AJ, 2026-12-28): only
  signed-in current members (`is_current_member()`) and admins can read
  `jobs`; visitors are refused (`supabase/migrations/20261228_jobs_members_only.sql`,
  in locked-doors' PRIVATE list). The read policy is for `authenticated`
  only, because anon can't run `is_current_member()` and a policy that calls
  it for anon breaks every anon request (2026-09-23). The sweep and
  `member_add_job()` go through their own functions and aren't affected.
- Hiring announcements count (AJ, 2026-11-10): a department that announces
  the day its next hiring window opens goes on the board before it opens,
  with `jobs.opens_on`; the card says "Applications open <date>" until then
  (`opensLater()` in `src/lib/jobs.ts`, tested in `tests/jobs.test.ts`). The
  sweep posts one only when the employer's page, or the testing-service
  posting it names (National Testing Network), gives that day; the board
  can set it by hand in Admin. The link is the application page even before
  the window opens; with none yet, it is the announcement and the card says
  "Application link TBA" (`jobs.apply_link_tba`, `applyKind()`), and the
  sweep checks weekly and swaps in the application page once it appears.
- The sweep doesn't rely on general searches alone (AJ, 2026-11-11). Every
  run reads National Testing Network's Florida openings
  (`fetch.mjs --full`), then checks every agency on the watch list,
  `.claude/skills/job-sweep/agencies.md`, by name, then runs the general
  searches. Employers AJ hears are hiring go at the top of that list ("The
  board's list") and get a line each in the summary until the board takes
  them off. Each run records how hard it looked (searches, agencies
  checked, NTN openings) in `job_sweep_runs`, shown in Admin.
- A sweep job comes down when the sweep shows it closed (closed list, 404,
  closing date passed) or after 4 complete runs in a row without it, about
  a month; an open-until-filled job stays up 5 weeks past its last sighting
  (`supabase/migrations/20261111_job_sweep_keep.sql`). A page the sweep
  couldn't read is never a reason to take a job down.
- Job fairs and recruiting events stay off both the Job board and the
  calendar for now, but the job sweep reads their pages and flyers for the
  real application dates and posts those jobs (AJ, 2026-11-10).
- Admins hide a sweep job in Admin → Site content → Weekly job sweep; the
  sweep never posts a hidden job again. Jobs the board posts by hand
  (source = board) are never touched by the sweep.
- Signed-in current members add jobs from the Job board themselves
  (`member_add_job()`, five a day, source = member) with the link to apply,
  the title and the employer; the type is optional. They post right away as
  "Shared by a member", marked "details coming"; the weekly sweep reads each
  link, fills in the details and type (`member_updates`), and takes closed
  ones down. Who added each one is in `job_submissions`, admins only (in
  locked-doors' PRIVATE list), and never shown on the board.

## Weekly event sweep (calendar)

- Events can run several days: `events.ends_on` is the last day (optional).
  The Events page and the "On the board" strip show the range ("04–08 JAN
  2027") and keep an event upcoming until its last day (`eventDates()` in
  `src/lib/eventDates.ts`, tested in `tests/eventDates.test.ts`; board,
  2026-11-06).
- The same Sunday session runs `.claude/skills/event-sweep/SKILL.md` after
  the job sweep (board, 2026-11-06). By itself it fills in dates and places
  that were TBA and moves past events to next year's dates once posted. New
  events only become suggestions that an admin adds, edits first or
  dismisses in Admin → Site content → Weekly event sweep. Conferences people
  can go to, educator conferences first; never courses, classes, webinars
  or exams on their own (AJ, 2026-11-06). The one exception is CoAEMSP: its
  in-person accreditation workshops count, as does ACCREDITCON.
- Every change it makes is in `event_sweep_changes` with what it replaced;
  admins undo one with `admin_undo_event_sweep_change()`, which refuses if
  the event was edited since, and the sweep never makes an undone change
  again. It never changes an event tagged "Meeting" (a FAEMSE membership
  meeting is the board's call; only the monthly meeting sweep below fills in
  their day, time and room).
- Like the job sweep it has no database access: it writes only through the
  `event-sweep` edge function (same key and header as the job sweep), which
  calls only `event_sweep_state()` and `event_sweep_apply()`
  (`supabase/migrations/20261106_event_sweep.sql`). Those touch only events'
  dates, place, wording and title, `event_suggestions`, the change log and
  `event_sweep_runs`. Keep it that way. Its tables are in locked-doors'
  PRIVATE list.

## Monthly meeting sweep (homepage meeting slide)

- FAEMSE's statewide meetings happen during the state EMS Advisory Council's
  (EMSAC) meetings, posted on flemsac.org/meetings with a schedule PDF on
  floridahealth.gov. The homepage's meeting slide (`spotlights.meeting_slide`)
  shows the day, time and room with a "See the meeting schedule" button to
  the state's PDF, comes down after the last day of the meetings
  (`expires_on`), and a "to be announced" meeting slide takes over the next
  day (AJ, 2026-11-13). Never two meeting slides on the same day: the
  database refuses it.
- Once a month a scheduled session follows `.claude/skills/meeting-sweep/SKILL.md`.
  When the state's schedule lists FAEMSE it updates the meeting slide, adds
  the next "to be announced" slide, and fills in the calendar's "Meeting"
  entry (or adds one) by itself (AJ chose this over admin approval,
  2026-11-13). Every change is in `meeting_sweep_changes` with what it
  replaced; admins undo one in Admin → Site content → Monthly meeting sweep
  (`admin_undo_meeting_sweep_change()`, refuses if the slide or event was
  edited since), and the sweep never makes an undone change again.
- Like the other sweeps it has no database access: it writes only through
  the `meeting-sweep` edge function (same key and header), which calls only
  `meeting_sweep_state()` and `meeting_sweep_apply()`
  (`supabase/migrations/20261113_meeting_sweep.sql`). Those touch only the
  meeting slides, events tagged "Meeting", `meeting_sweep_changes` and
  `meeting_sweep_runs` (both in locked-doors' PRIVATE list). The slide's
  button may only open floridahealth.gov, flemsac.org or /events. Keep it
  that way.
