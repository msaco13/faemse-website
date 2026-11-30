// Pay by invoice (AJ, 2026-11-30): the rules the form, the invoice page and
// Admin → Inbox → Invoices share. Seat counts come from seatCap(), so a
// change to the seats shows up here too.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  amountWarning,
  billToProblem,
  invoiceLine,
  invoiceRecipients,
  invoiceToken,
  money,
  parseDollars,
  parseEmailList,
  seatedPeople,
  signInPeople,
} from '../src/lib/invoices.ts';
import { seatCap } from '../src/lib/portal.ts';

const org = {
  kind: 'join' as const,
  tier: 'institutional' as const,
  full_name: 'Maria Lopez',
  email: 'MLopez@Example.edu',
  organization: 'Example State College',
  representatives: [
    { name: 'Dev Patel', email: 'dpatel@example.edu' },
    { name: 'Ana Ruiz', email: 'aruiz@example.edu' },
    { name: 'Chris Long', email: 'clong@example.edu' },
    { name: 'Kim Tran', email: 'ktran@example.edu' },
  ],
};

describe('invoice wording', () => {
  it('prints amounts with cents', () => {
    assert.equal(money(25000), '$250.00');
    assert.equal(money(5050), '$50.50');
    assert.equal(money(125000), '$1,250.00');
  });

  it('names what is being paid for', () => {
    assert.equal(
      invoiceLine({ tier: 'active', kind: 'join', full_name: 'Sam Ortiz', organization: 'Example Fire Rescue' }, seatCap('active')),
      'Active membership for Sam Ortiz, one year (new member)',
    );
    assert.equal(
      invoiceLine(org, seatCap('institutional')),
      'Institutional membership for Example State College, one year, up to 5 people (new member)',
    );
    assert.equal(
      invoiceLine({ ...org, tier: 'corporate', kind: 'renew' }, seatCap('corporate')),
      'Corporate membership for Example State College, one year, up to 3 people (renewal)',
    );
  });
});

describe('who gets the invoice and the receipt', () => {
  it('sends to the applicant and the billing address once each', () => {
    assert.deepEqual(invoiceRecipients('Pat@X.org', 'ap@x.org'), ['pat@x.org', 'ap@x.org']);
    assert.deepEqual(invoiceRecipients('pat@x.org', 'PAT@x.org'), ['pat@x.org']);
    assert.deepEqual(invoiceRecipients('pat@x.org', ''), ['pat@x.org']);
    assert.deepEqual(invoiceRecipients('pat@x.org', null), ['pat@x.org']);
  });

  it('reads a list of addresses and points at the bad one', () => {
    assert.deepEqual(parseEmailList('a@x.org, B@y.org; a@x.org'), { list: ['a@x.org', 'b@y.org'], bad: null });
    assert.deepEqual(parseEmailList('a@x.org, nope'), { list: ['a@x.org', 'nope'], bad: 'nope' });
    assert.deepEqual(parseEmailList('  '), { list: [], bad: null });
  });
});

describe('the bill-to fields', () => {
  const ok = { attn: 'Accounts Payable', email: 'ap@college.edu', address: '1 Main St', po: 'PO-1' };
  it('accepts a blank billing email and a valid one', () => {
    assert.equal(billToProblem(ok), null);
    assert.equal(billToProblem({ ...ok, email: '' }), null);
  });
  it('refuses a bad billing email and overlong fields', () => {
    assert.equal(billToProblem({ ...ok, email: 'ap at college' }), 'Check the billing email.');
    assert.equal(billToProblem({ ...ok, po: 'x'.repeat(101) }), 'The PO number is too long.');
    assert.equal(billToProblem({ ...ok, address: 'x'.repeat(501) }), 'The mailing address is too long.');
  });
});

describe('Mark paid', () => {
  it('reads the check amount', () => {
    assert.equal(parseDollars('250'), 25000);
    assert.equal(parseDollars('$1,250.00'), 125000);
    assert.equal(parseDollars('49.5'), 4950);
    assert.equal(parseDollars('0'), null);
    assert.equal(parseDollars('ten'), null);
    assert.equal(parseDollars('1.234'), null);
  });

  it('warns, never blocks, when the check does not match', () => {
    assert.equal(amountWarning(25000, 25000), null);
    assert.match(amountWarning(20000, 25000) ?? '', /check is for \$200\.00, but the invoice is \$250\.00/);
    assert.equal(amountWarning(null, 25000), 'Enter the amount on the check.');
  });

  it('seats the applicant plus up to the seats left, as the function does', () => {
    assert.deepEqual(
      seatedPeople(org, seatCap('institutional')).map((p) => p.email),
      ['mlopez@example.edu', 'dpatel@example.edu', 'aruiz@example.edu', 'clong@example.edu', 'ktran@example.edu'],
    );
    // Corporate: three seats, so the applicant and two more.
    assert.equal(seatedPeople({ ...org, tier: 'corporate' }, seatCap('corporate')).length, 3);
    // An individual seats only themselves.
    assert.deepEqual(seatedPeople({ ...org, tier: 'active' }, seatCap('active')), [{ name: 'Maria Lopez', email: 'mlopez@example.edu' }]);
  });

  it('skips listed people with no name, a bad email, or listed twice', () => {
    const messy = {
      ...org,
      representatives: [
        { name: 'Maria again', email: 'mlopez@example.edu' },
        { name: '', email: 'noname@example.edu' },
        { name: 'Bad Email', email: 'nope' },
        { name: 'Dev Patel', email: 'DPatel@example.edu' },
        { name: 'Dev twice', email: 'dpatel@example.edu' },
      ],
    };
    assert.deepEqual(seatedPeople(messy, seatCap('institutional')).map((p) => p.name), ['Maria Lopez', 'Dev Patel']);
  });

  it('sends sign-in details to everyone joining, and on a renewal only to people with no login', () => {
    const known = new Set(['mlopez@example.edu', 'dpatel@example.edu']);
    const has = (e: string) => known.has(e);
    assert.equal(signInPeople(org, seatCap('institutional'), has).length, 5);
    assert.deepEqual(
      signInPeople({ ...org, kind: 'renew' }, seatCap('institutional'), has).map((p) => p.name),
      ['Ana Ruiz', 'Chris Long', 'Kim Tran'],
    );
  });
});

describe('the invoice link', () => {
  it('takes only a 32-character lowercase hex token', () => {
    assert.equal(invoiceToken('?t=c6e64bd360e140c8b2aa7615452bc8ca'), 'c6e64bd360e140c8b2aa7615452bc8ca');
    assert.equal(invoiceToken('?t=C6E64BD360E140C8B2AA7615452BC8CA'), null);
    assert.equal(invoiceToken('?t=abc'), null);
    assert.equal(invoiceToken(''), null);
  });
});
