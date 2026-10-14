/* Folio Technical PDF helpers. Heuristic by design: low-confidence reconstruction never replaces the source. */
(() => {
  'use strict';
  const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, Number(value) || 0));
  function analyze(block) {
    const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs.filter(value => String(value || '').trim()) : [];
    const text = paragraphs.join('\n\n').trim();
    const reasons = [];
    if (!text) return { score: 0, percent: 0, tier: 'low', fallback: true, layout: block?.layout || 'image', reasons: ['No selectable text could be extracted.'], elementHints: [] };
    let score = 0.92;
    const layout = String(block?.layout || 'prose');
    if (layout === 'columns') { score -= 0.24; reasons.push('Multiple columns detected; reading order may need verification.'); }
    if (layout === 'table') { score -= 0.43; reasons.push('Aligned table-like content may not reconstruct reliably.'); }
    if (layout === 'image') { score -= 0.55; reasons.push('Page appears image-based or has little selectable text.'); }
    if (block?.complex && !['columns', 'table'].includes(layout)) { score -= 0.18; reasons.push('Complex page geometry detected.'); }
    if (block?.ocr) { score -= 0.12; reasons.push('Text was recognized by OCR; verify against the original.'); }
    const charCount = text.length;
    const replacementCount = (text.match(/[\uFFFD□■]/g) || []).length;
    const oddRatio = replacementCount / Math.max(1, charCount);
    if (oddRatio > 0.008) { score -= 0.24; reasons.push('Some characters may have been lost during extraction.'); }
    const shortParagraphs = paragraphs.filter(p => p.length < 28).length / Math.max(1, paragraphs.length);
    if (paragraphs.length > 8 && shortParagraphs > 0.72) { score -= 0.12; reasons.push('Many short fragments suggest columns, labels, or a table.'); }
    if (charCount < 80) { score -= 0.18; reasons.push('Very little text was extracted from this page.'); }
    if (!reasons.length) reasons.push('Text flow and paragraph structure appear consistent.');
    const hints = [];
    if (paragraphs.some(p => /(?:\b(?:Fig\.?|Figure|Table)\s*\d+\b)/i.test(p))) hints.push('captions');
    if (paragraphs.some(p => /(?:[=<>≤≥±∑∫√]|\b(?:theorem|equation|lemma)\b)/i.test(p))) hints.push('equations');
    if (paragraphs.some(p => /(?:^\s{2,}|[{};]|\b(?:const|function|return|class|import|SELECT|FROM)\b)/m.test(p))) hints.push('code');
    if (layout === 'table') hints.push('table');
    score = clamp(score, 0, 0.98);
    const percent = Math.round(score * 100);
    return { score, percent, tier: score >= 0.76 ? 'high' : score >= 0.52 ? 'medium' : 'low', fallback: score < 0.52 || !text, layout, reasons, elementHints: [...new Set(hints)] };
  }
  function render(block, host, options = {}) {
    if (!host) return analyze(block);
    const analysis = analyze(block);
    host.replaceChildren();
    if (!block?.text) {
      const message = document.createElement('p'); message.className = 'pdf-technical-empty';
      message.textContent = 'No selectable text was found. This page may be scanned; use the original page or run OCR.'; host.appendChild(message); return analysis;
    }
    const paragraphs = Array.isArray(block.paragraphs) ? block.paragraphs : String(block.text).split(/\n\s*\n/);
    paragraphs.forEach((raw, index) => {
      const text = String(raw || '').trim(); if (!text) return;
      const kind = block.paragraphKinds?.[index] || 'paragraph';
      const looksCode = /(?:^\s{2,}|[{};]\s*$|\b(?:const|function|return|class|import|SELECT|FROM)\b)/m.test(text) && text.length < 1200;
      const looksEquation = text.length < 250 && /[=<>≤≥±∑∫√]/.test(text) && !/[.!?]$/.test(text);
      let element;
      if (kind === 'heading') { element = document.createElement('h3'); element.className = 'pdf-technical-heading'; }
      else if (looksCode) { element = document.createElement('pre'); element.className = 'pdf-technical-code'; }
      else if (looksEquation) { element = document.createElement('div'); element.className = 'pdf-technical-equation'; }
      else { element = document.createElement('p'); element.className = 'pdf-technical-paragraph'; }
      element.textContent = text;
      host.appendChild(element);
    });
    if (analysis.elementHints.length) {
      const hints = document.createElement('p'); hints.className = 'pdf-technical-detected';
      hints.textContent = `Possible content: ${analysis.elementHints.join(', ')}. Complex structures remain available in the original page.`;
      host.appendChild(hints);
    }
    return analysis;
  }
  window.FolioTechnicalPDF = Object.freeze({ analyze, render });
})();
