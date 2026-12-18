// The announcement email, built from a homepage slide (AJ, 2026-12-18).
// Plain functions with no Deno or network use, so tests/announce.test.ts runs
// them under Node.
//
// An edge function can't import the site's code, so parseBody() and
// safeHref() copy parseSlideBody() and slideHref() in src/lib/slideBody.ts.
// The test checks that the copies agree: a change to the slide-text rules
// changes both.

export const SITE = 'https://faemse.org';

export type Slide = {
  id: string;
  kicker: string | null;
  title: string;
  body: string | null;
};

export type Item = { title: string; text: string; href: string | null };

// The button in the email: the homepage, opened on this slide and held there
// (HeroSpotlight reads ?slide=).
export function announcementLink(id: string): string {
  return `${SITE}/?slide=${encodeURIComponent(id)}`;
}

const ITEM = /^\s*-\s+/;
const LINK_AT_END = /\s+(https?:\/\/\S+|\/[A-Za-z0-9][^\s]*)\s*$/;

export function safeHref(raw: string): string | null {
  if (/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(raw)) return raw;
  if (/^\/[A-Za-z0-9][^\s]*$/.test(raw) && !raw.startsWith('//')) return raw;
  return null;
}

export function parseBody(body: string): { prose: string; items: Item[] } {
  const lines = body.split('\n');
  const items = lines
    .filter((l) => ITEM.test(l))
    .map((l) => {
      let t = l.replace(ITEM, '');
      let href: string | null = null;
      const m = t.match(LINK_AT_END);
      if (m && m.index !== undefined) {
        const ok = safeHref(m[1]);
        if (ok) {
          href = ok;
          t = t.slice(0, m.index).trimEnd();
        }
      }
      const at = t.indexOf(': ');
      return at > 0 ? { title: t.slice(0, at), text: t.slice(at + 2), href } : { title: '', text: t, href };
    });
  const prose = lines
    .filter((l) => !ITEM.test(l))
    .join('\n')
    .trim();
  return { prose, items };
}

const oneLine = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

// "EMSAC F.L.E.X. Poster Contest: Entries due December 31, 2026". The kicker
// rides along when there is one; a headline that already ends in punctuation
// gets a space instead of the colon.
export function emailSubject(slide: Slide): string {
  const title = oneLine(slide.title);
  const kicker = oneLine(slide.kicker);
  if (!kicker || kicker.toLowerCase() === title.toLowerCase()) return title.slice(0, 200);
  const joiner = /[.?!:]$/.test(title) ? ' ' : ': ';
  return `${title}${joiner}${kicker}`.slice(0, 200);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// A link in an email has to be a full address: /events becomes
// https://faemse.org/events.
function absolute(href: string): string {
  return href.startsWith('/') ? `${SITE}${href}` : href;
}

export type EmailOptions = {
  // Resend fills in {{{RESEND_UNSUBSCRIBE_URL}}} for each member in a
  // Broadcast. A test email goes out on its own, so it has no unsubscribe.
  test?: boolean;
  address?: string; // FAEMSE's mailing address (invoice_settings), for the footer
};

export const UNSUBSCRIBE = '{{{RESEND_UNSUBSCRIBE_URL}}}';

export function buildEmail(slide: Slide, opts: EmailOptions = {}): { subject: string; html: string; text: string } {
  const subject = emailSubject(slide);
  const { prose, items } = parseBody(slide.body ?? '');
  const kicker = oneLine(slide.kicker);
  const title = (slide.title ?? '').trim();
  const link = announcementLink(slide.id);
  const address = oneLine(opts.address);
  const preview = oneLine(prose).slice(0, 140);

  const proseHtml = prose
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#0A213B">${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  const itemsHtml = items.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border-collapse:collapse">${items
        .map((it) => {
          const head = it.title
            ? it.href
              ? `<a href="${esc(absolute(it.href))}" style="color:#0A213B;font-weight:700">${esc(it.title)}</a>`
              : `<b>${esc(it.title)}</b>`
            : '';
          const text = !it.title && it.href ? `<a href="${esc(absolute(it.href))}" style="color:#1A3F94">${esc(it.text)}</a>` : esc(it.text);
          return `<tr><td style="border-top:1px solid #E3E8F0;padding:8px 0;font-size:15px;line-height:1.5;color:#0A213B">${head}${head ? '<br>' : ''}${text}</td></tr>`;
        })
        .join('')}</table>`
    : '';

  const testNote = opts.test
    ? `<tr><td style="background:#FFF4D6;padding:10px 26px;font-size:13px;color:#5A4300">Test email: only you got this. The members' copy has an unsubscribe link here at the bottom.</td></tr>`
    : '';

  const footerLines = [
    opts.test
      ? `You're getting this because you're a FAEMSE member.`
      : `You're getting this because you're a FAEMSE member. <a href="${UNSUBSCRIBE}" style="color:#1A3F94">Unsubscribe from announcements</a>. Password and renewal emails still come.`,
    [address ? esc(address) : '', `<a href="${SITE}" style="color:#1A3F94">faemse.org</a>`].filter(Boolean).join(' · '),
  ];

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F3F6FB">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F6FB"><tr><td align="center" style="padding:22px 10px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:#0A213B;border-bottom:3px solid #DFAF37;padding:18px 26px;border-radius:8px 8px 0 0">
<div style="color:#ffffff;font-size:20px;font-weight:700;line-height:1.1">FAEMSE announcement</div>
<div style="color:#F5CE5A;font-size:12px;font-weight:600;margin-top:3px">Florida Association of EMS Educators</div>
</td></tr>
${testNote}
<tr><td style="padding:26px 26px 8px">
${kicker ? `<p style="margin:0 0 6px;color:#8A660D;font-size:13px;font-weight:700">${esc(kicker)}</p>` : ''}
<h1 style="margin:0 0 12px;font-size:28px;line-height:1.15;color:#0A213B">${esc(title).replace(/\n/g, '<br>')}</h1>
${proseHtml}
${itemsHtml}
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#DFAF37;border-radius:8px">
<a href="${esc(link)}" style="display:inline-block;padding:13px 22px;color:#04152A;font-size:15px;font-weight:700;text-decoration:none">Read more on faemse.org</a>
</td></tr></table>
<p style="margin:14px 0 22px;font-size:13px;color:#55657a">Or open <a href="${esc(link)}" style="color:#1A3F94">faemse.org</a> in your browser.</p>
</td></tr>
<tr><td style="background:#F3F6FB;border-top:1px solid #E3E8F0;padding:16px 26px;font-size:13px;line-height:1.5;color:#55657a;border-radius:0 0 8px 8px">
${footerLines.join('<br>')}
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const textItems = items.map((it) => {
    const head = it.title ? `${it.title}: ` : '';
    const where = it.href ? ` (${absolute(it.href)})` : '';
    return `- ${head}${it.text}${where}`;
  });
  const text = [
    opts.test ? 'TEST EMAIL: only you got this.\n' : '',
    kicker,
    oneLine(title),
    '',
    prose,
    textItems.length ? `\n${textItems.join('\n')}` : '',
    '',
    `Read more on faemse.org: ${link}`,
    '',
    '--',
    "You're getting this because you're a FAEMSE member.",
    opts.test ? '' : `Unsubscribe from announcements: ${UNSUBSCRIBE}`,
    address,
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n')
    .replace(/^\n+/, '')
    .trim();

  return { subject, html, text };
}
