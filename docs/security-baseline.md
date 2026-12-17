# Security baseline

The daily site audit (`.claude/skills/site-audit/SKILL.md`, Security review step) reads Supabase's security advisors for the FAEMSE project (`iybsnqcffrhzhdpyoaqt`) and compares them with this list. Everything here was read and is how the site is meant to work. Anything the advisors report that is not here is a new finding.

Reviewed 2026-12-16 against the migrations in `supabase/migrations/`. The advisors showed no errors, 34 warnings and 3 notes that day; all are listed below.

This repository is public. This file lists what is accepted and why. It never describes an unfixed problem in a way that tells someone how to use it; those go to AJ in the audit's summary.

## Accepted advisor findings

| Lint | Object | Why it is fine |
| --- | --- | --- |
| 0008 Row-level security on, no policy | `password_link_log`, `reminder_log`, `site_settings` | Only the server functions and the owner-rights database functions read and write these. With no policy, nobody else can. Pages read the settings through `get_settings()`. |
| 0028 Public can run a SECURITY DEFINER function | `get_qa_index()` | The index of published Q&A entries: date, topic and question only. |
| 0028 Public can run a SECURITY DEFINER function | `get_video_index()` | The index of teaching videos: date, topic, title, presenter and minutes only. |
| 0028 Public can run a SECURITY DEFINER function | `get_settings()` | Six on/off switches the pages need before sign-in: online dues, and whether the reminders and each sweep are paused. Nothing else from `site_settings`. |
| 0028 Public can run a SECURITY DEFINER function | `get_invoice(text)` | Answers only for an invoice's 32-character token, which is in the link emailed to the person paying, and returns that one invoice. |
| 0028 Public can run a SECURITY DEFINER function | `is_admin()` | Answers whether the caller is an admin. Open to signed-out visitors on purpose (`20260923_is_admin_anon.sql`), because access rules call it. |
| 0029 Signed-in users can run a SECURITY DEFINER function | `admin_apply_hub_item`, `admin_decide_event_suggestion`, `admin_link_board_seat`, `admin_record_org_payment`, `admin_record_payment`, `admin_set_hub_item`, `admin_set_settings`, `admin_undo_event_sweep_change`, `admin_undo_hub_item`, `admin_undo_meeting_sweep_change`, `admin_update_profile`, `admin_void_invoice` | Each one stops with "Admins only" unless `is_admin()` says yes. `scripts/security.mjs` checks every `admin_` function for this each day. |
| 0029 Signed-in users can run a SECURITY DEFINER function | `admin_list_payments()`, `get_listserv()`, `get_voting_roll()` | Each returns rows only when `is_admin()` is true. |
| 0029 Signed-in users can run a SECURITY DEFINER function | `get_directory()` | Returns rows only to current members (`is_current_member()`). |
| 0029 Signed-in users can run a SECURITY DEFINER function | `member_add_job(jsonb)` | Current members only, five a day. |
| 0029 Signed-in users can run a SECURITY DEFINER function | `is_current_member()`, `is_org_member(uuid)`, `my_organizations()` | Each answers only about the person calling (`auth.uid()`). |
| 0029 Signed-in users can run a SECURITY DEFINER function | `get_invoice(text)`, `get_qa_index()`, `get_settings()`, `get_video_index()`, `is_admin()` | Same reasons as the 0028 rows. |
| 0029 Signed-in users can run a SECURITY DEFINER function | `admin_list_members()`, `admin_set_member(...)`, `ensure_profile()`, `update_my_profile(...)` | Made before this repository kept migrations, so their definitions are not here to read (first known gap below). Listed so the audit does not report them every day; not read for this baseline. |

When the audit finds a new advisor finding that is plainly how the site is meant to work (for example a new admin function that stops non-admins first, or a new members-only read), it adds a row here in its pull request with the reason. AJ approves it by merging.

## Known gaps the audit does not fix

These are decisions for the board, not bugs. The audit mentions them only if something about them changes.

- The first tables and functions were made in Supabase before this repository kept migrations: the `profiles` table, `is_admin()`, `ensure_profile()`, `update_my_profile()`, `admin_list_members()` and `admin_set_member()`. The repository cannot rebuild them or show their rules, and `scripts/security.mjs` cannot read them. They are covered only by the live checks (the advisors and locked doors). One migration that records them as they stand today would close this.
- The site is served by GitHub Pages, which cannot send custom security headers. The four in `netlify.toml` apply only after the planned move. The audit reports what the live site sends and does not count a missing header until `LIVE_HEADERS_REQUIRED` is set to 1 in `scripts/site-audit.sh`.
- No Content-Security-Policy is written yet. It has to list Supabase, Stripe and the fonts, and a wrong one breaks sign-in and checkout, so it should be added and tested by hand at the move.
