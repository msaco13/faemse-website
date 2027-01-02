// The last-attempt email (AJ, 2027-01-02): one email to a lapsed member or
// organization, sent about three months after the paid-through date.
// Plain functions with no Deno or network use, so tests/lastAttempt.test.ts
// runs them under Node. Who gets it is decided in the database
// (lapsed_last_attempt(), supabase/migrations/20270102_last_attempt.sql).

// reminder_log.days_before for this email: 91 days AFTER expiration, the
// first day the 90-day grace window (bylaws 2.05) is over.
export const LAST_ATTEMPT = -91;

export const RENEW_LINK = 'https://faemse.org/membership?renew=1';

export type Lapsed = {
  target: 'member' | 'organization';
  id: string;
  expires_at: string;
  emails: string[];
  full_name: string | null;
  org_name: string | null;
  org_kind: 'institutional' | 'corporate' | null;
  dues_cents: number;
};

function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
}

function dollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

// Seats, the coordinator included: the same numbers as org_seat_cap().
const SEATS = { institutional: 'five', corporate: 'three' } as const;

export function lastAttemptEmail(r: Lapsed, address = ''): { subject: string; text: string } {
  const firstName = (r.full_name ?? '').trim().split(/\s+/)[0] || 'there';
  const when = longDate(r.expires_at);
  const org = r.target === 'organization';
  const name = (r.org_name ?? '').trim() || 'Your organization';
  const kind = r.org_kind ?? 'institutional';

  const opening = org
    ? [
        `${name}'s ${kind} membership in FAEMSE expired on ${when}, and its representatives' member access has now ended. We'd like to have you back.`,
        '',
        `Renewing costs ${dollars(r.dues_cents)} for the year and seats up to ${SEATS[kind]} people, including you. Choose "I'm renewing", use this same email address, and list who you want seated. They don't have to be the same people as last year.`,
      ]
    : [
        `Your FAEMSE membership expired on ${when}, and your member access has now ended. We'd like to have you back.`,
        '',
        `Renewing costs ${dollars(r.dues_cents)} for the year. Choose "I'm renewing" and use this same email address, so it goes on your existing record.`,
      ];

  const text = [
    `Hi ${firstName},`,
    '',
    ...opening,
    '',
    RENEW_LINK,
    '',
    'Your new year starts the day you pay, so you aren\'t charged for the months since it expired. You can pay by card, or choose "Pay by invoice" and mail a check. If a check is already on its way, thank you, and please ignore this.',
    '',
    "This is the last reminder we'll send about this membership. If you've decided not to renew, you don't need to do anything. If there's a reason we should hear, just reply. It goes straight to the board.",
    '',
    'Thank you for the time you spent with us.',
    '',
    'The FAEMSE Board',
    ...(address.trim() ? ['', '--', address.trim()] : []),
  ].join('\n');

  return { subject: org ? `We'd like ${name} back in FAEMSE` : "We'd like you back in FAEMSE", text };
}
