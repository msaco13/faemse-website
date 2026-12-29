// The monthly hub check's fixes (AJ, 2026-11-07; makes them itself since
// 2026-12-28). A fix names the exact text now in the hub and its
// replacement. The database puts in the ones from official sources as they
// arrive (hub_check_apply_one(), supabase/migrations/20261228_hub_check_applies.sql);
// the rest wait for an admin, who applies them here. Either way the text
// must appear exactly once, and here the result goes through the hub
// editor's own rules (cleanHubDraft) before it is saved, the same as any
// edit in Admin → Program hubs. Undo puts the original text back the same
// way. Tested in tests/hubCheck.test.ts. The cleanup is passed in (the
// page passes cleanHubDraft) so this file has no imports and the tests run
// it directly.

type Clean = (text: string) => { body: string };

export function countOf(hay: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}

export type Swap = { body: string; used: string } | { problem: string };

// Replace `from` with `to` in `body`, once, then clean the result as the
// hub editor would. `used` is `to` as it reads after the cleanup.
export function swapOnce(body: string, from: string, to: string, clean: Clean): Swap {
  const n = countOf(body, from);
  if (n === 0) return { problem: 'That text is no longer in the hub, so this fix no longer fits. Edit the hub by hand if it still needs it.' };
  if (n > 1) return { problem: 'That text appears more than once in the hub, so it is not clear which to change. Edit the hub by hand.' };
  if (!to.trim()) return { problem: 'The new text is empty.' };
  const i = body.indexOf(from);
  const next = clean(body.slice(0, i) + to + body.slice(i + from.length)).body;
  return { body: next, used: clean(to).body };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The line on the hub cards and pages: the day the monthly check last went
// through the hub (admin_documents.reviewed_on, a YYYY-MM-DD date), or null
// before the first check. Read as a calendar day, so no time zone moves it.
export function lastReviewed(day: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month || Number(m[3]) < 1 || Number(m[3]) > 31) return null;
  return `Last reviewed ${month} ${Number(m[3])}, ${m[1]}`;
}
