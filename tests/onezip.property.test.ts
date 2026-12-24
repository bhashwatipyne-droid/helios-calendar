import { describe, it, expect, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { saveOneZip } from '@/app/admin/zips';

describe('saveOneZip', () => {
  it('writes a valid zip', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string, o?: { body?: string }) => {
      if (u === '/api/admin/sign') return { ok: true, json: async () => ({ urls: (JSON.parse(o!.body!).keys as string[]).map((key) => ({ key, url: `http://x/${key}` })) }) };
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(`data-of-${u}`).buffer };
    }));
    const chunks: Uint8Array[] = [];
    const sink = { createWritable: async () => ({ write: async (d: BlobPart) => { chunks.push(d instanceof ArrayBuffer ? new Uint8Array(d) : (d as Uint8Array)); }, close: async () => {} }) };
    const entries = Array.from({ length: 120 }, (_, i) => ({ key: `k${i}.jpg`, path: `RM ${i % 3}/City/RM ${i % 3}_Dealer_ARN-${i}.jpg` }));
    await saveOneZip(sink, entries, () => {});
    writeFileSync('/tmp/onezip.zip', Buffer.concat(chunks));
    expect(chunks.length).toBeGreaterThan(0);
  });
});
