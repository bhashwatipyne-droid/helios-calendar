// The calendar artwork (scenery, mascot, frame, logo, "2027 / Stay Flexible", all 12 months, holidays, footer)
// is the finished design from Helios_Calender_2027_V7.ai, flattened into ONE transparent image with a
// hole where the user's photo goes: /calendar-2027.webp. Only the photo is dynamic.
//
// All layout numbers are in output pixels: 2195 x 2796 px = 7 x 9 in trim at 300 dpi + 0.1575 in bleed.
// The design file has no bleed, so the outer edge pixels were extended to fill the bleed area.

export const YEAR = 2027;
export const PAGE_W = 2195;
export const PAGE_H = 2796;

// Trim box inside the page (what the customer sees on screen). Bleed = 47 px left/right, 48 px top/bottom.
export const TRIM = { x: 47, y: 48, w: 2100, h: 2700 };

export const COLORS = {
  cream: '#FCFBF1',
  slot: '#F1F1F1',
};

export const ASSETS = {
  overlay: '/calendar-2027.webp',
};

// Photo opening in the artwork (4:3, rounded corners). The photo is drawn behind the artwork, so it only
// needs to reach under the frame; PHOTO_UNDERLAP px extra on every side keeps anti-aliased edges clean.
export const HOLE = { x: 433, y: 422, w: 972, h: 730 };
export const PHOTO_UNDERLAP = 10;

// Percent helpers for the on-screen (HTML) version; positions are relative to the full page incl. bleed.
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

/** Draws the full calendar at 2195 x 2796 px (300 dpi incl. bleed) and returns the canvas. */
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
