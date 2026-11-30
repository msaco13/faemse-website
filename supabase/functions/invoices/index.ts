// Pay by invoice (AJ, 2026-11-30). See supabase/migrations/20261130_invoices.sql.
//
// One function, three actions, all POST with a JSON body:
//
//   { action: 'create', application_id, bill: { attn, email, address, po } }
//     Public (the membership form, right after it saves the application).
//     create_invoice() makes the invoice (it refuses after 3 in an hour or 5 in
//     a day), then the invoice is emailed to the applicant and the billing
//     address. Answers { number, token }; the form opens
//     faemse.org/invoice?t=<token>.
//
//   { action: 'mark_paid', invoice_id, check_number, amount_cents, received_on, send_receipt }
//   { action: 'send_receipt', invoice_id, to: [emails] }
//     Admins only: the caller's own session token must belong to an admin.
//     Mark paid makes the logins a card payment would make (a login made now
//     gets a set-password link), completes the application through
//     complete_invoice() (the same database functions the Stripe webhook
//     uses), emails sign-in details to anyone joining or new, and sends the
//     receipt only when the admin says yes. Send receipt sends it later, to
//     whatever addresses the admin gives. No email to the board: an admin is
//     the one pressing the button.
//
// The login and welcome-email steps mirror stripe-webhook's application path
// (loginFor, passwordLines, the seat cap). A change to how a paid application
// is completed changes both.
//
// Deploy with verify_jwt off: the form calls 'create' with only the public
// key, and the admin actions check the caller's token here themselves.
// Secrets: RESEND_API_KEY, NOTIFY_TO (reply-to on every email).

import { createClient } from 'jsr:@supabase/supabase-js@2';

const SITE = 'https://faemse.org';
const FROM = 'FAEMSE <notifications@faemse.org>';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIER_LABEL: Record<string, string> = { active: 'Active', institutional: 'Institutional', corporate: 'Corporate' };

const cors = {
  'Access-Control-Allow-Origin': SITE,
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

// The board's addresses live only in the NOTIFY_TO secret, never in this
// public repository (security review, AJ, 2026-11-20). Replies go there.
function boardAddresses(): string[] {
  return (Deno.env.get('NOTIFY_TO') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => EMAIL.test(s));
}

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
}

function str(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

async function sendMail(to: string[], subject: string, text: string): Promise<boolean> {
  if (to.length === 0) return false;
  const replyTo = boardAddresses();
  if (replyTo.length === 0) console.error(`NOTIFY_TO is not set: "${subject}" goes out without a reply-to, so replies are lost`);
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) {
    console.log(`RESEND_API_KEY not set; would email ${to.length} address(es): ${subject}`);
    return false;
  }
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, subject, text, ...(replyTo.length ? { reply_to: replyTo } : {}) }),
  });
  if (!resp.ok) console.error(`Resend refused (${resp.status}): ${subject}`);
  return resp.ok;
}

type Admin = ReturnType<typeof createClient>;

type Invoice = {
  id: string;
  number: string;
  token: string;
  application_id: string | null;
  kind: 'join' | 'renew';
  tier: 'active' | 'institutional' | 'corporate';
  full_name: string;
  email: string;
  organization: string | null;
  representatives: { name?: string; email?: string }[];
  bill_attn: string | null;
  bill_email: string | null;
  bill_address: string | null;
  po_number: string | null;
  amount_cents: number;
  status: 'open' | 'paid' | 'void';
  created_at: string;
  check_number: string | null;
  amount_received_cents: number | null;
  received_on: string | null;
  paid_through: string | null;
};

type Settings = { payee: string; address: string; ein: string };

async function settingsFor(supabase: Admin): Promise<Settings> {
  const { data } = await supabase.from('invoice_settings').select('payee, address, ein').eq('id', 1).maybeSingle();
  return {
    payee: String(data?.payee ?? '') || 'Florida Association of Emergency Medical Services Educators, Inc.',
    address: String(data?.address ?? ''),
    ein: String(data?.ein ?? ''),
  };
}

// The applicant and the billing address, once each.
function recipients(inv: Invoice): string[] {
  return [...new Set([inv.email, inv.bill_email].filter((e): e is string => Boolean(e && EMAIL.test(e))).map((e) => e.toLowerCase()))];
}

function lineText(inv: Invoice): string {
  const seats = inv.tier === 'corporate' ? 3 : 5;
  const base =
    inv.tier === 'active'
      ? `Active membership for ${inv.full_name}, one year`
      : `${TIER_LABEL[inv.tier]} membership for ${inv.organization ?? inv.full_name}, one year, up to ${seats} people`;
  return `${base}${inv.kind === 'renew' ? ' (renewal)' : ' (new member)'}`;
}

