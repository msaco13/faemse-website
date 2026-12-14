// A homepage slide's text, as typed in Admin → Homepage spotlights, split
// into what HeroSpotlight draws. Tested in tests/slideBody.test.ts.
//
// Ordinary lines are one paragraph (line breaks kept). Lines that start with
// "- " are a gold checklist, and "- Title: text" puts the title in bold.
// A checklist line that ends with a web address (https://…) or a page on
// this site (/events) makes its title a link there; the address itself
// isn't shown (AJ, 2026-12-07, for the state rule-change slide).

export type SlideItem = { title: string; text: string; href: string | null };

const ITEM = /^\s*-\s+/;
const LINK_AT_END = /\s+(https?:\/\/\S+|\/[A-Za-z0-9][^\s]*)\s*$/;

// Only web addresses and pages on this site become links, never anything a
// browser would run.
export function slideHref(raw: string): string | null {
  if (/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(raw)) return raw;
  if (/^\/[A-Za-z0-9][^\s]*$/.test(raw) && !raw.startsWith('//')) return raw;
  return null;
}

// A slide's flyer (AJ, 2026-12-14): shown in the Florida map's place while
// that slide is up, and opened full size when tapped. Same rule as the links
// above; anything else (blank, or not an address) means no flyer.
export function slideFlyer(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim();
  return t ? slideHref(t) : null;
}

export function parseSlideBody(body: string): { prose: string; items: SlideItem[] } {
  const lines = body.split('\n');
  const items = lines
    .filter((l) => ITEM.test(l))
    .map((l) => {
      let t = l.replace(ITEM, '');
      let href: string | null = null;
      const m = t.match(LINK_AT_END);
      if (m && m.index !== undefined) {
        const ok = slideHref(m[1]);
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
