import unittest
from unittest.mock import patch
import server
from server import GutenbergParser, is_gutenberg_url, normalize_blocks, clean_title, find_html_edition, fetch_book


class ReaderParserTests(unittest.TestCase):
    def test_gutenberg_url_validation(self):
        self.assertTrue(is_gutenberg_url('https://www.gutenberg.org/files/1/1-h/1-h.htm'))
        self.assertTrue(is_gutenberg_url('https://gutenberg.org/ebooks/1'))
        self.assertFalse(is_gutenberg_url('http://www.gutenberg.org/ebooks/1'))
        self.assertFalse(is_gutenberg_url('https://gutenberg.org.example.net/ebooks/1'))
        self.assertFalse(is_gutenberg_url('https://example.com/?next=https://gutenberg.org'))

    def test_skips_toc_and_merges_chapter_title(self):
        html = '''<!doctype html><html><head><title>Sample Chronicle | Project Gutenberg</title></head><body>
        <div id="pg-header"><p>Project Gutenberg boilerplate</p></div>
        <h1>SAMPLE CHRONICLE</h1><p>By Ada Reader</p>
        <h2>TABLE OF CONTENTS.</h2><p><a href="#chapter1">Chapter links should not be included.</a></p>
        <h2>PREFACE.</h2><p>Preface text survives.</p>
        <h2>CHAPTER I.</h2><h2>The First Day</h2><p>And then <em>something happened</em>.</p>
        <script>alert('not content')</script><div id="pg-footer">footer boilerplate</div>
        </body></html>'''
        parser = GutenbergParser('https://www.gutenberg.org/files/1/book.htm')
        parser.feed(html)
        parser.close()
        blocks = normalize_blocks(parser.blocks)
        texts = [block.get('text', '') for block in blocks]
        self.assertNotIn('Project Gutenberg boilerplate', texts)
        self.assertNotIn('Chapter links should not be included.', texts)
        self.assertNotIn("alert('not content')", texts)
        self.assertNotIn('footer boilerplate', texts)
        self.assertIn('Preface text survives.', texts)
        chapter = next(block for block in blocks if block['type'] == 'chapter')
        self.assertEqual(chapter['label'], 'CHAPTER I.')
        self.assertEqual(chapter['title'], 'The First Day')
        paragraph = next(block for block in blocks if block.get('type') == 'paragraph' and 'something happened' in block.get('text', ''))
        self.assertIn('<em>something happened</em>', paragraph['html'])
        self.assertEqual(clean_title(parser.document_title, blocks), 'Sample Chronicle')

    def test_catalog_page_discovers_html_edition(self):
        catalog = '''<html><body><a href="/files/77416/77416-h/77416-h.htm">Read this book online: HTML</a><a href="/ebooks/77416.txt.utf-8">Plain text</a></body></html>'''
        selected = find_html_edition(catalog, 'https://www.gutenberg.org/ebooks/77416')
        self.assertEqual(selected, 'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm')

    def test_catalog_import_follows_html_edition(self):
        catalog_url = 'https://www.gutenberg.org/ebooks/77416'
        html_url = 'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm'
        catalog = '<html><head><title>Sample Chronicle | Project Gutenberg</title></head><body><a href="/files/77416/77416-h/77416-h.htm">Read this book online: HTML</a></body></html>'
        article = '<html><head><title>Sample Chronicle | Project Gutenberg</title></head><body><h1>SAMPLE CHRONICLE</h1><p>By Ada Reader</p><h2>CHAPTER I.</h2><h2>The First Day</h2><p>Text from the book.</p></body></html>'
        with patch.object(server, '_download_html', side_effect=[(catalog_url, catalog), (html_url, article)]):
            result = fetch_book(catalog_url)
        self.assertEqual(result['sourceUrl'], html_url)
        self.assertEqual(result['title'], 'Sample Chronicle')
        self.assertEqual(result['author'], 'Ada Reader')
        self.assertEqual(len(result['chapters']), 1)
        self.assertTrue(any('Text from the book.' in block.get('text', '') for block in result['blocks']))

    def test_escapes_text_and_rejects_remote_image(self):
        html = '<html><body><p>Text with &lt;angle brackets&gt;.</p><img src="https://example.com/track.png" alt="tracker"><img src="https://www.gutenberg.org/illus.png" alt="map"></body></html>'
        parser = GutenbergParser('https://www.gutenberg.org/files/2/book.htm')
        parser.feed(html)
        parser.close()
        blocks = parser.blocks
        para = next(item for item in blocks if item['type'] == 'paragraph')
        self.assertIn('&lt;angle brackets&gt;', para['html'])
        images = [item for item in blocks if item['type'] == 'image']
        self.assertEqual(len(images), 1)
        self.assertIn('gutenberg.org/illus.png', images[0]['src'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