function billTo(inv: Invoice): string {
  return [inv.organization || inv.full_name, inv.bill_attn ? `Attn: ${inv.bill_attn}` : ''].filter(Boolean).join(', ');
}

function issued(inv: Invoice): string {
  return new Date(inv.created_at).toLocaleDateString('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'long', day: 'numeric' });
}

function invoiceEmail(inv: Invoice, s: Settings): { subject: string; text: string } {
  const people = [inv.full_name, ...inv.representatives.map((r) => String(r.name ?? '').trim()).filter(Boolean)];
  return {
    subject: `FAEMSE invoice ${inv.number} · ${money(inv.amount_cents)}`,
    text: [
      'Hello,',
      '',
      `Here is the FAEMSE invoice ${inv.full_name} asked for.`,
      '',
      `Invoice: ${inv.number}`,
      `Date: ${issued(inv)}`,
      `Bill to: ${billTo(inv)}`,
      inv.po_number ? `PO number: ${inv.po_number}` : '',
      `For: ${lineText(inv)}`,
      `Membership for: ${people.join(', ')}`,
      `Amount due: ${money(inv.amount_cents)}, due on receipt`,
      '',
      `View or print it: ${SITE}/invoice?t=${inv.token}`,
      '',
      `To pay by check, make it payable to ${s.payee} and mail it to:`,
      ...(s.address ? s.address.split('\n') : []),
      `Please write ${inv.number} on the check.`,
      '',
      `To pay by bank transfer, reply to this email. To pay by card instead, use ${SITE}/membership`,
      '',
      inv.kind === 'join'
        ? 'Membership starts when FAEMSE receives payment. Sign-in details for everyone listed arrive by email then.'
        : 'Access continues as usual while this invoice is open. Payment adds a year to the membership.',
      ...(s.ein ? ['', `FAEMSE tax ID (EIN): ${s.ein}`] : []),
      '',
      'Questions? Just reply to this email.',
      '',
      'The FAEMSE board',
    ]
      .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
      .join('\n'),
  };
}

function receiptEmail(inv: Invoice, s: Settings): { subject: string; text: string } {
  const paid = inv.amount_received_cents ?? inv.amount_cents;
  return {
    subject: `FAEMSE receipt for invoice ${inv.number}`,
    text: [
      'Hello,',
      '',
      'FAEMSE received your payment. Thank you.',
      '',
      `Receipt for invoice: ${inv.number}`,
      `Received from: ${billTo(inv)}`,
      `For: ${lineText(inv)}`,
      `Amount paid: ${money(paid)}${inv.check_number ? ` by check no. ${inv.check_number}` : ' by check'}`,
      inv.received_on ? `Date received: ${longDate(inv.received_on)}` : '',
      inv.paid_through ? `Paid through: ${longDate(inv.paid_through)}` : '',
      '',
      `A printable copy: ${SITE}/invoice?t=${inv.token}`,
      '',
      s.payee,
      ...(s.address ? [s.address.split('\n').join(', ')] : []),
      ...(s.ein ? [`Tax ID (EIN): ${s.ein}`] : []),
      '',
      'Questions? Just reply to this email.',
      '',
      'The FAEMSE board',
    ]
      .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
      .join('\n'),
  };
}

// ---- Logins: the same steps as stripe-webhook ------------------------------

async function loginFor(supabase: Admin, email: string, fullName: string, tier?: string): Promise<{ id: string; created: boolean } | null> {
  const { data: existing } = await supabase.from('profiles').select('id').ilike('email', email).maybeSingle();
  if (existing?.id) return { id: existing.id as string, created: false };
  const { data: made, error: mkErr } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: tier ? { full_name: fullName, tier } : { full_name: fullName },
  });
  if (made?.user) return { id: made.user.id, created: true };
  for (let page = 1; page <= 20; page++) {
    const { data: list, error: listErr } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (listErr) break;
    const hit = list.users.find((u) => (u.email ?? '').toLowerCase() === email);
    if (hit) return { id: hit.id, created: false };
    if (list.users.length < 1000) break;
  }
  console.error(`could not create or find a login for an invoice member: ${mkErr?.message ?? 'unknown'}`);
  return null;
}

async function passwordLines(supabase: Admin, email: string, created: boolean): Promise<string[]> {
  if (!created) {
    return [`Sign in at ${SITE}/login with this email address. If you have not set a password yet, use "Forgot password" there.`];
  }
  const { data: link } = await supabase.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: `${SITE}/` } });
  const hashed = link?.properties?.hashed_token;
  return hashed
    ? [
        'Set your portal password with this link:',
        '',
        `${SITE}/set-password?token_hash=${encodeURIComponent(hashed)}&type=recovery`,
        '',
        'It opens a page with a "Set my password" button. The link works once, when you press that button, and expires in one hour; after that, use "Forgot password" on the sign-in page for a new one.',
        '',
        `Your login is this email address. After that, sign in at ${SITE}/login`,
      ]
    : [`Your login is this email address. Go to ${SITE}/login and use "Forgot password" to set your password.`];
}

