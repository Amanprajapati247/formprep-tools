/**
 * Interactive controller for Compress PDF to Target KB (compress-pdf.html).
 */

import { formatBytes } from './image-engine.js';
import { inspectPdf, compressPdf } from './pdf-core.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const els = {
  dropzone: document.getElementById('comp-dropzone'),
  fileInput: document.getElementById('comp-input'),
  targetKb: document.getElementById('comp-target-kb'),
  maxEdge: document.getElementById('comp-max-edge'),
  runBtn: document.getElementById('comp-run-btn'),
  downloadBtn: document.getElementById('comp-download-btn'),
  statOriginal: document.getElementById('comp-stat-original'),
  statPages: document.getElementById('comp-stat-pages'),
  statOutput: document.getElementById('comp-stat-output'),
  status: document.getElementById('comp-status')
};

let sourceBytes = null;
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
    sourceName = file.name.replace(/\.pdf$/i, '') || 'document';
    outputBytes = null;
    els.downloadBtn.disabled = true;
    els.runBtn.disabled = false;

    els.statOriginal.textContent = formatBytes(bytes.byteLength);
    els.statPages.textContent = `${info.pageCount} page${info.pageCount > 1 ? 's' : ''} (${info.totalImages} embedded image${info.totalImages === 1 ? '' : 's'})`;
    els.statOutput.textContent = '—';
    els.status.hidden = true;
  } catch (err) {
    setStatus(err?.message || 'Could not inspect this PDF.', 'err');
  }
}

async function runCompression() {
  if (!sourceBytes) return;

  const targetKB = Math.max(20, Number(els.targetKb.value) || 250);
  const maxEdgePx = Number(els.maxEdge.value) || 1650;

  els.runBtn.disabled = true;
  els.runBtn.textContent = 'Compressing...';
  els.downloadBtn.disabled = true;

  try {
    const result = await compressPdf(sourceBytes, { targetKB, maxEdgePx });
    outputBytes = result.bytes;
    const savedPct = Math.round(((result.originalBytes - result.compressedBytes) / Math.max(1, result.originalBytes)) * 100);
    els.statOutput.textContent = `${formatBytes(result.compressedBytes)} (${savedPct >= 0 ? `${savedPct}% smaller` : 'unchanged'})`;
    els.downloadBtn.disabled = false;

    if (result.imagesFound === 0) {
      setStatus(
        'This PDF contains pure vector text with no embedded raster scans, so stream optimization was applied without altering text sharpness.',
        result.metTarget ? 'ok' : 'warn'
      );
    } else if (result.metTarget) {
      setStatus(
        `Compressed ${result.imagesRecompressed} embedded image${result.imagesRecompressed === 1 ? '' : 's'} and met your ${targetKB} KB limit.`,
        'ok'
      );
    } else {
      setStatus(
        `Shrunk to ${Math.round(result.compressedBytes / 1024)} KB. Increase Target KB slightly or choose Compact Scan Clarity for smaller size.`,
        'warn'
      );
    }
  } catch (err) {
    setStatus(err?.message || 'Compression failed for this PDF.', 'err');
  } finally {
    els.runBtn.disabled = false;
    els.runBtn.textContent = 'Compress PDF';
  }
}

function init() {
  if (!els.dropzone) return;
  bindDropzone(els.dropzone, els.fileInput, handleFiles);

  els.runBtn.addEventListener('click', runCompression);
  els.downloadBtn.addEventListener('click', () => {
    if (!outputBytes) return;
    const kb = Math.max(1, Math.round(outputBytes.byteLength / 1024));
    downloadBytesOrBlob(outputBytes, 'application/pdf', `${sourceName}-${kb}kb.pdf`);
  });
}

init();
