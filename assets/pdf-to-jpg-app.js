/**
 * Interactive controller for PDF to JPG image extraction (pdf-to-jpg.html).
 */

import { formatBytes } from './image-engine.js';
import { inspectPdf, extractImagesFromPdf } from './pdf-core.js';
import { buildZip } from './zip-engine.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const els = {
  dropzone: document.getElementById('p2j-dropzone'),
  fileInput: document.getElementById('p2j-input'),
  formatSelect: document.getElementById('p2j-format'),
  extractBtn: document.getElementById('p2j-run-btn'),
  zipBtn: document.getElementById('p2j-zip-btn'),
  grid: document.getElementById('p2j-grid'),
  statInput: document.getElementById('p2j-stat-input'),
  statCount: document.getElementById('p2j-stat-count'),
  status: document.getElementById('p2j-status')
};

let sourceBytes = null;
let sourceName = 'document';
let extractedItems = [];
let previewUrls = [];

function clearUrls() {
  previewUrls.forEach((u) => URL.revokeObjectURL(u));
  previewUrls = [];
}

function setStatus(msg, kind = 'ok') {
  els.status.hidden = false;
  els.status.textContent = msg;
  els.status.className = `status-banner status-${kind}`;
}

function renderResults() {
  clearUrls();
  els.grid.innerHTML = '';

  extractedItems.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'extracted-card';

    const url = URL.createObjectURL(new Blob([item.bytes], { type: item.mimeType }));
    previewUrls.push(url);

    const img = document.createElement('img');
    img.src = url;
    img.alt = `Page ${item.pageNumber} image ${item.imageIndex}`;

    const label = document.createElement('div');
    label.style.fontWeight = '700';
    label.style.fontSize = '0.9rem';
    label.textContent = `Page ${item.pageNumber} (#${item.imageIndex})`;

    const meta = document.createElement('div');
    meta.className = 'queue-size';
    meta.textContent = `${item.width} × ${item.height} px • ${formatBytes(item.bytes.byteLength)}`;

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn btn-outline btn-sm';
    dlBtn.textContent = `Download .${item.ext}`;
    dlBtn.addEventListener('click', () => {
      downloadBytesOrBlob(
        item.bytes,
        item.mimeType,
        `${sourceName}-p${item.pageNumber}-${item.imageIndex}.${item.ext}`
      );
    });

    card.append(img, label, meta, dlBtn);
    els.grid.appendChild(card);
  });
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
    extractedItems = [];
    clearUrls();
    els.grid.innerHTML = '';
    els.zipBtn.disabled = true;
    els.extractBtn.disabled = false;

    els.statInput.textContent = `${file.name} (${info.pageCount} pages, ${formatBytes(bytes.byteLength)})`;
    els.statCount.textContent = `${info.totalImages} embedded image${info.totalImages === 1 ? '' : 's'} detected`;
    els.status.hidden = true;
  } catch (err) {
    setStatus(err?.message || 'Could not inspect this PDF.', 'err');
  }
}

async function runExtract() {
  if (!sourceBytes) return;

  els.extractBtn.disabled = true;
  els.extractBtn.textContent = 'Extracting...';
  els.zipBtn.disabled = true;

  try {
    extractedItems = await extractImagesFromPdf(sourceBytes, {
      format: els.formatSelect.value,
      quality: 0.92
    });
    renderResults();

    if (extractedItems.length === 0) {
      setStatus(
        'No embedded raster images were found in this PDF (it appears to be pure vector text/shapes).',
        'warn'
      );
    } else {
      els.zipBtn.disabled = false;
      setStatus(`Extracted ${extractedItems.length} image${extractedItems.length > 1 ? 's' : ''} cleanly.`, 'ok');
    }
  } catch (err) {
    setStatus(err?.message || 'Extraction failed for this PDF.', 'err');
  } finally {
    els.extractBtn.disabled = false;
    els.extractBtn.textContent = 'Extract Images';
  }
}

function init() {
  if (!els.dropzone) return;
  bindDropzone(els.dropzone, els.fileInput, handleFiles);

  els.extractBtn.addEventListener('click', runExtract);
  els.zipBtn.addEventListener('click', () => {
    if (extractedItems.length === 0) return;
    const entries = extractedItems.map((item) => ({
      name: `${sourceName}-p${String(item.pageNumber).padStart(2, '0')}-img${item.imageIndex}.${item.ext}`,
      data: item.bytes
    }));
    const zipBytes = buildZip(entries);
    downloadBytesOrBlob(zipBytes, 'application/zip', `${sourceName}-images.zip`);
  });
}

init();
