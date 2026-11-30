import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { contactPath } from '../content/data';
import { invoiceLine, invoiceToken, money, type PublicInvoice } from '../lib/invoices';
import { seatCap } from '../lib/portal';
import { supabase } from '../lib/supabase';
import { T } from '../lib/text';

// faemse.org/invoice?t=<token> (AJ, 2026-11-30): the invoice someone asked
// for on the membership form, and once an admin marks it paid, its receipt.
// The link is the key: get_invoice() answers only for its 32-character token.
// Printable: the site's header and footer hide when printing.

function longDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

export default function Invoice() {
  const token = invoiceToken(window.location.search);
  const justMade = new URLSearchParams(window.location.search).get('new') === '1';
  const [inv, setInv] = useState<PublicInvoice | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>(token ? 'loading' : 'missing');

  const load = useCallback(async () => {
    if (!token) return;
    setState('loading');
    const { data, error } = await supabase.rpc('get_invoice', { p_token: token });
    if (error) {
      setState('error');
      return;
    }
    if (!data) {
      setState('missing');
      return;
    }
    setInv(data as PublicInvoice);
    setState('ready');
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const receipt = inv?.status === 'paid';
  useEffect(() => {
    document.title = inv ? `${receipt ? 'Receipt' : 'Invoice'} ${inv.number} · FAEMSE` : 'Invoice · FAEMSE';
  }, [inv, receipt]);

  if (state !== 'ready' || !inv) {
    return (
      <section className="bg-paper py-24">
        <div className="wrap max-w-[640px] text-center">
          {state === 'loading' && <p className="text-muted">Loading the invoice…</p>}
          {state === 'missing' && (
            <>
              <h1 className="font-disp font-bold uppercase text-4xl mb-3">
                <T id="invoice.missing.h1">Invoice not found</T>
              </h1>
              <p className="text-muted text-[16px]">
                <T id="invoice.missing.text">This invoice link isn't complete. Open it again from the email, or</T>{' '}
                <Link className="font-semibold text-brand-blue underline" to={contactPath('Invoice')}>
                  <T id="invoice.missing.link">send the board a message</T>
                </Link>
                .
              </p>
            </>
          )}
          {state === 'error' && (
            <>
              <p className="text-brand-redink font-semibold mb-4">The invoice could not be loaded. Check your connection and try again.</p>
              <button onClick={load} className="btn-outline">
                Try again
              </button>
            </>
          )}
        </div>
      </section>
    );
  }

  const isOrg = inv.tier !== 'active';
  const people = [inv.full_name + (isOrg ? ' (coordinator)' : ''), ...inv.representatives];
  const addressLines = (inv.address ?? '').split('\n').filter(Boolean);
  const billLines = [
    inv.bill_attn ? `Attn: ${inv.bill_attn}` : '',
    ...(inv.bill_address ?? '').split('\n'),
    inv.bill_email || inv.email,
  ].filter(Boolean);
  const meta: [string, string][] = receipt
    ? [
        ['Receipt for invoice', inv.number],
        ['Payment received', longDate(inv.received_on)],
        ['Paid by', inv.check_number ? `Check no. ${inv.check_number}` : 'Check'],
        ['Paid through', longDate(inv.paid_through)],
      ]
    : [
        ['Invoice no.', inv.number],
        ['Issued', longDate(inv.issued_on)],
        ['Due', 'On receipt'],
        ['PO number', inv.po_number || 'None given'],
      ];
  const stamp =
    inv.status === 'paid'
      ? 'text-[#0E7A4A] text-[20px] px-3.5 py-1.5 -rotate-[4deg]'
      : inv.status === 'void'
        ? 'text-brand-redink text-[13px] px-2.5 py-1.5'
        : 'text-brand-goldink bg-[#FBF3D9] text-[13px] px-2.5 py-1.5';

  return (
    <section className="bg-paper py-12 sm:py-16 print:bg-white print:py-0">
      <div className="wrap max-w-[820px]">
        <div className="print:hidden mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="text-[15px] max-w-[56ch]">
            {justMade && inv.status === 'open' ? (
              <p className="text-[#0E7A4A] font-semibold" role="status">
                <T id="invoice.made">Your invoice is ready, and we emailed it to you and the billing email. Print it or save it as a PDF for your accounts payable office.</T>
              </p>
            ) : inv.status === 'void' ? (
              <p className="text-muted font-semibold">
                <T id="invoice.void">This invoice was voided. Nothing is due on it.</T>
              </p>
            ) : receipt ? (
              <p className="text-muted">
                <T id="invoice.receipt">FAEMSE received this payment. Thank you.</T>
              </p>
            ) : (
              <p className="text-muted">
                <T id="invoice.open">This invoice is open. Pay by check as shown below.</T>
              </p>
            )}
          </div>
          <button type="button" onClick={() => window.print()} className="btn-red !py-3 !px-5 text-[15px]">
            Print or save as PDF
          </button>
        </div>

        <article
          aria-label={`${receipt ? 'Receipt' : 'Invoice'} ${inv.number}`}
          className="bg-white text-body border border-line rounded-md shadow-[0_10px_30px_rgba(10,33,59,.10)] p-6 sm:p-12 text-[14.5px] print:shadow-none print:border-0 print:p-0"
        >
          <header className="flex flex-wrap justify-between items-start gap-4 pb-5 border-b-[3px] border-ink">
            <div>
              <div className="font-disp font-bold text-[44px] leading-[.9] tracking-[0.03em] text-ink">FAEMSE</div>
              <div className="text-muted text-[13.5px] mt-1">Florida Association of EMS Educators</div>
              {addressLines.length > 0 && <div className="text-muted text-[13.5px] mt-1">{addressLines.filter((l) => l !== 'FAEMSE').join(' · ')}</div>}
              <div className="text-muted text-[13.5px] mt-1">faemse.org</div>
            </div>
            <div className="grid justify-items-end gap-2 text-right">
              <div className="font-disp font-bold text-[30px] leading-none tracking-[0.16em] uppercase text-ink">{receipt ? 'Receipt' : 'Invoice'}</div>
              <span className={`inline-block font-disp font-bold uppercase tracking-[0.16em] leading-none border-2 border-current rounded ${stamp}`}>
                {inv.status === 'paid' ? 'Paid' : inv.status === 'void' ? 'Void' : 'Open · due on receipt'}
              </span>
            </div>
          </header>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3 my-5">
            {meta.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted">{k}</dt>
                <dd className="font-semibold [font-variant-numeric:tabular-nums] break-words">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="grid sm:grid-cols-2 gap-5 py-4 border-y border-line">
            <div className="min-w-0">
              <h2 className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted mb-1">{receipt ? 'Received from' : 'Bill to'}</h2>
              <p className="break-words">
                <b>{inv.organization || inv.full_name}</b>
                {billLines.map((l, i) => (
                  <span key={i}>
                    <br />
                    {l}
                  </span>
                ))}
              </p>
            </div>
            <div className="min-w-0">
              <h2 className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted mb-1">Membership for</h2>
              <p className="break-words">
                {people.map((p, i) => (
                  <span key={i}>
                    {i > 0 && <br />}
                    {p}
                  </span>
                ))}
              </p>
            </div>
          </div>

          <table className="w-full border-collapse mt-4">
            <thead>
              <tr>
                <th className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted text-left py-2 border-b border-line">Description</th>
                <th className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted text-right py-2 border-b border-line">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="py-3 pr-4 border-b border-line align-top">{invoiceLine(inv, seatCap(inv.tier))}</td>
                <td className="py-3 border-b border-line text-right whitespace-nowrap [font-variant-numeric:tabular-nums] align-top">{money(inv.amount_cents)}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td className="pt-3 font-disp font-bold text-[22px] uppercase tracking-[0.04em] text-ink">{receipt ? 'Total paid' : 'Total due'}</td>
                <td className="pt-3 font-disp font-bold text-[22px] text-right whitespace-nowrap [font-variant-numeric:tabular-nums] text-ink">
                  {money(receipt ? (inv.amount_received_cents ?? inv.amount_cents) : inv.amount_cents)}
                </td>
              </tr>
            </tfoot>
          </table>

          {receipt ? (
            <p className="mt-5">
              <b>Paid in full. Thank you.</b>{' '}
              {inv.kind === 'join'
                ? 'Each person listed got an email with their sign-in details when this payment was recorded.'
                : 'The membership continues without a break.'}{' '}
              Sign in at faemse.org/login.
            </p>
          ) : (
            inv.status === 'open' && (
              <>
                <div className="mt-5 rounded-lg bg-paper p-4 sm:p-5 grid gap-2 print:border print:border-line">
                  <h2 className="font-disp font-semibold text-[12px] tracking-[0.16em] uppercase text-muted">How to pay</h2>
                  <p>
                    Make the check payable to <b>{inv.payee}</b> and mail it to:
                  </p>
                  {addressLines.length > 0 && (
                    <p className="font-semibold">
                      {addressLines.map((l, i) => (
                        <span key={i}>
                          {i > 0 && <br />}
                          {l}
                        </span>
                      ))}
                    </p>
                  )}
                  <p>Please write {inv.number} on the check.</p>
                  <p>To pay by bank transfer, contact the board at faemse.org/contact. To pay by card instead, use faemse.org/membership.</p>
                </div>
                <p className="mt-4">
                  {inv.kind === 'join'
                    ? 'Membership starts when FAEMSE receives payment. Sign-in details for everyone listed above arrive by email then.'
                    : 'Access continues as usual while this invoice is open. Payment adds a year to the membership.'}
                </p>
              </>
            )
          )}
          <p className="mt-4 text-[13px] text-muted">
            {inv.payee}
            {addressLines.length > 0 && <> · {addressLines.filter((l) => l !== 'FAEMSE').join(', ')}</>}
            {inv.ein && <> · Tax ID (EIN) {inv.ein}</>}
          </p>
        </article>
      </div>
    </section>
  );
}
