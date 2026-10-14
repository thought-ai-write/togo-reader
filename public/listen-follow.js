/* Shared Listen & Follow Along entry point. Playback and sentence state remain owned by Language Learning. */
(() => {
  'use strict';
  function open(options = {}) {
    const engine = window.FolioLanguageLearning;
    if (!engine) return false;
    engine.openListening ? engine.openListening(options) : engine.open();
    return true;
  }
  function request(detail = {}) {
    const run = () => open({ autoplay: Boolean(detail.autoplay) });
    if (window.FolioLanguageLearning) run();
    else window.addEventListener('folio:language-engine-ready', run, { once: true });
  }
  function bind() {
    document.getElementById('listenFollowOpen')?.addEventListener('click', () => open());
    document.getElementById('languageModeDock')?.addEventListener('dblclick', () => open());
    window.addEventListener('folio:listen-request', event => request(event.detail || {}));
    window.addEventListener('folio:listen-play', () => window.FolioLanguageLearning?.play?.());
    window.addEventListener('folio:listen-pause', () => window.FolioLanguageLearning?.pause?.());
    window.addEventListener('folio:listen-next', () => window.FolioLanguageLearning?.next?.());
    window.addEventListener('folio:listen-previous', () => window.FolioLanguageLearning?.previous?.());
  }
  window.FolioListenFollow = Object.freeze({ open, play: () => window.FolioLanguageLearning?.play?.(), pause: () => window.FolioLanguageLearning?.pause?.(), next: () => window.FolioLanguageLearning?.next?.(), previous: () => window.FolioLanguageLearning?.previous?.(), stop: () => window.FolioLanguageLearning?.stop?.() });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
