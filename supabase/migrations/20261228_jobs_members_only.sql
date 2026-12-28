-- 2026-12-28, AJ: the job board's listings are for current members only, in
-- the database as well as on the page. The Jobs page has been members-only
-- since 2026-10-13 (MembersOnly in App.tsx), but the table's SELECT policy
-- still let anyone with the public key read every live job.
--
-- Now a signed-in current member (own dues, an organization seat, or the
-- 90-day grace window: is_current_member()) reads unexpired, unhidden jobs;
-- admins read everything, as before. Visitors get nothing.
--
-- The policy is for authenticated only. is_current_member() is not
-- executable by anon, and a policy that calls it for anon makes every anon
-- request fail with 42501 (the 2026-09-23 breakage, 20260923_is_admin_anon.sql).
-- With no policy for anon, and no SELECT grant, anon is simply refused.
--
-- Unaffected: the weekly sweep (job_sweep_state / job_sweep_apply) and
-- member_add_job() are security definer; the admin screens pass is_admin().
-- Applied to the FAEMSE WEBSITE project on 2026-12-28.

drop policy if exists "jobs are public until expired" on public.jobs;
drop policy if exists "members read jobs until expired" on public.jobs;
create policy "members read jobs until expired" on public.jobs
  for select to authenticated
  using (
    ((expires_on >= current_date) and not hidden and (select public.is_current_member()))
    or (select public.is_admin())
  );

revoke select on public.jobs from anon;
