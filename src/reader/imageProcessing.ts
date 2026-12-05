// Page image processing for "Crop borders", "Split wide pages" and "Rotate wide pages to fit".
// Pages come from the manga:// protocol with CORS allowed, so a crossOrigin image can be read.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One piece of a page to draw: a source rectangle and a quarter-turn rotation. */
export interface Part {
  rect: Rect;
  rotate: 0 | 90 | -90;
}

const SAMPLE = 320;

/**
 * Finds the content box inside uniform white or black margins (like Mihon's border cropping):
 * rows and columns are trimmed while nearly all their pixels match the margin colour.
 */
export function findContentRect(img: HTMLImageElement): Rect {
  const full = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  const scale = Math.min(1, SAMPLE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return full;
  ctx.drawImage(img, 0, 0, w, h);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return full; // tainted (no CORS): leave the page as it is
  }
  const lum = (i: number) => (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  const at = (x: number, y: number) => lum((y * w + x) * 4);
  // Margin colour from the corners: white or black pages only, as Mihon does.
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const avg = corners.reduce((a, b) => a + b, 0) / 4;
  const white = avg > 200;
  const black = avg < 55;
  if (!white && !black) return full;
  const isMargin = (v: number) => (white ? v > 225 : v < 30);
  const rowClear = (y: number, x0: number, x1: number) => {
    let bad = 0;
    for (let x = x0; x < x1; x++) if (!isMargin(at(x, y)) && ++bad > (x1 - x0) * 0.005 + 1) return false;
    return true;
  };
  const colClear = (x: number, y0: number, y1: number) => {
    let bad = 0;
    for (let y = y0; y < y1; y++) if (!isMargin(at(x, y)) && ++bad > (y1 - y0) * 0.005 + 1) return false;
    return true;
  };
  let top = 0;
  while (top < h - 1 && rowClear(top, 0, w)) top++;
  let bottom = h - 1;
  while (bottom > top && rowClear(bottom, 0, w)) bottom--;
  let left = 0;
  while (left < w - 1 && colClear(left, top, bottom + 1)) left++;
  let right = w - 1;
  while (right > left && colClear(right, top, bottom + 1)) right--;
  // A blank or nearly blank page: keep it whole.
  if (right - left < w * 0.1 || bottom - top < h * 0.1) return full;
  // A little breathing room, then back to full-resolution pixels.
  const pad = 1;
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  right = Math.min(w - 1, right + pad);
  bottom = Math.min(h - 1, bottom + pad);
  const x = Math.floor(left / scale);
  const y = Math.floor(top / scale);
  return {
    x,
    y,
    w: Math.min(img.naturalWidth - x, Math.ceil((right + 1) / scale) - x),
    h: Math.min(img.naturalHeight - y, Math.ceil((bottom + 1) / scale) - y),
  };
}

export interface ProcessOptions {
  crop: boolean;
  split: boolean;
  splitInvert: boolean;
  rotate: boolean;
  rotateInvert: boolean;
  /** Right-to-left reading: a split page shows its right half first. */
  rtl: boolean;
}

/** The pieces a page is shown as, in reading order; null when it is shown as is. */
export function pageParts(img: HTMLImageElement, o: ProcessOptions): Part[] | null {
  const rect = o.crop ? findContentRect(img) : { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  const wide = rect.w > rect.h;
  const cropped = rect.w !== img.naturalWidth || rect.h !== img.naturalHeight;
  if (wide && o.split) {
    const half = Math.floor(rect.w / 2);
    const left: Part = { rect: { x: rect.x, y: rect.y, w: half, h: rect.h }, rotate: 0 };
    const right: Part = { rect: { x: rect.x + half, y: rect.y, w: rect.w - half, h: rect.h }, rotate: 0 };
    return o.rtl !== o.splitInvert ? [right, left] : [left, right];
  }
  if (wide && o.rotate) return [{ rect, rotate: o.rotateInvert ? -90 : 90 }];
  return cropped ? [{ rect, rotate: 0 }] : null;
}

/** Draws one part into a canvas at full resolution. */
export function drawPart(canvas: HTMLCanvasElement, img: HTMLImageElement, part: Part) {
  const { rect, rotate } = part;
  const turned = rotate !== 0;
  canvas.width = turned ? rect.h : rect.w;
  canvas.height = turned ? rect.w : rect.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  if (rotate === 90) {
    ctx.translate(canvas.width, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotate === -90) {
    ctx.translate(0, canvas.height);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
  ctx.restore();
}
