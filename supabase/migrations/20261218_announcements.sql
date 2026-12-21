-- Announcement emails (AJ, 2026-12-18). Right after a new homepage slide is
-- saved, Admin asks "Email this announcement to the members?". Send goes out
-- through Resend's free Broadcasts (its own allowance, not the 100-a-day
-- limit) to current members: paid up, or within the 90-day grace window,
-- the same rule as is_current_member(). Members who opted out of the listserv
-- don't get it, and a member's special listserv address is used when set
-- (the same choices as get_listserv(); the listserv-only contacts are not
-- members and don't get it). Each slide goes out once. Editing a slide,
-- taking it down or letting it expire never sends anything.
--
-- Only the `announce` edge function (service role) writes here or reads the
-- recipients. Both are in locked-doors' PRIVATE list.

create table if not exists public.announcement_sends (
  id uuid primary key default gen_random_uuid(),
  spotlight_id uuid not null references public.spotlights(id) on delete cascade,
  kind text not null check (kind in ('test', 'broadcast')),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  sent_by uuid references public.profiles(id) on delete set null,
  recipients integer,
  broadcast_id text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

-- One email per slide: a second Send is refused while the first is going out
-- or once it went. A failed one can be sent again.
create unique index if not exists announcement_sends_once
  on public.announcement_sends (spotlight_id)
  where kind = 'broadcast' and status in ('sending', 'sent');

create index if not exists announcement_sends_recent on public.announcement_sends (created_at desc);

alter table public.announcement_sends enable row level security;

drop policy if exists "admins read announcement sends" on public.announcement_sends;
create policy "admins read announcement sends" on public.announcement_sends
  for select to authenticated using (public.is_admin());

revoke all on public.announcement_sends from anon, authenticated;
grant select on public.announcement_sends to authenticated;

create or replace function public.announcement_recipients()
returns table (email text, full_name text, grace boolean)
language sql
stable
security definer
set search_path = public
as $$
  with members as (
    select lower(trim(coalesce(nullif(trim(p.listserv_email), ''), p.email))) as email,
           p.full_name,
           greatest(
             p.expires_at,
             (select max(o.expires_at)
                from organization_members om
                join organizations o on o.id = om.organization_id
               where om.profile_id = p.id)
           ) as paid_through
      from profiles p
     where not coalesce(p.listserv_opt_out, false)
  )
  select distinct on (m.email) m.email, m.full_name, m.paid_through < current_date as grace
    from members m
   where m.paid_through is not null
     and m.paid_through + 90 >= current_date
     and m.email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   order by m.email, m.paid_through desc;
$$;

revoke execute on function public.announcement_recipients() from public, anon, authenticated;
grant execute on function public.announcement_recipients() to service_role;
