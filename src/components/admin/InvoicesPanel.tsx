import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  TIER_LABEL,
  amountWarning,
  invoiceRecipients,
  money,
  parseDollars,
  parseEmailList,
  signInPeople,
  type InvoiceRow,
  type InvoiceStatus,
} from '../../lib/invoices';
import { invoiceSettingsRead, type Loaded } from '../../lib/loadGuard';
import { formatDate, seatCap, type Profile } from '../../lib/portal';
import { todayISO } from '../../lib/dates';
import { supabase } from '../../lib/supabase';

// Admin → Inbox → Invoices (AJ, 2026-11-30). Open invoices stay open until
// marked paid or voided; nothing expires on its own. Mark paid asks for the
// check, asks whether to send the receipt, and does what a card payment does
// (the invoices edge function); a paid row keeps Send receipt for later.

type Filter = InvoiceStatus | 'all';
type Settings = { payee: string; address: string; ein: string };

const chip: Record<InvoiceStatus, string> = {
  open: 'text-brand-goldink bg-[#FBF3D9]',
  paid: 'text-[#0E7A4A] bg-[#E2F7EC]',
  void: 'text-muted bg-paper',
};

// The function's own words when it refuses, else a general line.
async function functionError(error: unknown, fallback: string): Promise<string> {
  try {
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx) return String(((await ctx.json()) as { error?: string }).error ?? fallback);
  } catch {
    /* fall through */
  }
  return fallback;
}

