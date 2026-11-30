// Pay by invoice (AJ, 2026-11-30). The rules the membership form, the
// invoice page and Admin → Inbox → Invoices share; tested in
// tests/invoices.test.ts. The database (supabase/migrations/20261130_invoices.sql)
// and the invoices edge function hold the same rules for what they do.
//
// Self-contained on purpose (the tests import it directly): seat counts come
// in as an argument from seatCap() in portal.ts, never a copy here.

export type InvoiceStatus = 'open' | 'paid' | 'void';
export type InvoiceKind = 'join' | 'renew';
export type InvoiceTier = 'active' | 'institutional' | 'corporate';

type Named = { name?: string | null; email?: string | null };

// What get_invoice(token) gives the page at /invoice?t=…
export type PublicInvoice = {
  number: string;
  kind: InvoiceKind;
  tier: InvoiceTier;
  full_name: string;
  email: string;
  organization: string | null;
  representatives: string[];
  bill_attn: string | null;
  bill_email: string | null;
  bill_address: string | null;
  po_number: string | null;
  amount_cents: number;
  status: InvoiceStatus;
  issued_on: string;
  check_number: string | null;
  amount_received_cents: number | null;
  received_on: string | null;
  paid_through: string | null;
  payee: string | null;
  address: string | null;
  ein: string | null;
};

// A row of the invoices table, as Admin reads it.
export type InvoiceRow = {
  id: string;
  number: string;
  token: string;
  application_id: string | null;
  kind: InvoiceKind;
  tier: InvoiceTier;
  full_name: string;
  email: string;
  organization: string | null;
  representatives: Named[] | null;
  bill_attn: string | null;
  bill_email: string | null;
  bill_address: string | null;
  po_number: string | null;
  amount_cents: number;
  status: InvoiceStatus;
  created_at: string;
  check_number: string | null;
  amount_received_cents: number | null;
  received_on: string | null;
  paid_through: string | null;
  receipt_sent_at: string | null;
  receipt_sent_to: string[] | null;
};

export const TIER_LABEL: Record<InvoiceTier, string> = { active: 'Active', institutional: 'Institutional', corporate: 'Corporate' };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (s: string): boolean => EMAIL.test(s.trim());

// "$250.00", always with cents: an invoice amount.
export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// The one line on the invoice: what is being paid for.
export function invoiceLine(
  inv: { tier: InvoiceTier; kind: InvoiceKind; full_name: string; organization: string | null },
  seats: number,
): string {
  const base =
    inv.tier === 'active'
      ? `Active membership for ${inv.full_name}, one year`
      : `${TIER_LABEL[inv.tier]} membership for ${inv.organization || inv.full_name}, one year, up to ${seats} people`;
  return `${base}${inv.kind === 'renew' ? ' (renewal)' : ' (new member)'}`;
}

// Who the invoice and the receipt go to: the person who asked and the
// billing address, once each.
export function invoiceRecipients(email: string, billEmail: string | null | undefined): string[] {
  return [...new Set([email, billEmail ?? ''].map((e) => e.trim().toLowerCase()).filter((e) => isEmail(e)))];
}

// The bill-to fields on the form. Only the billing email can be wrong; the
// rest is free text with limits the database also holds.
export type BillTo = { attn: string; email: string; address: string; po: string };
export function billToProblem(b: BillTo): string | null {
  if (b.email.trim() && !isEmail(b.email)) return 'Check the billing email.';
  if (b.attn.length > 200) return 'The attention line is too long.';
  if (b.address.length > 500) return 'The mailing address is too long.';
  if (b.po.length > 100) return 'The PO number is too long.';
  return null;
}

// "$1,250.00", "250", "250.5" → cents; anything else → null.
export function parseDollars(s: string): number | null {
  const t = s.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

// Mark paid warns, never blocks, when the check doesn't match the invoice.
export function amountWarning(receivedCents: number | null, dueCents: number): string | null {
  if (receivedCents === null) return 'Enter the amount on the check.';
  if (receivedCents !== dueCents) {
    return `The check is for ${money(receivedCents)}, but the invoice is ${money(dueCents)}. You can still mark it paid if that is right.`;
  }
  return null;
}

// The people Mark paid seats, as the invoices edge function picks them: the
// applicant, then each listed person with a name and a valid email who isn't
// the applicant or listed twice, up to the seats left.
export function seatedPeople(
  inv: { tier: InvoiceTier; full_name: string; email: string; representatives: Named[] | null },
  seats: number,
): { name: string; email: string }[] {
  const lead = { name: inv.full_name.trim(), email: inv.email.trim().toLowerCase() };
  if (inv.tier === 'active') return [lead];
  const out = [lead];
  for (const r of inv.representatives ?? []) {
    if (out.length >= seats) break;
    const name = String(r?.name ?? '').trim();
    const email = String(r?.email ?? '').trim().toLowerCase();
    if (!name || !isEmail(email) || out.some((p) => p.email === email)) continue;
    out.push({ name, email });
  }
  return out;
}

// Who gets sign-in details when it's marked paid: everyone on a new
// membership; on a renewal, only people with no login yet.
export function signInPeople(
  inv: { kind: InvoiceKind; tier: InvoiceTier; full_name: string; email: string; representatives: Named[] | null },
  seats: number,
  hasLogin: (email: string) => boolean,
): { name: string; email: string }[] {
  const people = seatedPeople(inv, seats);
  return inv.kind === 'join' ? people : people.filter((p) => !hasLogin(p.email));
}

// "a@x.org, b@y.org" → the addresses, and the first one that isn't valid.
export function parseEmailList(text: string): { list: string[]; bad: string | null } {
  const list = [...new Set(text.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
  return { list, bad: list.find((e) => !isEmail(e)) ?? null };
}

// The link's token: 32 lowercase hex characters, or nothing.
export function invoiceToken(search: string): string | null {
  const t = new URLSearchParams(search).get('t') ?? '';
  return /^[0-9a-f]{32}$/.test(t) ? t : null;
}
