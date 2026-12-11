// scripts/setDescriptionHtml.mjs
//
// Backfill: give each imported product the listing's real description, as
// text without images.
//
// That HTML is ae_item_base_info_dto.detail, returned by the same
// aliexpress.ds.product.get call the importer uses. It is mostly banner
// images, so sanitizeDescriptionHtml() (src/productText.js) removes images,
// other media, inline layout, script, SVG, and event handlers first.
// New imports write the cleaned text themselves (see catalogImporter.js).
//
//   - Only products with an ae_sync.product_id metafield are considered.
//   - A description is replaced when it is empty, still the original title,
//     or is an earlier import of this same listing text (for example the
//     version that still had images in it).
//   - Any other description is treated as edited by hand and left alone.
//   - When the listing can no longer be fetched (AliExpress now marks it
//     unsaleable), it is reported. With --strip-existing, the description
//     already in Shopify is cleaned in place instead.
//
// Usage:
//   node scripts/setDescriptionHtml.mjs                     # preview, writes nothing
//   node scripts/setDescriptionHtml.mjs --apply             # update Shopify
//   node scripts/setDescriptionHtml.mjs --product <id>      # one AE id, URL, or Shopify GID
//   node scripts/setDescriptionHtml.mjs --strip-existing    # also clean unfetchable listings in place
//   node scripts/setDescriptionHtml.mjs --delay 750         # ms between AliExpress calls

import 'dotenv/config';
import { graphqlRequest } from '../src/shopifyAdminClient.js';
import { getProductDetails } from '../src/aeClient/aliexpressClient.js';
import { extractAeId } from '../src/catalogImporter.js';
import { isTitlePlaceholder, isImportedDescription, sanitizeDescriptionHtml, descriptionFromTitle } from '../src/productText.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const stripExisting = argv.includes('--strip-existing');
const productIdx = argv.indexOf('--product');
const only = productIdx >= 0 ? argv[productIdx + 1] : null;
const delayIdx = argv.indexOf('--delay');
const delay = delayIdx >= 0 ? parseInt(argv[delayIdx + 1], 10) : 750;

const onlyAe = only ? extractAeId(only) : null;

const LIST = `
  query($after: String) {
    products(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id title descriptionHtml
        mapped: metafield(namespace: "ae_sync", key: "product_id") { value }
      }
    }
  }`;
const UPDATE = `
  mutation($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product { id }
      userErrors { field message }
    }
  }`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snippet = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const hasMedia = (html) => /<(img|picture|video|source)\b/i.test(String(html || ''));

const all = [];
let after = null;
for (;;) {
  const d = await graphqlRequest(LIST, { after });
  all.push(...d.products.nodes);
  if (!d.products.pageInfo.hasNextPage) break;
  after = d.products.pageInfo.endCursor;
}

const imported = all.filter((p) => {
  if (!p.mapped?.value) return false;
  if (!only) return true;
  if (p.id === only) return true;
  return !!(onlyAe && p.mapped.value === onlyAe);
});

console.log(`${imported.length} imported product(s) to check (${apply ? 'APPLYING' : 'preview'}).`);
if (only && !imported.length) {
  console.log(`No Shopify product matched ${only}.`);
  process.exit(0);
}

let ok = 0, failed = 0, skipped = 0, would = 0;

async function write(p, html) {
  if (!apply) return;
  try {
    const d = await graphqlRequest(UPDATE, { product: { id: p.id, descriptionHtml: html } });
    const errs = d.productUpdate.userErrors;
    if (errs.length) throw new Error(JSON.stringify(errs));
    ok++;
  } catch (e) {
    failed++;
    console.log(`  FAILED: ${e.message}`);
  }
}

for (const p of imported) {
  const label = p.title.slice(0, 60);
  let ae;
  try {
    ae = await getProductDetails(p.mapped.value);
  } catch (e) {
    // The listing is gone or unsaleable, so there is no body to fetch.
    // An image-only body has no text, so fall back to the title paragraph.
    const stripped = sanitizeDescriptionHtml(p.descriptionHtml) || descriptionFromTitle(p.title);
    if (stripExisting && hasMedia(p.descriptionHtml) && stripped) {
      would++;
      console.log(`- cleaned in place (AliExpress: ${e.message.slice(0, 40)})   ${label}`);
      await write(p, stripped);
    } else {
      failed++;
      const hint = hasMedia(p.descriptionHtml) ? ' [has images; use --strip-existing]' : '';
      console.log(`- FAILED AliExpress ${p.mapped.value}: ${e.message}${hint}`);
    }
    await sleep(delay);
    continue;
  }

  const current = p.descriptionHtml || '';
  // A listing whose body is only images has no text, so use the title, as the importer does.
  const target = ae.descriptionHtml || descriptionFromTitle(ae.title);
  if (!target) {
    skipped++;
    console.log(`- skip, listing has no description text or title   ${label}`);
  } else if (current.trim() === target.trim()) {
    skipped++;
    console.log(`- already clean   ${label}`);
  } else if (!isTitlePlaceholder(current, ae.title) && !isImportedDescription(current, target)) {
    // Hand-edited text stays as it is, but images break the product page, so
    // strip those in place.
    const stripped = hasMedia(current) ? sanitizeDescriptionHtml(current) : '';
    if (stripped && stripped !== current.trim()) {
      would++;
      console.log(`- edited text kept, images removed   ${label}`);
      await write(p, stripped);
    } else {
      skipped++;
      console.log(`- skip, description already edited   ${label}`);
    }
  } else {
    would++;
    console.log(`- => "${snippet(target)}"   ${label}`);
    await write(p, target);
  }
  await sleep(delay);
}

if (apply) console.log(`\nUpdated ${ok}, skipped ${skipped}, failed ${failed}.`);
else console.log(`\nPreview only. ${would} would be updated, ${skipped} skipped, ${failed} failed. Re-run with --apply to write them.`);
