import test from 'node:test';
import assert from 'node:assert/strict';
import { descriptionFromTitle, sanitizeDescriptionHtml, isTitlePlaceholder, isImportedDescription, plainText } from './productText.js';

const title = 'Gervana Bingzi Overdrive Effect Pedal';

test('sanitizeDescriptionHtml drops script, svg, and event handlers', () => {
  const raw = `<div class="detailmodule_text" onclick="steal()"><p>True bypass</p><script>alert(1)</script><svg><script>x</script></svg><a href="javascript:alert(1)">x</a></div>`;
  const clean = sanitizeDescriptionHtml(raw);
  assert.match(clean, /True bypass/);
  assert.doesNotMatch(clean, /script|onclick|javascript:|<svg/i);
});

test('sanitizeDescriptionHtml removes images, media, and layout, and keeps the text', () => {
  const raw = `<div class="detailmodule_text" style="width:750px"><p style="font-family:Arial"><strong>True bypass</strong> pedal.</p>`
    + `<p><img src="https://ae01.alicdn.com/kf/a.jpg" width="750" height="900"></p>`
    + `<a href="https://x.test"><img src="b.jpg"></a>`
    + `<picture><source srcset="c.webp"><img src="c.jpg"></picture>`
    + `<video src="d.mp4"></video>`
    + `<p>&nbsp;</p><p><br></p><ul><li>Metal case</li></ul>`
    + `<br><br><br><br><p><span data-spm="1">9V DC</span></p></div>`;
  const clean = sanitizeDescriptionHtml(raw);
  assert.doesNotMatch(clean, /<img|<picture|<source|<video|style=|class=|width=|data-spm|<a /i);
  assert.match(clean, /True bypass/);
  assert.match(clean, /<li>Metal case<\/li>/);
  assert.match(clean, /9V DC/);
  assert.doesNotMatch(clean, /<p>\s*<\/p>|<p>&nbsp;<\/p>/);
});

test('sanitizeDescriptionHtml keeps words apart when an inline image sat between them', () => {
  const clean = sanitizeDescriptionHtml('<p>use our<img src="a.png">POWERPLUG<img src="b.png">9V adapter</p>');
  assert.match(clean, /our POWERPLUG 9V adapter/);
});

test('sanitizeDescriptionHtml keeps a space that lives in an otherwise empty span', () => {
  const clean = sanitizeDescriptionHtml('<p>our<span> </span>PSU-SB<span> </span>DC supply</p>');
  assert.match(clean, /our\s+PSU-SB\s+DC supply/);
});

test('plainText treats &#x27;, &#39; and a plain apostrophe as the same text', () => {
  const a = plainText("<p>If you didn&#x27;t receive it</p>");
  assert.equal(a, "If you didn't receive it");
  assert.equal(plainText("<p>didn&#39;t &amp; won&apos;t&nbsp;go &#169;</p>"), "didn't & won't go ©");
  assert.equal(plainText("<p>didn't</p>"), a.replace('If you ', '').replace(' receive it', ''));
  assert.equal(plainText('<p>&unknown; &#99999999999;</p>'), '&unknown; &#99999999999;');
});

test('an earlier import with an escaped apostrophe is still recognized as ours', () => {
  const cleanAe = sanitizeDescriptionHtml('<p>If you didn&#x27;t receive it</p><p><img src="a.jpg"></p>');
  const stored = '<p>If you didn\'t receive it</p><p><img src="a.jpg" slate-data-type="image"></p>';
  assert.equal(isImportedDescription(stored, cleanAe), true);
});

test('isImportedDescription ignores named entities, control characters and tag spacing', () => {
  assert.equal(isImportedDescription('<p>the song\u2019s tempo \u00d7 \u00bc</p>', '<p>the song&rsquo;s tempo &times; &frac14;</p>'), true);
  assert.equal(isImportedDescription('<p>power onFV04</p>', '<p>power on\u0001FV04</p>'), true);
  assert.equal(isImportedDescription('<p>DRIVE Classic</p>', '<p>DRIVEClassic</p>'), true);
  assert.equal(isImportedDescription('<p>hand written</p>', '<p>from aliexpress</p>'), false);
});

test('sanitizeDescriptionHtml returns empty for an image-only body', () => {
  assert.equal(sanitizeDescriptionHtml('<div><p><img src="a.jpg"></p><p><img src="b.jpg"></p></div>'), '');
  assert.equal(sanitizeDescriptionHtml(''), '');
});

test('sanitizeDescriptionHtml does not touch text that looks like an attribute', () => {
  const clean = sanitizeDescriptionHtml('<p>Set width=3 and class=fast on the knob</p>');
  assert.match(clean, /width=3 and class=fast/);
});

test('isTitlePlaceholder matches the importer placeholder and leaves edits', () => {
  assert.equal(isTitlePlaceholder('', title), true);
  assert.equal(isTitlePlaceholder(descriptionFromTitle(title), title), true);
  assert.equal(isTitlePlaceholder('<p>My own copy</p>', title), false);
  assert.equal(isTitlePlaceholder('<p>True bypass pedal.</p><ul><li>Metal</li></ul>', title), false);
});

test('isImportedDescription recognizes an earlier import with images, not a rewrite', () => {
  const clean = sanitizeDescriptionHtml('<p>True bypass pedal.</p><p><img src="a.jpg"></p><ul><li>Metal</li></ul>');
  const earlier = '<div class="x"><p style="a:b">True bypass pedal.</p><p><img src="a.jpg"></p><ul><li>Metal</li></ul></div>';
  assert.equal(isImportedDescription(earlier, clean), true);
  assert.equal(isImportedDescription('<p>My own copy</p>', clean), false);
  assert.equal(isImportedDescription('', clean), false);
});
