/* Folio Research & Study Desk — document-scoped notes, citations, and exports. */
(() => {
  'use strict';

  const STORAGE_KEY = 'folio-study-workspaces-v1';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
  const safeParse = (key, fallback) => { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { toast('Browser storage is full. Export your notes and remove old data.', false); return false; } };
  const short = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  let pendingAnchor = null;
  let editingItem = null;
  let cachedItems = [];
  let cachedDocument = null;
  let selectedColor = 'yellow';
  let usedFallbackModal = false;

  function toast(message, icon = true) {
    const host = $('#toastRegion');
    if (!host) return;
    const node = document.createElement('div');
    node.className = 'toast';
    node.innerHTML = `${icon ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>' : ''}<span>${escapeHtml(message)}</span>`;
    host.appendChild(node);
    window.setTimeout(() => { node.style.opacity = '0'; node.style.transform = 'translateY(5px)'; window.setTimeout(() => node.remove(), 180); }, 2600);
  }
  function allWorkspaces() {
    const value = safeParse(STORAGE_KEY, {});
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  function currentDocument() {
    if (document.body.classList.contains('pdf-mode')) return window.FolioPDFStudy?.getCurrentDocument?.() || null;
    return window.FolioReaderStudyApi?.getCurrentDocument?.() || null;
  }
  function workspaceKey(doc = currentDocument()) { return doc?.key || ''; }
  function getWorkspaceEntries(key) {
    const workspaces = allWorkspaces();
    const entries = workspaces[key];
    return Array.isArray(entries) ? entries : [];
  }
  function boundWorkspaces(raw) {
    const keys = Object.keys(raw || {}).sort((a, b) => {
      const newest = key => Math.max(...((raw[key] || []).map(item => item.updatedAt || item.createdAt || 0)), 0);
      return newest(b) - newest(a);
    }).slice(0, 40);
    const bounded = Object.fromEntries(keys.map(key => [key, (Array.isArray(raw[key]) ? raw[key] : []).slice(0, 250)]));
    let payload = JSON.stringify(bounded);
    // Keep localStorage usage to roughly 3.5 MB for the entire research workspace.
    let guard = 0;
    while (payload.length > 3_500_000 && guard++ < 1000) {
      const oldestKey = Object.keys(bounded).sort((a, b) => {
        const oldest = key => Math.min(...((bounded[key] || []).map(item => item.createdAt || item.updatedAt || 0)), Number.MAX_SAFE_INTEGER);
        return oldest(a) - oldest(b);
      }).find(key => (bounded[key] || []).length);
      if (!oldestKey) break;
      bounded[oldestKey].pop();
      payload = JSON.stringify(bounded);
    }
    return bounded;
  }
  function saveWorkspaceEntry(entry) {
    const key = entry?.docKey || workspaceKey();
    if (!key) { toast('Open a book or PDF before saving research.', false); return false; }
    const workspaces = allWorkspaces();
    const entries = Array.isArray(workspaces[key]) ? workspaces[key].slice() : [];
    const next = { ...entry, docKey: key, updatedAt: Date.now() };
    const index = entries.findIndex(item => item.id === next.id);
    if (index >= 0) entries[index] = next; else entries.unshift(next);
    workspaces[key] = entries.slice(0, 250);
    return write(STORAGE_KEY, boundWorkspaces(workspaces));
  }
  function removeWorkspaceEntry(entry) {
    const workspaces = allWorkspaces();
    workspaces[entry.docKey] = getWorkspaceEntries(entry.docKey).filter(item => item.id !== entry.id);
    write(STORAGE_KEY, boundWorkspaces(workspaces));
  }
  function documentItems(doc) {
    if (!doc) return [];
    const workspace = getWorkspaceEntries(doc.key).map(item => ({ ...item, origin: 'workspace', docKey: doc.key, docType: doc.type }));
    if (doc.type !== 'pdf') return workspace;
    const annotations = Array.isArray(doc.annotations) ? doc.annotations.map(item => ({
      id: item.id,
      docKey: doc.key,
      docType: 'pdf',
      title: doc.title,
      author: doc.author || '',
      sourceUrl: doc.sourceUrl || '',
      kind: 'highlight',
      label: String(item.label || ''),
      quote: String(item.quote || ''),
      note: String(item.note || ''),
      color: normalizeColor(item.color),
      page: Number(item.page) || 1,
      section: item.section || '',
      paragraphIndex: item.paragraphIndex,
      start: item.start,
      end: item.end,
      createdAt: item.createdAt || Date.now(),
      origin: 'pdf-annotation',
      type: 'pdf'
    })) : [];
    const merged = [...annotations, ...workspace];
    return merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
  function normalizeColor(value) { return ['yellow', 'green', 'blue'].includes(String(value || '').toLowerCase()) ? String(value).toLowerCase() : 'yellow'; }
  function citationFor(item, doc = cachedDocument || currentDocument()) {
    const title = short(item.documentTitle || doc?.title || 'Untitled document', 240);
    const author = short(item.author || doc?.author || '', 160);
    const reference = item.docType === 'pdf' || item.type === 'pdf'
      ? `${title}${author ? `, ${author}` : ''}, PDF p. ${Number(item.page) || 1}${item.section ? ` (${short(item.section, 180)})` : ''}.`
      : `${author ? `${author}. ` : ''}${title}.${item.section ? ` ${short(item.section, 180)}.` : ''}`;
    const source = /^https:\/\//i.test(String(item.sourceUrl || doc?.sourceUrl || '')) ? ` Source: ${item.sourceUrl || doc.sourceUrl}` : '';
    const quote = short(item.quote, 1200);
    return `${reference}${quote ? ` “${quote}”` : ''}${item.note ? ` Note: ${short(item.note, 2000)}` : ''}${source}`.trim();
  }
  function escapeMarkdown(value) { return String(value ?? '').replace(/\\/g, '\\\\').replace(/([*_`])/g, '\\$1').trim(); }
  function filteredItems(items) {
    const filter = $('#studyFilter')?.value || 'all';
    if (filter === 'notes') return items.filter(item => Boolean(short(item.note)) || item.kind === 'note');
    if (filter === 'passages') return items.filter(item => Boolean(short(item.quote)) && item.kind !== 'highlight');
    if (filter === 'highlights') return items.filter(item => item.origin === 'pdf-annotation' && item.kind === 'highlight');
    return items;
  }
  function groupLabel(item, groupBy) {
    if (groupBy === 'page') return item.docType === 'pdf' || item.type === 'pdf' ? `PDF · Page ${Number(item.page) || 1}` : (item.section || 'Book passage');
    if (groupBy === 'date') return new Date(item.createdAt || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    return short(item.section || (item.docType === 'pdf' || item.type === 'pdf' ? `Page ${Number(item.page) || 1}` : 'Opening pages'), 180);
  }
  function render() {
    const activeDoc = currentDocument();
    // Selection handoff can race a PDF mode/reader transition. Prefer the captured
    // document metadata over showing an empty desk while that view initializes.
    const anchorDoc = pendingAnchor?.docKey ? {
      key: pendingAnchor.docKey, type: pendingAnchor.docType || pendingAnchor.type || 'html',
      title: pendingAnchor.documentTitle || pendingAnchor.title || 'Untitled document',
      author: pendingAnchor.author || '', sourceUrl: pendingAnchor.sourceUrl || '',
      section: pendingAnchor.section || '', pageCount: pendingAnchor.pageCount || null, annotations: []
    } : null;
    const doc = activeDoc || anchorDoc;
    cachedDocument = doc;
    const title = $('#studyDocumentTitle');
    const meta = $('#studyDocumentMeta');
    const icon = $('#studyDocumentIcon');
    const subtitle = $('#studyDeskSubtitle');
    const itemsRoot = $('#studyDeskItems');
    if (!itemsRoot) return;
    $('#studyDeskTitle').textContent = doc?.type === 'pdf' ? 'Research & study desk · PDF' : 'Research & study desk';
    if (!doc) {
      title.textContent = 'No document is open'; meta.textContent = 'Open a book or PDF to start collecting research.'; icon.textContent = '—';
      $('#studyDeskSummary').textContent = '';
      itemsRoot.innerHTML = '<div class="study-empty-state"><strong>Your research workspace is ready.</strong><p>Open a Gutenberg book or PDF, select a useful passage, and add it here with your notes.</p></div>';
      return;
    }
    title.textContent = doc.title || 'Untitled document';
    icon.textContent = doc.type === 'pdf' ? 'PDF' : 'BOOK';
    meta.textContent = `${doc.author ? `${doc.author} · ` : ''}${doc.type === 'pdf' ? `${doc.pageCount || '—'} pages · ` : 'Project Gutenberg · '}${getWorkspaceEntries(doc.key).length} research note${getWorkspaceEntries(doc.key).length === 1 ? '' : 's'}`;
    subtitle.textContent = 'Highlights, notes, quotations, and citation blocks for this document only.';
    cachedItems = documentItems(doc);
    const items = filteredItems(cachedItems);
    const totalNotes = cachedItems.filter(item => item.note || item.kind === 'note').length;
    const totalHighlights = cachedItems.filter(item => item.kind === 'highlight').length;
    $('#studyDeskSummary').innerHTML = `<span><strong>${cachedItems.length}</strong> saved item${cachedItems.length === 1 ? '' : 's'}</span><span><strong>${totalNotes}</strong> notes</span><span><strong>${totalHighlights}</strong> highlights</span>`;
    if (pendingAnchor && pendingAnchor.docKey === doc.key) renderComposer(); else if (!editingItem) $('#studyComposer').hidden = true;
    if (!items.length) {
      itemsRoot.innerHTML = `<div class="study-empty-state"><strong>${cachedItems.length ? 'Nothing in this filter yet.' : 'Your workspace is empty.'}</strong><p>${doc.type === 'pdf' ? 'Select text in Smart Reading or Reflow mode to highlight a passage or add a note. You can also write a note without selecting text.' : 'Select a passage in the book and choose “Add to study desk”, or create a note manually.'}</p><button type="button" class="secondary-button" id="studyEmptyAdd">Write a note</button></div>`;
      return;
    }
    const groupBy = $('#studyGroupBy')?.value || 'section';
    const grouped = new Map();
    for (const item of items) {
      const label = groupLabel(item, groupBy);
      if (!grouped.has(label)) grouped.set(label, []);
      grouped.get(label).push(item);
    }
    itemsRoot.innerHTML = [...grouped.entries()].map(([label, group]) => `<section class="study-group"><header><h3>${escapeHtml(label)}</h3><span>${group.length}</span></header><div class="study-group-items">${group.map(renderItem).join('')}</div></section>`).join('');
  }
  function renderItem(item) {
    const color = normalizeColor(item.color);
    const kindLabel = item.kind === 'highlight' ? `${item.note ? 'Highlight + note' : 'Highlight'} · ${color}` : item.kind === 'note' ? `Research note · ${color}` : `Saved passage · ${color}`;
    const quote = short(item.quote, 1000);
    const note = short(item.note, 2400);
    const ref = item.docType === 'pdf' || item.type === 'pdf' ? `PDF · Page ${Number(item.page) || 1}` : short(item.section || 'Book passage', 160);
    const origin = item.origin || 'workspace';
    return `<article class="study-entry study-entry-color-${color}" data-study-item="${escapeHtml(item.id)}"><div class="study-entry-type"><span class="study-kind-dot kind-${color}"></span><span>${escapeHtml(kindLabel)}</span><span class="study-entry-ref">${escapeHtml(ref)}</span></div>${item.label ? `<h4>${escapeHtml(item.label)}</h4>` : ''}${quote ? `<blockquote class="study-quote color-${color}">“${escapeHtml(quote)}”</blockquote>` : ''}${note ? `<p class="study-entry-note">${escapeHtml(note)}</p>` : ''}<details class="study-citation"><summary>Citation block</summary><code>${escapeHtml(citationFor(item))}</code><button type="button" class="study-small-action" data-study-copy-citation="${escapeHtml(item.id)}">Copy citation</button></details><div class="study-entry-actions"><button type="button" data-study-open="${escapeHtml(item.id)}" data-study-origin="${escapeHtml(origin)}">Open source</button><button type="button" data-study-copy-quote="${escapeHtml(item.id)}">Copy quote</button><button type="button" data-study-edit="${escapeHtml(item.id)}" data-study-origin="${escapeHtml(origin)}">Edit</button><button type="button" class="study-action-danger" data-study-delete="${escapeHtml(item.id)}" data-study-origin="${escapeHtml(origin)}">Delete</button></div></article>`;
  }
  function renderComposer() {
    const composer = $('#studyComposer');
    if (!composer) return;
    composer.hidden = false;
    $('#studyComposerHeading').textContent = editingItem ? 'Edit research item' : 'Add to your research';
    const quote = editingItem?.quote || pendingAnchor?.quote || '';
    $('#studyComposerQuote').hidden = !quote;
    $('#studyComposerQuote').textContent = quote ? `“${short(quote, 700)}”${pendingAnchor?.page ? ` · Page ${pendingAnchor.page}` : ''}` : '';
    $('#studyNoteTitle').value = editingItem?.label || '';
    $('#studyNoteBody').value = editingItem?.note || '';
    $('#studyComposerSave').textContent = editingItem ? 'Save changes' : 'Save to desk';
    selectedColor = normalizeColor(editingItem?.color || pendingAnchor?.color || 'yellow');
    syncColorChoices();
  }
  function syncColorChoices() {
    $$('#studyColorChoices [data-study-color]').forEach(button => {
      const chosen = normalizeColor(button.dataset.studyColor) === selectedColor;
      button.classList.toggle('selected', chosen);
      button.setAttribute('aria-checked', String(chosen));
    });
    const quote = $('#studyComposerQuote');
    if (quote) { quote.classList.remove('color-yellow', 'color-green', 'color-blue'); quote.classList.add(`color-${selectedColor}`); }
  }
  function beginNewNote(anchor = null) {
    editingItem = null;
    selectedColor = normalizeColor(anchor?.color || 'yellow');
    pendingAnchor = anchor ? { ...anchor } : {
      ...(currentDocument() || {}),
      docKey: workspaceKey(),
      docType: currentDocument()?.type || 'html',
      kind: 'note', quote: '', note: '', section: currentDocument()?.section || '',
      blockId: currentDocument()?.blockId || '', page: currentDocument()?.currentPage || 0
    };
    renderComposer();
    $('#studyNoteTitle').focus({ preventScroll: true });
  }
  function setPendingSelection(anchor) {
    const doc = currentDocument();
    if (!doc || !anchor) return;
    pendingAnchor = {
      ...anchor,
      color: normalizeColor(anchor.color),
      docKey: doc.key,
      docType: doc.type,
      documentTitle: doc.title,
      author: doc.author || '',
      sourceUrl: doc.sourceUrl || '',
      section: anchor.section || doc.section || '',
      page: anchor.page || 0,
      kind: anchor.kind || (doc.type === 'pdf' ? 'note' : 'passage')
    };
    open();
  }
  function open() {
    const modal = $('#studyDeskModal');
    const backdrop = $('#modalBackdrop');
    if (!modal || !backdrop) { toast('Study Desk could not initialize. Reload Folio and try again.', false); return false; }
    try { window.FolioReaderStudyApi?.openStudyDesk?.(); } catch (error) { console.warn('Folio Study Desk open bridge failed:', error); }
    // Do not trust the bridge alone: stale cached scripts and PDF/HTML mode
    // transitions previously left the modal hidden even though the click worked.
    if (modal.hidden || backdrop.hidden) {
      usedFallbackModal = true;
      backdrop.hidden = false;
      modal.hidden = false;
      document.body.classList.add('modal-open');
    }
    render();
    if (modal.hidden || backdrop.hidden) {
      backdrop.hidden = false; modal.hidden = false; document.body.classList.add('modal-open');
    }
    return true;
  }
  function closeFallbackModal() {
    const modal = $('#studyDeskModal'), backdrop = $('#modalBackdrop');
    if (modal) modal.hidden = true;
    if (backdrop) backdrop.hidden = true;
    document.body.classList.remove('modal-open');
  }
  function saveComposer() {
    const doc = currentDocument() || cachedDocument;
    const base = editingItem || pendingAnchor || {};
    if (!base.docKey && doc) base.docKey = doc.key;
    const note = String($('#studyNoteBody').value || '').trim().slice(0, 4000);
    const label = short($('#studyNoteTitle').value, 140);
    const quote = short(base.quote || '', 4000);
    if (!note && !quote && !label) { toast('Add a note, label, or selected passage first.', false); return; }
    if (editingItem?.origin === 'pdf-annotation') {
      const ok = window.FolioPDFStudy?.updateAnnotationNote?.(editingItem.id, note, label, selectedColor);
      if (!ok) { toast('Could not update that PDF annotation.', false); return; }
    } else {
      const item = {
        id: editingItem?.id || `study-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        docKey: base.docKey,
        docType: base.docType || doc?.type || 'html',
        type: base.docType || doc?.type || 'html',
        documentTitle: base.documentTitle || doc?.title || 'Untitled document',
        sourceUrl: base.sourceUrl || doc?.sourceUrl || '',
        author: base.author || doc?.author || '',
        label,
        kind: base.kind || (quote ? 'passage' : 'note'),
        quote,
        note,
        color: selectedColor,
        section: short(base.section || doc?.section || '', 180),
        blockId: base.blockId || '',
        page: Number(base.page || 0),
        paragraphIndex: base.paragraphIndex,
        start: base.start,
        end: base.end,
        prefix: base.prefix || '',
        suffix: base.suffix || '',
        createdAt: editingItem?.createdAt || Date.now()
      };
      if (!saveWorkspaceEntry(item)) return;
    }
    pendingAnchor = null; editingItem = null;
    render();
    toast('Saved to your study desk.');
  }
  function findItem(id, origin) {
    if (!cachedItems.length) cachedItems = documentItems(cachedDocument || currentDocument());
    return cachedItems.find(item => item.id === id && (!origin || item.origin === origin)) || null;
  }
  function navigateToItem(item) {
    if (!item) return;
    if ((item.docType || item.type) === 'pdf') {
      if (item.origin === 'pdf-annotation' && window.FolioPDFStudy?.openAnnotation) window.FolioPDFStudy.openAnnotation(item.id);
      else window.FolioPDFStudy?.navigateToPage?.(Number(item.page) || 1);
      return;
    }
    void window.FolioReaderStudyApi?.navigateToStudyEntry?.(item);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard.');
    } catch (_) {
      const textarea = document.createElement('textarea'); textarea.value = text; textarea.style.position = 'fixed'; textarea.style.opacity = '0'; document.body.appendChild(textarea); textarea.select();
      const copied = document.execCommand('copy'); textarea.remove();
      toast(copied ? 'Copied to clipboard.' : 'Copy failed. Select and copy the text manually.', !copied);
    }
  }
  function download(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; a.hidden = true; document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportDocument(format) {
    const doc = currentDocument() || cachedDocument;
    if (!doc) { toast('Open a document before exporting notes.', false); return; }
    const items = documentItems(doc);
    if (!items.length) { toast('There are no notes or passages to export yet.', false); return; }
    const title = short(doc.title || 'folio-research', 80).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'folio-research';
    if (format === 'text') {
      const content = [`${doc.title || 'Untitled document'}`, doc.author || '', `Exported from Folio on ${new Date().toLocaleString()}`, ''].filter(Boolean).join('\n') + items.map((item, index) => `\n${index + 1}. ${item.label ? `${item.label}\n` : ''}${item.quote ? `“${item.quote}”\n` : ''}${item.note ? `${item.note}\n` : ''}${citationFor(item, doc)}`).join('\n');
      download(`${title}-research.txt`, content, 'text/plain;charset=utf-8');
      return;
    }
    const grouped = new Map();
    for (const item of items) {
      const label = groupLabel(item, $('#studyGroupBy')?.value || 'section');
      if (!grouped.has(label)) grouped.set(label, []);
      grouped.get(label).push(item);
    }
    const lines = [`# ${doc.title || 'Untitled document'} — Research notes`, '', doc.author ? `**Author:** ${doc.author}` : '', doc.sourceUrl && /^https:\/\//i.test(doc.sourceUrl) ? `**Source:** ${doc.sourceUrl}` : '', `**Exported:** ${new Date().toLocaleString()}`, `**Items:** ${items.length}`, ''];
    for (const [label, group] of grouped) {
      lines.push(`## ${label}`, '');
      for (const item of group) {
        lines.push(`### ${item.label || (item.kind === 'highlight' ? 'Highlight' : item.kind === 'note' ? 'Research note' : 'Saved passage')}`, '');
        if (item.quote) lines.push(`> ${String(item.quote).replace(/\n/g, '\n> ')}`, '');
        if (item.note) lines.push(item.note, '');
        lines.push(`**Citation:** ${citationFor(item, doc)}`, '', '---', '');
      }
    }
    download(`${title}-research.md`, lines.filter((line, index) => line !== '' || lines[index - 1] !== '').join('\n'), 'text/markdown;charset=utf-8');
  }
  function handleDeskAction(event) {
    const target = event.target.closest('[data-study-open],[data-study-edit],[data-study-delete],[data-study-copy-citation],[data-study-copy-quote]');
    if (!target) return;
    event.preventDefault();
    const id = target.dataset.studyOpen || target.dataset.studyEdit || target.dataset.studyDelete || target.dataset.studyCopyCitation || target.dataset.studyCopyQuote;
    const origin = target.dataset.studyOrigin;
    const item = findItem(id, origin);
    if (!item) { render(); return; }
    if (target.hasAttribute('data-study-open')) { navigateToItem(item); return; }
    if (target.hasAttribute('data-study-copy-citation')) { void copyText(citationFor(item)); return; }
    if (target.hasAttribute('data-study-copy-quote')) { void copyText(item.quote || citationFor(item)); return; }
    if (target.hasAttribute('data-study-edit')) {
      editingItem = { ...item };
      pendingAnchor = null;
      renderComposer();
      $('#studyNoteTitle').focus({ preventScroll: true });
      return;
    }
    if (target.hasAttribute('data-study-delete')) {
      if (item.origin === 'pdf-annotation') window.FolioPDFStudy?.deleteAnnotation?.(item.id);
      else removeWorkspaceEntry(item);
      render(); toast('Research item deleted.');
    }
  }
  function captureHtmlSelection() {
    if (document.body.classList.contains('pdf-mode') || $('#studyDeskModal')?.hidden === false) return;
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) { $('#htmlStudySelectionToolbar').hidden = true; return; }
    const range = selection.getRangeAt(0);
    const start = range.startContainer.nodeType === 1 ? range.startContainer.closest?.('[data-block-id]') : range.startContainer.parentElement?.closest('[data-block-id]');
    const end = range.endContainer.nodeType === 1 ? range.endContainer.closest?.('[data-block-id]') : range.endContainer.parentElement?.closest('[data-block-id]');
    const quote = short(selection.toString(), 4000);
    const doc = currentDocument();
    if (!doc || doc.type !== 'html' || !start || start !== end || !quote) { $('#htmlStudySelectionToolbar').hidden = true; return; }
    const rect = range.getBoundingClientRect();
    const toolbar = $('#htmlStudySelectionToolbar');
    toolbar.hidden = false;
    toolbar.style.left = `${Math.max(8, Math.min(window.innerWidth - 210, rect.left + rect.width / 2 - 105))}px`;
    toolbar.style.top = `${Math.max(8, rect.top > 65 ? rect.top - 48 : rect.bottom + 8)}px`;
    toolbar.dataset.blockId = start.dataset.blockId || start.id || '';
    toolbar.dataset.quote = quote;
    const api = window.FolioReaderStudyApi;
    pendingAnchor = {
      ...doc,
      docKey: doc.key,
      docType: 'html',
      type: 'html',
      documentTitle: doc.title,
      sourceUrl: doc.sourceUrl,
      section: api?.getSectionForBlock?.(start.dataset.blockId || start.id) || doc.section || '',
      blockId: start.dataset.blockId || start.id || '',
      quote,
      kind: 'passage',
      prefix: '', suffix: ''
    };
  }
  function bind() {
    $('#studyGroupBy')?.addEventListener('change', render);
    $('#studyFilter')?.addEventListener('change', render);
    $('#studyExportMarkdown')?.addEventListener('click', () => exportDocument('markdown'));
    $('#studyExportText')?.addEventListener('click', () => exportDocument('text'));
    $('#studyNewNote')?.addEventListener('click', () => beginNewNote());
    $('#studyEmptyAdd')?.addEventListener('click', () => beginNewNote());
    $('#studyComposerSave')?.addEventListener('click', saveComposer);
    $('#studyColorChoices')?.addEventListener('click', event => {
      const choice = event.target.closest('[data-study-color]');
      if (!choice) return;
      selectedColor = normalizeColor(choice.dataset.studyColor);
      if (pendingAnchor) pendingAnchor.color = selectedColor;
      if (editingItem) editingItem.color = selectedColor;
      syncColorChoices();
    });
    $('#studyDeskModal [data-close-modal]')?.addEventListener('click', closeFallbackModal);
    $('#modalBackdrop')?.addEventListener('click', event => { if (event.target.id === 'modalBackdrop') closeFallbackModal(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('#studyDeskModal')?.hidden === false && usedFallbackModal) closeFallbackModal(); });
    document.addEventListener('click', event => {
      handleDeskAction(event);
      if (event.target.closest('#studyEmptyAdd')) { beginNewNote(); return; }
      if (event.target.closest('#htmlStudySavePassage')) {
        if (!pendingAnchor) captureHtmlSelection();
        const anchor = pendingAnchor;
        $('#htmlStudySelectionToolbar').hidden = true;
        if (anchor) { open(); window.setTimeout(() => renderComposer(), 30); }
      } else if (event.target.closest('#htmlStudyDismiss')) {
        $('#htmlStudySelectionToolbar').hidden = true; pendingAnchor = null;
      } else if (event.target.closest('#studyComposerCancel, #studyComposerCancelText')) {
        pendingAnchor = null; editingItem = null; $('#studyComposer').hidden = true;
      }
    });
    $('#htmlStudySelectionToolbar')?.addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault(); });
    document.addEventListener('mouseup', event => { if (event.target.closest('#readingContent')) window.setTimeout(captureHtmlSelection, 0); });
    document.addEventListener('touchend', event => { if (event.target.closest('#readingContent')) window.setTimeout(captureHtmlSelection, 80); }, { passive: true });
    document.addEventListener('selectionchange', () => { if (!window.getSelection()?.toString().trim()) $('#htmlStudySelectionToolbar').hidden = true; });
  }
  window.FolioStudyDesk = { open, render, setPendingSelection, capturePdfSelection: setPendingSelection, citationFor, exportDocument, beginNewNote };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
})();
