/**
 * Interactive controller for the Images-to-Target-KB PDF converter.
 */

import { formatBytes } from './image-engine.js';
import { buildPdfFromImages } from './pdf-engine.js';
import { bindDropzone } from './site.js';

const els = {
  dropzone: document.getElementById('pdf-dropzone'),
  fileInput: document.getElementById('pdf-input'),
  queueList: document.getElementById('pdf-queue'),
  maxKbInput: document.getElementById('pdf-max-kb'),
  pageModeSelect: document.getElementById('pdf-page-mode'),
  qualitySelect: document.getElementById('pdf-resolution'),
  buildBtn: document.getElementById('pdf-build-btn'),
  downloadBtn: document.getElementById('pdf-download-btn'),
  clearBtn: document.getElementById('pdf-clear-btn'),
  statPages: document.getElementById('pdf-stat-pages'),
  statInputTotal: document.getElementById('pdf-stat-input'),
  statOutput: document.getElementById('pdf-stat-output'),
  statusBanner: document.getElementById('pdf-status')
};

let queue = [];
let nextId = 1;
let pdfUrl = null;
let pdfKB = 0;

function clearPdfUrl() {
  if (pdfUrl) {
    URL.revokeObjectURL(pdfUrl);
    pdfUrl = null;
  }
}

function setStatus(message, kind = 'ok') {
  els.statusBanner.hidden = false;
  els.statusBanner.textContent = message;
  els.statusBanner.className = `status-banner status-${kind}`;
}

function updateSummaryStats() {
  const totalIn = queue.reduce((sum, item) => sum + item.file.size, 0);
  els.statPages.textContent = String(queue.length);
  els.statInputTotal.textContent = queue.length > 0 ? formatBytes(totalIn) : '—';
  els.buildBtn.disabled = queue.length === 0;
  els.clearBtn.disabled = queue.length === 0;
}

function renderQueue() {
  els.queueList.innerHTML = '';

  queue.forEach((item, index) => {
    const li = document.createElement('li');
    li.className = 'queue-item';

    const meta = document.createElement('div');
    meta.className = 'queue-meta';

    const thumb = document.createElement('img');
    thumb.className = 'queue-thumb';
    thumb.src = item.thumbUrl;
    thumb.alt = `Page ${index + 1} preview`;

    const textWrap = document.createElement('div');
    const nameEl = document.createElement('div');
    nameEl.className = 'queue-name';
    nameEl.textContent = `${index + 1}. ${item.file.name}`;

    const sizeEl = document.createElement('div');
    sizeEl.className = 'queue-size';
    sizeEl.textContent = formatBytes(item.file.size);

    textWrap.append(nameEl, sizeEl);
    meta.append(thumb, textWrap);

    const actions = document.createElement('div');
    actions.className = 'queue-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'btn btn-outline btn-sm';
    upBtn.textContent = 'Up';
    upBtn.disabled = index === 0;
    upBtn.addEventListener('click', () => moveItem(index, -1));

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'btn btn-outline btn-sm';
    downBtn.textContent = 'Down';
    downBtn.disabled = index === queue.length - 1;
    downBtn.addEventListener('click', () => moveItem(index, 1));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-outline btn-sm';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', () => removeItem(item.id));

    actions.append(upBtn, downBtn, delBtn);
    li.append(meta, actions);
    els.queueList.appendChild(li);
  });

  updateSummaryStats();
}

function moveItem(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= queue.length) return;
  const copy = queue.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved);
  queue = copy;
  renderQueue();
}

function removeItem(id) {
  const item = queue.find((q) => q.id === id);
  if (item) URL.revokeObjectURL(item.thumbUrl);
  queue = queue.filter((q) => q.id !== id);
  renderQueue();
}

function addFiles(files) {
  const valid = files.filter((f) => f.type.startsWith('image/'));
  if (valid.length === 0) {
    setStatus('Please drop JPG, PNG, or WebP images.', 'err');
    return;
  }

  for (const file of valid) {
    queue.push({
      id: nextId++,
      file,
      thumbUrl: URL.createObjectURL(file)
    });
  }

  els.downloadBtn.disabled = true;
  els.statOutput.textContent = '—';
  els.statusBanner.hidden = true;
  renderQueue();
}

async function generatePdf() {
  if (queue.length === 0) return;

  const maxTotalKB = Math.max(20, Number(els.maxKbInput.value) || 250);
  const maxEdgePx = Number(els.qualitySelect.value) || 1650;

  els.buildBtn.disabled = true;
  els.buildBtn.textContent = 'Building PDF...';
  els.downloadBtn.disabled = true;

  try {
    const result = await buildPdfFromImages(
      queue.map((q) => q.file),
      {
        maxTotalKB,
        pageMode: els.pageModeSelect.value,
        maxEdgePx
      }
    );

    clearPdfUrl();
    pdfUrl = URL.createObjectURL(result.blob);
    pdfKB = Math.max(1, Math.round(result.sizeBytes / 1024));

    els.statOutput.textContent = `${formatBytes(result.sizeBytes)} (${result.pageCount} page${result.pageCount > 1 ? 's' : ''})`;
    els.downloadBtn.disabled = false;

    if (result.metTarget) {
      setStatus(`PDF created successfully under your ${maxTotalKB} KB limit.`, 'ok');
    } else {
      setStatus(
        `Created PDF at ${pdfKB} KB. With ${result.pageCount} pages, increase the KB limit slightly for clearer text.`,
        'warn'
      );
    }
  } catch (err) {
    setStatus(err?.message || 'Could not generate PDF.', 'err');
  } finally {
    els.buildBtn.disabled = false;
    els.buildBtn.textContent = 'Create Compact PDF';
  }
}

function initPdfApp() {
  if (!els.dropzone) return;

  bindDropzone(els.dropzone, els.fileInput, addFiles);

  els.buildBtn.addEventListener('click', generatePdf);

  els.downloadBtn.addEventListener('click', () => {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `formprep-documents-${pdfKB}kb.pdf`;
    a.click();
  });

  els.clearBtn.addEventListener('click', () => {
    queue.forEach((item) => URL.revokeObjectURL(item.thumbUrl));
    queue = [];
    clearPdfUrl();
    els.downloadBtn.disabled = true;
    els.statOutput.textContent = '—';
    els.statusBanner.hidden = true;
    renderQueue();
  });
}

initPdfApp();
