import test from 'node:test';
import assert from 'node:assert/strict';
import { removeBackground, cutoutToShopify, assertRemoveBgConfigured } from './imageCutout.js';
import { uploadStagedImage } from './shopifyAdminClient.js';

const env = { REMOVE_BG_API_KEY: 'key-123' };
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

const okImage = () => ({
  ok: true, status: 200,
  headers: new Headers({ 'content-type': 'image/png' }),
  arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
});
const failure = (status, code, title) => ({
  ok: false, status,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => ({ errors: [{ title, code }] }),
});

test('removeBackground sends the url, key, auto size and png format', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return okImage(); };
  const out = await removeBackground('https://ae.test/a.jpg', { env, fetchImpl });
  assert.deepEqual([...out], [...png]);
  assert.equal(seen.url, 'https://api.remove.bg/v1.0/removebg');
  assert.equal(seen.init.headers['X-Api-Key'], 'key-123');
  assert.equal(seen.init.body.get('image_url'), 'https://ae.test/a.jpg');
  assert.equal(seen.init.body.get('size'), 'auto');
  assert.equal(seen.init.body.get('format'), 'png');
});

test('removeBackground honors REMOVE_BG_SIZE and reports the provider error code', async () => {
  let size;
  await removeBackground('u', { env: { ...env, REMOVE_BG_SIZE: 'full' }, fetchImpl: async (_u, i) => { size = i.body.get('size'); return okImage(); } });
  assert.equal(size, 'full');
  await assert.rejects(
    removeBackground('u', { env, fetchImpl: async () => failure(402, 'insufficient_credits', 'Insufficient credits') }),
    (e) => e.status === 402 && e.code === 'insufficient_credits' && /Insufficient credits/.test(e.message),
  );
});

test('a missing key is a clear configuration error', () => {
  assert.throws(() => assertRemoveBgConfigured({}), /REMOVE_BG_API_KEY/);
  assert.doesNotThrow(() => assertRemoveBgConfigured(env));
});

test('cutoutToShopify uploads the png and returns the Shopify url', async () => {
  let uploaded;
  const r = await cutoutToShopify('https://ae.test/a.jpg', 'ae-1-main', {
    removeBg: async () => png,
    upload: async (bytes, name, type) => { uploaded = { bytes, name, type }; return 'https://shopify.test/resource.png'; },
  });
  assert.deepEqual(r, { url: 'https://shopify.test/resource.png', kept: false });
  assert.equal(uploaded.name, 'ae-1-main.png');
  assert.equal(uploaded.type, 'image/png');
});

test('an image with no subject keeps the original; other errors stop the product', async () => {
  const noSubject = Object.assign(new Error('no subject'), { code: 'unknown_foreground' });
  const kept = await cutoutToShopify('https://ae.test/a.jpg', 'n', {
    removeBg: async () => { throw noSubject; },
    upload: async () => { throw new Error('must not upload'); },
  });
  assert.deepEqual(kept, { url: 'https://ae.test/a.jpg', kept: true });
  await assert.rejects(
    cutoutToShopify('u', 'n', { removeBg: async () => { throw Object.assign(new Error('auth'), { code: 'auth_failed' }); } }),
    /auth/,
  );
});

test('uploadStagedImage posts parameters first and the file last, and returns resourceUrl', async () => {
  let call;
  const graphql = async (_q, vars) => {
    call = vars;
    return { stagedUploadsCreate: { userErrors: [], stagedTargets: [{
      url: 'https://storage.test/up', resourceUrl: 'https://storage.test/resource.png',
      parameters: [{ name: 'key', value: 'tmp/1' }, { name: 'policy', value: 'p' }],
    }] } };
  };
  let posted;
  const fetchImpl = async (url, init) => { posted = { url, init }; return { ok: true, status: 201, text: async () => '' }; };

  const url = await uploadStagedImage(png, 'a.png', 'image/png', { graphql, fetchImpl });
  assert.equal(url, 'https://storage.test/resource.png');
  assert.equal(call.input[0].resource, 'IMAGE');
  assert.equal(call.input[0].fileSize, '4');
  const names = [...posted.init.body.keys()];
  assert.deepEqual(names, ['key', 'policy', 'file']);
});

test('uploadStagedImage surfaces user errors and a failed upload', async () => {
  await assert.rejects(
    uploadStagedImage(png, 'a.png', 'image/png', { graphql: async () => ({ stagedUploadsCreate: { userErrors: [{ message: 'bad' }], stagedTargets: [] } }) }),
    /userErrors/,
  );
  const graphql = async () => ({ stagedUploadsCreate: { userErrors: [], stagedTargets: [{ url: 'u', resourceUrl: 'r', parameters: [] }] } });
  await assert.rejects(
    uploadStagedImage(png, 'a.png', 'image/png', { graphql, fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'denied' }) }),
    /HTTP 403/,
  );
});
