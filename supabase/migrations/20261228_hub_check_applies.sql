-- The monthly hub check makes its fixes itself (AJ, 2026-12-28: "I want it
-- to make the changes because it's coming from the official site").
--
-- Until now each fix waited in Admin → Program hubs for an admin to apply.
-- From here on, hub_check_apply() puts each new fix into the hub as it
-- arrives, the way the meeting sweep updates the homepage slide:
--
--   * Every change stays in hub_check_items with the text it replaced, the
--     new text, why, and the official page it came from. Admin lists them
--     under "Changes made", each with Undo (admin_undo_hub_item(), which
--     refuses if that passage was edited since), and the check never makes
--     an undone change again (hub_check_apply skips a finding it has seen
--     before, in any status).
--   * A fix goes in by itself only if its source and every link it adds are
--     on the official sites the check uses (hub_check_official()), and the
--     hub editor's rules (src/lib/hubDraft.ts) wouldn't change its wording.
--     Anything else waits for an admin, as before, with the reason in
--     held_because. Couldn't-verify notes always wait.
--   * The text it replaces must still be in the hub exactly once.
--
-- Each run also records the day it reviewed each hub (admin_documents.
-- reviewed_on), which the hub cards and pages show as "Last reviewed".
--
-- The session still has no database login and still goes through the
-- hub-check edge function, which still calls only hub_check_state() and
-- hub_check_apply(). Those now also write the hubs' body and reviewed_on,
-- and nothing else. The hub text is members-only and never goes into the
-- public repository.

-- ---------------------------------------------------------------------------
-- 1. New columns.
alter table public.admin_documents add column if not exists reviewed_on date;

alter table public.hub_check_items add column if not exists applied_by text;
alter table public.hub_check_items add column if not exists held_because text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hub_check_items_applied_by_check') then
    alter table public.hub_check_items add constraint hub_check_items_applied_by_check
      check (applied_by is null or applied_by in ('check', 'admin'));
  end if;
end $$;
update public.hub_check_items set applied_by = 'admin' where status in ('applied', 'undone') and applied_by is null;

alter table public.hub_check_runs add column if not exists applied integer not null default 0;
alter table public.hub_check_runs add column if not exists held integer not null default 0;

-- The hubs were last reviewed by the latest run, which checked all five.
update public.admin_documents d
   set reviewed_on = (select (r.ran_at at time zone 'America/New_York')::date from public.hub_check_runs r order by r.ran_at desc limit 1)
 where d.reviewed_on is null
   and (select r.hubs_checked from public.hub_check_runs r order by r.ran_at desc limit 1) >= (select count(*) from public.admin_documents);

-- The cards showed each draft's date ("Draft of Oct 6, 2026.") at the end of
-- the summary; "Last reviewed" replaces it (AJ, 2026-12-28).
update public.admin_documents
   set summary = regexp_replace(summary, '\s*Draft of [A-Z][a-z]+\.? \d{1,2}, \d{4}\.?\s*$', '')
 where summary ~ 'Draft of [A-Z][a-z]+\.? \d{1,2}, \d{4}\.?\s*$';

-- ---------------------------------------------------------------------------
-- 2. What may go in by itself.

-- The official sites the check reads (.claude/skills/hub-check/SKILL.md),
-- plus this site. A subdomain counts (www.floridahealth.gov).
create or replace function public.hub_check_official(p_url text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(bool_or(x.h = d or x.h like ('%.' || d)), false)
    from (select lower(substring(coalesce(p_url, '') from '^https?://([^/:?#\s]+)(?::\d+)?(?:[/?#]|$)')) as h) x,
         unnest(array['coaemsp.org', 'accreditcon.org', 'caahep.org', 'nremt.org', 'floridahealth.gov', 'flrules.org',
                      'flsenate.gov', 'leg.state.fl.us', 'fldoe.org', 'faemse.org']) as d
   where x.h is not null;
$$;

-- Why a fix has to wait for an admin, or null when it can go in. The last
-- test mirrors cleanHubDraft() in src/lib/hubDraft.ts: a fix whose wording
-- the hub editor would change waits, so the hub never holds text the
-- editor wouldn't have saved.
create or replace function public.hub_check_hold_reason(p_text text, p_source text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  m text[];
begin
  if not public.hub_check_official(p_source) then
    return 'Its source is not one of the official sites, so it waits for you.';
  end if;
  for m in select regexp_matches(p_text, '(https?://[^\s)\]>"''<]+)', 'gi') loop
    if not public.hub_check_official(m[1]) then
      return 'It adds a link outside the official sites (' || left(m[1], 120) || '), so it waits for you.';
    end if;
  end loop;
  for m in select regexp_matches(p_text, '\]\(\s*([^)\s]*)', 'g') loop
    if m[1] !~* '^(https?://|/|#)' then
      return 'It adds a link that is not a web address, so it waits for you.';
    end if;
  end loop;
  if p_text ~ E'\r' or p_text ~ E'\n\n\n' then
    return 'Its line breaks are not the hub''s, so it waits for you.';
  end if;
  if p_text ~* '\yfam[sz][a-z]{0,3}\.org\y'
     or p_text ~* '(?n)^#{1,6}\s*how to use this hub\y'
     or p_text ~* '(?n)^\s*[*_]+\s*companion hub to\y'
     or p_text ~* '(?n)^\s*[*_]*\s*draft for faemse\.org' then
    return 'The hub editor''s rules would change its wording, so it waits for you.';
  end if;
  return null;
end $$;

-- Put one waiting fix into its hub: the replaced text must be there exactly
-- once. Returns null when it went in, or the reason it is still waiting
-- (also saved on the item). p_text is an edited version, for an admin.
create or replace function public.hub_check_apply_one(p_id uuid, p_text text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i hub_check_items%rowtype;
  v_to text;
  v_body text;
  v_new text;
  v_reason text;
begin
  select * into v_i from hub_check_items where id = p_id for update;
  if not found then return 'That item is gone.'; end if;
  if v_i.status <> 'waiting' or v_i.kind = 'unverified' then return 'That item was already ' || v_i.status || '.'; end if;
  v_to := coalesce(p_text, v_i.replace_text);
  if coalesce(btrim(v_to), '') = '' then
    v_reason := 'The new text is empty.';
  else
    v_reason := public.hub_check_hold_reason(v_to, v_i.source_url);
  end if;
  if v_reason is null then
    select body into v_body from admin_documents where slug = v_i.hub_slug for update;
    if public.hub_check_count(v_body, v_i.find_text) <> 1 then
      v_reason := 'The text it replaces is not in the hub exactly once any more, so it waits for you.';
    end if;
  end if;
  if v_reason is not null then
    update hub_check_items set held_because = v_reason where id = p_id;
    return v_reason;
  end if;

  v_new := overlay(v_body placing v_to from strpos(v_body, v_i.find_text) for length(v_i.find_text));
  -- The hub editor's whitespace rules (cleanHubDraft): no more than one
  -- blank line in a row, nothing before or after.
  v_new := btrim(regexp_replace(v_new, E'\n{3,}', E'\n\n', 'g'), E' \t\n');
  update admin_documents set body = v_new, updated_at = now() where slug = v_i.hub_slug;
  update hub_check_items
     set status = 'applied', decided_on = (now() at time zone 'America/New_York')::date, decided_by = auth.uid(),
         applied_text = v_to, applied_by = case when auth.uid() is null then 'check' else 'admin' end, held_because = null
   where id = p_id;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- 3. What the check sends back, now applied as it arrives.
--
-- payload: {
--   hubs_checked, facts_checked: numbers,
--   hubs_reviewed: the slugs of the hubs it finished (optional; without it,
--                  all of them when hubs_checked covers every hub),
--   items: [{ hub_slug, section, kind, why, find_text, replace_text, source_url }],
--   notes: one short line
-- }
-- A fix's find_text must appear exactly once in that hub as it is now, or it
-- is skipped (counted). The same finding as before, in any status, is
-- skipped, so an undone or dismissed fix never comes back. A malformed entry
-- rejects the whole payload so the check can fix it and send again.
create or replace function public.hub_check_apply(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_slug text;
  v_kind text;
  v_section text;
  v_why text;
  v_find text;
  v_replace text;
  v_source text;
  v_body text;
  v_id uuid;
  v_reason text;
  v_reviewed text[];
  v_bad text;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_applied int := 0;
  v_held int := 0;
  v_unverified int := 0;
  v_skipped int := 0;
  v_skips text[] := array[]::text[];
  v_holds text[] := array[]::text[];
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'Payload must be a JSON object'; end if;
  if jsonb_typeof(coalesce(payload -> 'items', '[]'::jsonb)) <> 'array' then raise exception 'items must be a list'; end if;
  if payload ? 'hubs_reviewed' then
    if jsonb_typeof(payload -> 'hubs_reviewed') <> 'array' then raise exception 'hubs_reviewed must be a list of hub slugs'; end if;
    select array_agg(x) into v_reviewed from jsonb_array_elements_text(payload -> 'hubs_reviewed') x;
    select r into v_bad from unnest(coalesce(v_reviewed, array[]::text[])) r where not exists (select 1 from admin_documents d where d.slug = r) limit 1;
    if v_bad is not null then raise exception 'No hub %', v_bad; end if;
  elsif coalesce((payload ->> 'hubs_checked')::int, 0) >= (select count(*) from admin_documents) then
    select array_agg(slug) into v_reviewed from admin_documents;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(payload -> 'items', '[]'::jsonb)) loop
    v_slug := coalesce(v_item ->> 'hub_slug', '');
    v_kind := coalesce(v_item ->> 'kind', '');
    v_section := left(trim(coalesce(v_item ->> 'section', '')), 200);
    v_why := trim(coalesce(v_item ->> 'why', ''));
    v_find := v_item ->> 'find_text';
    v_replace := v_item ->> 'replace_text';
    v_source := trim(coalesce(v_item ->> 'source_url', ''));

    select body into v_body from admin_documents where slug = v_slug;
    if not found then raise exception 'No hub %: %', v_slug, left(v_item::text, 200); end if;
    if v_kind not in ('rule', 'standard', 'date', 'link', 'other', 'unverified') or length(v_why) < 3 or length(v_why) > 600
       or (v_source <> '' and (v_source !~* '^https?://[^\s]+$' or length(v_source) > 500)) then
      raise exception 'Bad hub check item: %', left(v_item::text, 300);
    end if;

    if v_kind = 'unverified' then
      if exists (select 1 from hub_check_items i where i.hub_slug = v_slug and i.kind = 'unverified' and i.why = v_why) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      insert into hub_check_items (hub_slug, section, kind, why, source_url) values (v_slug, v_section, 'unverified', v_why, v_source);
      v_unverified := v_unverified + 1;
      continue;
    end if;

    if v_find is null or v_replace is null or length(v_find) < 3 or length(v_find) > 4000 or length(v_replace) > 6000 or v_find = v_replace then
      raise exception 'Bad hub check fix: %', left(v_item::text, 300);
    end if;
    -- The text to replace has to be in the hub, once (as it is now, after
    -- the fixes earlier in this payload).
    if hub_check_count(v_body, v_find) <> 1 then
      v_skipped := v_skipped + 1;
      v_skips := array_append(v_skips, 'text not found once in ' || v_slug || ': ' || left(v_find, 60));
      continue;
    end if;
    -- Found before, whatever became of it.
    if exists (select 1 from hub_check_items i where i.hub_slug = v_slug and i.kind <> 'unverified'
                 and i.find_text = v_find and i.replace_text = v_replace) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into hub_check_items (hub_slug, section, kind, why, find_text, replace_text, source_url)
      values (v_slug, v_section, v_kind, v_why, v_find, v_replace, v_source)
      returning id into v_id;
    v_reason := public.hub_check_apply_one(v_id);
    if v_reason is null then
      v_applied := v_applied + 1;
    else
      v_held := v_held + 1;
      v_holds := array_append(v_holds, v_slug || ' (' || coalesce(nullif(v_section, ''), 'no section') || ')');
    end if;
  end loop;

  if v_reviewed is not null then
    update admin_documents set reviewed_on = v_today where slug = any (v_reviewed);
  end if;

  insert into hub_check_runs (hubs_checked, facts_checked, proposed, applied, held, unverified, skipped, notes)
    values (greatest(coalesce((payload ->> 'hubs_checked')::int, 0), 0), greatest(coalesce((payload ->> 'facts_checked')::int, 0), 0),
            v_applied + v_held, v_applied, v_held, v_unverified, v_skipped,
            left(trim(coalesce(payload ->> 'notes', '') ||
                 case when array_length(v_holds, 1) > 0 then ' Waiting for an admin: ' || array_to_string(v_holds, '; ') || '.' else '' end ||
                 case when array_length(v_skips, 1) > 0 then ' Skipped: ' || array_to_string(v_skips, '; ') || '.' else '' end), 1000));

  return jsonb_build_object('applied', v_applied, 'held', v_held, 'proposed', v_applied + v_held,
                            'unverified', v_unverified, 'skipped', v_skipped,
                            'reviewed', coalesce(to_jsonb(v_reviewed), '[]'::jsonb),
                            'waiting', (select count(*) from hub_check_items where status = 'waiting'));
end $$;

revoke all on function public.hub_check_apply(jsonb) from public, anon, authenticated;
grant execute on function public.hub_check_apply(jsonb) to service_role;
revoke all on function public.hub_check_apply_one(uuid, text) from public, anon, authenticated;
revoke all on function public.hub_check_official(text) from public, anon, authenticated;
revoke all on function public.hub_check_hold_reason(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Admin apply records who applied it.
create or replace function public.admin_apply_hub_item(p_id uuid, p_body text, p_expected timestamptz, p_used text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i hub_check_items%rowtype;
  v_at timestamptz;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  select * into v_i from hub_check_items where id = p_id for update;
  if not found then raise exception 'That item is gone.'; end if;
  if v_i.status <> 'waiting' or v_i.kind = 'unverified' then raise exception 'That item was already %.', v_i.status; end if;
  if coalesce(p_body, '') = '' or coalesce(p_used, '') = '' then raise exception 'Nothing to save.'; end if;
  select updated_at into v_at from admin_documents where slug = v_i.hub_slug for update;
  if v_at is distinct from p_expected then
    raise exception 'The hub changed since this page read it. Reload and try again.';
  end if;
  update admin_documents set body = p_body, updated_at = now() where slug = v_i.hub_slug;
  update hub_check_items set status = 'applied', decided_on = (now() at time zone 'America/New_York')::date,
                             decided_by = auth.uid(), applied_text = p_used, applied_by = 'admin', held_because = null
    where id = p_id;
end $$;
