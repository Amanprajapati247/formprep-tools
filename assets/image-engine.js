/**
 * Client-side image resizing and exact-KB compression engine.
 * Runs 100% inside the browser using HTMLCanvasElement.
 */

export const PRESETS = [
  {
    id: 'passport-std',
    label: 'Passport Photo (200 x 230 px, 20-50 KB)',
    width: 200,
    height: 230,
    minKB: 20,
    maxKB: 50,
    fitMode: 'cover',
    format: 'image/jpeg',
    note: 'Common portal size for exam and application profile photos.'
  },
  {
    id: 'passport-35x45',
    label: '3.5 x 4.5 cm Photo (275 x 354 px, 20-100 KB)',
    width: 275,
    height: 354,
    minKB: 20,
    maxKB: 100,
    fitMode: 'cover',
    format: 'image/jpeg',
    note: 'Standard 3.5 x 4.5 cm ratio at 200 DPI.'
  },
  {
    id: 'signature-std',
    label: 'Signature Strip (140 x 60 px, 10-20 KB)',
    width: 140,
    height: 60,
    minKB: 10,
    maxKB: 20,
    fitMode: 'contain',
    format: 'image/jpeg',
    note: 'Preserves full signature width on a clean white background.'
  },
  {
    id: 'signature-wide',
    label: 'Wide Signature (300 x 100 px, 10-50 KB)',
    width: 300,
    height: 100,
    minKB: 10,
    maxKB: 50,
    fitMode: 'contain',
    format: 'image/jpeg',
    note: 'Crisper signature size when portals allow up to 50 KB.'
  },
  {
    id: 'square-id',
    label: 'Square ID / Thumb (300 x 300 px, 15-50 KB)',
    width: 300,
    height: 300,
    minKB: 15,
    maxKB: 50,
    fitMode: 'cover',
    format: 'image/jpeg',
    note: 'Balanced square photo for ID badges and job portals.'
  },
  {
    id: 'doc-a4',
    label: 'Document Scan Page (1240 x 1754 px, <= 200 KB)',
    width: 1240,
    height: 1754,
    minKB: 0,
    maxKB: 200,
    fitMode: 'contain',
    format: 'image/jpeg',
    note: 'A4-proportioned page at ~150 DPI for readable certificates.'
  },
  {
    id: 'custom',
    label: 'Custom Size & Target KB',
    width: 400,
    height: 400,
    minKB: 0,
    maxKB: 50,
    fitMode: 'contain',
    format: 'image/jpeg',
    note: 'Set any width, height, and file size target manually.'
  }
];

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB (${bytes.toLocaleString()} bytes)`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB (${bytes.toLocaleString()} bytes)`;
}

export async function loadImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close()
      };
    } catch {
      // Fall back to HTMLImageElement for browsers/edge cases without orientation support
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url)
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode this image file. Try a standard JPG, PNG, or WebP.'));
    };
    img.src = url;
  });
}

export function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser could not export image as ${mimeType}.`));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

function drawFittedTextLine(ctx, text, centerX, y, maxWidth, startSize, minSize, fontWeight = '600') {
  let size = startSize;
  while (size > minSize) {
    ctx.font = `${fontWeight} ${size}px system-ui, -apple-system, Segoe UI, sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = `${fontWeight} ${size}px system-ui, -apple-system, Segoe UI, sans-serif`;
  ctx.fillText(text, centerX, y);
}

/**
 * Renders an image onto a canvas with fitMode ('cover' | 'contain' | 'stretch')
 * and an optional name/date white label strip at the bottom.
 */
