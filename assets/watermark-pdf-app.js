/**
 * Interactive controller for Watermark & Page Numbers PDF tool (watermark-pdf.html).
 */

import { formatBytes } from './image-engine.js';
import { inspectPdf, transformPdfPages } from './pdf-core.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const els = {
  dropzone: document.getElementById('wm-dropzone'),
  fileInput: document.getElementById('wm-input'),
  wmText: document.getElementById('wm-text'),
  wmOpacity: document.getElementById('wm-opacity'),
  wmSize: document.getElementById('wm-size'),
  numToggle: document.getElementById('wm-num-toggle'),
  numFormat: document.getElementById('wm-num-format'),
  numPos: document.getElementById('wm-num-pos'),
  applyBtn: document.getElementById('wm-apply-btn'),
  downloadBtn: document.getElementById('wm-download-btn'),
  statInput: document.getElementById('wm-stat-input'),
  statOutput: document.getElementById('wm-stat-output'),
  status: document.getElementById('wm-status')
};

let sourceBytes = null;
let sourcePageCount = 0;
let sourceName = 'document';
let outputBytes = null;

function setStatus(msg, kind = 'ok') {
  els.status.hidden = false;
  els.status.textContent = msg;
  els.status.className = `status-banner status-${kind}`;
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
    sourcePageCount = info.pageCount;
    sourceName = file.name.replace(/\.pdf$/i, '') || 'document';
    outputBytes = null;

    els.statInput.textContent = `${file.name} (${info.pageCount} pages, ${formatBytes(bytes.byteLength)})`;
    els.statOutput.textContent = '—';
    els.applyBtn.disabled = false;
    els.downloadBtn.disabled = true;
    els.status.hidden = true;
  } catch (err) {
    setStatus(err?.message || 'Could not inspect this PDF.', 'err');
  }
}

async function applyStamp() {
  if (!sourceBytes) return;

  const text = els.wmText.value.trim();
  const addNumbers = els.numToggle.checked;
  if (!text && !addNumbers) {
    setStatus('Enter watermark text or enable Page Numbers before applying.', 'warn');
    return;
  }

  els.applyBtn.disabled = true;
  els.applyBtn.textContent = 'Stamping...';
  els.downloadBtn.disabled = true;

  try {
    const pageSpecs = Array.from({ length: sourcePageCount }, (_, i) => ({ pageIndex: i, rotateDelta: 0 }));
    outputBytes = await transformPdfPages(sourceBytes, pageSpecs, {
      watermark: text
        ? {
            text,
            opacity: Number(els.wmOpacity.value) || 0.22,
            fontSize: Number(els.wmSize.value) || 44
          }
        : null,
      pageNumbers: addNumbers
        ? {
            enabled: true,
            format: els.numFormat.value,
            position: els.numPos.value
          }
        : null
    });

    els.statOutput.textContent = `${formatBytes(outputBytes.byteLength)} (${sourcePageCount} pages)`;
    els.downloadBtn.disabled = false;
    setStatus('Watermark and/or page numbers applied cleanly.', 'ok');
  } catch (err) {
    setStatus(err?.message || 'Could not apply watermark.', 'err');
  } finally {
    els.applyBtn.disabled = false;
    els.applyBtn.textContent = 'Apply to PDF';
  }
}

function init() {
  if (!els.dropzone) return;
  bindDropzone(els.dropzone, els.fileInput, handleFiles);

  els.applyBtn.addEventListener('click', applyStamp);
  els.downloadBtn.addEventListener('click', () => {
    if (!outputBytes) return;
    downloadBytesOrBlob(outputBytes, 'application/pdf', `${sourceName}-stamped.pdf`);
  });
}

init();
