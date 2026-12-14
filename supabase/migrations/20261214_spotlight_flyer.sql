-- A homepage slide can carry the organizer's flyer (AJ, 2026-12-14, for the
-- EMSAC F.L.E.X. poster contest). While that slide is up, the flyer takes
-- the Florida map's place in the hero; tapping it opens the full flyer.
-- Empty: the map shows as always.
--
-- Only a web address (https://…) or a file on this site (/flyers/…), the
-- same rule the page applies before it links anything (slideHref() in
-- src/lib/slideBody.ts).

alter table public.spotlights
  add column if not exists flyer_url text not null default '';

alter table public.spotlights
  drop constraint if exists spotlights_flyer_url_check;

alter table public.spotlights
  add constraint spotlights_flyer_url_check
  check (flyer_url = '' or flyer_url ~* '^(https?://[^/[:space:]]+\.[^[:space:]]+|/[A-Za-z0-9][^[:space:]]*)$');
