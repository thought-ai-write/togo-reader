"""Chromium interaction smoke test for Folio Language Learning and PWA install card.
Run: python tests/browser_language_pwa_interaction.py
Requires Playwright and Chromium.
"""
from pathlib import Path
import re
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "public/index.html").read_text(encoding="utf-8")
CSS = (ROOT / "public/style.css").read_text(encoding="utf-8")
APP_JS = (ROOT / "public/app.js").read_text(encoding="utf-8")
LANG_JS = (ROOT / "public/language-learning.js").read_text(encoding="utf-8")
PWA_JS = (ROOT / "public/pwa.js").read_text(encoding="utf-8")


def main():
    html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", HTML, flags=re.I)
    html = re.sub(r"<link\b[^>]*>", "", html, flags=re.I)
    executable = shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome")
    with sync_playwright() as playwright:
        launch = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage"]}
        if executable and not Path(playwright.chromium.executable_path).is_file():
            launch["executable_path"] = executable
        browser = playwright.chromium.launch(**launch)
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_content(html, wait_until="domcontentloaded")
        page.add_style_tag(content=CSS)
        page.evaluate("""() => {
          const store = new Map();
          Object.defineProperty(window, 'localStorage', { configurable: true, value: {
            getItem: key => store.has(key) ? store.get(key) : null,
            setItem: (key, value) => store.set(key, String(value)),
            removeItem: key => store.delete(key), clear: () => store.clear()
          }});
          window.__languageStore = store;
          window.SpeechSynthesisUtterance = function(text) { this.text = text; };
          const testVoices = [{ name:'Folio Test English Voice', voiceURI:'folio-test-en', lang:'en-US', localService:true, default:true }];
          Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            paused:false, getVoices() { return testVoices; }, addEventListener() {}, cancel() { this.paused = false; }, pause() { this.paused = true; }, resume() { this.paused = false; },
            speak(utterance) { window.__spokenSentence = utterance.text; window.__lastUtterance = utterance; window.__voiceUsed = utterance.voice?.voiceURI || ''; utterance.onstart?.(); utterance.onboundary?.({ name:'word', charIndex:4 }); utterance.onend?.(); }
          }});
        }""")
        page.add_script_tag(content=APP_JS)
        page.wait_for_timeout(60)
        page.evaluate("""() => {
          const original = window.FolioReaderStudyApi || {};
          window.__languageDoc = { key:'html:https://www.gutenberg.org/files/77416/77416-h/77416-h.htm', id:'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm', type:'html', title:'Language Test Book', author:'Reader', sourceUrl:'https://www.gutenberg.org/files/77416/77416-h/77416-h.htm' };
          window.FolioReaderStudyApi = { ...original,
            getCurrentDocument: () => window.__languageDoc,
            getLanguageContent: () => ({ document: window.__languageDoc, blocks: [
              { id:'paragraph-1', type:'paragraph', text:'The quick fox studies languages. A second sentence comes next.', section:'Chapter One' }
            ] }),
            openLanguageMode: () => original.openLanguageMode(),
            navigateToStudyEntry: async () => true
          };
        }""")
        page.add_script_tag(content=LANG_JS)
        page.locator('#mobileFeatureToggle').click()
        assert page.locator('#topFeatureMenu').is_visible(), "Compact feature menu did not open on mobile"
        page.locator('#languageModeOpen').click()
        page.wait_for_timeout(120)
        assert page.locator('#languageLearningModal').is_visible(), "Language Learning modal did not open"
        assert page.locator('#languagePlayer').is_visible(), "Persistent listening dock did not render"
        assert page.locator('.language-audio-controls').count() == 0, "Duplicate playback controls remain in the reader flow"
        pane_box = page.locator('#languageReaderPane').bounding_box()
        player_box = page.locator('#languagePlayer').bounding_box()
        assert pane_box and player_box and abs((pane_box["y"] + pane_box["height"]) - player_box["y"]) <= 2, "Listening dock should sit outside the scrolling reader pane"
        page.wait_for_function("document.querySelector('#languageSentenceCounter')?.textContent.includes('of') && document.querySelector('#languageSentenceStage [data-language-word]')")
        assert 'Language Test Book' in page.locator('#languageDocumentMeta').inner_text()

        # Voice Studio is collapsed by default in Immersive mode; open it before changing device voices.
        page.locator('#languageVoiceConfiguration > summary').click()
        page.locator('#languageVoiceSelect').select_option('folio-test-en')
        page.locator('#languageFavoriteVoice').click()
        assert page.locator('#languageFavoriteVoice').get_attribute('aria-pressed') == 'true'
        page.locator('.language-advanced-voice summary').click()
        page.locator('#languageHighlightColor').select_option('amber')
        assert page.locator('#languageLearningModal').get_attribute('data-highlight-color') == 'amber'
        page.locator('[data-language-mode="practice"]').click()
        assert page.locator('#languageLearningModal').get_attribute('data-language-mode') == 'practice'
        assert page.locator('#languageSpeechRate').input_value() == '0.65'
        page.locator('[data-language-mode="immersive"]').click()
        page.locator('#languageVoiceConfiguration > summary').click()
        # Nested details retain their open state when the outer Voice Studio is closed.
        if not page.locator('.language-advanced-voice').evaluate('(element) => element.open'):
            page.locator('.language-advanced-voice summary').click()
        page.locator('#languageHighlightStyle').select_option('word')

        # Word selection -> vocabulary save -> review list.
        page.locator('#languageSentenceStage [data-language-word="languages"]').click()
        assert page.locator('#languageSelectedWord').inner_text() == 'languages'
        page.locator('#languageSaveWord').click()
        page.locator('[data-language-tab="vocabulary"]').click()
        assert page.locator('.language-vocab-item').count() == 1, "Saved vocabulary word did not appear in review"
        assert page.locator('#languagePlayer').is_hidden(), "Listening dock should be hidden in the vocabulary tab"
        assert 'languages' in page.locator('.language-vocab-item').inner_text()
        page.locator('.language-vocab-review summary').click()
        page.locator('[data-vocab-action="grade-good"]').click()
        assert 'Next review' in page.locator('.language-vocab-item').inner_text()
        with page.expect_download(timeout=2500) as download_info:
            page.locator('#languageExportVocabularyCsv').click()
        assert download_info.value.suggested_filename.endswith('.csv')

        # Text-to-speech uses the selected voice and emits word-boundary timing for read-along highlighting.
        page.locator('[data-language-tab="reader"]').click()
        assert page.locator('#languagePlayer').is_visible(), "Listening dock should return to the reader tab"
        page.locator('#languagePlayerPlay').click()
        assert page.evaluate('window.__spokenSentence') == 'The quick fox studies languages.', "Read sentence aloud did not speak the active sentence"
        assert page.evaluate('window.__voiceUsed') == 'folio-test-en', 'Selected voice was not used for speech'
        page.evaluate("window.__lastUtterance.onboundary({ name:'word', charIndex:4 })")
        assert 'is-speaking-word' in (page.locator('[data-language-word="quick"]').get_attribute('class') or ''), 'Word-boundary did not highlight active word'

        # The app asks to install, then uses the native install prompt on user click.
        page.add_script_tag(content=PWA_JS)
        page.wait_for_timeout(2300)
        assert page.locator('#pwaInstallCard').is_visible(), "Install card did not appear on a fresh browser profile"
        page.evaluate("""() => {
          const event = new Event('beforeinstallprompt', { cancelable: true });
          event.prompt = async () => { window.__nativeInstallPromptCalled = true; };
          event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
          window.dispatchEvent(event);
        }""")
        page.locator('#pwaInstallAction').click()
        page.wait_for_function('window.__nativeInstallPromptCalled === true')
        page.wait_for_function("document.querySelector('#pwaInstallCard').hidden === true")
        assert not errors, "Browser JS errors: " + "; ".join(errors)
        print("PASS: Language Learning open, sentence splitting, word selection, vocabulary save/review, browser speech, PWA prompt and install button")
        browser.close()


if __name__ == '__main__':
    main()
