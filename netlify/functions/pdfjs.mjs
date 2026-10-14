/**
 * Same-origin asset endpoint for a pinned PDF.js build.
 * Only two fixed upstream filenames are exposed; arbitrary URLs cannot be proxied.
 * The browser's service worker caches these two responses after the first online use.
 */
const PDFJS_VERSION = '6.4.299';
const UPSTREAM_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;
const ALLOWED_ASSETS = new Set(['pdf.mjs', 'pdf.worker.mjs']);
// Netlify buffered function responses have a 6 MB limit. Base64 adds ~33%, so cap
// same-origin proxy responses at 4 MiB and let the browser use the pinned CDN fallback
// for any larger upstream module.
const MAX_ASSET_BYTES = 4 * 1024 * 1024;

function response(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders
    },
    body
  };
}

export async function handler(event = {}) {
  if (event.httpMethod && !['GET', 'HEAD'].includes(event.httpMethod)) {
    return response(405, 'Only GET and HEAD are supported.', { Allow: 'GET, HEAD' });
  }
  const asset = String(event.queryStringParameters?.asset || '').trim();
  if (!ALLOWED_ASSETS.has(asset)) return response(404, 'PDF.js asset not found.');
  if (event.httpMethod === 'HEAD') return response(200, '', {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Netlify-CDN-Cache-Control': 'public, s-maxage=31536000, immutable'
  });

  try {
    const upstream = await fetch(`${UPSTREAM_BASE}${asset}`, {
      method: 'GET',
      redirect: 'follow',
      headers: { Accept: 'text/javascript, application/javascript, */*', 'User-Agent': 'FolioReader-PDFJS-asset/1.0' },
      signal: AbortSignal.timeout(20000)
    });
    if (!upstream.ok) return response(502, 'The PDF rendering engine could not be downloaded. Try again when online.');
    const contentType = upstream.headers.get('content-type') || '';
    if (contentType && !/(javascript|ecmascript|text\/plain)/i.test(contentType)) {
      return response(502, 'The PDF rendering engine returned an unexpected content type.');
    }
    const declared = Number(upstream.headers.get('content-length') || 0);
    if (declared > MAX_ASSET_BYTES) return response(502, 'The PDF rendering engine asset exceeded the size limit.');
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (!bytes.length || bytes.byteLength > MAX_ASSET_BYTES) return response(502, 'The PDF rendering engine asset was invalid or too large.');
    return {
      statusCode: 200,
      isBase64Encoded: true,
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Netlify-CDN-Cache-Control': 'public, s-maxage=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
      body: bytes.toString('base64')
    };
  } catch (error) {
    console.error('PDF.js asset load failed:', error?.message || error);
    return response(502, 'The PDF rendering engine is temporarily unavailable. Connect to the internet and try again.');
  }
}

export { ALLOWED_ASSETS, PDFJS_VERSION, MAX_ASSET_BYTES };
