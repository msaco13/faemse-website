// Announcement emails (AJ, 2026-12-18). See
// supabase/migrations/20261218_announcements.sql and email.ts.
//
// Right after a new homepage slide is saved, Admin asks "Email this
// announcement to the members?". Everything here is POST with a JSON body:
//
//   { action: 'preview', spotlight_id }   admins
//     The email as members will get it, how many members it goes to, whether
//     the slide can go out now, and whether it already went.
//   { action: 'test', spotlight_id }      admins
//     The same email, sent the same way (a Resend Broadcast), to the admin
//     pressing the button only. Five tests a day.
//   { action: 'send', spotlight_id }      admins
//     A Resend Broadcast to current members (announcement_recipients()). Once
//     per slide: the database refuses a second. Only a slide that is showing
//     on the homepage today can go out.
//   { action: 'check' }                   admins, or the sweep key
//     Whether the Resend key can run Broadcasts. No member data.
//
// Why Broadcasts: Resend's free plan allows 100 emails a day for everything
// (password links, receipts, board notices). Broadcasts are a separate free
// allowance (up to 1,000 contacts, no daily limit), so an announcement never
// uses up the day's emails. A Broadcast only goes to contacts saved in Resend,
// so each send first brings Resend's "FAEMSE members" segment in line with
// the current members: it adds who's missing and takes out who's no longer a
// member. Only email addresses are stored there, no names. Members who press
// Unsubscribe in an announcement stay unsubscribed (Resend keeps that); it
// stops announcements only.
//
// Deploy with verify_jwt off: the admin actions check the caller's token here
// (as invoices does), and 'check' also takes the sweep key.
// Secrets: RESEND_BROADCAST_KEY (a full-access Resend key; without it the
// function tries RESEND_API_KEY), NOTIFY_TO (reply-to), JOB_SWEEP_KEY.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { buildEmail, type Slide } from './email.ts';

