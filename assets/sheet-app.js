/**
 * Interactive controller for Printable Passport Photo Sheet Maker (photo-sheet.html).
 * Reuses image-engine.js for distortion-free cropping and pdf-engine.js for print PDF export.
 */

import { loadImageFile, renderResizedCanvas, canvasToBlob, formatBytes } from './image-engine.js';
import { assemblePdfFromJpegs, parseJpegMeta } from './pdf-engine.js';
import { bindDropzone, downloadBytesOrBlob } from './site.js';

const PAPERS = {
  '4x6': { label: '4 x 6 inch Landscape (1800 x 1200 px)', width: 1800, height: 1200, margin: 48 },
  '5x7': { label: '5 x 7 inch Landscape (2100 x 1500 px)', width: 2100, height: 1500, margin: 54 },
  a4: { label: 'A4 Portrait (2480 x 3508 px)', width: 2480, height: 3508, margin: 72 }
};

const PHOTO_SIZES = {
  '35x45': { width: 413, height: 531, label: '3.5 x 4.5 cm (413 x 531 px @ 300 DPI)' },
  '51x51': { width: 600, height: 600, label: '2 x 2 inch / 51 x 51 mm (600 x 600 px @ 300 DPI)' },
  '30x40': { width: 354, height: 472, label: '3.0 x 4.0 cm (354 x 472 px @ 300 DPI)' }
};

const els = {
  dropzone: document.getElementById('sheet-dropzone'),
  fileInput: document.getElementById('sheet-input'),
  paperSelect: document.getElementById('sheet-paper'),
  photoSizeSelect: document.getElementById('sheet-photo-size'),
  copiesSelect: document.getElementById('sheet-copies'),
  gapInput: document.getElementById('sheet-gap'),
  cutBorder: document.getElementById('sheet-cut-border'),
  buildBtn: document.getElementById('sheet-build-btn'),
  dlJpgBtn: document.getElementById('sheet-dl-jpg'),
  dlPdfBtn: document.getElementById('sheet-dl-pdf'),
  previewImg: document.getElementById('sheet-preview-img'),
  previewPlaceholder: document.getElementById('sheet-preview-placeholder'),
  statCount: document.getElementById('sheet-stat-count'),
  statSize: document.getElementById('sheet-stat-size'),
  status: document.getElementById('sheet-status')
};

let currentFile = null;
let previewUrl = null;
let outputJpgBlob = null;
let outputPdfBytes = null;
let lastFileTag = '4x6';

function clearPreview() {
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
}

function setStatus(msg, kind = 'ok') {
  els.status.hidden = false;
  els.status.textContent = msg;
  els.status.className = `status-banner status-${kind}`;
}

