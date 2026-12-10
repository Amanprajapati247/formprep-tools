/**
 * Interactive controller for Split, Extract, Reorder & Rotate PDF (split-pdf.html).
 */

import { formatBytes } from './image-engine.js';
import {
  inspectPdf,
  parsePageRangeExpression,
  transformPdfPages,
  splitPdfToIndividualPdfs
} from './pdf-core.js';
import { buildZip } from './zip-engine.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const els = {
  dropzone: document.getElementById('split-dropzone'),
  fileInput: document.getElementById('split-input'),
  rangeInput: document.getElementById('split-range'),
  applyRangeBtn: document.getElementById('split-apply-range'),
  resetPagesBtn: document.getElementById('split-reset-pages'),
  rotateAllBtn: document.getElementById('split-rotate-all'),
  grid: document.getElementById('split-page-grid'),
  exportMergedBtn: document.getElementById('split-export-merged'),
  exportZipBtn: document.getElementById('split-export-zip'),
  statFile: document.getElementById('split-stat-file'),
  statSelected: document.getElementById('split-stat-selected'),
  statOutput: document.getElementById('split-stat-output'),
  status: document.getElementById('split-status')
};

let sourceBytes = null;
let sourceName = 'document';
let sourceMeta = [];
let pageCards = []; // [{ originalIndex, widthPt, heightPt, rotateDelta, included }]

function setStatus(msg, kind = 'ok') {
  els.status.hidden = false;
  els.status.textContent = msg;
  els.status.className = `status-banner status-${kind}`;
}

function updateStats() {
  const includedCount = pageCards.filter((c) => c.included).length;
  els.statSelected.textContent = pageCards.length ? `${includedCount} of ${pageCards.length}` : '—';
  const hasIncluded = includedCount > 0 && Boolean(sourceBytes);
  els.exportMergedBtn.disabled = !hasIncluded;
  els.exportZipBtn.disabled = !hasIncluded;
  els.applyRangeBtn.disabled = !sourceBytes;
  els.resetPagesBtn.disabled = !sourceBytes;
  els.rotateAllBtn.disabled = !sourceBytes;
}

function renderCards() {
  els.grid.innerHTML = '';

  pageCards.forEach((card, idx) => {
    const box = document.createElement('div');
    box.className = `page-card${card.included ? '' : ' is-excluded'}`;

    const head = document.createElement('div');
    head.className = 'page-card-head';
    const title = document.createElement('span');
    title.textContent = `Page ${card.originalIndex + 1}`;
    const rotBadge = document.createElement('span');
    rotBadge.className = 'page-badge';
    const netRot = ((card.baseRotate + card.rotateDelta) % 360 + 360) % 360;
    rotBadge.textContent = netRot ? `${netRot}°` : '0°';
    head.append(title, rotBadge);

    const meta = document.createElement('div');
    meta.className = 'page-meta-line';
    meta.textContent = `${Math.round(card.widthPt)} × ${Math.round(card.heightPt)} pt • ${card.included ? 'Included' : 'Removed'}`;

    const actions = document.createElement('div');
    actions.className = 'page-card-actions';

    const rotBtn = document.createElement('button');
    rotBtn.type = 'button';
    rotBtn.className = 'btn btn-outline btn-sm';
    rotBtn.textContent = 'Rotate +90°';
    rotBtn.addEventListener('click', () => {
      card.rotateDelta = (card.rotateDelta + 90) % 360;
      renderCards();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-outline btn-sm';
    toggleBtn.textContent = card.included ? 'Remove' : 'Keep';
    toggleBtn.addEventListener('click', () => {
      card.included = !card.included;
      renderCards();
    });

    const leftBtn = document.createElement('button');
    leftBtn.type = 'button';
    leftBtn.className = 'btn btn-outline btn-sm';
    leftBtn.textContent = '←';
    leftBtn.disabled = idx === 0;
    leftBtn.addEventListener('click', () => moveCard(idx, -1));

    const rightBtn = document.createElement('button');
    rightBtn.type = 'button';
    rightBtn.className = 'btn btn-outline btn-sm';
    rightBtn.textContent = '→';
    rightBtn.disabled = idx === pageCards.length - 1;
    rightBtn.addEventListener('click', () => moveCard(idx, 1));

    actions.append(rotBtn, toggleBtn, leftBtn, rightBtn);
    box.append(head, meta, actions);
    els.grid.appendChild(box);
  });

  updateStats();
}

function moveCard(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= pageCards.length) return;
  const copy = pageCards.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved);
  pageCards = copy;
  renderCards();
}

function resetAllPages() {
  pageCards = sourceMeta.map((p, idx) => ({
    originalIndex: idx,
    widthPt: p.widthPt,
    heightPt: p.heightPt,
    baseRotate: p.rotate,
    rotateDelta: 0,
    included: true
  }));
  els.rangeInput.value = '';
  renderCards();
}

