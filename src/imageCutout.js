// src/imageCutout.js
//
// Optional import step: replace a product's main image with a copy that has a
// transparent background. Shopify's own background tool (media editor, "Color
// background") is admin-only and has no API, so the removal is done by
// remove.bg and the PNG is uploaded to Shopify's storage.
//
// Setup:   REMOVE_BG_API_KEY in .env.
// Size:    REMOVE_BG_SIZE, default "auto" (highest resolution the account's
//          credits allow). remove.bg's own default, "preview", is only
//          0.25 megapixels and looks soft on a product page.
//
// The provider is one function (removeBackground). Swap it for another
// service by passing a different `removeBg` to cutoutToShopify.

import { uploadStagedImage } from './shopifyAdminClient.js';

const ENDPOINT = 'https://api.remove.bg/v1.0/removebg';

/** Error codes where the image simply has no cut-out subject. The original is kept. */
export const NO_SUBJECT_CODES = new Set(['unknown_foreground']);

export function removeBgConfigured(env = process.env) {
  return !!String(env.REMOVE_BG_API_KEY || '').trim();
}

/** Throws a clear message when --remove-bg is used without a key. */
export function assertRemoveBgConfigured(env = process.env) {
  if (!removeBgConfigured(env)) {
    throw new Error('--remove-bg needs REMOVE_BG_API_KEY in .env (get a key at remove.bg)');
  }
}

/**
 * Sends the image URL to remove.bg and returns the transparent PNG as a Buffer.
 * Errors carry `.code` (remove.bg's own error code) and `.status`.
 */
export async function removeBackground(imageUrl, opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || fetch;
  assertRemoveBgConfigured(env);

  const form = new FormData();
  form.append('image_url', imageUrl);
  form.append('size', env.REMOVE_BG_SIZE || 'auto');
  form.append('format', 'png');

  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'X-Api-Key': env.REMOVE_BG_API_KEY },
    body: form,
  });

  if (!res.ok) {
    let code;
    let title = '';
    try {
      const body = await res.json();
      const first = body?.errors?.[0];
      code = first?.code;
      title = first?.title || '';
    } catch {
      // Non-JSON error body; the status is all there is.
    }
    const err = new Error(`remove.bg ${res.status}${title ? `: ${title}` : ''}${code ? ` (${code})` : ''}`);
    err.status = res.status;
    err.code = code;
    throw err;
  }

  const type = String(res.headers.get('content-type') || '');
  if (!type.startsWith('image/')) {
    throw new Error(`remove.bg returned ${type || 'an unknown type'}, expected an image`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Removes the background from one image and stores the PNG in Shopify.
 * Returns { url, kept }: the URL to give productSet, and whether the original
 * was kept because the image has no cut-out subject.
 */
export async function cutoutToShopify(imageUrl, name, deps = {}) {
  const removeBg = deps.removeBg || removeBackground;
  const upload = deps.upload || uploadStagedImage;
  let png;
  try {
    png = await removeBg(imageUrl);
  } catch (e) {
    if (NO_SUBJECT_CODES.has(e?.code)) return { url: imageUrl, kept: true };
    throw e;
  }
  const url = await upload(png, `${name}.png`, 'image/png');
  return { url, kept: false };
}
