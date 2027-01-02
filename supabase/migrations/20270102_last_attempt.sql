-- Last-attempt email to lapsed members (AJ, 2027-01-02: "a reminder email for
-- everyone that has lapsed 3 months after as a last attempt to bring them
-- back"). The daily renewal-reminders function sends it once, 91 days after
-- the paid-through date: the first day the 90-day grace window (bylaws 2.05)
-- is over, so the email can truthfully say member access has ended.
--
-- NOT APPLIED until AJ approves the pull request. Apply this before deploying
-- the function.

-- -91 = 91 days after expiration. The unique constraints on reminder_log then
-- guarantee one per member or organization per paid-through date.
alter table public.reminder_log drop constraint if exists reminder_log_days_before_check;
alter table public.reminder_log add constraint reminder_log_days_before_check check (days_before in (90, 60, 30, 7, -91));

-- Who is due it on a given day. The window is a week (91 to 97 days past),
-- not one day, because nothing comes after this email: a send that failed, or
-- that ran into Resend's daily limit, goes out the next day. reminder_log
-- keeps anyone from getting it twice. People further back than that are never
-- emailed, so switching this on can't reach old records.
--
-- Left out:
--   * honorary members, and anyone without an email;
--   * a person seated by an organization that is paid up or in grace: they
--     still have access;
--   * a person paid up on another record. People renew with a different email
--     address and get a second record, so this matches the last name and a
--     first name that begins the other ("Rod" and "Rodney");
--   * an organization with another record of the same name that is paid up.
create or replace function public.lapsed_last_attempt(p_today date default current_date)
returns table (
  target text,
  id uuid,
  expires_at date,
  emails text[],
  full_name text,
  org_name text,
  org_kind text,
  dues_cents integer
)
language sql
stable
security definer
set search_path = public
as $$
  with people as (
    select p.*,
           lower(split_part(trim(p.full_name), ' ', 1)) as first_name,
           lower(regexp_replace(trim(p.full_name), '^.*\s', '')) as last_name
      from profiles p
  )
  select 'member'::text, p.id, p.expires_at, array[lower(trim(p.email))], p.full_name,
         null::text, null::text, public.dues_cents(p.tier)
    from people p
   where p.expires_at between p_today - 97 and p_today - 91
     and nullif(trim(p.email), '') is not null
     and coalesce(p.tier, 'active') <> 'honorary'
     and not exists (
       select 1 from organization_members om
         join organizations o on o.id = om.organization_id
        where om.profile_id = p.id and o.expires_at + 90 >= p_today)
     and not exists (
       select 1 from people q
        where q.id <> p.id
          and q.expires_at >= p_today
          and q.last_name = p.last_name
          and p.first_name <> '' and q.first_name <> ''
          and (starts_with(q.first_name, p.first_name) or starts_with(p.first_name, q.first_name)))
  union all
  select 'organization'::text, o.id, o.expires_at, e.emails, c.full_name,
         o.name, o.kind, public.dues_cents(o.kind)
    from organizations o
    left join profiles c on c.id = o.coordinator_id
    cross join lateral (
      select array_agg(distinct lower(trim(x))) as emails
        from unnest(array[c.email, o.contact_email]) x
       where nullif(trim(x), '') is not null
    ) e
   where o.expires_at between p_today - 97 and p_today - 91
     and e.emails is not null
     and not exists (
       select 1 from organizations q
        where q.id <> o.id
          and q.expires_at >= p_today
          and lower(regexp_replace(trim(q.name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(o.name), '\s+', ' ', 'g')))
$$;

-- Member names and addresses: the edge function (service role) only. In
-- locked-doors' PRIVATE list.
revoke all on function public.lapsed_last_attempt(date) from public, anon, authenticated;
grant execute on function public.lapsed_last_attempt(date) to service_role;
