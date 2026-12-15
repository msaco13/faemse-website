-- Every announcement that comes with a flyer or a PDF shows it in place of
-- the Florida map while its slide is up (AJ, 2026-12-15; the flyer spot came
-- in 20261214_spotlight_flyer.sql). A PDF can't show as a picture, so the
-- slide carries a picture of its page (flyer_url) and the PDF itself here:
-- tapping the picture opens flyer_link, or the picture when it's blank.
-- Same address rule as flyer_url (slideFlyer() in src/lib/slideBody.ts).

alter table public.spotlights
  add column if not exists flyer_link text not null default '';

alter table public.spotlights
  drop constraint if exists spotlights_flyer_link_check;

alter table public.spotlights
  add constraint spotlights_flyer_link_check
  check (flyer_link = '' or flyer_link ~* '^(https?://[^/[:space:]]+\.[^[:space:]]+|/[A-Za-z0-9][^[:space:]]*)$');

-- A picture of the PDF the slide's button opened goes stale when the button
-- moves to a new PDF (the state revises its meeting schedule, and the monthly
-- meeting sweep swaps the link). Then the flyer comes off rather than show
-- the old page; the map returns until someone adds the new page's picture.
-- A save that changes the flyer itself keeps what it sets.
create or replace function public.spotlight_flyer_follows_link()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.link_url is distinct from old.link_url
     and old.flyer_link <> '' and old.flyer_link = old.link_url
     and new.flyer_url = old.flyer_url and new.flyer_link = old.flyer_link then
    new.flyer_url := '';
    new.flyer_link := '';
  end if;
  return new;
end;
$$;
revoke all on function public.spotlight_flyer_follows_link() from public, anon, authenticated;

drop trigger if exists spotlights_flyer_follows_link on public.spotlights;
create trigger spotlights_flyer_follows_link
  before update on public.spotlights
  for each row execute function public.spotlight_flyer_follows_link();
