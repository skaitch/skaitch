/** Rasterize one page of a PDF so it can be used as a storey plan image. */
export const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/** Longest side of the rendered page, in pixels: sharp enough to trace walls. */
export const PDF_RENDER_MAX_SIDE = 4000;
/**
 * Largest PNG kept for a plan. The plan is stored inline as base64 and sent whole by server-side tools
 * (get_storey_floorplan), whose results are limited to 4 MB: above this, the page is rendered smaller.
 */
export const PDF_PLAN_MAX_BYTES = 2_000_000;

export interface PdfRaster {
  blob: Blob;
  pageCount: number;
  /** Paper millimetres per rendered pixel, from the PDF page size. */
  paperMmPerPx: number;
  /** Scale denominator found in the page text (e.g. 100 for "1/100"), if any. */
  detectedScale?: number;
}

/** Common drawing scales, as denominators. */
export const PLAN_SCALES = [1, 5, 10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000];

/** Finds a drawing scale such as "1/100", "1:50" or "ECH. 1/200" in text; the most frequent one wins. */
export function detectPlanScale(text: string): number | undefined {
  const counts = new Map<number, number>();
  for (const m of text.matchAll(/(?:^|[^\d.,])1\s*[:/]\s*(\d{1,4})(?![\d.,/])/g)) {
    const d = Number(m[1]);
    if (PLAN_SCALES.includes(d) && d > 1) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Metres per image pixel for a plan drawn at 1:denominator. */
export const pdfPlanScale = (paperMmPerPx: number, denominator: number) => paperMmPerPx * denominator / 1000;

export async function rasterizePdfPage(file: File, pageNumber = 1): Promise<PdfRaster> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages));
    const base = page.getViewport({ scale: 1 });
    let scale = Math.min(PDF_RENDER_MAX_SIDE / Math.max(base.width, base.height), 300 / 72 * 2);
    let blob: Blob;
    for (;;) {
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      // White background: PDFs are transparent by default and plans are drawn for paper.
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Canvas export failed')), 'image/png'));
      if (blob.size <= PDF_PLAN_MAX_BYTES || Math.max(canvas.width, canvas.height) <= 1500) break;
      // PNG size grows roughly with the pixel count.
      scale *= Math.max(0.5, Math.min(0.9, Math.sqrt(PDF_PLAN_MAX_BYTES / blob.size) * 0.95));
    }
    let detectedScale: number | undefined;
    try {
      const text = await page.getTextContent();
      detectedScale = detectPlanScale(text.items.map(i => 'str' in i ? i.str : '').join(' '));
    } catch { /* text is optional */ }
    // One PDF unit is 1/72 inch on paper.
    return { blob, pageCount: doc.numPages, paperMmPerPx: 25.4 / 72 / scale, detectedScale };
  } finally {
    void doc.cleanup();
  }
}
