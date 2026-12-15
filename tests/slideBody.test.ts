// Homepage slide text: the paragraph, the gold checklist, and checklist
// lines that link their title (AJ, 2026-12-07).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flyerTarget, parseSlideBody, slideFlyer, slideHref } from '../src/lib/slideBody.ts';

describe('slide text', () => {
  it('keeps ordinary lines as one paragraph and "- " lines as the checklist', () => {
    const { prose, items } = parseSlideBody('First line.\nSecond line.\n- Program hubs: What directors must do.\n- Plain item');
    assert.equal(prose, 'First line.\nSecond line.');
    assert.deepEqual(items, [
      { title: 'Program hubs', text: 'What directors must do.', href: null },
      { title: '', text: 'Plain item', href: null },
    ]);
  });

  it('links a checklist title to the web address the line ends with, and hides the address', () => {
    const { items } = parseSlideBody(
      "- 64J-1.012 Examinations: The National Registry exams are Florida's certification exams. https://www.flrules.org/gateway/ruleNo.asp?id=64J-1.012",
    );
    assert.deepEqual(items, [
      {
        title: '64J-1.012 Examinations',
        text: "The National Registry exams are Florida's certification exams.",
        href: 'https://www.flrules.org/gateway/ruleNo.asp?id=64J-1.012',
      },
    ]);
  });

  it('takes a page on this site too, and links an untitled line', () => {
    assert.deepEqual(parseSlideBody('- See the calendar /events').items, [{ title: '', text: 'See the calendar', href: '/events' }]);
  });

  it('leaves an address in the middle of a line alone', () => {
    assert.deepEqual(parseSlideBody('- Visit https://faemse.org today').items, [{ title: '', text: 'Visit https://faemse.org today', href: null }]);
  });

  it('never makes a link out of anything but a web address or a site page', () => {
    assert.equal(slideHref('javascript:alert(1)'), null);
    assert.equal(slideHref('//evil.example'), null);
    assert.equal(slideHref('https://nodot'), null);
    assert.equal(slideHref('/events'), '/events');
    assert.equal(slideHref('https://www.flrules.org/gateway/ChapterHome.asp?Chapter=64J-1'), 'https://www.flrules.org/gateway/ChapterHome.asp?Chapter=64J-1');
    assert.deepEqual(parseSlideBody('- Bad: text javascript:alert(1)').items, [{ title: 'Bad', text: 'text javascript:alert(1)', href: null }]);
  });

  // A slide's flyer takes the Florida map's place while the slide is up
  // (AJ, 2026-12-14); a blank or bad address means no flyer, so the map stays.
  it('shows a flyer only for a web address or a file on this site', () => {
    assert.equal(slideFlyer('https://faemse.org/flyers/poster-contest.jpg'), 'https://faemse.org/flyers/poster-contest.jpg');
    assert.equal(slideFlyer('  /flyers/poster-contest.jpg  '), '/flyers/poster-contest.jpg');
    assert.equal(slideFlyer(''), null);
    assert.equal(slideFlyer('   '), null);
    assert.equal(slideFlyer(undefined), null);
    assert.equal(slideFlyer(null), null);
    assert.equal(slideFlyer('javascript:alert(1)'), null);
    assert.equal(slideFlyer('//evil.example/flyer.jpg'), null);
  });

  // A PDF shows as a picture of its page; a tap opens the PDF itself
  // (AJ, 2026-12-15).
  it('opens the PDF when the flyer came from one, and the picture otherwise', () => {
    assert.deepEqual(
      flyerTarget('/flyers/2027-01-emsac-meeting-schedule.jpg', 'https://www.floridahealth.gov/wp-content/uploads/2026/11/emsac-schedule-january-2027.pdf'),
      { src: '/flyers/2027-01-emsac-meeting-schedule.jpg', href: 'https://www.floridahealth.gov/wp-content/uploads/2026/11/emsac-schedule-january-2027.pdf', pdf: true },
    );
    assert.deepEqual(flyerTarget('/flyers/contest.jpg', ''), { src: '/flyers/contest.jpg', href: '/flyers/contest.jpg', pdf: false });
    assert.equal(flyerTarget('/f/schedule.jpg', 'https://example.org/Schedule.PDF?v=2')?.pdf, true);
    assert.deepEqual(flyerTarget('/flyers/contest.jpg', 'javascript:alert(1)'), { src: '/flyers/contest.jpg', href: '/flyers/contest.jpg', pdf: false });
    assert.equal(flyerTarget('', 'https://example.org/schedule.pdf'), null);
  });
});
