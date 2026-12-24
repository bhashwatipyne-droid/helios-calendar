// The calendar artwork (scenery, mascot, frame, logo, "2027 / Stay Flexible", all 12 months, holidays, footer)
// is the designer's own Illustrator file (Template.ai, rendered at 300 dpi, with her crop marks in the bleed corners), with a transparent
// hole where the user's photo goes: /calendar-2027-v7.webp (lossless). Only the photo is dynamic.
//
// All layout numbers are in output pixels on the full page INCLUDING the 4 mm print bleed:
// 2195 x 2795 px = 7 x 9 in trim (2101 x 2701 px at 300 dpi) + 47 px (4 mm) bleed on every side.

export const YEAR = 2027;
/** Largest photo file we accept; the biggest size tested in Chrome and Safari. Shown on the upload area. */
export const MAX_PHOTO_MB = 150;
export const BLEED = 47;
export const PAGE_W = 2195;
export const PAGE_H = 2795;

// The finished (cut) page. The screen shows only this; the download and the printer's file keep the bleed.
export const TRIM = { x: BLEED, y: BLEED, w: 2101, h: 2701 };

export const COLORS = {
  cream: '#FCFBF1',
  slot: '#F1F1F1',
};

export const ASSETS = {
  overlay: '/calendar-2027-v7.webp', // full-size lossless artwork (~1.8 MB): used only to build the download
  preview: '/calendar-2027-preview-v7.webp', // 1358 px lossy copy (trim area ≈ 1300 px) (~250 KB): what the page shows, so it loads fast
};

// Photo opening in the artwork (4:3, rounded corners). The photo is drawn behind the artwork, so it only
// needs to reach under the frame; PHOTO_UNDERLAP px extra on every side keeps anti-aliased edges clean.
export const HOLE = { x: 433, y: 421, w: 973, h: 730 };

/**
 * Where the photo opening sits in a saved calendar of the given size. Calendars saved before the bleed was
 * added (2101 x 2701, no bleed) have it BLEED px further up and left. Null for any other size.
 */
export function holeFor(w: number, h: number) {
  if (w === PAGE_W && h === PAGE_H) return HOLE;
  if (w === TRIM.w && h === TRIM.h) return { ...HOLE, x: HOLE.x - BLEED, y: HOLE.y - BLEED };
  return null;
}
export const PHOTO_UNDERLAP = 10;

// Percent helpers for the on-screen (HTML) version; positions are relative to the full page.
export const pctX = (px: number) => `${((px / PAGE_W) * 100).toFixed(3)}%`;
export const pctY = (px: number) => `${((px / PAGE_H) * 100).toFixed(3)}%`;

function loadImage(src: string, crossOrigin?: 'anonymous'): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin; // needed so a remote image doesn't taint the canvas
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export { loadImage };

// Sample portrait (AI-generated, not a real person) shown in "Preview sample". Served by Cloudinary, cropped to 5:4 (cover-fit into the 4:3 opening) and optimised.
export const SAMPLE_PHOTO_URL =
  'https://res.cloudinary.com/oubdneg7/image/upload/c_fill,w_1000,h_800,q_auto:good,f_jpg/v1794907690/helios-calendar/sample-photo.jpg';

let samplePhotoPromise: Promise<HTMLImageElement | null> | null = null;

/** Loads the sample portrait once (null if offline — the preview then falls back to the silhouette). */
export function loadSamplePhoto() {
  if (!samplePhotoPromise) {
    samplePhotoPromise = loadImage(SAMPLE_PHOTO_URL, 'anonymous').then((img) => {
      if (!img) samplePhotoPromise = null;
      return img;
    });
  }
  return samplePhotoPromise;
}

let assetsPromise: Promise<{ overlay: HTMLImageElement | null }> | null = null;

/**
 * Fetches + decodes the artwork once. Called when the calendar page opens, so by the time the user
 * clicks Download nothing is left to fetch — even on a slow connection. A failed load is retried next time.
 */
export function preloadCalendarAssets() {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      const overlay = await loadImage(ASSETS.overlay);
      if (!overlay) assetsPromise = null;
      return { overlay };
    })();
  }
  return assetsPromise;
}

/** Draws the full calendar at 2195 x 2795 px (300 dpi, with bleed) and returns the canvas. */
export async function drawCalendar(photo: HTMLImageElement | null, opts: { sample?: boolean } = {}): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const x = canvas.getContext('2d');
  if (!x) throw new Error('Canvas not supported');

  const { overlay } = await preloadCalendarAssets();
  if (!overlay) throw new Error('Calendar artwork failed to load');

  x.fillStyle = COLORS.cream;
  x.fillRect(0, 0, PAGE_W, PAGE_H);

  // Photo (cover-fit into the 4:3 opening, clipped just beyond it so it tucks under the frame)
  const u = PHOTO_UNDERLAP;
  x.fillStyle = COLORS.slot;
  x.fillRect(HOLE.x - u, HOLE.y - u, HOLE.w + 2 * u, HOLE.h + 2 * u);
  x.save();
  x.beginPath();
  x.rect(HOLE.x - u, HOLE.y - u, HOLE.w + 2 * u, HOLE.h + 2 * u);
  x.clip();
  const shown = photo ?? (opts.sample ? await loadSamplePhoto() : null);
  if (shown) {
    const s = Math.max((HOLE.w + 2 * u) / shown.naturalWidth, (HOLE.h + 2 * u) / shown.naturalHeight);
    const dw = shown.naturalWidth * s;
    const dh = shown.naturalHeight * s;
    x.imageSmoothingQuality = 'high';
    x.drawImage(shown, HOLE.x + (HOLE.w - dw) / 2, HOLE.y + (HOLE.h - dh) / 2, dw, dh);
  } else if (opts.sample) {
    x.fillStyle = '#F6D6C4';
    x.fillRect(HOLE.x, HOLE.y, HOLE.w, HOLE.h);
    x.fillStyle = '#C9A592';
    x.beginPath();
    x.arc(HOLE.x + HOLE.w / 2, HOLE.y + 290, 130, 0, Math.PI * 2);
    x.fill();
    x.beginPath();
    x.ellipse(HOLE.x + HOLE.w / 2, HOLE.y + HOLE.h + 80, 320, 330, 0, Math.PI, 0);
    x.fill();
  }
  x.restore();

  // The finished artwork goes on top; its transparent hole shows the photo.
  x.drawImage(overlay, 0, 0, PAGE_W, PAGE_H);
  return canvas;
}
