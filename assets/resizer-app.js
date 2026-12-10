/**
 * Interactive controller for the Exact-KB Photo & Signature Resizer tool.
 */

import { PRESETS, formatBytes, processImageToTarget } from './image-engine.js';
import { bindDropzone } from './site.js';

const els = {
  dropzone: document.getElementById('photo-dropzone'),
  fileInput: document.getElementById('photo-input'),
  presetSelect: document.getElementById('preset-select'),
  presetNote: document.getElementById('preset-note'),
  widthInput: document.getElementById('width-input'),
  heightInput: document.getElementById('height-input'),
  lockAspect: document.getElementById('lock-aspect'),
  fitSelect: document.getElementById('fit-mode'),
  minKbInput: document.getElementById('min-kb-input'),
  maxKbInput: document.getElementById('max-kb-input'),
  formatSelect: document.getElementById('format-select'),
  autoScale: document.getElementById('auto-scale'),
  stripToggle: document.getElementById('strip-toggle'),
  stripFields: document.getElementById('strip-fields'),
  stripName: document.getElementById('strip-name'),
  stripDate: document.getElementById('strip-date'),
  processBtn: document.getElementById('process-btn'),
  downloadBtn: document.getElementById('download-btn'),
  resetBtn: document.getElementById('reset-btn'),
  previewImg: document.getElementById('preview-img'),
  previewPlaceholder: document.getElementById('preview-placeholder'),
  statOriginal: document.getElementById('stat-original'),
  statOutput: document.getElementById('stat-output'),
  statDims: document.getElementById('stat-dims'),
  statusBanner: document.getElementById('status-banner')
};

let currentFile = null;
let currentAspect = null;
let currentDownloadUrl = null;
let currentOutputExt = 'jpg';
let currentOutputKB = 0;
let currentOutputW = 0;
let currentOutputH = 0;

function populatePresets() {
  els.presetSelect.innerHTML = '';
  for (const preset of PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    els.presetSelect.appendChild(opt);
  }
}

function applyPreset(presetId) {
  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
  els.widthInput.value = String(preset.width);
  els.heightInput.value = String(preset.height);
  els.minKbInput.value = String(preset.minKB);
  els.maxKbInput.value = String(preset.maxKB);
  els.fitSelect.value = preset.fitMode;
  els.formatSelect.value = preset.format;
  els.presetNote.textContent = preset.note;

  if (preset.id !== 'custom') {
    els.lockAspect.checked = false;
  }
}

function setStatus(message, kind = 'ok') {
  els.statusBanner.hidden = false;
  els.statusBanner.textContent = message;
  els.statusBanner.className = `status-banner status-${kind}`;
}

function clearPreviewUrl() {
  if (currentDownloadUrl) {
    URL.revokeObjectURL(currentDownloadUrl);
    currentDownloadUrl = null;
  }
}

async function runResize() {
  if (!currentFile) return;

  const targetWidth = Number(els.widthInput.value) || 200;
  const targetHeight = Number(els.heightInput.value) || 230;
  const minKB = Math.max(0, Number(els.minKbInput.value) || 0);
  const maxKB = Math.max(2, Number(els.maxKbInput.value) || 50);

  if (minKB > maxKB) {
    setStatus('Min KB cannot be larger than Max KB.', 'err');
    return;
  }

  els.processBtn.disabled = true;
  els.processBtn.textContent = 'Processing...';

  try {
    const result = await processImageToTarget(currentFile, {
      targetWidth,
      targetHeight,
      lockAspect: els.lockAspect.checked,
      fitMode: els.fitSelect.value,
      minKB,
      maxKB,
      mimeType: els.formatSelect.value,
      allowAutoScale: els.autoScale.checked,
      nameDateStrip: {
        enabled: els.stripToggle.checked,
        name: els.stripName.value,
        date: els.stripDate.value
      }
    });

    currentAspect = result.originalWidth / result.originalHeight;
    clearPreviewUrl();
    currentDownloadUrl = URL.createObjectURL(result.blob);
    currentOutputExt = result.mimeType === 'image/png' ? 'png' : 'jpg';
    currentOutputKB = Math.max(1, Math.round(result.sizeBytes / 1024));
    currentOutputW = result.width;
    currentOutputH = result.height;

    els.previewImg.src = currentDownloadUrl;
    els.previewImg.hidden = false;
    els.previewPlaceholder.hidden = true;

    els.statOriginal.textContent = `${formatBytes(currentFile.size)} (${result.originalWidth} x ${result.originalHeight} px)`;
    els.statOutput.textContent = formatBytes(result.sizeBytes);
    els.statDims.textContent = `${result.width} x ${result.height} px`;

    els.downloadBtn.disabled = false;
    els.resetBtn.disabled = false;

    const statusKind = result.metMax && result.metMin ? 'ok' : 'warn';
    setStatus(result.note, statusKind);
  } catch (err) {
    setStatus(err?.message || 'Could not process this image.', 'err');
  } finally {
    els.processBtn.disabled = false;
    els.processBtn.textContent = 'Resize & Optimize';
  }
}

function handleFileSelection(files) {
  const imageFile = files.find((f) => f.type.startsWith('image/')) || files[0];
  if (!imageFile) return;

  currentFile = imageFile;
  els.processBtn.disabled = false;
  els.resetBtn.disabled = false;
  runResize();
}

function initResizerApp() {
  if (!els.dropzone) return;

  populatePresets();
  applyPreset(PRESETS[0].id);

  bindDropzone(els.dropzone, els.fileInput, handleFileSelection);

  els.presetSelect.addEventListener('change', () => {
    applyPreset(els.presetSelect.value);
    if (currentFile) runResize();
  });

  els.widthInput.addEventListener('input', () => {
    els.presetSelect.value = 'custom';
    if (els.lockAspect.checked && currentAspect) {
      const w = Number(els.widthInput.value);
      if (w > 0) els.heightInput.value = String(Math.max(1, Math.round(w / currentAspect)));
    }
  });

  els.heightInput.addEventListener('input', () => {
    els.presetSelect.value = 'custom';
    if (els.lockAspect.checked && currentAspect) {
      const h = Number(els.heightInput.value);
      if (h > 0) els.widthInput.value = String(Math.max(1, Math.round(h * currentAspect)));
    }
  });

  els.stripToggle.addEventListener('change', () => {
    els.stripFields.hidden = !els.stripToggle.checked;
    if (currentFile) runResize();
  });

  els.processBtn.addEventListener('click', runResize);

  els.downloadBtn.addEventListener('click', () => {
    if (!currentDownloadUrl || !currentFile) return;
    const base = currentFile.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-');
    const a = document.createElement('a');
    a.href = currentDownloadUrl;
    a.download = `${base || 'form-photo'}-${currentOutputW}x${currentOutputH}-${currentOutputKB}kb.${currentOutputExt}`;
    a.click();
  });

  els.resetBtn.addEventListener('click', () => {
    currentFile = null;
    currentAspect = null;
    clearPreviewUrl();
    els.previewImg.hidden = true;
    els.previewImg.removeAttribute('src');
    els.previewPlaceholder.hidden = false;
    els.statOriginal.textContent = '—';
    els.statOutput.textContent = '—';
    els.statDims.textContent = '—';
    els.statusBanner.hidden = true;
    els.processBtn.disabled = true;
    els.downloadBtn.disabled = true;
    els.resetBtn.disabled = true;
  });
}

initResizerApp();
