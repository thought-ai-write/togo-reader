import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_ASSETS, handler, PDFJS_VERSION, MAX_ASSET_BYTES } from '../netlify/functions/pdfjs.mjs';

test('PDF.js proxy exposes only the pinned library and worker assets', () => {
  assert.equal(PDFJS_VERSION, '6.4.299');
  assert.equal(MAX_ASSET_BYTES, 4 * 1024 * 1024, 'base64 response should remain under Netlify buffered payload cap');
  assert.deepEqual([...ALLOWED_ASSETS].sort(), ['pdf.mjs', 'pdf.worker.mjs']);
});

test('unknown assets are rejected without calling upstream', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('fetch should not be called'); };
  try {
    const result = await handler({ httpMethod: 'GET', queryStringParameters: { asset: '../book.pdf' } });
    assert.equal(result.statusCode, 404);
  } finally { globalThis.fetch = originalFetch; }
});

test('only GET and HEAD are accepted', async () => {
  const result = await handler({ httpMethod: 'POST', queryStringParameters: { asset: 'pdf.mjs' } });
  assert.equal(result.statusCode, 405);
  assert.equal(result.headers.Allow, 'GET, HEAD');
});

test('valid JS asset is returned as immutable JavaScript and base64 encoded', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(url, 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/build/pdf.mjs');
    return new Response('export const hello = "pdfjs";', { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8' } });
  };
  try {
    const result = await handler({ httpMethod: 'GET', queryStringParameters: { asset: 'pdf.mjs' } });
    assert.equal(result.statusCode, 200);
    assert.equal(result.isBase64Encoded, true);
    assert.equal(Buffer.from(result.body, 'base64').toString(), 'export const hello = "pdfjs";');
    assert.match(result.headers['Content-Type'], /javascript/);
    assert.match(result.headers['Cache-Control'], /immutable/);
  } finally { globalThis.fetch = originalFetch; }
});

test('unexpected upstream content type is rejected', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  try {
    const result = await handler({ httpMethod: 'GET', queryStringParameters: { asset: 'pdf.worker.mjs' } });
    assert.equal(result.statusCode, 502);
    assert.match(result.body, /unexpected content type/);
  } finally { globalThis.fetch = originalFetch; }
});

test('upstream error is reported safely', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('not found', { status: 404 });
  try {
    const result = await handler({ httpMethod: 'GET', queryStringParameters: { asset: 'pdf.mjs' } });
    assert.equal(result.statusCode, 502);
    assert.doesNotMatch(result.body, /cdn.jsdelivr/);
  } finally { globalThis.fetch = originalFetch; }
});

test('oversized PDF.js assets fail safely before creating a large base64 response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(MAX_ASSET_BYTES + 1), { status: 200, headers: { 'content-type': 'application/javascript', 'content-length': String(MAX_ASSET_BYTES + 1) } });
  try {
    const result = await handler({ httpMethod: 'GET', queryStringParameters: { asset: 'pdf.mjs' } });
    assert.equal(result.statusCode, 502);
    assert.match(result.body, /size limit/);
    assert.equal(result.isBase64Encoded, undefined);
  } finally { globalThis.fetch = originalFetch; }
});