export function renderResizedCanvas({
  source,
  srcWidth,
  srcHeight,
  targetWidth,
  targetHeight,
  fitMode = 'cover',
  bgColor = '#ffffff',
  nameDateStrip = null
}) {
  const w = Math.max(1, Math.round(targetWidth));
  const h = Math.max(1, Math.round(targetHeight));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const hasStrip = Boolean(
    nameDateStrip &&
      nameDateStrip.enabled &&
      (nameDateStrip.name?.trim() || nameDateStrip.date?.trim())
  );

  const stripHeight = hasStrip ? Math.max(24, Math.min(Math.round(h * 0.2), 72)) : 0;
  const photoHeight = Math.max(1, h - stripHeight);

  if (fitMode === 'stretch') {
    ctx.drawImage(source, 0, 0, w, photoHeight);
  } else {
    const srcRatio = srcWidth / srcHeight;
    const dstRatio = w / photoHeight;
    let drawW = w;
    let drawH = photoHeight;
    let offsetX = 0;
    let offsetY = 0;

    if (fitMode === 'cover') {
      if (srcRatio > dstRatio) {
        drawH = photoHeight;
        drawW = photoHeight * srcRatio;
        offsetX = (w - drawW) / 2;
      } else {
        drawW = w;
        drawH = w / srcRatio;
        // Slight upper bias keeps heads/faces framed cleanly in portrait crops
        offsetY = (photoHeight - drawH) * 0.25;
      }
    } else {
      // 'contain'
      if (srcRatio > dstRatio) {
        drawW = w;
        drawH = w / srcRatio;
        offsetY = (photoHeight - drawH) / 2;
      } else {
        drawH = photoHeight;
        drawW = photoHeight * srcRatio;
        offsetX = (w - drawW) / 2;
      }
    }

    ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
  }

  if (hasStrip) {
    const yStart = photoHeight;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, yStart, w, stripHeight);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yStart + 0.5);
    ctx.lineTo(w, yStart + 0.5);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const name = (nameDateStrip.name || '').trim();
    const date = (nameDateStrip.date || '').trim();
    const maxTextWidth = Math.max(20, w - 12);
    const baseSize = Math.max(9, Math.round(stripHeight * 0.34));

    if (name && date) {
      drawFittedTextLine(ctx, name, w / 2, yStart + stripHeight * 0.34, maxTextWidth, baseSize, 7, '700');
      drawFittedTextLine(ctx, date, w / 2, yStart + stripHeight * 0.72, maxTextWidth, Math.max(8, baseSize - 1), 7, '500');
    } else {
      const singleLine = name || date;
      drawFittedTextLine(ctx, singleLine, w / 2, yStart + stripHeight * 0.52, maxTextWidth, baseSize + 1, 7, '700');
    }
  }

  return canvas;
}

/**
 * Binary-searches JPEG/WebP quality to find the sharpest output under maxBytes,
 * aiming above minBytes when specified.
 */
