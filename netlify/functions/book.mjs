/**
 * Netlify Function for securely fetching and parsing Project Gutenberg HTML editions.
 * No third-party runtime dependencies are required.
 */

const DEFAULT_URL = 'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm';
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_BLOCKS = 25_000;
const MAX_BLOCK_HTML_CHARS = 2_800_000;
const MAX_JSON_BYTES = 4_700_000;
const REDIRECT_LIMIT = 5;

const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'li', 'dt', 'dd', 'figcaption']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const INLINE_TAGS = new Set(['em', 'i', 'strong', 'b', 'sup', 'sub', 'small', 'cite', 'q', 'abbr']);
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const IGNORE_TAGS = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas']);

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', shy: '\u00ad', copy: '©', reg: '®', trade: '™',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·',
  laquo: '«', raquo: '»', prime: '′', Prime: '″', dagger: '†', Dagger: '‡', permil: '‰', euro: '€', pound: '£', yen: '¥', cent: '¢',
  eacute: 'é', Eacute: 'É', egrave: 'è', Egrave: 'È', ecirc: 'ê', Ecirc: 'Ê', euml: 'ë', Euml: 'Ë', aacute: 'á', Aacute: 'Á',
  agrave: 'à', Agrave: 'À', acirc: 'â', Acirc: 'Â', auml: 'ä', Auml: 'Ä', aring: 'å', Aring: 'Å', aelig: 'æ', AElig: 'Æ',
  ccedil: 'ç', Ccedil: 'Ç', iacute: 'í', Iacute: 'Í', igrave: 'ì', Igrave: 'Ì', icirc: 'î', Icirc: 'Î', iuml: 'ï', Iuml: 'Ï',
  ntilde: 'ñ', Ntilde: 'Ñ', oacute: 'ó', Oacute: 'Ó', ograve: 'ò', Ograve: 'Ò', ocirc: 'ô', Ocirc: 'Ô', ouml: 'ö', Ouml: 'Ö',
  oslash: 'ø', Oslash: 'Ø', oelig: 'œ', OElig: 'Œ', uacute: 'ú', Uacute: 'Ú', ugrave: 'ù', Ugrave: 'Ù', ucirc: 'û', Ucirc: 'Û',
  uuml: 'ü', Uuml: 'Ü', yacute: 'ý', Yacute: 'Ý', yuml: 'ÿ', Yuml: 'Ÿ', szlig: 'ß', thorn: 'þ', Thorn: 'Þ', eth: 'ð', ETH: 'Ð',
  frac12: '½', frac14: '¼', frac34: '¾', times: '×', divide: '÷', plusmn: '±', deg: '°', micro: 'µ', para: '¶', sect: '§',
  not: '¬', macr: '¯', acute: '´', cedil: '¸', uml: '¨', circ: 'ˆ', tilde: '˜', ogr: '˛', lrm: '\u200e', rlm: '\u200f',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', pi: 'π', sigma: 'σ', omega: 'ω', Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Pi: 'Π', Sigma: 'Σ', Omega: 'Ω',
  lsqb: '[', rsqb: ']', lbrace: '{', rbrace: '}', excl: '!', num: '#', percnt: '%', ast: '*', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', equals: '=', quest: '?', commat: '@', lowbar: '_', grave: '`', verbar: '|', lcub: '{', rcub: '}', bsol: '\\', tilde: '~'
};

class ImportErrorWithStatus extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

function isGutenbergUrl(value) {
  try {
    const url = new URL(String(value).trim());
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    return url.protocol === 'https:' && (host === 'gutenberg.org' || host.endsWith('.gutenberg.org')) &&
      !url.username && !url.password && (!url.port || url.port === '443');
  } catch { return false; }
}

function validateGutenbergUrl(value) {
  if (!isGutenbergUrl(value)) {
    throw new ImportErrorWithStatus('Use a secure HTTPS link from gutenberg.org or one of its subdomains.');
  }
  const url = new URL(String(value).trim());
  url.hash = '';
  return url.toString();
}

function decodeEntities(value) {
  return String(value ?? '').replace(/&(#(?:x[\da-f]+|\d+)|[a-z][a-z\d]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const number = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(number) || number <= 0 || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return '\ufffd';
      try { return String.fromCodePoint(number); } catch { return '\ufffd'; }
    }
    return Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : match;
  });
}

function escapeAttribute(value) {
  return decodeEntities(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Preserve valid source entity references so uncommon HTML5 entities still render in the browser.
function escapeSourceText(value) {
  return String(value ?? '')
    .replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);)/gi, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function tokenizeHtml(source) {
  const root = { tag: '#document', attrs: {}, children: [] };
  const stack = [root];
  const tokenPattern = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g;
  let tokenMatch;
  while ((tokenMatch = tokenPattern.exec(source)) !== null) {
    const token = tokenMatch[0];
    if (token.startsWith('<!--') || /^<!/i.test(token)) continue;
    if (/^<\//.test(token)) {
      const closeMatch = token.match(/^<\/\s*([a-zA-Z][\w:-]*)/);
      if (!closeMatch) continue;
      const closeTag = closeMatch[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeTag) { stack.length = i; break; }
      }
      continue;
    }
    if (/^<[a-zA-Z]/.test(token)) {
      const startMatch = token.match(/^<\s*([a-zA-Z][\w:-]*)/);
      if (!startMatch) continue;
      const tag = startMatch[1].toLowerCase();
      const attrText = token.slice(startMatch[0].length).replace(/\/?>\s*$/, '');
      const attrs = {};
      const attrPattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let attrMatch;
      while ((attrMatch = attrPattern.exec(attrText)) !== null) {
        const name = attrMatch[1].toLowerCase();
        if (name === '/' || Object.hasOwn(attrs, name)) continue;
        attrs[name] = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      }
      const node = { tag, attrs, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token)) stack.push(node);
      continue;
    }
    stack[stack.length - 1].children.push({ tag: '#text', text: token, attrs: {}, children: [] });
  }
  return root;
}

function nodeText(node) {
  if (!node) return '';
  if (node.tag === '#text') return decodeEntities(node.text);
  if (IGNORE_TAGS.has(node.tag)) return '';
  return (node.children || []).map(nodeText).join('');
}

function hasBoilerplateClass(node) {
  const classes = String(node.attrs?.class || '').toLowerCase().split(/\s+/);
  const id = String(node.attrs?.id || '').toLowerCase();
  return ['pg-header', 'pg-footer'].includes(id) || classes.includes('pg-boilerplate') || classes.includes('pg-end-separator');
}

function safeImageUrl(sourceUrl, rawSrc) {
  if (!rawSrc) return '';
  try {
    const url = new URL(decodeEntities(rawSrc), sourceUrl);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || !(host === 'gutenberg.org' || host.endsWith('.gutenberg.org'))) return '';
    return url.toString();
  } catch { return ''; }
}

function safeLinkUrl(sourceUrl, rawHref) {
  if (!rawHref) return '';
  try {
    const url = new URL(decodeEntities(rawHref), sourceUrl);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) return '';
    return url.toString();
  } catch { return ''; }
}

function serializeInline(node, sourceUrl, currentBlockTag = '') {
  if (node.tag === '#text') return escapeSourceText(node.text);
  if (IGNORE_TAGS.has(node.tag) || hasBoilerplateClass(node)) return '';
  if (node.tag === 'img') {
    const src = safeImageUrl(sourceUrl, node.attrs?.src || '');
    if (!src) return '';
    const alt = escapeAttribute((node.attrs?.alt || 'Illustration').trim());
    return `<img src="${escapeAttribute(src)}" alt="${alt}">`;
  }
  const children = (node.children || []).map(child => serializeInline(child, sourceUrl, currentBlockTag)).join('');
  if (INLINE_TAGS.has(node.tag)) return `<${node.tag}>${children}</${node.tag}>`;
  if (node.tag === 'a') {
    const href = safeLinkUrl(sourceUrl, node.attrs?.href || '');
    return href ? `<a href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${children}</a>` : `<span>${children}</span>`;
  }
  if (node.tag === 'br') return '<br>';
  if (node.tag === 'hr') return '<hr>';
  // Gutenberg occasionally wraps list/paragraph content in another block element.
  // Strip the inner wrapper but retain its safe contents, matching the local parser.
  if (BLOCK_TAGS.has(node.tag)) return children;
  return children;
}

function plainText(markup) {
  return decodeEntities(markup.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function slugify(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'section';
}

function parseHtmlBook(sourceUrl, document) {
  const root = tokenizeHtml(document);
  let titleNode = null;
  const findTitle = node => {
    if (!titleNode && node.tag === 'title') titleNode = node;
    for (const child of node.children || []) if (!titleNode) findTitle(child);
  };
  findTitle(root);
  const rawTitle = titleNode ? nodeText(titleNode).trim() : '';
  const blocks = [];
  let serial = 0;
  let totalMarkupChars = 0;
  let skipContents = false;

  const appendBlock = block => {
    if (blocks.length >= MAX_BLOCKS) return;
    serial += 1;
    block.id ||= `b-${serial}-${slugify(block.text || block.alt || 'image')}`;
    blocks.push(block);
  };

  const handleBlock = node => {
    const tag = node.tag;
    const level = HEADING_TAGS.has(tag) ? Number(tag.slice(1)) : 0;
    const markup = (node.children || []).map(child => serializeInline(child, sourceUrl, tag)).join('').trim();
    const text = plainText(markup);
    if (!text && !markup.includes('<img')) return;
    const isHeading = Boolean(level);
    if (isHeading && ['table of contents', 'contents', 'table of contents.'].includes(text.toLowerCase().replace(/[ .]+$/g, ''))) {
      skipContents = true;
      return;
    }
    if (skipContents) {
      if (isHeading) skipContents = false;
      else return;
    }
    if (['[contents]', 'contents', '[image: newly designed front cover.]'].includes(text.toLowerCase())) return;
    totalMarkupChars += markup.length;
    if (totalMarkupChars > MAX_BLOCK_HTML_CHARS) return;
    if (isHeading) appendBlock({ type: 'heading', level, text, html: markup });
    else if (tag === 'blockquote') appendBlock({ type: 'blockquote', text, html: markup });
    else if (tag === 'pre') appendBlock({ type: 'pre', text, html: markup });
    else if (['li', 'dt', 'dd'].includes(tag)) appendBlock({ type: 'list-item', text, html: markup });
    else if (tag === 'figcaption') appendBlock({ type: 'caption', text, html: markup });
    else appendBlock({ type: 'paragraph', text, html: markup });
  };

  const collect = node => {
    if (IGNORE_TAGS.has(node.tag) || hasBoilerplateClass(node)) return;
    for (const child of node.children || []) {
      if (child.tag === '#text') continue;
      if (IGNORE_TAGS.has(child.tag) || hasBoilerplateClass(child)) continue;
      if (BLOCK_TAGS.has(child.tag)) {
        handleBlock(child);
        continue;
      }
      if (child.tag === 'img') {
        if (!skipContents) {
          const src = safeImageUrl(sourceUrl, child.attrs?.src || '');
          if (src) appendBlock({ type: 'image', src, alt: (child.attrs?.alt || 'Illustration').trim() });
        }
        continue;
      }
      collect(child);
    }
  };
  collect(root);

  const normalized = [];
  const chapterLabel = /^CHAPTER\s+([IVXLCDM]+|\d+)\.?$/i;
  for (const block of blocks) {
    if (block.type === 'heading' && chapterLabel.test(String(block.text || '').trim())) {
      normalized.push({ type: 'chapter', label: String(block.text).trim(), title: '', text: String(block.text).trim(), html: block.html || '', level: block.level || 2, id: block.id });
      continue;
    }
    if (block.type === 'heading' && normalized.length && normalized[normalized.length - 1].type === 'chapter' && !normalized[normalized.length - 1].title) {
      const previous = normalized[normalized.length - 1];
      previous.title = block.text || '';
      previous.titleHtml = block.html || '';
      previous.text = `${previous.label} — ${block.text || ''}`;
      continue;
    }
    normalized.push({ ...block });
  }
  for (const block of normalized) {
    if (block.type === 'heading' && /^(chapter|book|part)\s+/i.test(String(block.text || ''))) {
      block.type = 'chapter';
      block.label = block.text;
      block.title = '';
    }
  }

  if (!normalized.length) throw new ImportErrorWithStatus('No readable text blocks were found. Try the HTML page for this ebook rather than its catalog page.', 422);
  let cleanTitle = decodeEntities(rawTitle).trim()
    .replace(/\s*[|—-]\s*Project Gutenberg.*$/i, '')
    .replace(/^The Project Gutenberg eBook of\s+/i, '')
    .replace(/^Project Gutenberg:\s*/i, '');
  if (!cleanTitle || ['project gutenberg', 'the project gutenberg ebook'].includes(cleanTitle.toLowerCase())) {
    cleanTitle = normalized.find(block => block.type === 'heading' && String(block.text || '').length > 4)?.text || 'Untitled Gutenberg book';
  }
  let author = '';
  for (const block of normalized.slice(0, 100)) {
    const match = String(block.text || '').trim().match(/^by\s+(.+)$/i);
    if (match && match[1].length < 180) { author = match[1].trim().replace(/[ .,:;—-]+$/g, ''); break; }
  }
  const wordCount = normalized.reduce((sum, block) => sum + String(block.text || '').split(/\s+/).filter(Boolean).length, 0);
  let chapters = normalized.filter(block => block.type === 'chapter').map(block => ({ id: block.id, label: block.label || 'Chapter', title: block.title || '' }));
  if (!chapters.length) chapters = normalized.filter(block => block.type === 'heading' && String(block.text || '').length < 150).map(block => ({ id: block.id, label: block.text || 'Section', title: '' }));
  return { title: cleanTitle || 'Untitled Gutenberg book', author, sourceUrl, fetchedAt: Math.floor(Date.now() / 1000), wordCount, blocks: normalized, chapters };
}

function allNodes(root) {
  const result = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    result.push(node);
    for (let i = (node.children || []).length - 1; i >= 0; i--) stack.push(node.children[i]);
  }
  return result;
}

function findHtmlEdition(document, catalogUrl) {
  const parsed = new URL(catalogUrl);
  const match = parsed.pathname.match(/^\/ebooks\/(\d+)(?:\/|$)/);
  if (!match) return '';
  const ebookId = match[1];
  const tree = tokenizeHtml(document);
  const candidates = [];
  for (const node of allNodes(tree)) {
    if (node.tag !== 'a') continue;
    const raw = decodeEntities(node.attrs?.href || '').trim();
    if (!raw) continue;
    let candidate;
    try { candidate = new URL(raw, catalogUrl); } catch { continue; }
    if (!isGutenbergUrl(candidate.toString())) continue;
    const path = candidate.pathname.toLowerCase();
    const label = nodeText(node).toLowerCase();
    const looksHtml = /\.(?:htm|html)$/.test(path);
    const textFile = path.includes('/files/') || path.includes('/cache/epub/');
    if (!looksHtml || !textFile) continue;
    let score = 0;
    if (path.includes(`${ebookId}-h.htm`) || path.includes(`pg${ebookId}-images.html`)) score += 8;
    if (path.includes(`/${ebookId}/`) || path.includes(`/${ebookId}.`)) score += 3;
    if (label.includes('html') || label.includes('read this book online')) score += 2;
    if (label.includes('no images')) score -= 1;
    candidates.push({ score, url: candidate.toString() });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.url || '';
}

async function downloadHtml(initialUrl) {
  let currentUrl = validateGutenbergUrl(initialUrl);
  for (let redirects = 0; redirects <= REDIRECT_LIMIT; redirects++) {
    let response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(25_000),
        headers: {
          'User-Agent': 'FolioReader/1.1 (personal reading interface; Project Gutenberg source fetch)',
          'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5'
        }
      });
    } catch (error) {
      const message = error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? 'Project Gutenberg took too long to respond. Try again.'
        : 'Could not reach Project Gutenberg. Check the link or try again later.';
      throw new ImportErrorWithStatus(message, 502);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new ImportErrorWithStatus('Project Gutenberg returned an incomplete redirect.', 502);
      if (redirects === REDIRECT_LIMIT) throw new ImportErrorWithStatus('Too many redirects while opening this Gutenberg link.', 502);
      let nextUrl;
      try { nextUrl = new URL(location, currentUrl).toString(); } catch { throw new ImportErrorWithStatus('Project Gutenberg returned an invalid redirect.', 502); }
      currentUrl = validateGutenbergUrl(nextUrl);
      continue;
    }
    if (!response.ok) {
      throw new ImportErrorWithStatus(`Project Gutenberg returned HTTP ${response.status}. Check the link and try again.`, 502);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType && !/(text\/html|application\/xhtml\+xml|text\/plain)/i.test(contentType)) {
      throw new ImportErrorWithStatus('That Gutenberg address did not return an HTML book page.', 415);
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_BYTES) throw new ImportErrorWithStatus('This page is larger than the 12 MB import limit.', 413);
    const chunks = [];
    let received = 0;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_BYTES) {
          await reader.cancel().catch(() => {});
          throw new ImportErrorWithStatus('This page is larger than the 12 MB import limit.', 413);
        }
        chunks.push(Buffer.from(value));
      }
    } else {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_BYTES) throw new ImportErrorWithStatus('This page is larger than the 12 MB import limit.', 413);
      chunks.push(buffer);
      received = buffer.byteLength;
    }
    const body = Buffer.concat(chunks, received);
    const declaredCharset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || 'utf-8';
    let decoder;
    try { decoder = new TextDecoder(declaredCharset); } catch { decoder = new TextDecoder('utf-8'); }
    return { url: currentUrl, document: decoder.decode(body) };
  }
  throw new ImportErrorWithStatus('Could not fetch this Gutenberg page.', 502);
}

async function fetchBook(inputUrl) {
  let { url: sourceUrl, document } = await downloadHtml(inputUrl);
  const catalogPath = new URL(sourceUrl).pathname;
  if (/^\/ebooks\/\d+\/?$/.test(catalogPath)) {
    const editionUrl = findHtmlEdition(document, sourceUrl);
    if (editionUrl) ({ url: sourceUrl, document } = await downloadHtml(editionUrl));
  }
  const book = parseHtmlBook(sourceUrl, document);
  const serialized = JSON.stringify({ ok: true, book });
  if (Buffer.byteLength(serialized, 'utf8') > MAX_JSON_BYTES) {
    throw new ImportErrorWithStatus('This edition is too large to return in one Netlify request. Try a smaller HTML edition.', 413);
  }
  return book;
}

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    },
    body: JSON.stringify(payload)
  };
}

export async function handler(event) {
  if (event?.httpMethod && event.httpMethod !== 'GET') {
    return jsonResponse(405, { ok: false, error: 'Only GET requests are supported.' });
  }
  const inputUrl = event?.queryStringParameters?.url || DEFAULT_URL;
  try {
    const book = await fetchBook(inputUrl);
    return jsonResponse(200, { ok: true, book });
  } catch (error) {
    if (error instanceof ImportErrorWithStatus) return jsonResponse(error.statusCode, { ok: false, error: error.message });
    console.error('Folio Gutenberg import failed:', error?.message || error);
    return jsonResponse(502, { ok: false, error: 'The book could not be imported. Check the link or try again later.' });
  }
}

export { fetchBook, findHtmlEdition, isGutenbergUrl, parseHtmlBook, validateGutenbergUrl };