export default function InvoicesPanel({
  members,
  onChanged,
  onRows,
}: {
  members: Profile[];
  onChanged: () => void;
  onRows?: (rows: InvoiceRow[]) => void;
}) {
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const [open, setOpen] = useState<{ id: string; what: 'paid' | 'send' | 'void' } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('invoices').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) setLoadErr(error.message);
    else {
      setLoadErr(null);
      setRows((data ?? []) as InvoiceRow[]);
      onRows?.((data ?? []) as InvoiceRow[]);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const known = useMemo(() => new Set(members.map((m) => String(m.email ?? '').toLowerCase())), [members]);
  const counts = { open: 0, paid: 0, void: 0 };
  (rows ?? []).forEach((r) => counts[r.status]++);
  const shown = (rows ?? []).filter((r) => filter === 'all' || r.status === filter);

  function done(msg: string) {
    setOpen(null);
    setNotice(msg);
    load();
    onChanged();
  }

  return (
    <div className="mb-8">
      <h3 className="font-disp font-semibold uppercase text-[14px] tracking-[0.14em] text-muted mb-2">
        Invoices
        {counts.open > 0 && <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full text-brand-goldink bg-[#FBF3D9]">{counts.open} open</span>}
      </h3>
      <p className="text-muted text-[13.5px] mb-3 max-w-[80ch]">
        From &ldquo;Pay by invoice&rdquo; on the membership form. When the check arrives, press Mark paid: it records the payment, makes the
        logins and emails sign-in details as a card payment would, and asks whether to send the receipt. Nothing expires on its own; void an
        invoice that will never be paid.
      </p>
      {notice && (
        <p className="mb-3 rounded-xl bg-[#E2F7EC] text-[#0E7A4A] font-semibold text-[14px] px-4 py-3" role="status">
          {notice}
        </p>
      )}
      {loadErr ? (
        <p className="text-brand-redink text-[14px] mb-2">
          Invoices could not be loaded: {loadErr}{' '}
          <button onClick={load} className="underline font-semibold">
            Try again
          </button>
        </p>
      ) : rows === null ? (
        <p className="text-muted text-[14px]">Loading…</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Show invoices">
            {(['open', 'paid', 'void', 'all'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold border ${filter === f ? 'border-brand-blue bg-[#E7EEFF] text-ink' : 'border-line bg-white text-muted hover:border-ink'}`}
              >
                {f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)} · {f === 'all' ? rows.length : counts[f]}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="text-muted text-[14px] mb-2">{filter === 'open' ? 'No open invoices.' : `No ${filter === 'all' ? '' : filter + ' '}invoices.`}</p>
          ) : (
            <div className="border border-line rounded-2xl overflow-hidden">
              {shown.map((r) => (
                <InvoiceItem
                  key={r.id}
                  r={r}
                  hasLogin={(e) => known.has(e)}
                  open={open?.id === r.id ? open.what : null}
                  setOpen={(what) => setOpen(what ? { id: r.id, what } : null)}
                  done={done}
                />
              ))}
            </div>
          )}
        </>
      )}
      <InvoiceDetails />
    </div>
  );
}

function InvoiceItem({
  r,
  hasLogin,
  open,
  setOpen,
  done,
}: {
  r: InvoiceRow;
  hasLogin: (email: string) => boolean;
  open: 'paid' | 'send' | 'void' | null;
  setOpen: (what: 'paid' | 'send' | 'void' | null) => void;
  done: (msg: string) => void;
}) {
  const reps = (r.representatives ?? []).map((p) => String(p?.name ?? '')).filter(Boolean);
  const link = `/invoice?t=${r.token}`;
  const btn = 'btn-outline !py-1.5 !px-3.5 text-[12.5px]';
  return (
    <div className={`px-5 py-4 border-b border-line last:border-b-0 ${r.status === 'void' ? 'opacity-70' : ''}`}>
      <div className="grid md:grid-cols-[1.6fr_1fr_auto] gap-3 items-start">
        <div className="min-w-0">
          <b className="block text-[14.5px]">
            {r.organization || r.full_name}
            <span className="ml-2 font-normal text-muted text-[13px] [font-variant-numeric:tabular-nums]">{r.number}</span>
          </b>
          <span className="text-[13px] text-muted block">
            {TIER_LABEL[r.tier]} · {r.kind === 'renew' ? 'renewal' : 'new member'} · {money(r.amount_cents)} · issued {formatDate(r.created_at)}
          </span>
          <span className="text-[13px] text-muted block truncate">
            {r.full_name} &lt;{r.email}&gt;
            {reps.length > 0 ? ` + ${reps.join(', ')}` : ''}
          </span>
          {(r.bill_attn || r.bill_email || r.po_number) && (
            <span className="text-[13px] text-muted block truncate">
              Bill to {[r.bill_attn && `Attn: ${r.bill_attn}`, r.bill_email, r.po_number && `PO ${r.po_number}`].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        <div className="text-[13px] text-muted">
          <span className={`inline-block text-[11px] font-bold tracking-[0.09em] uppercase px-2.5 py-1 rounded-full mb-1 ${chip[r.status]}`}>{r.status}</span>
          {r.status === 'open' && <span className="block">Due on receipt</span>}
          {r.status === 'paid' && (
            <>
              <span className="block">
                {r.check_number ? `Check no. ${r.check_number} · ` : ''}received {r.received_on ? formatDate(r.received_on) : ''}
              </span>
              <span className="block">
                {r.receipt_sent_at ? `Receipt sent ${formatDate(r.receipt_sent_at)} to ${(r.receipt_sent_to ?? []).join(', ')}` : 'Receipt not sent'}
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:justify-end">
          {r.status === 'open' && (
            <>
              <button className="btn-red !py-1.5 !px-3.5 text-[12.5px]" onClick={() => setOpen(open === 'paid' ? null : 'paid')}>
                Mark paid
              </button>
              <a className={btn} href={link} target="_blank" rel="noreferrer">
                View
              </a>
              <button className="text-muted font-semibold text-[12.5px] hover:text-ink" onClick={() => setOpen(open === 'void' ? null : 'void')}>
                Void
              </button>
            </>
          )}
          {r.status === 'paid' && (
            <>
              <button className="btn-red !py-1.5 !px-3.5 text-[12.5px]" onClick={() => setOpen(open === 'send' ? null : 'send')}>
                {r.receipt_sent_at ? 'Send receipt again' : 'Send receipt'}
              </button>
              <a className={btn} href={link} target="_blank" rel="noreferrer">
                View receipt
              </a>
            </>
          )}
          {r.status === 'void' && (
            <a className={btn} href={link} target="_blank" rel="noreferrer">
              View
            </a>
          )}
        </div>
      </div>
      {open === 'paid' && <MarkPaid r={r} hasLogin={hasLogin} cancel={() => setOpen(null)} done={done} />}
      {open === 'send' && <SendReceipt r={r} cancel={() => setOpen(null)} done={done} />}
      {open === 'void' && <VoidInvoice r={r} cancel={() => setOpen(null)} done={done} />}
    </div>
  );
}

const field = 'mt-1 w-full rounded-xl border border-line px-3.5 py-2.5 outline-none focus:border-brand-blue';
const flabel = 'text-[12px] font-bold uppercase tracking-wide text-muted';

function MarkPaid({ r, hasLogin, cancel, done }: { r: InvoiceRow; hasLogin: (e: string) => boolean; cancel: () => void; done: (m: string) => void }) {
  const [check, setCheck] = useState('');
  const [amount, setAmount] = useState((r.amount_cents / 100).toFixed(2));
  const [received, setReceived] = useState(todayISO());
  const [receipt, setReceipt] = useState<'yes' | 'no' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cents = parseDollars(amount);
  const warn = amountWarning(cents, r.amount_cents);
  const people = signInPeople(r, seatCap(r.tier), hasLogin);
  const to = invoiceRecipients(r.email, r.bill_email);
  const emails = people.length + (receipt === 'yes' ? to.length : 0);

  async function save() {
    if (!cents || !receipt || !received) return;
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.functions.invoke('invoices', {
      body: { action: 'mark_paid', invoice_id: r.id, check_number: check, amount_cents: cents, received_on: received, send_receipt: receipt === 'yes' },
    });
    setBusy(false);
    if (error || !(data as { ok?: boolean } | null)?.ok) {
      setErr(await functionError(error, 'The payment could not be recorded. Nothing changed; try again.'));
      return;
    }
    const d = data as { paid_through: string; sign_in_emails: number; receipt_sent_to: string[]; receipt_failed: boolean };
    done(
      `${r.number} marked paid, paid through ${formatDate(d.paid_through)}.` +
        (d.sign_in_emails ? ` Sign-in emails sent to ${d.sign_in_emails} ${d.sign_in_emails === 1 ? 'person' : 'people'}.` : '') +
        (d.receipt_sent_to.length
          ? ` Receipt sent to ${d.receipt_sent_to.join(' and ')}.`
          : d.receipt_failed
            ? ' The receipt did not go out; use Send receipt to try again.'
            : ' Receipt not sent; use Send receipt any time.'),
    );
  }

  return (
    <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-5 grid gap-4 max-w-[640px]">
      <b className="font-disp uppercase text-[17px]">Mark {r.number} paid</b>
      <div className="grid sm:grid-cols-3 gap-3">
        <label className="block">
          <span className={flabel}>Check number</span>
          <input value={check} onChange={(e) => setCheck(e.target.value)} maxLength={50} inputMode="numeric" className={field} />
        </label>
        <label className="block">
          <span className={flabel}>Amount received</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={field} />
        </label>
        <label className="block">
          <span className={flabel}>Date received</span>
          <input type="date" value={received} max={todayISO()} onChange={(e) => setReceived(e.target.value)} className={field} />
        </label>
      </div>
      {warn && <p className="rounded-xl bg-[#FFF1DC] text-[#7A4300] font-semibold text-[13.5px] px-3.5 py-2.5">{warn}</p>}
      <p className="rounded-xl bg-[#E7EEFF] text-[13.5px] px-3.5 py-2.5">
        {people.length > 0
          ? `Marking it paid emails sign-in details to ${people.map((p) => p.name).join(', ')}${r.kind === 'join' ? '' : ' (new on this renewal)'}. Those go out whether or not you send a receipt.`
          : 'This is a renewal and everyone on it already has a login, so no sign-in emails go out. Payment adds a year to the membership.'}
      </p>
      <fieldset>
        <legend className={flabel}>Send a receipt now?</legend>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {(['yes', 'no'] as const).map((v) => (
            <label key={v} className={`cursor-pointer rounded-xl border px-4 py-2.5 text-[14px] ${receipt === v ? 'border-brand-blue bg-[#E7EEFF]' : 'border-line bg-white'}`}>
              <input type="radio" name={`receipt-${r.id}`} value={v} checked={receipt === v} onChange={() => setReceipt(v)} className="mr-2" />
              {v === 'yes' ? `Yes, to ${to.join(', ')}` : 'No, I can send it later'}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-muted text-[13px]">
        {receipt ? `Sends ${emails} email${emails === 1 ? '' : 's'} of the 100 a day. No email to the board.` : 'Choose Yes or No to continue.'}
      </p>
      {err && (
        <p className="text-brand-redink font-semibold text-[14px]" role="alert">
          {err}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={save} disabled={busy || !cents || !receipt || !received} className="btn-red !py-2 !px-4 text-[14px] disabled:opacity-50">
          {busy ? 'Recording…' : 'Mark paid'}
        </button>
        <button onClick={cancel} className="text-muted font-semibold text-[13px] hover:text-ink">
          Cancel
        </button>
      </div>
    </div>
  );
}

function SendReceipt({ r, cancel, done }: { r: InvoiceRow; cancel: () => void; done: (m: string) => void }) {
  const [text, setText] = useState((r.receipt_sent_to?.length ? r.receipt_sent_to : invoiceRecipients(r.email, r.bill_email)).join(', '));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send() {
    const { list, bad } = parseEmailList(text);
    if (bad || list.length === 0 || list.length > 5) {
      setErr(bad ? `Check this address: ${bad}` : 'Enter one to five email addresses.');
      return;
    }
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.functions.invoke('invoices', { body: { action: 'send_receipt', invoice_id: r.id, to: list } });
    setBusy(false);
    if (error || !(data as { ok?: boolean } | null)?.ok) {
      setErr(await functionError(error, 'The receipt could not be sent right now. Try again in a minute.'));
      return;
    }
    done(`Receipt for ${r.number} sent to ${list.join(' and ')}.`);
  }

  return (
    <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-5 grid gap-3 max-w-[640px]">
      <b className="font-disp uppercase text-[17px]">Send the receipt for {r.number}</b>
      <label className="block">
        <span className={flabel}>Send to</span>
        <input value={text} onChange={(e) => setText(e.target.value)} className={field} />
      </label>
      <p className="text-muted text-[13px]">Change the address if they want it to go somewhere else, like a different accounts payable office. Separate addresses with commas.</p>
      {err && (
        <p className="text-brand-redink font-semibold text-[14px]" role="alert">
          {err}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={send} disabled={busy} className="btn-red !py-2 !px-4 text-[14px] disabled:opacity-50">
          {busy ? 'Sending…' : 'Send receipt'}
        </button>
        <button onClick={cancel} className="text-muted font-semibold text-[13px] hover:text-ink">
          Cancel
        </button>
      </div>
    </div>
  );
}

function VoidInvoice({ r, cancel, done }: { r: InvoiceRow; cancel: () => void; done: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    const { error } = await supabase.rpc('admin_void_invoice', { p_invoice: r.id });
    setBusy(false);
    if (error) setErr(error.message);
    else done(`${r.number} voided.`);
  }
  return (
    <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-5 grid gap-3 max-w-[640px]">
      <p className="text-[14px]">
        Void {r.number}? It stays in the list marked Void, so the number is never reused. Nothing is emailed, and{' '}
        {r.kind === 'join' ? 'no login is created.' : 'their membership is unchanged.'} The application stays in the Inbox to decline or approve.
      </p>
      {err && (
        <p className="text-brand-redink font-semibold text-[14px]" role="alert">
          {err}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={go} disabled={busy} className="btn-red !py-2 !px-4 text-[14px] disabled:opacity-50">
          {busy ? 'Voiding…' : 'Void invoice'}
        </button>
        <button onClick={cancel} className="text-muted font-semibold text-[13px] hover:text-ink">
          Keep it open
        </button>
      </div>
    </div>
  );
}

// What every invoice says about FAEMSE. The form shows only once the row has
// loaded, and Save sends only what was loaded and edited (lib/loadGuard.ts).
function InvoiceDetails() {
  const [show, setShow] = useState(false);
  const [loaded, setLoaded] = useState<Loaded<Settings>>({ state: 'loading' });
  const [form, setForm] = useState<Settings>({ payee: '', address: '', ein: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    setLoaded({ state: 'loading' });
    const res = await supabase.from('invoice_settings').select('payee, address, ein').eq('id', 1).maybeSingle();
    const l = invoiceSettingsRead<Settings>({ data: res.data as Settings | null, error: res.error });
    setLoaded(l);
    if (l.state === 'loaded') setForm(l.value);
  }, []);
  useEffect(() => {
    if (show) read();
  }, [show, read]);

  async function save() {
    if (loaded.state !== 'loaded') return;
    setBusy(true);
    const { error } = await supabase
      .from('invoice_settings')
      .update({ payee: form.payee.trim(), address: form.address.trim(), ein: form.ein.trim(), updated_at: new Date().toISOString() })
      .eq('id', 1);
    setBusy(false);
    setMsg(error ? `Not saved: ${error.message}` : 'Saved. New invoices and receipts use these details.');
    if (!error) setLoaded({ state: 'loaded', value: form });
  }

  return (
    <div className="mt-4">
      <button onClick={() => setShow(!show)} className="text-muted font-semibold text-[12.5px] hover:text-ink" aria-expanded={show}>
        {show ? 'Hide invoice details' : 'Invoice details (payee, address, EIN)'}
      </button>
      {show && (
        <div className="mt-3 rounded-2xl border border-line p-5 max-w-[640px]">
          {loaded.state === 'loading' && <p className="text-muted text-[14px]">Loading…</p>}
          {loaded.state === 'error' && (
            <p className="text-brand-redink text-[14px]">
              The invoice details could not be loaded: {loaded.message}{' '}
              <button onClick={read} className="underline font-semibold">
                Try again
              </button>
            </p>
          )}
          {loaded.state === 'loaded' && (
            <div className="grid gap-3">
              <label className="block">
                <span className={flabel}>Checks payable to</span>
                <input value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })} maxLength={200} className={field} />
              </label>
              <label className="block">
                <span className={flabel}>Mailing address (one line per row)</span>
                <textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={300} rows={3} className={field} />
              </label>
              <label className="block">
                <span className={flabel}>Tax ID (EIN)</span>
                <input value={form.ein} onChange={(e) => setForm({ ...form, ein: e.target.value })} maxLength={20} className={field} />
              </label>
              {msg && <p className="text-[14px] font-semibold">{msg}</p>}
              <div>
                <button onClick={save} disabled={busy} className="btn-red !py-2 !px-4 text-[14px] disabled:opacity-50">
                  {busy ? 'Saving…' : 'Save details'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
