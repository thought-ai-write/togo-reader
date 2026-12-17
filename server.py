#!/usr/bin/env python3
"""Folio Reader: small, dependency-free local server and Project Gutenberg importer."""
from __future__ import annotations

import html
import json
import re
import sys
import time
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, urljoin, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT / "public"
DEFAULT_URL = "https://www.gutenberg.org/files/77416/77416-h/77416-h.htm"
MAX_BYTES = 12 * 1024 * 1024
MAX_BLOCKS = 25000
MAX_BLOCK_TEXT = 5 * 1024 * 1024
PDFJS_VERSION = "6.4.299"
PDFJS_ASSETS = {"pdf.mjs", "pdf.worker.mjs"}
MAX_PDFJS_ASSET = 4 * 1024 * 1024

ALLOWED_INLINE = {"em", "i", "strong", "b", "sup", "sub", "small", "cite", "q", "abbr"}
BLOCK_TAGS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "li", "dt", "dd", "figcaption"}
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}


def is_gutenberg_url(value: str) -> bool:
    try:
        parsed = urlparse(value.strip())
        host = (parsed.hostname or "").lower().rstrip(".")
        return parsed.scheme == "https" and (host == "gutenberg.org" or host.endswith(".gutenberg.org"))
    except Exception:
        return False


class SafeRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        absolute = urljoin(req.full_url, newurl)
        if not is_gutenberg_url(absolute):
            raise ValueError("Project Gutenberg redirected to a non-Gutenberg address; the request was stopped.")
        return super().redirect_request(req, fp, code, msg, headers, absolute)


def plain_text(markup: str) -> str:
    text = re.sub(r"<[^>]*>", " ", markup)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def slugify(text: str) -> str:
    text = text.lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:72] or "section"