const SITE = 'https://faemse.org';
const FROM = 'FAEMSE <notifications@faemse.org>';
const MEMBERS_SEGMENT = 'FAEMSE members';
const TEST_SEGMENT = 'FAEMSE announcement test';
const TESTS_PER_DAY = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const cors = {
  'Access-Control-Allow-Origin': SITE,
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

// The board's addresses live only in the NOTIFY_TO secret (security review,
// 2026-11-20). Replies to an announcement go there.
function boardAddresses(): string[] {
  return (Deno.env.get('NOTIFY_TO') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => EMAIL.test(s));
}

// Today in Florida, as the homepage counts it.
function todayFL(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function sameKey(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- Resend -------------------------------------------------------------

class ResendError extends Error {
  constructor(public status: number, public kind: string, message: string) {
    super(message);
  }
}

function resendKey(): string | null {
  return Deno.env.get('RESEND_BROADCAST_KEY') || Deno.env.get('RESEND_API_KEY') || null;
}

// One Resend API call. Resend allows 10 requests a second for the whole
// account; a 429 waits as long as Resend asks and tries again.
async function resend(method: string, path: string, body?: unknown): Promise<any> {
  const key = resendKey();
  if (!key) throw new ResendError(0, 'no_key', 'No Resend key is set.');
  for (let attempt = 0; ; attempt++) {
    const resp = await fetch(`https://api.resend.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (resp.status === 429 && attempt < 4) {
      const wait = Number(resp.headers.get('retry-after') ?? '1');
      await pause(Math.min(Math.max(wait, 1), 5) * 1000);
      continue;
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new ResendError(resp.status, String(data?.name ?? ''), String(data?.message ?? `Resend answered ${resp.status}`));
    }
    return data;
  }
}

// Every page of a Resend list.
async function listAll(path: string): Promise<any[]> {
  const out: any[] = [];
  let after = '';
  for (let page = 0; page < 50; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await resend('GET', `${path}${sep}limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    const rows = Array.isArray(data?.data) ? data.data : [];
    out.push(...rows);
    if (!data?.has_more || rows.length === 0) break;
    after = String(rows[rows.length - 1].id);
  }
  return out;
}

async function segmentId(name: string): Promise<string> {
  const found = (await listAll('/segments')).find((s) => s?.name === name);
  if (found?.id) return String(found.id);
  const made = await resend('POST', '/segments', { name });
  return String(made.id);
}

// Makes the segment hold exactly these addresses. Never changes anyone's
// unsubscribe choice. Answers how many in it are subscribed.
async function syncSegment(segment: string, emails: string[]): Promise<{ subscribed: number; unsubscribed: number }> {
  const want = new Set(emails.map((e) => e.toLowerCase()));
  const all = new Map<string, any>();
  for (const c of await listAll('/contacts')) all.set(String(c.email).toLowerCase(), c);
  const inSegment = new Set((await listAll(`/contacts?segment_id=${encodeURIComponent(segment)}`)).map((c) => String(c.email).toLowerCase()));

  for (const email of want) {
    if (!all.has(email)) {
      await resend('POST', '/contacts', { email, unsubscribed: false, segments: [{ id: segment }] });
      await pause(150);
    } else if (!inSegment.has(email)) {
      await resend('POST', `/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(segment)}`);
      await pause(150);
    }
  }
  for (const email of inSegment) {
    if (!want.has(email)) {
      await resend('DELETE', `/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(segment)}`);
      await pause(150);
    }
  }
  let unsubscribed = 0;
  for (const email of want) if (all.get(email)?.unsubscribed === true) unsubscribed++;
  return { subscribed: want.size - unsubscribed, unsubscribed };
}

async function broadcast(segment: string, slide: Slide, address: string, test: boolean, title: string): Promise<string> {
  const mail = buildEmail(slide, { address, test });
  const replyTo = boardAddresses();
  const made = await resend('POST', '/broadcasts', {
    segment_id: segment,
    from: FROM,
    subject: test ? `Test: ${mail.subject}` : mail.subject,
    html: mail.html,
    text: mail.text,
    name: `${test ? 'Test: ' : ''}${title}`.slice(0, 120),
    send: true,
    ...(replyTo.length ? { reply_to: replyTo } : {}),
  });
  return String(made?.id ?? '');
}

// Plain words for the admin when Resend says no.
function problemFor(e: unknown): string {
  if (e instanceof ResendError) {
    if (e.kind === 'no_key') return 'The site has no Resend key set, so nothing was sent.';
    if (e.status === 401 || e.status === 403) {
      if (/quota/i.test(e.message)) return `Resend refused: ${e.message}`;
      return "The site's Resend key can only send single emails. Announcements need a full-access key saved as RESEND_BROADCAST_KEY (see the steps Claude gave AJ). Nothing was sent.";
    }
    return `Resend refused (${e.status || 'no answer'}): ${e.message}`;
  }
  return e instanceof Error ? e.message : String(e);
}

// ---- Database -----------------------------------------------------------

type Admin = ReturnType<typeof createClient>;

type SlideRow = Slide & {
  show_slide: boolean | null;
  is_welcome: boolean | null;
  starts_on: string | null;
  expires_on: string | null;
};

async function adminCaller(supabase: Admin, req: Request): Promise<{ id: string; email: string } | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: prof } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle();
  return prof?.role === 'admin' ? { id: data.user.id, email: String(data.user.email ?? '') } : null;
}

async function readSlide(supabase: Admin, id: string): Promise<SlideRow | null> {
  const { data } = await supabase
    .from('spotlights')
    .select('id, kicker, title, body, show_slide, is_welcome, starts_on, expires_on')
    .eq('id', id)
    .maybeSingle();
  return (data as SlideRow) ?? null;
}

// Why this slide can't go out now, or null when it can.
function notShowing(s: SlideRow, today: string): string | null {
  if (s.is_welcome) return 'The welcome slide is not an announcement.';
  if (s.show_slide === false) return 'This slide is switched off on the homepage. Switch on Show first.';
  if (s.starts_on && s.starts_on > today) return `This slide starts showing on ${s.starts_on}. It can be emailed from that day.`;
  if (s.expires_on && s.expires_on < today) return 'This slide has come down from the homepage.';
  return null;
}

async function mailingAddress(supabase: Admin): Promise<string> {
  const { data } = await supabase.from('invoice_settings').select('address').eq('id', 1).maybeSingle();
  return String(data?.address ?? '').replace(/\s+/g, ' ').trim();
}

async function recipients(supabase: Admin): Promise<{ email: string; grace: boolean }[]> {
  const { data, error } = await supabase.rpc('announcement_recipients');
  if (error) throw new Error(`Couldn't read the member list: ${error.message}`);
  return ((data ?? []) as { email: string; grace: boolean }[]).filter((r) => EMAIL.test(r.email));
}

async function lastSend(supabase: Admin, spotlightId: string) {
  const { data } = await supabase
    .from('announcement_sends')
    .select('status, recipients, created_at, finished_at')
    .eq('spotlight_id', spotlightId)
    .eq('kind', 'broadcast')
    .in('status', ['sending', 'sent'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { status: string; recipients: number | null; created_at: string; finished_at: string | null } | null;
}

// ---- Actions ------------------------------------------------------------

async function preview(supabase: Admin, slide: SlideRow) {
  const [people, address, sent] = await Promise.all([recipients(supabase), mailingAddress(supabase), lastSend(supabase, slide.id)]);
  const mail = buildEmail(slide, { address });
  const grace = people.filter((p) => p.grace).length;
  return json({
    subject: mail.subject,
    html: mail.html,
    recipients: { total: people.length, paid_up: people.length - grace, grace },
    problem: notShowing(slide, todayFL()),
    sent,
    key: resendKey() ? 'set' : 'missing',
  });
}

async function test(supabase: Admin, slide: SlideRow, caller: { id: string; email: string }) {
  if (!EMAIL.test(caller.email)) return json({ error: 'Your login has no email address to send the test to.' }, 400);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await supabase
    .from('announcement_sends')
    .select('id', { head: true, count: 'exact' })
    .eq('kind', 'test')
    .gte('created_at', since);
  if ((count ?? 0) >= TESTS_PER_DAY) return json({ error: `That's ${TESTS_PER_DAY} tests in a day. Try again tomorrow.` }, 429);

  const { data: row } = await supabase
    .from('announcement_sends')
    .insert({ spotlight_id: slide.id, kind: 'test', status: 'sending', sent_by: caller.id, recipients: 1 })
    .select('id')
    .single();
  try {
    const segment = await segmentId(TEST_SEGMENT);
    await syncSegment(segment, [caller.email]);
    const id = await broadcast(segment, slide, await mailingAddress(supabase), true, slide.title);
    await supabase.from('announcement_sends').update({ status: 'sent', broadcast_id: id, finished_at: new Date().toISOString() }).eq('id', row?.id);
    return json({ sent_to: caller.email });
  } catch (e) {
    const problem = problemFor(e);
    console.error(`announce test failed: ${problem}`);
    await supabase.from('announcement_sends').update({ status: 'failed', error: problem.slice(0, 500), finished_at: new Date().toISOString() }).eq('id', row?.id);
    return json({ error: problem }, 502);
  }
}

async function send(supabase: Admin, slide: SlideRow, caller: { id: string }) {
  const problem = notShowing(slide, todayFL());
  if (problem) return json({ error: problem }, 409);
  const people = await recipients(supabase);
  if (people.length === 0) return json({ error: 'No current members have an email address on file.' }, 409);

  // Claim the slide. The unique index lets one broadcast per slide be
  // sending or sent; a send that died mid-way (15 minutes and no answer)
  // counts as failed so it can be tried again.
  let claim = await supabase
    .from('announcement_sends')
    .insert({ spotlight_id: slide.id, kind: 'broadcast', status: 'sending', sent_by: caller.id })
    .select('id')
    .single();
  if (claim.error?.code === '23505') {
    const stale = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data: freed } = await supabase
      .from('announcement_sends')
      .update({ status: 'failed', error: 'No answer after 15 minutes.', finished_at: new Date().toISOString() })
      .eq('spotlight_id', slide.id)
      .eq('kind', 'broadcast')
      .eq('status', 'sending')
      .lt('created_at', stale)
      .select('id');
    if (!freed?.length) {
      const sent = await lastSend(supabase, slide.id);
      return json({ error: sent?.status === 'sent' ? 'This announcement was already emailed.' : 'This announcement is being emailed right now.', sent }, 409);
    }
    claim = await supabase
      .from('announcement_sends')
      .insert({ spotlight_id: slide.id, kind: 'broadcast', status: 'sending', sent_by: caller.id })
      .select('id')
      .single();
  }
  if (claim.error || !claim.data) return json({ error: `Couldn't start the send: ${claim.error?.message ?? 'no row'}` }, 500);
  const rowId = claim.data.id;

  try {
    const segment = await segmentId(MEMBERS_SEGMENT);
    const { subscribed, unsubscribed } = await syncSegment(
      segment,
      people.map((p) => p.email),
    );
    const id = await broadcast(segment, slide, await mailingAddress(supabase), false, slide.title);
    const finished_at = new Date().toISOString();
    await supabase.from('announcement_sends').update({ status: 'sent', recipients: subscribed, broadcast_id: id, finished_at }).eq('id', rowId);
    return json({ sent: { status: 'sent', recipients: subscribed, finished_at }, unsubscribed });
  } catch (e) {
    const problem = problemFor(e);
    console.error(`announce send failed: ${problem}`);
    await supabase.from('announcement_sends').update({ status: 'failed', error: problem.slice(0, 500), finished_at: new Date().toISOString() }).eq('id', rowId);
    return json({ error: problem }, 502);
  }
}

// Whether the key can run Broadcasts: listing segments needs a full-access
// key, the same as making a Broadcast.
async function check() {
  if (!resendKey()) return json({ broadcasts: 'no_key' });
  try {
    const segments = await listAll('/segments');
    const names = segments.map((s) => String(s?.name ?? ''));
    return json({
      broadcasts: 'ready',
      key: Deno.env.get('RESEND_BROADCAST_KEY') ? 'RESEND_BROADCAST_KEY' : 'RESEND_API_KEY',
      members_segment: names.includes(MEMBERS_SEGMENT),
    });
  } catch (e) {
    if (e instanceof ResendError && (e.status === 401 || e.status === 403)) return json({ broadcasts: 'needs_full_access_key', resend: e.kind });
    return json({ broadcasts: 'unknown', problem: problemFor(e) });
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
    auth: { persistSession: false },
  });
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? '');

  if (action === 'check') {
    const sweepKey = Deno.env.get('JOB_SWEEP_KEY') ?? '';
    const bySweep = sweepKey.length >= 24 && sameKey(req.headers.get('x-sweep-key') ?? '', sweepKey);
    if (!bySweep && !(await adminCaller(supabase, req))) return json({ error: 'Admins only.' }, 401);
    return check();
  }

  const caller = await adminCaller(supabase, req);
  if (!caller) return json({ error: 'Admins only.' }, 401);

  const spotlightId = String(body?.spotlight_id ?? '');
  if (!UUID.test(spotlightId)) return json({ error: 'Which slide?' }, 400);
  const slide = await readSlide(supabase, spotlightId);
  if (!slide) return json({ error: 'That slide is gone.' }, 404);

  try {
    if (action === 'preview') return await preview(supabase, slide);
    if (action === 'test') return await test(supabase, slide, caller);
    if (action === 'send') return await send(supabase, slide, caller);
  } catch (e) {
    return json({ error: problemFor(e) }, 500);
  }
  return json({ error: 'Unknown action.' }, 400);
});
