// Announcement emails (AJ, 2026-12-18): the site's side. Right after a new
// homepage slide is saved, Admin asks "Email this announcement to the
// members?"; the `announce` edge function builds and sends the email
// (supabase/functions/announce). The email's button opens the homepage on
// that slide and holds it there. Tested in tests/announce.test.ts.

// faemse.org/?slide=<spotlight id>
export const SLIDE_PARAM = 'slide';

// Which slide the homepage opens on for ?slide=<id>, or -1 (no such slide
// showing, e.g. it came down since the email went out: the homepage starts
// as usual).
export function slideToOpen(ids: (string | undefined)[], wanted: string | null | undefined): number {
  const w = (wanted ?? '').trim();
  if (!w) return -1;
  return ids.findIndex((id) => id === w);
}

// A slide can go out while it shows on the homepage: switched on, started,
// not ended, and not the welcome slide. The function checks the same.
export function showingToday(r: Record<string, unknown>, today: string): boolean {
  if (r.is_welcome === true || r.show_slide === false) return false;
  const starts = String(r.starts_on ?? '');
  const ends = String(r.expires_on ?? '');
  if (starts && starts > today) return false;
  if (ends && ends < today) return false;
  return true;
}

export type Audience = { total: number; paid_up: number; grace: number };

export function audienceLine(a: Audience): string {
  const people = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`;
  if (a.total === 0) return 'No current members have an email address on file.';
  const parts = [`${a.paid_up} paid up`];
  if (a.grace > 0) parts.push(`${a.grace} in the 90-day grace window after their paid-through date`);
  return `Goes to ${people(a.total)}: ${parts.join(' and ')}. Members who opted out of the listserv are left off.`;
}

export type SendRecord = { status: string; recipients: number | null; created_at: string; finished_at: string | null };

export function sentLine(s: SendRecord): string {
  if (s.status !== 'sent') return 'Being emailed now';
  const when = new Date(s.finished_at ?? s.created_at).toLocaleDateString('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const n = s.recipients ?? 0;
  return `Emailed ${when} to ${n} ${n === 1 ? 'member' : 'members'}`;
}
