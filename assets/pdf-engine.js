/**
 * Zero-dependency browser PDF generator using raw JPEG (/DCTDecode) streams.
 * Produces standard PDF 1.4 documents within a target file-size budget.
 */

import { loadImageFile, renderResizedCanvas, findBestQualityBlob } from './image-engine.js';

const encoder = new TextEncoder();

/**
 * Inspects SOF0/SOF1/SOF2 markers in JPEG bytes to detect exact pixel dimensions and color components.
 */
export function parseJpegMeta(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Encoded image is not a valid JPEG stream.');
  }

  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1];
    offset += 2;

    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }

    if (offset + 2 > bytes.length) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];

    // Start of Frame markers (baseline / extended / progressive)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const components = bytes[offset + 7];
      const colorSpace =
        components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      return { width, height, colorSpace };
    }

    offset += segLen;
  }

  throw new Error('Could not read JPEG frame header.');
}

/**
 * Assembles an array of JPEG byte buffers into a valid PDF 1.4 Uint8Array.
 */
export function assemblePdfFromJpegs(pages, options = {}) {
  const { pageMode = 'a4-auto', marginPt = 24 } = options;

  const chunks = [];
  let cursor = 0;
  const pushBytes = (uint8) => {
    chunks.push(uint8);
    cursor += uint8.byteLength;
  };
  const pushStr = (str) => pushBytes(encoder.encode(str));

  // PDF 1.4 header + binary marker comment
  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets = [0]; // index 0 unused (object 0 is free head)

  const startObj = (objNum) => {
    offsets[objNum] = cursor;
    pushStr(`${objNum} 0 obj\n`);
  };

  const pageCount = pages.length;
  const pageObjIds = [];
  for (let i = 0; i < pageCount; i++) {
    pageObjIds.push(3 + i * 3);
  }

  // 1: Catalog
  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages tree
  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  for (let i = 0; i < pageCount; i++) {
    const pageObj = 3 + i * 3;
    const contentObj = pageObj + 1;
    const imgObj = pageObj + 2;
    const { jpegBytes, width, height, colorSpace } = pages[i];

    let pageW = 595.28; // A4 portrait width (pt)
    let pageH = 841.89; // A4 portrait height (pt)

    if (pageMode === 'a4-auto' && width > height * 1.1) {
      pageW = 841.89;
      pageH = 595.28;
    } else if (pageMode === 'fit-image') {
      const maxEdge = 841.89;
      const scale = Math.min(maxEdge / width, maxEdge / height, 1);
      pageW = Math.max(72, Math.round(width * scale));
      pageH = Math.max(72, Math.round(height * scale));
    }

    const activeMargin = pageMode === 'fit-image' ? 0 : marginPt;
    const availW = Math.max(20, pageW - activeMargin * 2);
    const availH = Math.max(20, pageH - activeMargin * 2);
    const drawScale = Math.min(availW / width, availH / height);
    const drawW = (width * drawScale).toFixed(2);
    const drawH = (height * drawScale).toFixed(2);
    const drawX = ((pageW - width * drawScale) / 2).toFixed(2);
    const drawY = ((pageH - height * drawScale) / 2).toFixed(2);

    const contentStream = `q\n${drawW} 0 0 ${drawH} ${drawX} ${drawY} cm\n/Im0 Do\nQ\n`;

    startObj(pageObj);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );

    startObj(contentObj);
    pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

    startObj(imgObj);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const xrefOffset = cursor;
  const totalObjects = 2 + pageCount * 3 + 1;
  pushStr(`xref\n0 ${totalObjects}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < totalObjects; i++) {
    const offStr = String(offsets[i]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(cursor);
  let writePos = 0;
  for (const chunk of chunks) {
    out.set(chunk, writePos);
    writePos += chunk.byteLength;
  }
  return out;
}

async function encodeImageForBudget(file, maxEdgePx, maxBytesPerPage) {
  const loaded = await loadImageFile(file);
  try {
    const scale = Math.min(1, maxEdgePx / Math.max(loaded.width, loaded.height));
    let w = Math.max(80, Math.round(loaded.width * scale));
    let h = Math.max(80, Math.round(loaded.height * scale));

    let canvas = renderResizedCanvas({
      source: loaded.source,
      srcWidth: loaded.width,
      srcHeight: loaded.height,
      targetWidth: w,
      targetHeight: h,
      fitMode: 'stretch'
    });

    let { blob } = await findBestQualityBlob(canvas, 'image/jpeg', 0, maxBytesPerPage);

    for (let step = 0; step < 6 && blob.size > maxBytesPerPage; step++) {
      w = Math.max(120, Math.round(w * 0.82));
      h = Math.max(120, Math.round(h * 0.82));
      canvas = renderResizedCanvas({
        source: loaded.source,
        srcWidth: loaded.width,
        srcHeight: loaded.height,
        targetWidth: w,
        targetHeight: h,
        fitMode: 'stretch'
      });
      ({ blob } = await findBestQualityBlob(canvas, 'image/jpeg', 0, maxBytesPerPage));
    }

    const jpegBytes = new Uint8Array(await blob.arrayBuffer());
    const meta = parseJpegMeta(jpegBytes);
    return {
      jpegBytes,
      width: meta.width,
      height: meta.height,
      colorSpace: meta.colorSpace
    };
  } finally {
    loaded.cleanup();
  }
}

/**
 * Converts multiple image files into a single PDF under maxTotalKB.
 */
export async function buildPdfFromImages(files, options = {}) {
  if (!files || files.length === 0) {
    throw new Error('Select at least one image to convert.');
  }

  const { maxTotalKB = 250, pageMode = 'a4-auto', maxEdgePx = 1650 } = options;
  const maxTotalBytes = Math.max(20 * 1024, Math.round(maxTotalKB * 1024));
  const estimatedOverhead = 650 + files.length * 420;
  const availableImageBytes = Math.max(12 * 1024 * files.length, maxTotalBytes - estimatedOverhead);
  const initialPerPageBudget = Math.floor(availableImageBytes / files.length);

  let pages = [];
  for (const file of files) {
    pages.push(await encodeImageForBudget(file, maxEdgePx, initialPerPageBudget));
  }

  let pdfBytes = assemblePdfFromJpegs(pages, { pageMode });

  // Single tightening pass if PDF overhead pushed total slightly above limit
  if (pdfBytes.byteLength > maxTotalBytes) {
    const ratio = (maxTotalBytes - estimatedOverhead) / Math.max(1, pdfBytes.byteLength - estimatedOverhead);
    const tighterBudget = Math.max(8 * 1024, Math.floor(initialPerPageBudget * Math.max(0.55, ratio * 0.94)));
    pages = [];
    for (const file of files) {
      pages.push(await encodeImageForBudget(file, Math.round(maxEdgePx * 0.85), tighterBudget));
    }
    pdfBytes = assemblePdfFromJpegs(pages, { pageMode });
  }

  return {
    blob: new Blob([pdfBytes], { type: 'application/pdf' }),
    sizeBytes: pdfBytes.byteLength,
    pageCount: pages.length,
    metTarget: pdfBytes.byteLength <= maxTotalBytes
  };
}