const PORTAL_LINE = 'The member portal has the Q&A archive, teaching videos, the member library, the directory and the job and class boards.';

// ---- The caller must be an admin (for every action but create) -------------

async function adminCaller(supabase: Admin, req: Request): Promise<string | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: prof } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle();
  return prof?.role === 'admin' ? data.user.id : null;
}

async function readInvoice(supabase: Admin, id: string): Promise<Invoice | null> {
  const { data } = await supabase.from('invoices').select('*').eq('id', id).maybeSingle();
  if (!data) return null;
  const inv = data as Invoice;
  inv.representatives = Array.isArray(inv.representatives) ? inv.representatives : [];
  return inv;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const url = Deno.env.get('SUPABASE_URL');
  if (!serviceKey || !url) return json({ error: 'Invoices are not switched on yet.' }, 503);
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const action = String(body.action ?? '');

  // ---- create: the membership form -----------------------------------------
  if (action === 'create') {
    const applicationId = str(body.application_id, 40);
    if (!UUID.test(applicationId)) return json({ error: 'Missing application.' }, 400);
    const bill = (body.bill && typeof body.bill === 'object' ? body.bill : {}) as Record<string, unknown>;
    const billEmail = str(bill.email, 320);
    if (billEmail && !EMAIL.test(billEmail)) return json({ error: 'Check the billing email.' }, 400);

    const { data: made, error } = await supabase.rpc('create_invoice', {
      p_application: applicationId,
      p_attn: str(bill.attn, 200) || null,
      p_bill_email: billEmail || null,
      p_address: str(bill.address, 500) || null,
      p_po: str(bill.po, 100) || null,
    });
    if (error) {
      // P0001: a refusal written for the person (too many today, too old...).
      if (error.code === 'P0001') return json({ error: error.message }, error.message.startsWith('The board has received too many') ? 429 : 409);
      console.error(`create_invoice failed: ${error.message}`);
      return json({ error: 'The invoice could not be made right now.' }, 500);
    }
    const result = made as { id: string; number: string; token: string; created: boolean };
    if (result.created) {
      const inv = await readInvoice(supabase, result.id);
      if (inv) {
        const mail = invoiceEmail(inv, await settingsFor(supabase));
        const sent = await sendMail(recipients(inv), mail.subject, mail.text);
        console.log(`invoice ${inv.number} made (${inv.tier}, ${inv.kind})${sent ? ', emailed' : ', NOT emailed'}`);
      }
    }
    return json({ number: result.number, token: result.token });
  }

  // ---- admin actions ---------------------------------------------------------
  const adminId = await adminCaller(supabase, req);
  if (!adminId) return json({ error: 'Admins only. Sign in again and retry.' }, 401);
  const invoiceId = str(body.invoice_id, 40);
  if (!UUID.test(invoiceId)) return json({ error: 'Missing invoice.' }, 400);
  const inv = await readInvoice(supabase, invoiceId);
  if (!inv) return json({ error: 'Invoice not found.' }, 404);
  const settings = await settingsFor(supabase);

  if (action === 'send_receipt') {
    if (inv.status !== 'paid') return json({ error: `Invoice ${inv.number} is not paid yet.` }, 409);
    const to = [...new Set((Array.isArray(body.to) ? body.to : []).map((e) => str(e, 320).toLowerCase()).filter(Boolean))];
    if (to.length === 0 || to.length > 5 || to.some((e) => !EMAIL.test(e))) return json({ error: 'Enter one to five valid email addresses.' }, 400);
    const mail = receiptEmail(inv, settings);
    if (!(await sendMail(to, mail.subject, mail.text))) return json({ error: 'The receipt could not be sent right now. Try again in a minute.' }, 502);
    await supabase.from('invoices').update({ receipt_sent_at: new Date().toISOString(), receipt_sent_to: to }).eq('id', inv.id);
    console.log(`receipt for ${inv.number} sent to ${to.length} address(es)`);
    return json({ ok: true, to });
  }

  if (action !== 'mark_paid') return json({ error: 'Unknown action.' }, 400);
  if (inv.status !== 'open') return json({ error: `Invoice ${inv.number} is already ${inv.status}.` }, 409);
  const amount = Number(body.amount_cents);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 10_000_000) return json({ error: 'Enter the amount on the check.' }, 400);
  const receivedOn = str(body.received_on, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) return json({ error: 'Enter the date the check arrived.' }, 400);
  const checkNumber = str(body.check_number, 50);
  const sendReceipt = body.send_receipt === true;

  // Logins first, as for a card payment: the applicant (the coordinator for an
  // organization), then the people listed, up to the seats left.
  const isOrg = inv.tier === 'institutional' || inv.tier === 'corporate';
  const email = inv.email.toLowerCase();
  const login = await loginFor(supabase, email, inv.full_name, isOrg ? undefined : inv.tier);
  if (!login) return json({ error: `Could not make a login for ${inv.full_name}. Nothing was recorded.` }, 500);
  const reps: { profile_id: string; name: string; email: string; created: boolean }[] = [];
  if (isOrg) {
    const cap = inv.tier === 'corporate' ? 3 : 5;
    for (const r of inv.representatives) {
      if (reps.length >= cap - 1) break;
      const re = str(r?.email, 320).toLowerCase();
      const rn = str(r?.name, 200);
      if (!re || !rn || !EMAIL.test(re) || re === email || reps.some((x) => x.email === re)) continue;
      const rl = await loginFor(supabase, re, rn);
      if (rl) reps.push({ profile_id: rl.id, name: rn, email: re, created: rl.created });
    }
  }

  const { data: done, error: doneErr } = await supabase.rpc('complete_invoice', {
    p_invoice: inv.id,
    p_profile: login.id,
    p_reps: reps.map(({ profile_id, name, email: e }) => ({ profile_id, name, email: e })),
    p_check: checkNumber || null,
    p_amount_cents: amount,
    p_received: receivedOn,
    p_by: adminId,
  });
  if (doneErr) {
    console.error(`complete_invoice failed for ${inv.number}: ${doneErr.message}`);
    return json({ error: doneErr.code === 'P0001' ? doneErr.message : `Could not record the payment: ${doneErr.message}` }, doneErr.code === 'P0001' ? 409 : 500);
  }
  const result = done as { paid_through: string; organization: { name?: string } | null };
  const through = longDate(result.paid_through);
  const orgName = result.organization?.name ?? inv.organization ?? '';
  const tierLabel = TIER_LABEL[inv.tier];
  console.log(`invoice ${inv.number} marked paid; paid through ${result.paid_through}`);

  // Sign-in details: everyone on a new membership; on a renewal only people
  // whose login was made just now.
  let signIns = 0;
  if (inv.kind === 'join' || login.created) {
    const firstName = inv.full_name.split(' ')[0] || 'there';
    const ok = await sendMail(
      [email],
      isOrg ? `Welcome to FAEMSE, ${orgName}` : 'Welcome to FAEMSE',
      [
        `Hi ${firstName},`,
        '',
        isOrg
          ? `FAEMSE received the payment for invoice ${inv.number}. ${orgName}'s ${tierLabel} membership is paid through ${through}.`
          : `FAEMSE received the payment for invoice ${inv.number}. Your ${tierLabel} membership is paid through ${through}.`,
        ...(isOrg
          ? [
              '',
              reps.length
                ? `Seated under it: you as coordinator, plus ${reps.map((r) => r.name).join(', ')}. Each of them is getting an email with their own sign-in details.`
                : 'Seated under it: you as coordinator. Reply to this email whenever you want representatives added.',
            ]
          : []),
        '',
        ...(await passwordLines(supabase, email, login.created)),
        '',
        PORTAL_LINE,
        '',
        'Questions? Just reply to this email.',
        '',
        'The FAEMSE board',
      ].join('\n'),
    );
    if (ok) signIns++;
  }
  for (const r of reps) {
    if (inv.kind === 'renew' && !r.created) continue;
    const ok = await sendMail(
      [r.email],
      `You are a FAEMSE member through ${orgName}`,
      [
        `Hi ${r.name.split(' ')[0] || 'there'},`,
        '',
        `${inv.full_name} listed you as a representative under ${orgName}'s FAEMSE ${tierLabel} membership, which is paid through ${through}. That makes you a member of the Florida Association of EMS Educators, with your own portal login.`,
        '',
        ...(await passwordLines(supabase, r.email, r.created)),
        '',
        PORTAL_LINE,
        '',
        'Questions? Just reply to this email.',
        '',
        'The FAEMSE board',
      ].join('\n'),
    );
    if (ok) signIns++;
  }

  let receiptTo: string[] = [];
  if (sendReceipt) {
    const paid = (await readInvoice(supabase, inv.id)) ?? inv;
    const to = recipients(paid);
    const mail = receiptEmail(paid, settings);
    if (await sendMail(to, mail.subject, mail.text)) {
      receiptTo = to;
      await supabase.from('invoices').update({ receipt_sent_at: new Date().toISOString(), receipt_sent_to: to }).eq('id', inv.id);
    }
  }

  return json({
    ok: true,
    number: inv.number,
    paid_through: result.paid_through,
    sign_in_emails: signIns,
    receipt_sent_to: receiptTo,
    receipt_failed: sendReceipt && receiptTo.length === 0,
  });
});
