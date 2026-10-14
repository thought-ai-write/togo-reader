/* Folio install experience: native prompt when available, clear browser-specific guide otherwise. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const DISMISS_KEY = 'folio-pwa-install-dismissed-until-v1';
  const INSTALLED_KEY = 'folio-pwa-installed-v1';
  let installPrompt = null;
  let didShow = false;
  const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: fullscreen)').matches || navigator.standalone === true;
  const isAppleMobile = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = () => /Android/i.test(navigator.userAgent);
  const getDismissUntil = () => { try { return Number(localStorage.getItem(DISMISS_KEY)) || 0; } catch (_) { return 0; } };
  function setDismissed(days = 7) { try { localStorage.setItem(DISMISS_KEY, String(Date.now() + days * 86400000)); } catch (_) {} }
  function setInstalled() { try { localStorage.setItem(INSTALLED_KEY, '1'); localStorage.removeItem(DISMISS_KEY); } catch (_) {} }
  function hide() { const card = $('#pwaInstallCard'); if (card) card.hidden = true; }
  function show() {
    const card = $('#pwaInstallCard');
    if (!card || didShow || isStandalone() || getDismissUntil() > Date.now()) return;
    try { if (localStorage.getItem(INSTALLED_KEY) === '1') return; } catch (_) {}
    didShow = true;
    card.hidden = false;
  }
  function installInstructions() {
    if (isAppleMobile()) return '<strong>Add to Home Screen</strong><ol><li>Open this page in Safari.</li><li>Tap the Share button.</li><li>Choose <em>Add to Home Screen</em>, then tap Add.</li></ol><small>On iPad, the Share button may be in the browser toolbar.</small>';
    if (isAndroid()) return '<strong>Install from your browser</strong><ol><li>Open the browser menu (⋮).</li><li>Choose <em>Install app</em> or <em>Add to Home screen</em>.</li><li>Confirm the installation.</li></ol>';
    return '<strong>Install from your browser</strong><ol><li>In Chrome or Edge, look for the install icon at the right of the address bar.</li><li>Or open the browser menu and choose <em>Install Folio</em> / <em>Install this site as an app</em>.</li><li>Confirm the installation.</li></ol><small>Some browsers do not support PWA installation. Folio still works as a responsive website there.</small>';
  }
  async function handleInstall() {
    if (installPrompt) {
      const promptEvent = installPrompt;
      installPrompt = null;
      try {
        await promptEvent.prompt();
        const result = await promptEvent.userChoice;
        if (result?.outcome === 'accepted') { setInstalled(); hide(); }
        else { $('#pwaInstallDescription').textContent = 'You can install Folio later from this prompt or your browser menu.'; setDismissed(1); hide(); }
      } catch (_) { revealGuide(); }
      return;
    }
    revealGuide();
  }
  function revealGuide() {
    const help = $('#pwaInstallHelp');
    if (!help) return;
    if (help.hidden) {
      help.innerHTML = installInstructions();
      help.hidden = false;
      $('#pwaInstallDescription').textContent = 'If an automatic install prompt is unavailable, follow these steps to add Folio to your home screen or apps.';
      $('#pwaInstallAction').textContent = 'Hide install steps';
    } else {
      help.hidden = true;
      $('#pwaInstallDescription').textContent = 'Install Folio as an app for a cleaner, app-like reading experience.';
      $('#pwaInstallAction').textContent = installPrompt ? 'Install app' : 'Install app';
    }
  }
  function bind() {
    window.addEventListener('beforeinstallprompt', event => {
      // Keep the platform prompt until a clear user gesture, as required by browsers.
      event.preventDefault(); installPrompt = event;
      const button = $('#pwaInstallAction');
      if (button) { button.textContent = 'Install app'; button.disabled = false; }
      const help = $('#pwaInstallHelp'); if (help) help.hidden = true;
      const description = $('#pwaInstallDescription'); if (description) description.textContent = 'Install Folio as an app for a cleaner, app-like reading experience.';
    });
    window.addEventListener('appinstalled', () => { setInstalled(); hide(); });
    $('#pwaInstallAction')?.addEventListener('click', () => { void handleInstall(); });
    $('#pwaInstallDismiss')?.addEventListener('click', () => { setDismissed(7); hide(); });
    // Ensure the card is an opt-in prompt, not a modal that blocks the first reading session.
    const schedule = () => window.setTimeout(show, 2200);
    if (document.readyState === 'complete') schedule(); else window.addEventListener('load', schedule, { once: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isStandalone()) hide(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