async function handleFiles(files) {
  const file = files.find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  if (!file) {
    setStatus('Please select a PDF (.pdf) file.', 'err');
    return;
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = await inspectPdf(bytes);
    sourceBytes = bytes;
    sourceName = file.name.replace(/\.pdf$/i, '') || 'document';
    sourceMeta = info.pagesMeta;
    els.statFile.textContent = `${file.name} (${formatBytes(bytes.byteLength)}, ${info.pageCount} pages)`;
    els.statOutput.textContent = '—';
    els.status.hidden = true;
    resetAllPages();
  } catch (err) {
    setStatus(err?.message || 'Could not inspect this PDF.', 'err');
  }
}

function applyRangeSelection() {
  if (!sourceMeta.length) return;
  try {
    const indices = parsePageRangeExpression(els.rangeInput.value, sourceMeta.length);
    const keepSet = new Set(indices);
    // Reorder cards cleanly to match range expression while showing excluded ones after
    const selected = indices.map((idx) => ({
      originalIndex: idx,
      widthPt: sourceMeta[idx].widthPt,
      heightPt: sourceMeta[idx].heightPt,
      baseRotate: sourceMeta[idx].rotate,
      rotateDelta: 0,
      included: true
    }));
    const excluded = sourceMeta
      .map((m, idx) => ({ m, idx }))
      .filter(({ idx }) => !keepSet.has(idx))
      .map(({ m, idx }) => ({
        originalIndex: idx,
        widthPt: m.widthPt,
        heightPt: m.heightPt,
        baseRotate: m.rotate,
        rotateDelta: 0,
        included: false
      }));
    pageCards = [...selected, ...excluded];
    renderCards();
    setStatus(`Selected ${selected.length} page${selected.length > 1 ? 's' : ''} in requested order.`, 'ok');
  } catch (err) {
    setStatus(err.message, 'err');
  }
}

async function exportEditedPdf() {
  const active = pageCards.filter((c) => c.included);
  if (!sourceBytes || active.length === 0) return;

  els.exportMergedBtn.disabled = true;
  els.exportMergedBtn.textContent = 'Building PDF...';
  try {
    const out = await transformPdfPages(
      sourceBytes,
      active.map((c) => ({ pageIndex: c.originalIndex, rotateDelta: c.rotateDelta }))
    );
    els.statOutput.textContent = `${formatBytes(out.byteLength)} (${active.length} page${active.length > 1 ? 's' : ''})`;
    downloadBytesOrBlob(out, 'application/pdf', `${sourceName}-edited.pdf`);
    setStatus(`Exported ${active.length} page${active.length > 1 ? 's' : ''} into a clean PDF.`, 'ok');
  } catch (err) {
    setStatus(err?.message || 'Could not export PDF.', 'err');
  } finally {
    els.exportMergedBtn.disabled = false;
    els.exportMergedBtn.textContent = 'Download Edited PDF';
  }
}

async function exportSplitZip() {
  const active = pageCards.filter((c) => c.included);
  if (!sourceBytes || active.length === 0) return;

  els.exportZipBtn.disabled = true;
  els.exportZipBtn.textContent = 'Creating ZIP...';
  try {
    const splits = await splitPdfToIndividualPdfs(
      sourceBytes,
      active.map((c) => c.originalIndex)
    );
    const entries = splits.map((item, idx) => ({
      name: `${sourceName}-page-${String(item.pageNumber).padStart(2, '0')}.pdf`,
      data: item.bytes
    }));
    const zipBytes = buildZip(entries);
    els.statOutput.textContent = `${formatBytes(zipBytes.byteLength)} (${entries.length} PDFs in ZIP)`;
    downloadBytesOrBlob(zipBytes, 'application/zip', `${sourceName}-split-pages.zip`);
    setStatus(`Bundled ${entries.length} separate PDF files into a ZIP download.`, 'ok');
  } catch (err) {
    setStatus(err?.message || 'Could not split PDF pages.', 'err');
  } finally {
    els.exportZipBtn.disabled = false;
    els.exportZipBtn.textContent = 'Split Each Page (.zip)';
  }
}

function init() {
  if (!els.dropzone) return;
  bindDropzone(els.dropzone, els.fileInput, handleFiles);

  els.applyRangeBtn.addEventListener('click', applyRangeSelection);
  els.resetPagesBtn.addEventListener('click', resetAllPages);
  els.rotateAllBtn.addEventListener('click', () => {
    pageCards.forEach((c) => {
      c.rotateDelta = (c.rotateDelta + 90) % 360;
    });
    renderCards();
  });
  els.exportMergedBtn.addEventListener('click', exportEditedPdf);
  els.exportZipBtn.addEventListener('click', exportSplitZip);
}

init();
