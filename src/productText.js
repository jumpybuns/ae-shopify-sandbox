// src/productText.js
//
// AliExpress listing titles are keyword-stuffed ("MOSKY DTC 4-in-1 Electric
// Guitar Effects Pedal Distortion + Overdrive + Loop + Delay True Bypass Guitar
// Parts & Accessories"). A storefront wants a short title, with the long text
// kept as the product description instead of thrown away.

const SHORT_OK = 60;      // titles this short are left alone
const SHORT_MAX = 70;     // hard cap when we have to cut at a word boundary
const MIN_CUT = 25;       // don't cut so early the title becomes meaningless

// Trailing junk left after a cut: separators and dangling connector words.
const TRAIL = /[\s+&,\-/|:;]+$|\s+(?:and|with|for|or|the|a|of|in)$/i;

export function shortTitle(full) {
  const t = String(full || '').replace(/\s+/g, ' ').trim();
  if (t.length <= SHORT_OK) return t;

  // Prefer the first natural separator: " + ", " & ", ",", " | ", " - ".
  const re = /\s+[+&|]\s+|\s*,\s*|\s+-\s+/g;
  let m;
  while ((m = re.exec(t))) {
    if (m.index >= MIN_CUT && m.index <= SHORT_MAX + 10) return t.slice(0, m.index).trim();
    if (m.index > SHORT_MAX + 10) break;
  }

  // Otherwise cut at the last word boundary within the cap.
  const cut = t.slice(0, SHORT_MAX + 1);
  const lastSpace = cut.lastIndexOf(' ');
  let out = (lastSpace >= MIN_CUT ? cut.slice(0, lastSpace) : t.slice(0, SHORT_MAX)).trim();
  while (TRAIL.test(out)) out = out.replace(TRAIL, '');
  return out;
}

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The full original title as description HTML. Used when a listing has no detail body. */
export function descriptionFromTitle(full) {
  const t = String(full || '').replace(/\s+/g, ' ').trim();
  return t ? `<p>${esc(t)}</p>` : '';
}

const NAMED_ENTITIES = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', bull: '\u2022', middot: '\u00b7',
  times: '\u00d7', plusmn: '\u00b1', deg: '\u00b0', micro: '\u00b5',
  frac12: '\u00bd', frac14: '\u00bc', frac34: '\u00be',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', laquo: '\u00ab', raquo: '\u00bb',
};

/**
 * Visible text of some HTML, for comparing two versions of a description.
 * Entities are decoded in one pass so `&#x27;`, `&#39;` and a plain `'` all
 * compare equal. AliExpress writes the first form; Shopify stores the last.
 */
export function plainText(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (m, hex, dec, name) => {
      if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? m;
      const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      try { return String.fromCodePoint(cp); } catch { return m; }
    })
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Attributes that carry AliExpress page layout. The theme owns PDP styling.
const LAYOUT_ATTR = /\s+(?:class|id|style|width|height|bgcolor|background|align|data-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
// Elements that hold nothing once images and styling are gone.
const EMPTY_EL = /<(a|p|div|span|strong|b|em|i|u|font|center|section|article|li|ul|ol|h[1-6]|table|tbody|thead|tr|td|th|figure|figcaption)\b[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi;

/**
 * AliExpress `detail` is HTML written for their product page. It is mostly
 * banner images with some text between them. Keep the text and its basic
 * structure; drop images and other media, embedded script, SVG, event handlers,
 * and the inline layout that would fight the theme.
 */
export function sanitizeDescriptionHtml(html) {
  let s = String(html || '');
  if (!s.trim()) return '';

  // Active content.
  s = s.replace(/<(script|style|iframe|object|embed|svg|foreignObject)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<\/?(?:script|style|iframe|object|embed|svg|foreignObject|link|meta|base)\b[^>]*>/gi, '');
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/(\s(?:href|src|xlink:href)\s*=\s*)(['"])\s*javascript:[^'"]*\2/gi, '$1$2$2');

  // Images and other media. A space, not nothing: inline icons sit between
  // words, and removing them outright would join the words.
  s = s.replace(/<(picture|video|audio|canvas|map)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<\/?(?:img|source|track|area|picture|video|audio|canvas|map)\b[^>]*>/gi, ' ');

  // Page layout attributes, only inside tags so text is never touched.
  s = s.replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(LAYOUT_ATTR, ''));

  // Wrappers left empty by the removals, then runaway line breaks. They become
  // a space because `<span> </span>` is often the only gap between two words.
  let prev;
  do {
    prev = s;
    s = s.replace(EMPTY_EL, ' ');
  } while (s !== prev);
  s = s.replace(/[ \t]{2,}/g, ' ');
  s = s.replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>');
  s = s.replace(/^(?:\s|&nbsp;|<br\s*\/?>)+|(?:\s|&nbsp;|<br\s*\/?>)+$/gi, '');

  return plainText(s) ? s.trim() : '';
}

/**
 * True when `current` is the description this tool imported, ignoring images
 * and markup: its text matches the cleaned AliExpress body. Text a person
 * rewrote will not match.
 */
export function isImportedDescription(currentHtml, cleanAeHtml) {
  // Whitespace and control characters carry no meaning here; Shopify and our
  // sanitizer disagree about them around tags, so ignore them when comparing.
  const squash = (html) => plainText(html).replace(/[\s\u0000-\u001f]+/g, '');
  const a = squash(currentHtml);
  return !!a && a === squash(cleanAeHtml);
}

/**
 * True when the Shopify description is still the importer's placeholder:
 * empty, or a paragraph whose text is the AliExpress title.
 */
export function isTitlePlaceholder(descriptionHtml, fullTitle) {
  const current = plainText(descriptionHtml);
  if (!current) return true;
  return current === plainText(fullTitle);
}
