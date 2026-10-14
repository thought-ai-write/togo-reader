import test from 'node:test';
import assert from 'node:assert/strict';
import { findHtmlEdition, handler, isGutenbergUrl, parseHtmlBook, validateGutenbergUrl } from '../netlify/functions/book.mjs';

const SOURCE = 'https://www.gutenberg.org/files/123/123-h/123-h.htm';

function sampleBook() {
  return `<!doctype html><html><head><title>The Project Gutenberg eBook of Sample Tale</title></head><body>
    <div class="pg-boilerplate">This header should not be imported.</div>
    <h1>TABLE OF CONTENTS</h1><p>Chapter I</p><p>Chapter II</p>
    <h1>CHAPTER I</h1><h2>The First Day</h2>
    <p>Hello <em>reader</em> &mdash; welcome. <a href="javascript:alert(1)">Unsafe link</a></p>
    <p><a href="https://example.org/" onclick="alert(1)">Safe external link</a></p>
    <img src="https://evil.example/book.png" alt="bad image">
    <img src="https://www.gutenberg.org/cache/epub/123/images/cover.jpg" alt="good cover">
    <h1>CHAPTER II</h1><h2>The Next Day</h2><p>Second chapter text.</p>
    <script>window.injected = true;</script><div id="pg-footer">footer text</div>
  </body></html>`;
}

test('only permits secure Gutenberg URLs and rejects credentials or non-default ports', () => {
  assert.equal(isGutenbergUrl('https://www.gutenberg.org/ebooks/123'), true);
  assert.equal(isGutenbergUrl('https://foo.gutenberg.org/files/a.htm'), true);
  assert.equal(isGutenbergUrl('http://www.gutenberg.org/ebooks/123'), false);
  assert.equal(isGutenbergUrl('https://gutenberg.org.example.com/ebooks/123'), false);
  assert.equal(isGutenbergUrl('https://user@www.gutenberg.org/ebooks/123'), false);
  assert.equal(isGutenbergUrl('https://www.gutenberg.org:444/ebooks/123'), false);
  assert.throws(() => validateGutenbergUrl('https://example.com/book.html'), /secure HTTPS/);
});

test('parses book sections, strips Gutenberg boilerplate and filters unsafe active content', () => {
  const book = parseHtmlBook(SOURCE, sampleBook());
  assert.equal(book.title, 'Sample Tale');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].label, 'CHAPTER I');
  assert.equal(book.chapters[0].title, 'The First Day');
  assert.equal(book.chapters[1].title, 'The Next Day');
  const allText = book.blocks.map(block => block.text || '').join(' ');
  assert.equal(allText.includes('header should not be imported'), false);
  assert.equal(allText.includes('footer text'), false);
  assert.equal(allText.includes('Chapter I Chapter II'), false);
  assert.equal(allText.includes('Hello reader — welcome.'), true);
  const html = book.blocks.map(block => block.html || '').join('\n');
  assert.equal(html.includes('javascript:'), false);
  assert.equal(html.includes('onclick='), false);
  assert.equal(html.includes('evil.example'), false);
  assert.equal(html.includes('window.injected'), false);
  assert.equal(html.includes('https://example.org/'), true);
  assert.equal(book.wordCount > 0, true);
});

test('finds the direct HTML ebook edition in a Gutenberg catalog page', () => {
  const catalog = 'https://www.gutenberg.org/ebooks/77416';
  const html = `<html><body>
    <a href="/files/77416/77416-0.txt">Plain Text</a>
    <a href="/files/77416/77416-h/77416-h.htm">Read this book online: HTML</a>
    <a href="https://evil.example/77416-h.htm">HTML mirror</a>
  </body></html>`;
  assert.equal(findHtmlEdition(html, catalog), 'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm');
});

test('Netlify handler returns JSON validation errors without attempting an external request', async () => {
  const response = await handler({ queryStringParameters: { url: 'https://example.com/not-a-book' } });
  assert.equal(response.statusCode, 400);
  assert.match(response.headers['Content-Type'], /application\/json/);
  const body = JSON.parse(response.body);
  assert.equal(body.ok, false);
  assert.match(body.error, /gutenberg/i);
});

test('Netlify handler imports a valid book through the request path', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(sampleBook(), {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });
  try {
    const response = await handler({ queryStringParameters: { url: SOURCE } });
    assert.equal(response.statusCode, 200);
    const payload = JSON.parse(response.body);
    assert.equal(payload.ok, true);
    assert.equal(payload.book.title, 'Sample Tale');
    assert.equal(payload.book.chapters.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Netlify handler refuses redirects outside Project Gutenberg', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, {
    status: 302,
    headers: { location: 'https://example.com/steal' }
  });
  try {
    const response = await handler({ queryStringParameters: { url: SOURCE } });
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(response.body).error, /gutenberg/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