class GutenbergParser(HTMLParser):
    def __init__(self, source_url: str):
        super().__init__(convert_charrefs=True)
        self.source_url = source_url
        self.blocks: list[dict] = []
        self.current: dict | None = None
        self.ignored_depth = 0
        self.skip_contents = False
        self.in_title = False
        self.document_title = ""
        self._title_buffer: list[str] = []
        self._serial = 0
        self._total_html_chars = 0

    def handle_starttag(self, tag: str, attrs_list):
        attrs = dict(attrs_list)
        if tag in {"script", "style", "noscript", "iframe", "object", "embed"} and not self.ignored_depth:
            self.ignored_depth = 1
            return
        if self.ignored_depth:
            if tag not in VOID_TAGS:
                self.ignored_depth += 1
            return
        classes = set((attrs.get("class") or "").lower().split())
        elem_id = (attrs.get("id") or "").lower()
        if elem_id in {"pg-header", "pg-footer"} or "pg-boilerplate" in classes or "pg-end-separator" in classes:
            self.ignored_depth = 1
            return

        if tag == "title":
            self.in_title = True
            return

        if tag in BLOCK_TAGS:
            if self.current is not None:
                # Some HTML wraps a paragraph in a list item; keep the outer block's content.
                if tag in {"p", "li", "blockquote", "pre"}:
                    return
                self._flush_block()
            is_heading = tag in {"h1", "h2", "h3", "h4", "h5", "h6"}
            if self.skip_contents and not is_heading:
                self.current = None
                return
            self.current = {"tag": tag, "html": [], "level": int(tag[1]) if is_heading else 0}
            return

        if tag == "img":
            if self.current is not None:
                src = self._safe_image_url(attrs.get("src", ""))
                if src:
                    alt = html.escape((attrs.get("alt") or "Illustration").strip(), quote=True)
                    self.current["html"].append(f'<img src="{html.escape(src, quote=True)}" alt="{alt}">')
            elif not self.skip_contents:
                src = self._safe_image_url(attrs.get("src", ""))
                if src:
                    alt = (attrs.get("alt") or "Illustration").strip()
                    self._append_block({"type": "image", "src": src, "alt": alt})
            return

        if self.current is None:
            return
        if tag in ALLOWED_INLINE:
            self.current["html"].append(f"<{tag}>")
        elif tag == "a":
            href = (attrs.get("href") or "").strip()
            resolved = urljoin(self.source_url, href) if href else ""
            parsed = urlparse(resolved)
            if parsed.scheme in {"https", "http"} and parsed.hostname:
                self.current["html"].append(f'<a href="{html.escape(resolved, quote=True)}" target="_blank" rel="noopener noreferrer">')
            else:
                self.current["html"].append("<span>")
        elif tag == "br":
            self.current["html"].append("<br>")
        elif tag == "hr":
            self.current["html"].append("<hr>")

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str):
        if self.ignored_depth:
            self.ignored_depth -= 1
            return
        if tag == "title":
            self.in_title = False
            self.document_title = " ".join(self._title_buffer).strip()
            return
        if self.current is not None and tag == self.current["tag"]:
            self._flush_block()
            return
        if self.current is not None:
            if tag in ALLOWED_INLINE:
                self.current["html"].append(f"</{tag}>")
            elif tag == "a":
                # Close whichever safe wrapper was opened for this link.
                self.current["html"].append("</a>" if any(part.startswith("<a ") for part in self.current["html"]) else "</span>")

    def handle_data(self, data: str):
        if self.in_title:
            self._title_buffer.append(data)
        if self.ignored_depth or self.current is None:
            return
        if self.skip_contents and not self.current["tag"].startswith("h"):
            return
        self.current["html"].append(html.escape(data, quote=False))

    def _safe_image_url(self, raw_src: str) -> str:
        if not raw_src:
            return ""
        resolved = urljoin(self.source_url, raw_src)
        parsed = urlparse(resolved)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in {"https", "http"} or not (host == "gutenberg.org" or host.endswith(".gutenberg.org")):
            return ""
        return resolved

    def _append_block(self, block: dict):
        if len(self.blocks) < MAX_BLOCKS:
            self._serial += 1
            block.setdefault("id", f"b-{self._serial}-{slugify(block.get('text', block.get('alt', 'image')))}")
            self.blocks.append(block)

    def _flush_block(self):
        if self.current is None:
            return
        item = self.current
        self.current = None
        markup = "".join(item["html"]).strip()
        text = plain_text(markup)
        if not text and "<img" not in markup:
            return
        tag = item["tag"]
        is_heading = tag in {"h1", "h2", "h3", "h4", "h5", "h6"}
        if is_heading and text.lower().strip(" .") in {"table of contents", "contents", "table of contents."}:
            self.skip_contents = True
            return
        if self.skip_contents:
            if is_heading:
                self.skip_contents = False
            else:
                return
        if text.lower() in {"[contents]", "contents", "[image: newly designed front cover.]"}:
            return
        self._total_html_chars += len(markup)
        if self._total_html_chars > MAX_BLOCK_TEXT:
            return
        if is_heading:
            self._append_block({"type": "heading", "level": item["level"], "text": text, "html": markup})
        elif tag == "blockquote":
            self._append_block({"type": "blockquote", "text": text, "html": markup})
        elif tag == "pre":
            self._append_block({"type": "pre", "text": text, "html": markup})
        elif tag in {"li", "dt", "dd"}:
            self._append_block({"type": "list-item", "text": text, "html": markup})
        elif tag == "figcaption":
            self._append_block({"type": "caption", "text": text, "html": markup})
        else:
            self._append_block({"type": "paragraph", "text": text, "html": markup})

    def close(self):
        super().close()
        self._flush_block()


def normalize_blocks(blocks: list[dict]) -> list[dict]:
    normalized: list[dict] = []
    chapter_label = re.compile(r"^CHAPTER\s+([IVXLCDM]+|\d+)\.?$", re.I)
    for block in blocks:
        if block["type"] == "heading" and chapter_label.match(block.get("text", "").strip()):
            normalized.append({"type": "chapter", "label": block["text"].strip(), "title": "", "text": block["text"], "html": block.get("html", ""), "level": block.get("level", 2), "id": block["id"]})
            continue
        if block["type"] == "heading" and normalized and normalized[-1]["type"] == "chapter" and not normalized[-1]["title"]:
            normalized[-1]["title"] = block.get("text", "")
            normalized[-1]["titleHtml"] = block.get("html", "")
            normalized[-1]["text"] = normalized[-1]["label"] + " — " + block.get("text", "")
            normalized[-1]["id"] = normalized[-1]["id"]
            continue
        normalized.append(block)
    # A few Gutenberg ebooks use named chapters without a separate CHAPTER numeral.
    for block in normalized:
        if block["type"] == "heading" and re.match(r"^(chapter|book|part)\s+", block.get("text", ""), re.I):
            block["type"] = "chapter"
            block["label"] = block["text"]
            block["title"] = ""
    return normalized


