import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PageHead from '../components/PageHead';
import { contactPath, faq, honorary, membershipTerms, tiers } from '../content/data';
import { billToProblem } from '../lib/invoices';
import { repRows, type Representative } from '../lib/portal';
import { useSettings } from '../lib/settings';
import { supabase } from '../lib/supabase';
import { slug, T, useText } from '../lib/text';

const tierValue: Record<string, string> = {
  Active: 'active',
  Institutional: 'institutional',
  Corporate: 'corporate',
};

export default function Membership() {
  const formRef = useRef<HTMLDivElement>(null);
  const [tier, setTier] = useState('active');
  const [kind, setKind] = useState<'join' | 'renew'>('join');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  // Pay by invoice (AJ, 2026-11-30): for schools and employers that pay by
  // check. The application is saved as usual, then the invoices function makes
  // and emails the invoice and the page opens it.
  const [pay, setPay] = useState<'card' | 'invoice'>('card');
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const navigate = useNavigate();
  // Back from Stripe: ?paid=1 means the card cleared (the webhook activates
  // the membership within seconds), ?paid=0 means they backed out; the
  // application is still on file for the board either way.
  const [paidNotice, setPaidNotice] = useState<'success' | 'cancelled' | null>(null);
  const { online_dues: onlineDues } = useSettings();
  const isOrg = tier === 'institutional' || tier === 'corporate';
  // Representatives the form takes: every seat but the coordinator's, so
  // four for institutional (five seats) and two for corporate (three seats,
  // board 2026-11-04).
  const repCount = repRows(tier);

  useEffect(() => {
    // The portal's "Pay by invoice" link: ?invoice=1&renew=1.
    const q = new URLSearchParams(window.location.search);
    if (q.get('invoice') === '1') setPay('invoice');
    if (q.get('renew') === '1') setKind('renew');
    if (q.get('invoice') === '1' || q.get('renew') === '1') formRef.current?.scrollIntoView({ block: 'start' });
  }, []);

  useEffect(() => {
    const paid = new URLSearchParams(window.location.search).get('paid');
    if (paid === '1') setPaidNotice('success');
    else if (paid === '0') setPaidNotice('cancelled');
    if (paid !== null) {
      window.history.replaceState(null, '', window.location.pathname);
      formRef.current?.scrollIntoView({ block: 'start' });
    }
  }, []);

  function pickTier(name: string) {
    setTier(tierValue[name] ?? 'active');
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    // Honeypot: bots fill it, people never see it. Pretend success, write nothing.
    if (String(data.website ?? '') !== '') {
      setStatus('sent');
      form.reset();
      return;
    }
    const bill = {
      attn: String(data.bill_attn ?? '').trim(),
      email: String(data.bill_email ?? '').trim(),
      address: String(data.bill_address ?? '').trim(),
      po: String(data.bill_po ?? '').trim(),
    };
    setInvoiceError(null);
    if (pay === 'invoice') {
      const problem = billToProblem(bill);
      if (problem) {
        setInvoiceError(problem);
        return;
      }
    }
    setStatus('sending');
    setPaidNotice(null);
    // Organizations: the people the coordinator wants seated, up to
    // repCount (the coordinator takes the last seat). A row counts only with
    // both a name and an email; the coordinator's own address is not a seat
    // twice.
    const coordinatorEmail = String(data.email).trim().toLowerCase();
    const representatives: Representative[] = [];
    if (isOrg) {
      for (let i = 1; i <= repCount; i++) {
        const name = String(data[`rep_name_${i}`] ?? '').trim();
        const email = String(data[`rep_email_${i}`] ?? '').trim().toLowerCase();
        if (name && email && email !== coordinatorEmail && !representatives.some((r) => r.email === email)) {
          representatives.push({ name, email });
        }
      }
    }
    // The id is minted here so the payment step can name this application
    // without needing to read the table back (anonymous visitors can only
    // insert).
    const id = crypto.randomUUID();
    const { error } = await supabase.from('membership_applications').insert({
      id,
      kind,
      tier,
      full_name: String(data.full_name),
      email: String(data.email),
      phone: String(data.phone ?? '') || null,
      organization: String(data.organization ?? '') || null,
      county: String(data.county ?? '') || null,
      cert_level: String(data.cert_level ?? '') || null,
      note: String(data.note ?? '') || null,
      representatives,
    });
    if (error) {
      setStatus('error');
      return;
    }
    if (pay === 'invoice') {
      const { data: made, error: invErr } = await supabase.functions.invoke('invoices', {
        body: { action: 'create', application_id: id, bill },
      });
      const token = (made as { token?: string } | null)?.token;
      if (token) {
        navigate(`/invoice?t=${token}&new=1`);
        return;
      }
      // The function's own words when it refused (too many today, ...).
      let why = '';
      try {
        const ctx = (invErr as { context?: Response } | null)?.context;
        why = ctx ? String(((await ctx.json()) as { error?: string }).error ?? '') : '';
      } catch {
        /* keep the general message */
      }
      setStatus('idle');
      setInvoiceError(`${why || 'The invoice could not be made right now.'} Your application is saved; the board will follow up by email.`);
      form.reset();
      return;
    }
    // Paid tiers go straight to the card page (board decision, 2026-09-30).
    // The function checks the Online dues switch itself; if it refuses, the
    // application is still on file and the board follows up as before.
    if (onlineDues) {
      const { data: checkout } = await supabase.functions.invoke('apply-checkout', { body: { application_id: id } });
      const url = (checkout as { url?: string } | null)?.url;
      if (url) {
        window.location.assign(url);
        return;
      }
    }
    setStatus('sent');
    form.reset();
  }

  const input =
    'mt-1.5 w-full rounded-xl border border-line px-4 py-3 focus:border-brand-blue outline-none';
  const label = 'text-[13px] font-bold uppercase tracking-wide text-muted';
  const typeAria = useText('membership.form.type.aria', 'Application type');
  const certPlaceholder = useText('membership.form.cert.placeholder', 'e.g. Paramedic, EMT, RN');

  return (
    <>
      <PageHead
        id="membership"
        eyebrow="Membership"
        title="Join FAEMSE"
        sub="Four classes of membership, one community. Dues fund the workshops, the knowledge archive, and the advocacy that every Florida EMS program benefits from."
      />
      <section className="py-20 bg-paper">
        <div className="wrap">
          <div className="grid md:grid-cols-3 gap-6">
            {tiers.map((t) => (
              <div
                key={t.name}
                className={
                  t.featured
                    ? 'relative rounded-[20px] p-8 bg-white border-2 border-transparent [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(140deg,#F5CE5A,#B18516_55%,#2560E8)_border-box] shadow-[0_30px_70px_rgba(10,33,59,.18)]'
                    : 'card p-8'
                }
              >
                {t.featured && (
                  <span className="absolute -top-3.5 left-8 bg-gradient-to-br from-brand-goldsoft to-brand-golddeep text-ink2 font-disp font-bold text-[13px] tracking-[0.18em] px-4 py-1.5 rounded-full shadow-[0_8px_24px_rgba(223,175,55,.4)]">
                    <T id="membership.tiers.popular">MOST POPULAR</T>
                  </span>
                )}
                <h2 className="font-disp font-bold uppercase text-2xl">
                  <T id={`tiers.${slug(t.name)}.name`}>{t.name}</T>
                </h2>
                <p className="text-[13.5px] text-muted mb-5">
                  <T id={`tiers.${slug(t.name)}.who`}>{t.who}</T>
                </p>
                <p className="font-disp font-bold text-[54px] leading-none [font-variant-numeric:tabular-nums]">
                  {t.price}
                  <small className="text-[17px] font-body font-semibold text-muted"> {t.per}</small>
                </p>
                <ul className="my-6 space-y-3 text-[14.5px]">
                  {t.perks.map((p, i) => (
                    <li key={p} className="flex gap-2.5">
                      <span className="text-[#17A76A] font-bold">✓</span>
                      <T id={`tiers.${slug(t.name)}.perk.${slug(p)}`}>{p}</T>
                    </li>
                  ))}
                </ul>
                <button onClick={() => pickTier(t.name)} className={t.featured ? 'btn-red w-full' : 'btn-outline w-full'}>
                  <T id={`tiers.${slug(t.name)}.cta`}>{`Apply as ${t.name}`}</T>
                </button>
              </div>
            ))}
          </div>

          <div className="grid md:grid-cols-[1fr_1.4fr] gap-6 mt-6">
            <div className="border border-dashed border-line rounded-2xl p-6 bg-white">
              <b className="font-disp uppercase text-lg block">
                <T id="membership.honorary.name">{honorary.name}</T>
              </b>
              <p className="text-[13.5px] text-muted mt-1.5">
                <T id="membership.honorary.who">{honorary.who}</T>
              </p>
            </div>
            <div className="card p-6">
              <b className="font-disp uppercase text-lg block mb-2.5">
                <T id="membership.terms.h3">Membership terms</T>
              </b>
              <ul className="space-y-2 text-[14px] text-muted">
                {membershipTerms.map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <span className="text-brand-gold flex-none">◆</span>
                    <T id={`membership.terms.${slug(t)}`}>{t}</T>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <p className="text-muted text-[14px] mt-6 max-w-[80ch]">
            <T id="membership.eligibility">
              Membership is open to anyone involved or interested in the education and training of
              EMS and out-of-hospital personnel. Applicants are considered without regard to race,
              age, gender, creed, or color.
            </T>
          </p>
        </div>
      </section>

      {/* Application form */}
      <section className="py-20 bg-white" ref={formRef} id="apply">
        <div className="wrap max-w-[840px]">
          <p className="eyebrow">
            <T id="membership.apply.eyebrow">Apply</T>
          </p>
          <h2 className="h-sec">
            <T id="membership.apply.h2">Join or renew</T>
          </h2>
          <p className="text-muted text-[16px] max-w-[62ch] mb-8">
            {onlineDues ? (
              <T id="membership.apply.text.pay">
                Fill in the form and pay on a secure card page: your membership starts the moment the
                payment clears, and we email you a link to set up your portal login. Your school or
                employer pays by check? Choose Pay by invoice and you get an invoice right away; the
                membership starts when FAEMSE receives the check.
              </T>
            ) : (
              <T id="membership.apply.text">
                Submit your application. The Secretary reviews it under the bylaws; once it is
                approved, the board follows up with dues payment and your portal account. No payment
                is collected on this form.
              </T>
            )}
            {onlineDues && (
              <>
                {' '}
                <T id="membership.apply.online">Already have a portal login? You can also renew in the</T>{' '}
                <Link to="/login" className="font-semibold text-brand-blue hover:underline">
                  <T id="membership.apply.online.link">member portal</T>
                </Link>
                .
              </>
            )}
          </p>
          {paidNotice === 'success' && (
            <p className="mb-6 rounded-xl border border-[#0E7A4A]/30 bg-[#0E7A4A]/10 text-[#0E7A4A] font-semibold text-[15px] px-5 py-4" role="status">
              <T id="membership.paid.success">
                Payment received. Welcome to FAEMSE. Your membership is active, and within a minute
                you will get an email with a link to set your portal password. Check your spam
                folder if it has not arrived.
              </T>
            </p>
          )}
          {paidNotice === 'cancelled' && (
            <p className="mb-6 rounded-xl border border-line bg-paper text-muted font-semibold text-[15px] px-5 py-4" role="status">
              <T id="membership.paid.cancelled">
                The payment was not completed. Your application is saved; the board will follow up by
                email, or you can submit the form again to return to the payment page.
              </T>
            </p>
          )}

          <form onSubmit={onSubmit} className="card p-8">
            <div className="absolute w-px h-px overflow-hidden [clip:rect(0,0,0,0)]" aria-hidden>
              <label>
                Leave this field empty
                <input name="website" type="text" tabIndex={-1} autoComplete="off" />
              </label>
            </div>

            <div className="flex flex-wrap gap-3 mb-6" role="radiogroup" aria-label={typeAria}>
              {(['join', 'renew'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => setKind(k)}
                  className={`px-5 py-2.5 rounded-full font-bold text-[14px] border transition-colors ${
                    kind === k
                      ? 'bg-ink text-white border-ink'
                      : 'bg-white text-muted border-line hover:border-ink'
                  }`}
                >
                  {k === 'join' ? (
                    <T id="membership.form.type.join">I'm joining</T>
                  ) : (
                    <T id="membership.form.type.renew">I'm renewing</T>
                  )}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-4 mb-4">
              <label className="block">
                <span className={label}>
                  <T id="membership.form.tier.label">Membership tier</T>
                </span>
                <select name="tier" value={tier} onChange={(e) => setTier(e.target.value)} className={input}>
                  <option value="active">Active — $50/yr</option>
                  <option value="institutional">Institutional — $250/yr</option>
                  <option value="corporate">Corporate — $200/yr</option>
                </select>
              </label>
              <label className="block">
                <span className={label}>
                  {isOrg ? <T id="membership.form.name.label.org">Coordinator's full name</T> : <T id="membership.form.name.label">Full name</T>}
                </span>
                <input name="full_name" autoComplete="name" required maxLength={200} className={input} />
              </label>
            </div>
            <div className="grid sm:grid-cols-2 gap-4 mb-4">
              <label className="block">
                <span className={label}>
                  {isOrg ? <T id="membership.form.email.label.org">Coordinator's email</T> : <T id="membership.form.email.label">Email</T>}
                </span>
                <input name="email" type="email" autoComplete="email" required maxLength={254} className={input} />
              </label>
              <label className="block">
                <span className={label}>
                  <T id="membership.form.phone.label">Phone (optional)</T>
                </span>
                <input name="phone" type="tel" autoComplete="tel" maxLength={40} className={input} />
              </label>
            </div>
            <div className="grid sm:grid-cols-3 gap-4 mb-4">
              <label className="block sm:col-span-1">
                <span className={label}>
                  {isOrg ? <T id="membership.form.org.label.org">Organization name</T> : <T id="membership.form.org.label">Organization / program</T>}
                </span>
                <input name="organization" autoComplete="organization" required={isOrg} maxLength={300} className={input} />
              </label>
              <label className="block">
                <span className={label}>
                  <T id="membership.form.county.label">County</T>
                </span>
                <input name="county" maxLength={100} className={input} />
              </label>
              <label className="block">
                <span className={label}>
                  <T id="membership.form.cert.label">Certification level</T>
                </span>
                <input name="cert_level" maxLength={100} placeholder={certPlaceholder} className={input} />
              </label>
            </div>
            {isOrg && (
              <fieldset className="mb-4 rounded-2xl border border-line bg-paper/60 p-5">
                <legend className="px-2 font-disp font-bold uppercase text-[15px] tracking-[0.06em]">
                  <T id="membership.form.reps.legend">Your representatives</T>
                </legend>
                <p className="text-muted text-[13.5px] mb-4 max-w-[70ch]">
                  {tier === 'corporate' ? (
                    <T id="membership.form.reps.text.corporate">
                      The membership covers three people: the coordinator above plus up to two more. Everyone listed
                      becomes a member the moment the payment clears and gets their own portal login. Corporate seats do
                      not vote. Leave rows blank to fill them later, and when you renew, whoever you list replaces last
                      year's names.
                    </T>
                  ) : (
                    <T id="membership.form.reps.text">
                      The membership covers five people: the coordinator above plus up to four more. Everyone listed
                      becomes a member the moment the payment clears and gets their own portal login. Leave rows blank
                      to fill them later, and when you renew, whoever you list replaces last year's names.
                    </T>
                  )}
                </p>
                <div className="space-y-3">
                  {Array.from({ length: repCount }, (_, i) => i + 1).map((i) => (
                    <div key={i} className="grid sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="sr-only">Representative {i} name</span>
                        <input name={`rep_name_${i}`} maxLength={200} placeholder={`Representative ${i}: full name`} className={input} />
                      </label>
                      <label className="block">
                        <span className="sr-only">Representative {i} email</span>
                        <input name={`rep_email_${i}`} type="email" maxLength={254} placeholder="Their email" className={input} />
                      </label>
                    </div>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="block mb-6">
              <span className={label}>
                <T id="membership.form.note.label">Anything else? (optional)</T>
              </span>
              <textarea name="note" maxLength={2000} rows={3} className={input} />
            </label>
            <fieldset className="mb-6">
              <legend className={label}>
                <T id="membership.form.pay.legend">How will you pay?</T>
              </legend>
              <div className="flex flex-wrap gap-3 mt-2" role="radiogroup" aria-label="Payment">
                {(['card', 'invoice'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={pay === p}
                    onClick={() => setPay(p)}
                    className={`px-5 py-2.5 rounded-full font-bold text-[14px] border transition-colors ${
                      pay === p ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:border-ink'
                    }`}
                  >
                    {p === 'invoice' ? (
                      <T id="membership.form.pay.invoice">Pay by invoice (check)</T>
                    ) : onlineDues ? (
                      <T id="membership.form.pay.card">Card, now</T>
                    ) : (
                      <T id="membership.form.pay.later">The board follows up</T>
                    )}
                  </button>
                ))}
              </div>
            </fieldset>
            {pay === 'invoice' && (
              <fieldset className="mb-6 rounded-2xl border border-line bg-paper/60 p-5">
                <legend className="px-2 font-disp font-bold uppercase text-[15px] tracking-[0.06em]">
                  <T id="membership.form.bill.legend">Who should the invoice go to?</T>
                </legend>
                <p className="text-muted text-[13.5px] mb-4 max-w-[70ch]">
                  <T id="membership.form.bill.text">
                    All optional. The invoice is made out to the organization above, or to you, and emailed to you and the
                    billing email. Your membership starts when FAEMSE receives the check.
                  </T>
                </p>
                <div className="grid sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className={label}>
                      <T id="membership.form.bill.attn">Attention</T>
                    </span>
                    <input name="bill_attn" maxLength={200} placeholder="Accounts Payable" className={input} />
                  </label>
                  <label className="block">
                    <span className={label}>
                      <T id="membership.form.bill.email">Billing email</T>
                    </span>
                    <input name="bill_email" type="email" maxLength={320} className={input} />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={label}>
                      <T id="membership.form.bill.address">Mailing address</T>
                    </span>
                    <textarea name="bill_address" maxLength={500} rows={2} className={input} />
                  </label>
                  <label className="block">
                    <span className={label}>
                      <T id="membership.form.bill.po">PO number</T>
                    </span>
                    <input name="bill_po" maxLength={100} className={input} />
                  </label>
                </div>
              </fieldset>
            )}
            <button type="submit" disabled={status === 'sending'} className="btn-red w-full sm:w-auto disabled:opacity-60">
              {status === 'sending' ? (
                <T id="membership.form.submit.sending">Submitting…</T>
              ) : pay === 'invoice' ? (
                <T id="membership.form.submit.invoice">Create my invoice</T>
              ) : onlineDues ? (
                <T id="membership.form.submit.pay">Continue to payment</T>
              ) : kind === 'join' ? (
                <T id="membership.form.submit.join">Submit application</T>
              ) : (
                <T id="membership.form.submit.renew">Submit renewal</T>
              )}
            </button>
            {status === 'sent' && (
              <p className="mt-4 text-[#0E7A4A] font-semibold" role="status">
                <T id="membership.form.sent">
                  Application received. The Secretary reviews applications under the bylaws; once
                  yours is approved, the board will follow up at the email you provided with dues
                  and account details.
                </T>
              </p>
            )}
            {invoiceError && (
              <p className="mt-4 text-brand-redink font-semibold" role="alert">
                {invoiceError}
              </p>
            )}
            {status === 'error' && (
              <p className="mt-4 text-brand-redink font-semibold" role="alert">
                <T id="membership.form.error.retry">
                  Something went wrong submitting the application. Please try again in a minute, or
                </T>{' '}
                <Link className="underline" to={contactPath('Membership application')}>
                  <T id="membership.form.error.link">send the board a message</T>
                </Link>
                .
              </p>
            )}
          </form>
        </div>
      </section>

      <section className="py-20 bg-paper">
        <div className="wrap max-w-[840px]">
          <p className="eyebrow">
            <T id="membership.faq.eyebrow">Questions</T>
          </p>
          <h2 className="h-sec">
            <T id="membership.faq.h2">Before you join</T>
          </h2>
          <div className="mt-8 space-y-3.5">
            {faq.map((f, i) => (
              <details key={f.q} className="card overflow-hidden group">
                <summary className="cursor-pointer list-none flex justify-between items-center gap-4 px-7 py-5 font-bold text-[16.5px]">
                  <T id={`membership.faq.${slug(f.q)}.q`}>{f.q}</T>
                  <span className="flex-none w-7 h-7 rounded-full bg-[#E7EEFF] grid place-items-center font-bold text-[#1A47B8] transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="px-7 pb-6 text-muted text-[15px] max-w-[65ch]">
                  <T id={`membership.faq.${slug(f.q)}.a`}>{f.a}</T>
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
