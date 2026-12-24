import sharp from 'sharp';

/** Small preview of a big calendar JPEG (≈3.5 MB → a few dozen KB) for the admin grid. */
export async function makeThumb(input: Buffer, width = 520): Promise<Buffer> {
  return sharp(input, { failOn: 'none' }).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 74 }).toBuffer();
}
