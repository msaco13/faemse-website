// Announcement emails (AJ, 2026-12-18): the email built from a slide, the
// link that opens the homepage on it, and when a slide can go out.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { audienceLine, sentLine, showingToday, SLIDE_PARAM, slideToOpen } from '../src/lib/announce.ts';
import { parseSlideBody, slideHref } from '../src/lib/slideBody.ts';
import { announcementLink, buildEmail, emailSubject, parseBody, safeHref, UNSUBSCRIBE } from '../supabase/functions/announce/email.ts';

const poster = {
  id: 'dda439c6-7d0d-4004-a14e-7b85cdc11f5e',
  kicker: 'Entries due December 31, 2026',
  title: 'EMSAC F.L.E.X. Poster Contest',
  body:
    'Show what your agency, hospital or school does well.\n' +
    '- Enter: a 36" × 48" PDF and a 250-word abstract https://bemo.readyop.com/fs/4dHM/1f39bfda\n' +
    '- Awards: first, second and third place\n' +
    '- See the calendar /events',
};

describe('the email keeps the slide rules', () => {
  // The edge function can't import the site's code, so email.ts copies
  // parseSlideBody() and slideHref(). These must agree.
  const bodies = [
    poster.body,
    'Plain line.\nSecond line.',
    '- Program hubs: What directors must do. https://faemse.org/hubs\n- Plain item\n-not an item',
    '- Title: text javascript:alert(1)\n- Link only /events\n- Bad: //evil.example',
    '',
  ];
  for (const b of bodies) {
    it(`reads ${JSON.stringify(b.slice(0, 30))} the same way`, () => {
      assert.deepEqual(parseBody(b), parseSlideBody(b));
    });
  }
  for (const h of ['https://faemse.org/x', 'http://localhost/x', '/events', '//evil.example', 'javascript:alert(1)', 'mailto:a@b.co']) {
    it(`treats ${h} the same way`, () => assert.equal(safeHref(h), slideHref(h)));
  }
});

describe('announcement email', () => {
  it('puts the kicker in the subject', () => {
    assert.equal(emailSubject(poster), 'EMSAC F.L.E.X. Poster Contest: Entries due December 31, 2026');
    assert.equal(emailSubject({ ...poster, kicker: '' }), 'EMSAC F.L.E.X. Poster Contest');
    assert.equal(emailSubject({ ...poster, title: 'Ready?', kicker: 'Sign up now' }), 'Ready? Sign up now');
    assert.equal(emailSubject({ ...poster, title: 'Two\nlines', kicker: null }), 'Two lines');
  });

  it("links its button to the homepage on this slide", () => {
    const link = announcementLink(poster.id);
    assert.equal(link, `https://faemse.org/?slide=${poster.id}`);
    assert.equal(new URL(link).searchParams.get(SLIDE_PARAM), poster.id);
    assert.ok(buildEmail(poster).html.includes(`href="${link}"`));
  });

  it("escapes the slide's words", () => {
    const { html } = buildEmail({ ...poster, title: 'A <b>bold</b> & "quoted" title', body: '<script>x</script>' });
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('A &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot; title'));
  });

  it('makes checklist links full addresses and drops unsafe ones', () => {
    const { html, text } = buildEmail(poster);
    assert.ok(html.includes('href="https://bemo.readyop.com/fs/4dHM/1f39bfda"'));
    assert.ok(html.includes('href="https://faemse.org/events"'));
    assert.ok(text.includes('- See the calendar (https://faemse.org/events)'));
    const bad = buildEmail({ ...poster, body: '- Click: here javascript:alert(1)' });
    assert.ok(!bad.html.includes('href="javascript'));
  });

  it("gives members an unsubscribe link, and the admin's test none", () => {
    const members = buildEmail(poster, { address: '7901 4th St N #9219, St. Petersburg, FL 33702' });
    assert.ok(members.html.includes(`href="${UNSUBSCRIBE}"`));
    assert.ok(members.text.includes(UNSUBSCRIBE));
    assert.ok(members.html.includes('St. Petersburg'));
    const test = buildEmail(poster, { test: true });
    assert.ok(!test.html.includes(UNSUBSCRIBE));
    assert.ok(test.html.includes('Test email: only you got this.'));
  });
});

describe('opening the homepage on a slide', () => {
  const ids = ['welcome', 'a', 'b', undefined];
  it('finds the slide', () => {
    assert.equal(slideToOpen(ids, 'b'), 2);
    assert.equal(slideToOpen(ids, ' a '), 1);
  });
  it('starts as usual when the slide came down or none was asked for', () => {
    assert.equal(slideToOpen(ids, 'gone'), -1);
    assert.equal(slideToOpen(ids, ''), -1);
    assert.equal(slideToOpen(ids, null), -1);
  });
});

describe('which slides can be emailed', () => {
  const today = '2026-12-18';
  it('only one showing on the homepage today', () => {
    assert.equal(showingToday({ starts_on: '2026-12-14', expires_on: '2026-12-31' }, today), true);
    assert.equal(showingToday({ starts_on: '2026-12-18', expires_on: '2026-12-18' }, today), true);
    assert.equal(showingToday({ starts_on: null, expires_on: null }, today), true);
    assert.equal(showingToday({ starts_on: '2026-12-19' }, today), false);
    assert.equal(showingToday({ expires_on: '2026-12-17' }, today), false);
    assert.equal(showingToday({ show_slide: false }, today), false);
    assert.equal(showingToday({ is_welcome: true }, today), false);
  });
});

describe('what the prompt says', () => {
  it('counts the members', () => {
    assert.equal(
      audienceLine({ total: 152, paid_up: 113, grace: 39 }),
      'Goes to 152 members: 113 paid up and 39 in the 90-day grace window after their paid-through date. Members who opted out of the listserv are left off.',
    );
    assert.equal(audienceLine({ total: 1, paid_up: 1, grace: 0 }), 'Goes to 1 member: 1 paid up. Members who opted out of the listserv are left off.');
    assert.equal(audienceLine({ total: 0, paid_up: 0, grace: 0 }), 'No current members have an email address on file.');
  });
  it('says when it went', () => {
    assert.equal(
      sentLine({ status: 'sent', recipients: 152, created_at: '2026-12-18T15:00:00Z', finished_at: '2026-12-18T15:01:00Z' }),
      'Emailed Dec 18, 2026 to 152 members',
    );
    assert.equal(sentLine({ status: 'sending', recipients: null, created_at: '2026-12-18T15:00:00Z', finished_at: null }), 'Being emailed now');
  });
});
