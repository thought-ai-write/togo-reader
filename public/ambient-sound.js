/* Folio Ambient — optional, user-started background audio with a small local settings model. */
(() => {
  'use strict';
  const STORAGE_KEY = 'folio-ambient-settings-v1';
  const BUILTIN = { id: 'builtin-lofi', name: 'Lo-fi for reading · Original Folio loop', url: '/audio/folio-lofi-loop.mp3', builtin: true };
  const $ = (selector, root = document) => root.querySelector(selector);
  const audio = $('#ambientAudio');
  const panel = $('#ambientPanel');
  if (!audio || !panel) return;
  let fadeFrame = 0;
  let pauseTimer = 0;
  let playbackGeneration = 0;
  let narrationActive = false;
  let previewTrack = null;
  let lastErrorForUrl = '';

  function safeParse() {
    try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? JSON.parse(raw) : {}; }
    catch (_) { return {}; }
  }
  function normalizeUrl(raw) {
    let url;
    try { url = new URL(String(raw || '').trim()); } catch (_) { return { ok: false, reason: 'Enter a valid audio URL.' }; }
    if (url.protocol !== 'https:') return { ok: false, reason: 'Use an HTTPS audio URL.' };
    if (url.username || url.password || !url.hostname || url.hostname === 'localhost' || url.hostname.endsWith('.local')) return { ok: false, reason: 'That audio URL is not allowed.' };
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const pageHosts = ['youtube.com','youtu.be','music.youtube.com','spotify.com','open.spotify.com','soundcloud.com','music.apple.com','deezer.com','tidal.com','amazon.com','music.amazon.com'];
    if (pageHosts.some(item => host === item || host.endsWith(`.${item}`))) return { ok: false, reason: 'Paste a direct audio-file or audio-stream URL, not a music website page.' };
    url.hash = '';
    return { ok: true, url: url.href };
  }
  const rawSettings = safeParse();
  let settings = {
    trackId: typeof rawSettings.trackId === 'string' ? rawSettings.trackId : BUILTIN.id,
    volume: Number.isFinite(Number(rawSettings.volume)) ? Math.max(0, Math.min(40, Number(rawSettings.volume))) : 16,
    duckNarration: rawSettings.duckNarration !== false,
    loop: rawSettings.loop !== false,
    customTracks: Array.isArray(rawSettings.customTracks) ? rawSettings.customTracks.filter(track => track && typeof track.id === 'string' && typeof track.name === 'string' && normalizeUrl(track.url).ok).slice(0, 20).map(track => ({ id: track.id.slice(0,80), name: track.name.replace(/\s+/g,' ').trim().slice(0,70) || 'Custom ambience', url: normalizeUrl(track.url).url })) : []
  };
  let playing = false;

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); return true; }
    catch (_) { setStatus('Could not save ambient settings. Browser storage may be full.', 'error'); return false; }
  }
  function setStatus(message, state = '') {
    const node = $('#ambientStatus');
    if (node) { node.textContent = message; node.dataset.state = state; }
  }
  function allTracks() { return [BUILTIN, ...settings.customTracks]; }
  function getTrack(id = settings.trackId) { return allTracks().find(track => track.id === id) || BUILTIN; }
  function selectedTrack() { return previewTrack || getTrack(); }
  function renderTracks() {
    const select = $('#ambientTrackSelect');
    if (!select) return;
    const chosen = settings.trackId;
    select.replaceChildren();
    allTracks().forEach(track => {
      const option = document.createElement('option'); option.value = track.id; option.textContent = track.name; select.appendChild(option);
    });
    select.value = allTracks().some(track => track.id === chosen) ? chosen : BUILTIN.id;
    if (select.value !== chosen) settings.trackId = BUILTIN.id;
    updateTrackLabel();
    const remove = $('#ambientRemoveTrack'); if (remove) remove.disabled = !settings.customTracks.some(track => track.id === settings.trackId);
  }
  function updateTrackLabel() {
    const track = selectedTrack();
    const label = $('#ambientCurrentTrack'); if (label) label.textContent = track?.name || 'Ambient sound';
    const play = $('#ambientPlay');
    if (play) { const span = $('span', play); if (span) span.textContent = playing ? 'Pause background' : 'Play background'; play.setAttribute('aria-label', playing ? 'Pause background music' : 'Play background music'); }
    const stop = $('#ambientStop'); if (stop) stop.disabled = !playing;
    const volume = $('#ambientVolume'); if (volume) volume.value = String(settings.volume);
    const volumeOutput = $('#ambientVolumeOutput'); if (volumeOutput) volumeOutput.textContent = `${Math.round(settings.volume)}%`;
    const duck = $('#ambientDuck'); if (duck) duck.checked = settings.duckNarration;
    const loop = $('#ambientLoop'); if (loop) loop.checked = settings.loop;
    document.querySelectorAll('[data-ambient-open]').forEach(button => button.setAttribute('aria-expanded', String(!panel.hidden)));
  }
  function targetVolume() { return Math.max(0, Math.min(1, settings.volume / 100)) * (narrationActive && settings.duckNarration ? 0.22 : 1); }
  function fadeTo(target, duration = 380) {
    if (fadeFrame) cancelAnimationFrame(fadeFrame);
    const start = Number.isFinite(audio.volume) ? audio.volume : 0;
    const end = Math.max(0, Math.min(1, target));
    if (duration <= 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) { audio.volume = end; return; }
    const startAt = performance.now();
    const tick = now => {
      const progress = Math.min(1, (now - startAt) / duration);
      const eased = progress * progress * (3 - 2 * progress);
      audio.volume = Math.max(0, Math.min(1, start + (end - start) * eased));
      if (progress < 1) fadeFrame = requestAnimationFrame(tick); else fadeFrame = 0;
    };
    fadeFrame = requestAnimationFrame(tick);
  }
  function sourceUrl(track) { return track?.url || BUILTIN.url; }
  function setSource(track) {
    const url = sourceUrl(track);
    if (audio.dataset.sourceUrl !== url) {
      audio.pause(); playing = false; audio.removeAttribute('src'); audio.src = url; audio.dataset.sourceUrl = url; audio.load();
    }
    audio.loop = Boolean(settings.loop);
    fadeTo(targetVolume(), 80);
    updateTrackLabel();
  }
  async function playTrack(track = selectedTrack()) {
    if (!track) track = BUILTIN;
    lastErrorForUrl = '';
    setSource(track);
    audio.loop = Boolean(settings.loop);
    if (pauseTimer) { window.clearTimeout(pauseTimer); pauseTimer = 0; }
    playbackGeneration += 1;
    audio.volume = 0;
    try {
      await audio.play();
      playing = true;
      fadeTo(targetVolume(), 620);
      updateTrackLabel();
      setStatus(`Playing softly · ${track.name}`, 'playing');
      if (!track.builtin && !settings.customTracks.some(item => item.url === track.url)) setStatus('Previewing this URL. Save it below to keep it in your track list.', '');
      return true;
    } catch (error) {
      playing = false; updateTrackLabel();
      setStatus(error?.name === 'NotAllowedError' ? 'Your browser blocked playback. Press Play again to start audio.' : 'This URL could not be played. Check that it points directly to browser-playable audio.', 'error');
      return false;
    }
  }
  function pauseTrackSoft(reset = false, announce = true) {
    if (pauseTimer) window.clearTimeout(pauseTimer);
    const generation = ++playbackGeneration;
    if (audio.paused) { if (reset) { try { audio.currentTime = 0; } catch (_) {} } playing = false; updateTrackLabel(); if (announce) setStatus('Music is off. Start it when you’re ready.'); return; }
    fadeTo(0, 260);
    pauseTimer = window.setTimeout(() => {
      pauseTimer = 0;
      if (generation !== playbackGeneration) return;
      try { audio.pause(); if (reset) audio.currentTime = 0; } catch (_) {}
      audio.volume = targetVolume(); playing = false; updateTrackLabel();
      if (announce) setStatus(reset ? 'Music is off. Start it when you’re ready.' : 'Background music paused.');
    }, 275);
  }
  function stopTrack(reset = true, immediate = false) {
    if (immediate) { playbackGeneration += 1; if (pauseTimer) window.clearTimeout(pauseTimer); pauseTimer = 0; try { audio.pause(); if (reset) audio.currentTime = 0; } catch (_) {} audio.volume = targetVolume(); playing = false; previewTrack = null; updateTrackLabel(); setStatus('Music is off. Start it when you’re ready.'); return; }
    pauseTrackSoft(reset, true); previewTrack = null;
  }
  function openPanel() {
    panel.hidden = false;
    document.body.classList.add('ambient-open');
    updateTrackLabel();
    const trigger = document.querySelector('[data-ambient-open]'); trigger?.setAttribute('aria-expanded', 'true');
  }
  function closePanel() {
    panel.hidden = true; document.body.classList.remove('ambient-open');
    document.querySelectorAll('[data-ambient-open]').forEach(button => button.setAttribute('aria-expanded', 'false'));
  }
  function togglePanel() { panel.hidden ? openPanel() : closePanel(); }
  function saveCustomTrack() {
    const name = String($('#ambientCustomName')?.value || '').replace(/\s+/g, ' ').trim().slice(0,70) || 'Custom ambience';
    const parsed = normalizeUrl($('#ambientCustomUrl')?.value);
    if (!parsed.ok) { setStatus(parsed.reason, 'error'); $('#ambientCustomUrl')?.focus(); return; }
    const existing = settings.customTracks.find(track => track.url === parsed.url);
    if (existing) {
      existing.name = name; settings.trackId = existing.id;
      previewTrack = null; persist(); renderTracks(); updateTrackLabel(); setStatus('Updated the saved track. Press Play to listen.');
      return;
    }
    if (settings.customTracks.length >= 20) { setStatus('Track list is full. Remove a saved track before adding another.', 'error'); return; }
    const track = { id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`, name, url: parsed.url };
    settings.customTracks.push(track); settings.trackId = track.id; previewTrack = null; persist(); renderTracks(); updateTrackLabel();
    $('#ambientCustomName').value = ''; $('#ambientCustomUrl').value = '';
    if (playing && audio.dataset.sourceUrl === track.url) setStatus('Track saved and playing.'); else setStatus('Track saved. Press Play to start it.');
  }
  function testCustomUrl() {
    const parsed = normalizeUrl($('#ambientCustomUrl')?.value);
    if (!parsed.ok) { setStatus(parsed.reason, 'error'); $('#ambientCustomUrl')?.focus(); return; }
    const name = String($('#ambientCustomName')?.value || '').replace(/\s+/g, ' ').trim().slice(0,70) || 'URL preview';
    previewTrack = { id: 'temporary-preview', name, url: parsed.url, builtin: false };
    void playTrack(previewTrack);
  }
  function removeTrack() {
    if (settings.trackId === BUILTIN.id) return;
    const track = getTrack();
    settings.customTracks = settings.customTracks.filter(item => item.id !== track.id);
    settings.trackId = BUILTIN.id; previewTrack = null; stopTrack(false, true); audio.removeAttribute('src'); delete audio.dataset.sourceUrl; audio.load(); persist(); renderTracks();
    setStatus('Removed the saved track.');
  }

  audio.volume = targetVolume();
  audio.loop = true;
  renderTracks();
  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-ambient-open]');
    if (trigger) { event.preventDefault(); togglePanel(); return; }
    if (event.target.closest?.('#ambientClose')) { closePanel(); return; }
    if (!panel.hidden && !panel.contains(event.target) && !event.target.closest?.('[data-ambient-open]')) closePanel();
  });
  $('#ambientPlay').addEventListener('click', () => { if (playing && !audio.paused) pauseTrackSoft(false, true); else { if (previewTrack) void playTrack(previewTrack); else void playTrack(getTrack()); } });
  $('#ambientStop').addEventListener('click', () => stopTrack(true));
  $('#ambientClose').addEventListener('click', closePanel);
  $('#ambientTrackSelect').addEventListener('change', event => {
    previewTrack = null; settings.trackId = event.target.value; persist(); const track = getTrack();
    if (playing) void playTrack(track); else { updateTrackLabel(); setStatus(`Selected ${track.name}. Press Play when ready.`); }
  });
  $('#ambientVolume').addEventListener('input', event => {
    settings.volume = Math.max(0, Math.min(40, Number(event.target.value) || 0)); persist(); fadeTo(targetVolume(), 80); updateTrackLabel();
  });
  $('#ambientDuck').addEventListener('change', event => { settings.duckNarration = event.target.checked; persist(); fadeTo(targetVolume()); });
  $('#ambientLoop').addEventListener('change', event => { settings.loop = event.target.checked; audio.loop = settings.loop; persist(); });
  $('#ambientTestUrl').addEventListener('click', testCustomUrl);
  $('#ambientSaveUrl').addEventListener('click', saveCustomTrack);
  const removeButton = document.createElement('button');
  removeButton.type = 'button'; removeButton.id = 'ambientRemoveTrack'; removeButton.className = 'quiet-button'; removeButton.textContent = 'Remove selected track'; removeButton.disabled = true;
  $('#ambientAddTrack')?.appendChild(removeButton);
  removeButton.addEventListener('click', removeTrack);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) closePanel(); });
  audio.addEventListener('play', () => { playing = true; updateTrackLabel(); });
  audio.addEventListener('pause', () => { playing = false; updateTrackLabel(); });
  audio.addEventListener('error', () => {
    if (lastErrorForUrl === audio.currentSrc) return;
    lastErrorForUrl = audio.currentSrc;
    playing = false; updateTrackLabel();
    setStatus('Audio could not be loaded. Confirm that the URL is a direct audio stream/file and that the source is available over HTTPS.', 'error');
  });
  audio.addEventListener('ended', () => { playing = false; updateTrackLabel(); if (!settings.loop) setStatus('Track finished. Press Play to listen again.'); });
  window.addEventListener('folio:speech-state', event => {
    narrationActive = Boolean(event.detail?.active);
    if (playing) fadeTo(targetVolume(), 520);
  });
  window.addEventListener('pagehide', () => { try { audio.pause(); } catch (_) {} });

  window.FolioAmbient = {
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    play: () => playTrack(selectedTrack()),
    pause: () => pauseTrackSoft(false, true),
    stop: () => stopTrack(true),
    getState: () => ({ playing, trackId: settings.trackId, volume: settings.volume, loop: settings.loop, duckNarration: settings.duckNarration, customTrackCount: settings.customTracks.length })
  };
})();
