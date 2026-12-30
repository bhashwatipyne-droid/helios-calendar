import { nameOnlyId, normaliseEmployeeEmail } from '@/lib/auth';
/** The calendar's photo is a 4:3 picture; a person's file is cut to that shape here. */
export const CROP_ASPECT = 4 / 3;
/** Widest stored photo (same cap as photoToJpeg). */
export const CROP_MAX_W = 2480;
/** The photo opening is 973 px wide at 300 dpi; narrower than this prints soft. */
export const MIN_SHARP_W = 973;

export type CropRect = { x: number; y: number; w: number; h: number };

/**
 * The 4:3 window cut from a w x h picture. zoom >= 1 shrinks the window (zoom 1 is the biggest one that fits);
 * px / py (0..1) slide it across the leftover room. Always inside the picture, always 4:3.
 */
export function cropRect(natW: number, natH: number, zoom: number, px: number, py: number): CropRect {
  const z = Math.min(Math.max(zoom, 1), 8);
  const baseW = natW / natH >= CROP_ASPECT ? natH * CROP_ASPECT : natW;
  const w = baseW / z;
  const h = w / CROP_ASPECT;
  const cl = (v: number) => Math.min(Math.max(v, 0), 1);
  return { x: (natW - w) * cl(px), y: (natH - h) * cl(py), w, h };
}

/** Where a person's face usually is: portraits start near the top, landscapes in the middle. */
export const defaultPy = (natW: number, natH: number) => (natH > natW ? 0.2 : 0.5);

/** The ARN in a file name ("ARN-122765 (2).jpeg", "arn 25839.jpg", "ARN_039409.png") as the id the system uses, or ''. */
export function arnFromFileName(name: string): string {
  const m = name.match(/ARN[\s_-]*0*([1-9]\d{2,7})(?!\d)/i);
  return m ? `ARN-${m[1]}` : '';
}

/** The id for a photo file: an ARN in the name, else a corporate email in the name ("vedika_dhuri@helioscapital.in.jpg") as EMP-<name>_at_<domain>, or ''. */
export function idFromFileName(name: string): string {
  const arn = arnFromFileName(name);
  if (arn) return arn;
  const m = name.match(/[A-Za-z0-9][A-Za-z0-9._+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (!m) {
    // No email known: "Employee - Ashutosh M.jpg" is filed under the name alone.
    const n = name.match(/^Employee\s*[-_]\s*(.+?)(?:\s*\(\d+\))?\.(?:jpe?g|png|webp|heic)$/i);
    return (n && nameOnlyId(n[1])) || '';
  }
  const trimmed = m[0].replace(/(\.(jpe?g|png|webp|heic))+$/i, '');
  return normaliseEmployeeEmail(trimmed) ?? '';
}
