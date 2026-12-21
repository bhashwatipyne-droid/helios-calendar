// Cloudflare D1 over its REST API (the app runs on Vercel, so no Worker binding).
// Needs: R2_ACCOUNT_ID (same Cloudflare account), D1_DATABASE_ID, CF_API_TOKEN (D1 Edit).
type Stmt = { sql: string; params?: (string | number | null)[] };

export function d1Configured() {
  return !!(process.env.R2_ACCOUNT_ID && process.env.D1_DATABASE_ID && process.env.CF_API_TOKEN);
}

export async function d1Batch(batch: Stmt[]): Promise<void> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.R2_ACCOUNT_ID}/d1/database/${process.env.D1_DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ batch }),
  });
  const j = (await res.json().catch(() => null)) as { success?: boolean; errors?: { message: string }[] } | null;
  if (!res.ok || !j?.success) throw new Error(`D1 HTTP ${res.status}: ${j?.errors?.map((e) => e.message).join('; ') || 'unknown'}`);
}
