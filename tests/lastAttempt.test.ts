// The last-attempt email to lapsed members (AJ, 2027-01-02). It says member
// access has ended, so it must never go out inside the grace window.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GRACE_DAYS, seatCap } from '../src/lib/portal.ts';
import { LAST_ATTEMPT, lastAttemptEmail, type Lapsed } from '../supabase/functions/renewal-reminders/lastAttempt.ts';

const member: Lapsed = {
  target: 'member',
  id: 'm1',
  expires_at: '2026-10-31',
  emails: ['jane@example.org'],
  full_name: 'Jane Q. Doe',
  org_name: null,
  org_kind: null,
  dues_cents: 5000,
};
const org: Lapsed = { ...member, target: 'organization', id: 'o1', org_name: 'Example College', org_kind: 'institutional', dues_cents: 25000 };

describe('when it goes out', () => {
  it('is the first day after the grace window', () => {
    assert.equal(-LAST_ATTEMPT, GRACE_DAYS + 1);
  });

  it('matches the database: the window it opens and the value it logs', () => {
    const sql = readFileSync(new URL('../supabase/migrations/20270102_last_attempt.sql', import.meta.url), 'utf8');
    assert.ok(sql.includes(`7, ${LAST_ATTEMPT})`));
    assert.equal(sql.split(`and p_today - ${-LAST_ATTEMPT}`).length - 1, 2);
  });
});

describe('the email to a person', () => {
  const { subject, text } = lastAttemptEmail(member, 'FAEMSE\n1 Example St');
  it('greets them by first name and gives the date, the dues and the link', () => {
    assert.equal(subject, "We'd like you back in FAEMSE");
    assert.ok(text.startsWith('Hi Jane,\n'));
    assert.ok(text.includes('Your FAEMSE membership expired on October 31, 2026'));
    assert.ok(text.includes('$50 for the year'));
    assert.ok(text.includes('https://faemse.org/membership?renew=1'));
  });
  it('ends with the mailing address when there is one', () => {
    assert.ok(text.endsWith('--\nFAEMSE\n1 Example St'));
    assert.ok(lastAttemptEmail(member).text.endsWith('The FAEMSE Board'));
  });
  it('copes with no name', () => {
    assert.ok(lastAttemptEmail({ ...member, full_name: null }).text.startsWith('Hi there,'));
  });
});

describe('the email to an organization', () => {
  const words: Record<number, string> = { 3: 'three', 5: 'five' };
  for (const [kind, cents, dues] of [['institutional', 25000, '$250'], ['corporate', 20000, '$200']] as const) {
    it(`names the ${kind} membership, its dues and its seats`, () => {
      const { subject, text } = lastAttemptEmail({ ...org, org_kind: kind, dues_cents: cents });
      assert.equal(subject, "We'd like Example College back in FAEMSE");
      assert.ok(text.includes(`Example College's ${kind} membership in FAEMSE expired on October 31, 2026`));
      assert.ok(text.includes(`${dues} for the year`));
      assert.ok(text.includes(`up to ${words[seatCap(kind)]} people, including you`));
    });
  }
});