export async function findBestQualityBlob(canvas, mimeType, minBytes, maxBytes) {
  if (mimeType === 'image/png') {
    const blob = await canvasToBlob(canvas, 'image/png');
    return { blob, quality: 1 };
  }

  // Try highest natural quality first in case the image is already compact
  const maxQBlob = await canvasToBlob(canvas, mimeType, 0.98);
  if (maxQBlob.size <= maxBytes) {
    if (minBytes > 0 && maxQBlob.size < minBytes) {
      const fullQBlob = await canvasToBlob(canvas, mimeType, 1.0);
      return { blob: fullQBlob, quality: 1.0 };
    }
    return { blob: maxQBlob, quality: 0.98 };
  }

  let low = 0.06;
  let high = 0.98;
  let bestUnder = null;
  let bestUnderQ = low;

  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    const blob = await canvasToBlob(canvas, mimeType, mid);
    if (blob.size <= maxBytes) {
      bestUnder = blob;
      bestUnderQ = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  if (bestUnder) {
    return { blob: bestUnder, quality: bestUnderQ };
  }

  const minQBlob = await canvasToBlob(canvas, mimeType, 0.05);
  return { blob: minQBlob, quality: 0.05 };
}

/**
 * Resolves output dimensions and produces an optimized blob targeting [minKB, maxKB].
 */
export async function processImageToTarget(file, options) {
  const {
    targetWidth,
    targetHeight,
    lockAspect = false,
    fitMode = 'cover',
    minKB = 0,
    maxKB = 50,
    mimeType = 'image/jpeg',
    allowAutoScale = true,
    nameDateStrip = null
  } = options;

  const loaded = await loadImageFile(file);
  try {
    let outW = Math.max(1, Math.round(targetWidth || loaded.width));
    let outH = Math.max(1, Math.round(targetHeight || loaded.height));

    if (lockAspect && targetWidth && !targetHeight) {
      outH = Math.max(1, Math.round((loaded.height / loaded.width) * outW));
    } else if (lockAspect && targetHeight && !targetWidth) {
      outW = Math.max(1, Math.round((loaded.width / loaded.height) * outH));
    }

    const minBytes = Math.max(0, Math.round(minKB * 1024));
    const maxBytes = Math.max(1024, Math.round(maxKB * 1024));

    let attemptW = outW;
    let attemptH = outH;
    let canvas = renderResizedCanvas({
      source: loaded.source,
      srcWidth: loaded.width,
      srcHeight: loaded.height,
      targetWidth: attemptW,
      targetHeight: attemptH,
      fitMode,
      nameDateStrip
    });

    let { blob, quality } = await findBestQualityBlob(canvas, mimeType, minBytes, maxBytes);
    let scaledDown = false;

    // If still above maxBytes (common with PNG or very large dimensions), downscale gently if allowed
    if (allowAutoScale && blob.size > maxBytes) {
      for (let step = 0; step < 8 && blob.size > maxBytes; step++) {
        const nextW = Math.max(40, Math.round(attemptW * 0.84));
        const nextH = Math.max(40, Math.round(attemptH * 0.84));
        if (nextW === attemptW && nextH === attemptH) break;
        attemptW = nextW;
        attemptH = nextH;
        scaledDown = true;

        canvas = renderResizedCanvas({
          source: loaded.source,
          srcWidth: loaded.width,
          srcHeight: loaded.height,
          targetWidth: attemptW,
          targetHeight: attemptH,
          fitMode,
          nameDateStrip
        });
        ({ blob, quality } = await findBestQualityBlob(canvas, mimeType, minBytes, maxBytes));
      }
    }

    // If below minBytes and auto-scale is allowed, gentle upscale can raise JPEG size naturally
    if (allowAutoScale && minBytes > 0 && blob.size < minBytes && mimeType !== 'image/png') {
      for (let step = 0; step < 4 && blob.size < minBytes; step++) {
        const nextW = Math.min(2000, Math.round(attemptW * 1.25));
        const nextH = Math.min(2000, Math.round(attemptH * 1.25));
        if (nextW === attemptW && nextH === attemptH) break;

        const testCanvas = renderResizedCanvas({
          source: loaded.source,
          srcWidth: loaded.width,
          srcHeight: loaded.height,
          targetWidth: nextW,
          targetHeight: nextH,
          fitMode,
          nameDateStrip
        });
        const candidate = await findBestQualityBlob(testCanvas, mimeType, minBytes, maxBytes);
        if (candidate.blob.size <= maxBytes) {
          attemptW = nextW;
          attemptH = nextH;
          blob = candidate.blob;
          quality = candidate.quality;
        } else {
          break;
        }
      }
    }

    const metMin = minBytes <= 0 || blob.size >= minBytes;
    const metMax = blob.size <= maxBytes;
    let note = 'Ready to download — fits your size limits.';

    if (!metMax) {
      note =
        mimeType === 'image/png'
          ? 'PNG is lossless and stayed over the limit. Switch output format to JPG or allow auto-resize.'
          : 'Output stayed slightly above Max KB at locked dimensions. Lower dimensions or enable Auto-Scale.';
    } else if (!metMin) {
      note =
        'Image is very simple (for example, a light signature), so even high quality stays below Min KB. Increase dimensions slightly if the portal rejects it.';
    } else if (scaledDown) {
      note = `Dimensions were automatically scaled to ${attemptW} x ${attemptH} px to fit under ${maxKB} KB.`;
    }

    return {
      blob,
      width: attemptW,
      height: attemptH,
      originalWidth: loaded.width,
      originalHeight: loaded.height,
      sizeBytes: blob.size,
      qualityUsed: quality,
      mimeType,
      metMin,
      metMax,
      note
    };
  } finally {
    loaded.cleanup();
  }
}