def clean_title(raw_title: str, blocks: list[dict]) -> str:
    title = html.unescape(raw_title or "").strip()
    title = re.sub(r"\s*[|—-]\s*Project Gutenberg.*$", "", title, flags=re.I)
    title = re.sub(r"^The Project Gutenberg eBook of\s+", "", title, flags=re.I)
    title = re.sub(r"^Project Gutenberg:\s*", "", title, flags=re.I)
    if not title or title.lower() in {"project gutenberg", "the project gutenberg ebook"}:
        for block in blocks:
            if block.get("type") == "heading" and len(block.get("text", "")) > 4:
                title = block["text"]
                break
    return title or "Untitled Gutenberg book"



class LinkCollector(HTMLParser):
    """Collect ordinary anchor targets from a catalog page, without rendering them."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self._current = None

    def handle_starttag(self, tag, attrs_list):
        if tag == "a":
            attrs = dict(attrs_list)
            self._current = {"href": attrs.get("href", ""), "text": []}

    def handle_data(self, data):
        if self._current is not None:
            self._current["text"].append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._current is not None:
            self._current["text"] = " ".join(self._current["text"]).strip()
            self.links.append(self._current)
            self._current = None


def _download_html(url: str) -> tuple[str, str]:
    req = Request(url, headers={"User-Agent": "FolioReader/1.0 (personal reading interface; Project Gutenberg source fetch)", "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5"})
    opener = build_opener(SafeRedirectHandler())
    try:
        with opener.open(req, timeout=30) as response:
            final_url = response.geturl()
            if not is_gutenberg_url(final_url):
                raise ValueError("The final address is not a Project Gutenberg page.")
            content_type = response.headers.get("Content-Type", "")
            if content_type and not any(kind in content_type.lower() for kind in ("text/html", "application/xhtml+xml", "text/plain")):
                raise ValueError("That Gutenberg address did not return an HTML book page.")
            data = response.read(MAX_BYTES + 1)
    except HTTPError as exc:
        raise ValueError(f"Project Gutenberg returned HTTP {exc.code}. Check the link and try again.") from exc
    except URLError as exc:
        reason = getattr(exc, "reason", exc)
        raise ValueError(f"Could not reach Project Gutenberg: {reason}") from exc
    except TimeoutError as exc:
        raise ValueError("Project Gutenberg took too long to respond. Try again.") from exc
    if len(data) > MAX_BYTES:
        raise ValueError("This page is larger than the 12 MB import limit.")
    encoding = "utf-8"
    charset_match = re.search(br"charset\s*=\s*['\"]?([a-zA-Z0-9._-]+)", data[:5000], re.I)
    if charset_match:
        encoding = charset_match.group(1).decode("ascii", "ignore") or encoding
    try:
        document = data.decode(encoding, errors="replace")
    except LookupError:
        document = data.decode("utf-8", errors="replace")
    return final_url, document


def find_html_edition(document: str, catalog_url: str) -> str:
    parsed = urlparse(catalog_url)
    match = re.match(r"^/ebooks/(\d+)(?:/|$)", parsed.path)
    if not match:
        return ""
    ebook_id = match.group(1)
    collector = LinkCollector()
    collector.feed(document)
    choices = []
    for item in collector.links:
        raw = (item.get("href") or "").strip()
        if not raw:
            continue
        candidate = urljoin(catalog_url, raw)
        cp = urlparse(candidate)
        host = (cp.hostname or "").lower()
        if cp.scheme != "https" or not (host == "gutenberg.org" or host.endswith(".gutenberg.org")):
            continue
        path = cp.path.lower()
        text = item.get("text", "").lower()
        looks_html = path.endswith((".htm", ".html"))
        is_text_file = "/files/" in path or "/cache/epub/" in path
        if not (looks_html and is_text_file):
            continue
        score = 0
        if f"{ebook_id}-h.htm" in path or f"pg{ebook_id}-images.html" in path:
            score += 8
        if f"/{ebook_id}/" in path or f"/{ebook_id}." in path:
            score += 3
        if "html" in text or "read this book online" in text:
            score += 2
        if "no images" in text:
            score -= 1
        choices.append((score, candidate))
    return sorted(choices, reverse=True)[0][1] if choices else ""

def fetch_book(url: str) -> dict:
    url = url.strip()
    if not is_gutenberg_url(url):
        raise ValueError("Use a secure HTTPS link from gutenberg.org or one of its subdomains.")
    final_url, document = _download_html(url)
    catalog_path = urlparse(final_url).path
    if re.match(r"^/ebooks/\d+/?$", catalog_path):
        edition_url = find_html_edition(document, final_url)
        if edition_url:
            final_url, document = _download_html(edition_url)
    parser = GutenbergParser(final_url)
    parser.feed(document)
    parser.close()
    blocks = normalize_blocks(parser.blocks)
    if not blocks:
        raise ValueError("No readable text blocks were found. Try the HTML page for this ebook rather than its catalog page.")
    title = clean_title(parser.document_title, blocks)
    author = ""
    for block in blocks[:100]:
        text = block.get("text", "").strip()
        match = re.match(r"^(?:by\s+)(.+)$", text, re.I)
        if match and len(match.group(1)) < 180:
            author = match.group(1).strip(" .,:;—-")
            break
    word_count = sum(len(b.get("text", "").split()) for b in blocks)
    chapters = [{"id": b["id"], "label": b.get("label", "Chapter"), "title": b.get("title", "")} for b in blocks if b["type"] == "chapter"]
    if not chapters:
        chapters = [{"id": b["id"], "label": b.get("text", "Section"), "title": ""} for b in blocks if b["type"] == "heading" and len(b.get("text", "")) < 150]
    return {"title": title, "author": author, "sourceUrl": final_url, "fetchedAt": int(time.time()), "wordCount": word_count, "blocks": blocks, "chapters": chapters}


class ReaderHandler(BaseHTTPRequestHandler):
    server_version = "FolioReader/1.0"

    def _send(self, code: int, body: bytes, content_type: str):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, value: dict):
        self._send(code, json.dumps(value, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def do_GET(self):
        from urllib.parse import urlsplit
        parsed = urlsplit(self.path)
        if parsed.path == "/audio/folio-lofi-loop.mp3":
            audio_path = WEB_ROOT / "audio" / "folio-lofi-loop.mp3"
            try:
                data = audio_path.read_bytes()
            except FileNotFoundError:
                return self._json(404, {"ok": False, "error": "Bundled ambience track not found."})
            range_header = self.headers.get("Range", "")
            match = re.match(r"^bytes=(\d*)-(\d*)$", range_header.strip()) if range_header else None
            if range_header and not match:
                self.send_response(416); self.send_header("Content-Range", f"bytes */{len(data)}"); self.send_header("Content-Length", "0"); self.send_header("Accept-Ranges", "bytes"); self.end_headers(); return
            if match:
                left, right = match.groups()
                if not left and not right:
                    self.send_response(416); self.send_header("Content-Range", f"bytes */{len(data)}"); self.send_header("Content-Length", "0"); self.end_headers(); return
                if not left:
                    suffix = int(right); start = max(0, len(data) - suffix); end = len(data) - 1
                else:
                    start = int(left); end = min(int(right), len(data)-1) if right else len(data)-1
                if start >= len(data) or end < start:
                    self.send_response(416); self.send_header("Content-Range", f"bytes */{len(data)}"); self.send_header("Content-Length", "0"); self.end_headers(); return
                body = data[start:end+1]; self.send_response(206); self.send_header("Content-Type", "audio/mpeg"); self.send_header("Content-Length", str(len(body))); self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}"); self.send_header("Accept-Ranges", "bytes"); self.send_header("Cache-Control", "public, max-age=31536000, immutable"); self.send_header("X-Content-Type-Options", "nosniff"); self.end_headers(); self.wfile.write(body); return
            self.send_response(200); self.send_header("Content-Type", "audio/mpeg"); self.send_header("Content-Length", str(len(data))); self.send_header("Accept-Ranges", "bytes"); self.send_header("Cache-Control", "public, max-age=31536000, immutable"); self.send_header("X-Content-Type-Options", "nosniff"); self.end_headers(); self.wfile.write(data); return
        if parsed.path == "/api/health":
            return self._json(200, {"ok": True, "name": "Folio Reader"})
        if parsed.path == "/api/book":
            params = parse_qs(parsed.query)
            url = params.get("url", [DEFAULT_URL])[0]
            try:
                book = fetch_book(url)
                return self._json(200, {"ok": True, "book": book})
            except ValueError as exc:
                return self._json(400, {"ok": False, "error": str(exc)})
            except Exception as exc:
                print(f"Import error: {exc}", file=sys.stderr)
                return self._json(502, {"ok": False, "error": "The book could not be imported. Check the link or try again later."})
        if parsed.path == "/vendor/pdfjs/pdf.mjs" or parsed.path == "/vendor/pdfjs/pdf.worker.mjs":
            asset = parsed.path.rsplit("/", 1)[-1]
            if asset not in PDFJS_ASSETS:
                return self._json(404, {"ok": False, "error": "PDF.js asset not found."})
            upstream_url = f"https://cdn.jsdelivr.net/npm/pdfjs-dist@{PDFJS_VERSION}/build/{asset}"
            try:
                request = Request(upstream_url, headers={"User-Agent": "FolioReader-PDFJS-asset/1.0", "Accept": "text/javascript, application/javascript, */*"})
                with build_opener().open(request, timeout=20) as response:
                    content_type = response.headers.get("Content-Type", "")
                    if content_type and not re.search(r"javascript|ecmascript|text/plain", content_type, re.I):
                        raise ValueError("The PDF engine returned an unexpected content type.")
                    data = response.read(MAX_PDFJS_ASSET + 1)
                if not data or len(data) > MAX_PDFJS_ASSET:
                    raise ValueError("The PDF engine asset was empty or too large.")
                return self._send(200, data, "text/javascript; charset=utf-8")
            except Exception as exc:
                print(f"PDF.js asset load failed: {exc}", file=sys.stderr)
                return self._json(502, {"ok": False, "error": "The PDF rendering engine could not be loaded. Connect to the internet and retry."})
        if parsed.path in {"/", "/index.html"}:
            path = WEB_ROOT / "index.html"
            content_type = "text/html; charset=utf-8"
        elif parsed.path in {"/style.css", "/app.js", "/progress.js", "/pdf-reader.js", "/document-engine.mjs", "/document-quality.mjs", "/document-formatting.mjs", "/vendor/imports/reading-fonts.css", "/reading-navigation.mjs", "/book-pagination.mjs", "/sync-model.mjs", "/account-sync.mjs", "/vendor/imports/sync-config.json", "/import-model.mjs", "/docling-import.mjs", "/epub-archive.mjs", "/reader-performance.mjs", "/text-pagination.mjs", "/vendor/imports/epub-import.mjs", "/unified-library.mjs", "/vendor/imports/import-libraries.mjs", "/vendor/imports/docx-worker.mjs", "/study-desk.js", "/language-learning.js", "/pwa.js", "/reading-queue.js", "/backup-restore.js", "/listen-follow.js", "/technical-pdf.js", "/ambient-sound.js", "/sw.js", "/site.webmanifest"}:
            path = WEB_ROOT / parsed.path.lstrip("/")
            if path.suffix == ".css":
                content_type = "text/css; charset=utf-8"
            elif path.suffix == ".json":
                content_type = "application/json; charset=utf-8"
            elif path.suffix == ".webmanifest":
                content_type = "application/manifest+json; charset=utf-8"
            else:
                content_type = "text/javascript; charset=utf-8"
        elif parsed.path.startswith("/vendor/imports/fonts/") and re.fullmatch(r"[A-Za-z0-9_.-]+\.woff2?", parsed.path.rsplit("/", 1)[-1]) and parsed.path.count("/") == 4:
            path = WEB_ROOT / "vendor" / "imports" / "fonts" / parsed.path.rsplit("/", 1)[-1]
            content_type = "font/woff2" if path.suffix == ".woff2" else "font/woff"
        elif parsed.path == "/favicon.svg":
            path = WEB_ROOT / "favicon.svg"
            content_type = "image/svg+xml"
        elif parsed.path in {"/icons/folio-192.png", "/icons/folio-512.png", "/icons/folio-512-maskable.png"}:
            path = WEB_ROOT / parsed.path.lstrip("/")
            content_type = "image/png"
        else:
            return self._json(404, {"ok": False, "error": "Not found"})
        try:
            self._send(200, path.read_bytes(), content_type)
        except FileNotFoundError:
            self._json(404, {"ok": False, "error": "App asset not found. Keep the public/ assets folder intact."})

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


def main():
    port = 8000
    if "--port" in sys.argv:
        try:
            port = int(sys.argv[sys.argv.index("--port") + 1])
        except (ValueError, IndexError):
            print("Usage: python server.py [--port 8000]")
            return
    server = ThreadingHTTPServer(("127.0.0.1", port), ReaderHandler)
    print(f"Folio Reader is running at http://127.0.0.1:{port}")
    print("Press Ctrl+C to stop. This local server fetches books from Project Gutenberg on request.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Folio Reader…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