async function generateSheet() {
  if (!currentFile) return;

  els.buildBtn.disabled = true;
  els.buildBtn.textContent = 'Generating...';

  const paperKey = els.paperSelect.value in PAPERS ? els.paperSelect.value : '4x6';
  const sizeKey = els.photoSizeSelect.value in PHOTO_SIZES ? els.photoSizeSelect.value : '35x45';
  const paper = PAPERS[paperKey];
  const tileSpec = PHOTO_SIZES[sizeKey];
  const gap = Math.max(0, Math.min(80, Number(els.gapInput.value) || 24));
  const drawBorder = els.cutBorder.checked;
  const maxCols = Math.max(1, Math.floor((paper.width - paper.margin * 2 + gap) / (tileSpec.width + gap)));
  const maxRows = Math.max(1, Math.floor((paper.height - paper.margin * 2 + gap) / (tileSpec.height + gap)));
  const maxCapacity = maxCols * maxRows;

  const requestedCopies = els.copiesSelect.value === 'auto' ? maxCapacity : Number(els.copiesSelect.value) || maxCapacity;
  const count = Math.max(1, Math.min(maxCapacity, requestedCopies));

  try {
    const loaded = await loadImageFile(currentFile);
    try {
      const tileCanvas = renderResizedCanvas({
        source: loaded.source,
        srcWidth: loaded.width,
        srcHeight: loaded.height,
        targetWidth: tileSpec.width,
        targetHeight: tileSpec.height,
        fitMode: 'cover'
      });

      const sheetCanvas = document.createElement('canvas');
      sheetCanvas.width = paper.width;
      sheetCanvas.height = paper.height;
      const ctx = sheetCanvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, paper.width, paper.height);

      const usedCols = Math.min(maxCols, count);
      const usedRows = Math.ceil(count / maxCols);
      const gridW = usedCols * tileSpec.width + (usedCols - 1) * gap;
      const gridH = usedRows * tileSpec.height + (usedRows - 1) * gap;
      const startX = Math.round((paper.width - gridW) / 2);
      const startY = Math.round((paper.height - gridH) / 2);

      for (let i = 0; i < count; i++) {
        const col = i % maxCols;
        const row = Math.floor(i / maxCols);
        const x = startX + col * (tileSpec.width + gap);
        const y = startY + row * (tileSpec.height + gap);
        ctx.drawImage(tileCanvas, x, y);

        if (drawBorder) {
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 1, y + 1, tileSpec.width - 2, tileSpec.height - 2);
        }
      }

      outputJpgBlob = await canvasToBlob(sheetCanvas, 'image/jpeg', 0.94);
      const jpegBytes = new Uint8Array(await outputJpgBlob.arrayBuffer());
      const meta = parseJpegMeta(jpegBytes);
      outputPdfBytes = assemblePdfFromJpegs([{ jpegBytes, ...meta }], {
        pageMode: paperKey === 'a4' ? 'a4-portrait' : 'fit-image',
        marginPt: 0
      });

      clearPreview();
      previewUrl = URL.createObjectURL(outputJpgBlob);
      els.previewImg.src = previewUrl;
      els.previewImg.hidden = false;
      els.previewPlaceholder.hidden = true;

      lastFileTag = `${paperKey}-${count}photos`;
      els.statCount.textContent = `${count} photo${count > 1 ? 's' : ''} (${usedCols} × ${usedRows} grid, max ${maxCapacity})`;
      els.statSize.textContent = `${paper.width} × ${paper.height} px • ${formatBytes(outputJpgBlob.size)}`;
      els.dlJpgBtn.disabled = false;
      els.dlPdfBtn.disabled = false;

      if (requestedCopies > maxCapacity) {
        setStatus(`Sheet fits up to ${maxCapacity} photos of this size cleanly on ${paperKey.toUpperCase()}. Generated ${count} copies.`, 'warn');
      } else {
        setStatus(`Print-ready 300 DPI sheet created with ${count} copies.`, 'ok');
      }
    } finally {
      loaded.cleanup();
    }
  } catch (err) {
    setStatus(err?.message || 'Could not generate photo print sheet.', 'err');
  } finally {
    els.buildBtn.disabled = false;
    els.buildBtn.textContent = 'Generate Print Sheet';
  }
}

function init() {
  if (!els.dropzone) return;

  bindDropzone(els.dropzone, els.fileInput, (files) => {
    const imgFile = files.find((f) => f.type.startsWith('image/')) || files[0];
    if (!imgFile) return;
    currentFile = imgFile;
    els.buildBtn.disabled = false;
    generateSheet();
  });

  [els.paperSelect, els.photoSizeSelect, els.copiesSelect, els.cutBorder].forEach((ctrl) => {
    ctrl.addEventListener('change', () => {
      if (currentFile) generateSheet();
    });
  });

  els.buildBtn.addEventListener('click', generateSheet);

  els.dlJpgBtn.addEventListener('click', () => {
    if (!outputJpgBlob) return;
    downloadBytesOrBlob(outputJpgBlob, 'image/jpeg', `passport-sheet-${lastFileTag}.jpg`);
  });

  els.dlPdfBtn.addEventListener('click', () => {
    if (!outputPdfBytes) return;
    downloadBytesOrBlob(outputPdfBytes, 'application/pdf', `passport-sheet-${lastFileTag}.pdf`);
  });
}

init();
