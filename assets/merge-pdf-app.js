/**
 * Interactive controller for Merge PDF tool (merge-pdf.html).
 */

import { formatBytes } from './image-engine.js';
import { inspectPdf, mergePdfs } from './pdf-core.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const els = {
  dropzone: document.getElementById('merge-dropzone'),
  fileInput: document.getElementById('merge-input'),
  queueList: document.getElementById('merge-queue'),
  mergeBtn: document.getElementById('merge-build-btn'),
  downloadBtn: document.getElementById('merge-download-btn'),
  clearBtn: document.getElementById('merge-clear-btn'),
  statFiles: document.getElementById('merge-stat-files'),
  statPages: document.getElementById('merge-stat-pages'),
  statOutput: document.getElementById('merge-stat-output'),
  status: document.getElementById('merge-status')
};

let queue = [];
let nextId = 1;
let mergedBytes = null;

function setStatus(msg, kind = 'ok') {
  els.status.hidden = false;
  els.status.textContent = msg;
  els.status.className = `status-banner status-${kind}`;
}

function updateStats() {
  const totalPages = queue.reduce((s, item) => s + item.pageCount, 0);
  els.statFiles.textContent = String(queue.length);
  els.statPages.textContent = String(totalPages);
  els.mergeBtn.disabled = queue.length === 0;
  els.clearBtn.disabled = queue.length === 0;
}

function renderQueue() {
  els.queueList.innerHTML = '';
  queue.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = 'queue-item';
    li.style.flexWrap = 'wrap';

    const meta = document.createElement('div');
    meta.className = 'queue-meta';
    meta.style.flex = '1 1 220px';

    const badge = document.createElement('span');
    badge.className = 'page-badge';
    badge.textContent = `#${idx + 1}`;

    const info = document.createElement('div');
    info.style.minWidth = '0';
    const nameEl = document.createElement('div');
    nameEl.className = 'queue-name';
    nameEl.textContent = item.file.name;
    const subEl = document.createElement('div');
    subEl.className = 'queue-size';
    subEl.textContent = `${item.pageCount} page${item.pageCount > 1 ? 's' : ''} • ${formatBytes(item.bytes.byteLength)}`;
    info.append(nameEl, subEl);
    meta.append(badge, info);

    const rangeWrap = document.createElement('div');
    rangeWrap.style.display = 'flex';
    rangeWrap.style.alignItems = 'center';
    rangeWrap.style.gap = '6px';
    const rangeInput = document.createElement('input');
    rangeInput.type = 'text';
    rangeInput.placeholder = `All (1-${item.pageCount})`;
    rangeInput.title = 'Optional page range, e.g. 1-3, 5';
    rangeInput.value = item.rangeExpr;
    rangeInput.style.width = '118px';
    rangeInput.style.padding = '5px 8px';
    rangeInput.style.borderRadius = '6px';
    rangeInput.style.border = '1px solid var(--border-strong)';
    rangeInput.addEventListener('input', () => {
      item.rangeExpr = rangeInput.value;
    });
    rangeWrap.appendChild(rangeInput);

    const actions = document.createElement('div');
    actions.className = 'queue-actions';

    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'btn btn-outline btn-sm';
    up.textContent = 'Up';
    up.disabled = idx === 0;
    up.addEventListener('click', () => moveItem(idx, -1));

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'btn btn-outline btn-sm';
    down.textContent = 'Down';
    down.disabled = idx === queue.length - 1;
    down.addEventListener('click', () => moveItem(idx, 1));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-outline btn-sm';
    del.textContent = 'Remove';
    del.addEventListener('click', () => {
      queue = queue.filter((q) => q.id !== item.id);
      mergedBytes = null;
      els.downloadBtn.disabled = true;
      renderQueue();
    });

    actions.append(up, down, del);
    li.append(meta, rangeWrap, actions);
    els.queueList.appendChild(li);
  });

  updateStats();
}

function moveItem(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= queue.length) return;
  const copy = queue.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved);
  queue = copy;
  mergedBytes = null;
  els.downloadBtn.disabled = true;
  renderQueue();
}

async function handleFiles(files) {
  const pdfFiles = files.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
  if (pdfFiles.length === 0) {
    setStatus('Please select PDF (.pdf) files.', 'err');
    return;
  }

  for (const file of pdfFiles) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectPdf(bytes);
      queue.push({
        id: nextId++,
        file,
        bytes,
        pageCount: info.pageCount,
        rangeExpr: ''
      });
    } catch (err) {
      setStatus(`${file.name}: ${err?.message || 'Could not inspect PDF.'}`, 'err');
    }
  }

  mergedBytes = null;
  els.downloadBtn.disabled = true;
  els.statOutput.textContent = '—';
  renderQueue();
}

async function runMerge() {
  if (queue.length === 0) return;
  els.mergeBtn.disabled = true;
  els.mergeBtn.textContent = 'Merging...';
  els.downloadBtn.disabled = true;

  try {
    mergedBytes = await mergePdfs(queue.map((q) => ({ bytes: q.bytes, rangeExpr: q.rangeExpr })));
    const info = await inspectPdf(mergedBytes);
    els.statOutput.textContent = `${formatBytes(mergedBytes.byteLength)} (${info.pageCount} pages)`;
    els.downloadBtn.disabled = false;
    setStatus(`Merged ${queue.length} PDF file${queue.length > 1 ? 's' : ''} (${info.pageCount} pages total).`, 'ok');
  } catch (err) {
    setStatus(err?.message || 'Could not merge PDF files.', 'err');
  } finally {
    els.mergeBtn.disabled = false;
    els.mergeBtn.textContent = 'Merge PDFs';
  }
}

function init() {
  if (!els.dropzone) return;
  bindDropzone(els.dropzone, els.fileInput, handleFiles);

  els.mergeBtn.addEventListener('click', runMerge);
  els.downloadBtn.addEventListener('click', () => {
    if (!mergedBytes) return;
    downloadBytesOrBlob(mergedBytes, 'application/pdf', 'formprep-merged.pdf');
  });
  els.clearBtn.addEventListener('click', () => {
    queue = [];
    mergedBytes = null;
    els.downloadBtn.disabled = true;
    els.statOutput.textContent = '—';
    els.status.hidden = true;
    renderQueue();
  });
}

init();
