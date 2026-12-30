export const SESSION_COOKIE = 'helios_user';

export type LoginKind = 'mfd' | 'employee';

/** ARNs are 4 to 6 digits (some distributors have shorter ones). Stored/displayed as ARN-1234 / ARN-123456, no padding. */
export function normaliseArn(raw: string): string | null {
  const digits = raw.replace(/^\s*ARN[-\s]?/i, '').trim();
  return /^\d{4,6}$/.test(digits) ? `ARN-${digits}` : null;
}

/** Corporate domains allowed on the employee URL (comma-separated env var). */
export function employeeDomains(): string[] {
  return (process.env.EMPLOYEE_EMAIL_DOMAINS || 'helioscapital.in')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

/** Only corporate employee emails. Stored as EMP-<name>_at_<domain> (safe for storage keys). */
export function normaliseEmployeeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  const m = v.match(/^([a-z0-9][a-z0-9._+-]{0,63})@([a-z0-9.-]+\.[a-z]{2,})$/);
  if (!m || m[1].includes('..') || !employeeDomains().includes(m[2])) return null; // ".." isn't valid in an email, and storage keys refuse it
  return `EMP-${m[1]}_at_${m[2]}`;
}

/** Ids that may exist in storage (includes older mobile/short-ARN test files). */
export const STORED_ID_RE = /^(ARN-\d{3,7}|EMP-[a-z0-9._+-]+_at_[a-z0-9.-]+|[6-9]\d{9})$/;

export const isEmployeeId = (id: string) => id.startsWith('EMP-');

/**
 * Employees added by hand whose email isn't known: EMP-<first-last>_at_no-email. The domain can never pass
 * normaliseEmployeeEmail, so nobody can log in as one; the admin shows the name instead of an email.
 */
const NAME_ONLY = /^EMP-[a-z0-9]+(?:-[a-z0-9]+)*_at_no-email$/;
export const isNameOnlyId = (id: string) => NAME_ONLY.test(id);
export function nameOnlyId(name: string): string | null {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return slug ? `EMP-${slug}_at_no-email` : null;
}

/** EMP-<name>_at_<domain> back to the email. The name itself may contain "_at_", a domain can't, so split at the last one. */
export function employeeEmail(id: string): string {
  if (isNameOnlyId(id)) return id.slice(4, id.lastIndexOf('_at_')).split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const at = id.lastIndexOf('_at_');
  return `${id.slice(4, at)}@${id.slice(at + 4)}`;
}

export function displayLabel(id: string): string {
  if (isEmployeeId(id)) return employeeEmail(id);
  return /^\d{10}$/.test(id) ? `+91 ••••••${id.slice(-4)}` : id;
}
