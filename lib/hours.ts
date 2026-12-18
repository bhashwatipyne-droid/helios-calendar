/**
 * Access cut-offs for the two logins (MFD / ARN and employee). After its moment a login is closed.
 * Default: 7:00 pm IST on 14 Dec 2026. Override with the MFD_CLOSES_AT env var (any ISO time, e.g. 2026-12-15T19:00:00+05:30).
 * Set it far in the future (or remove the check) to reopen. People already logged in get a short grace period
 * so a calendar generated just before the cut-off can still be saved.
 */
const GRACE_MS = 15 * 60 * 1000;

function closesAt(): number {
  const t = Date.parse(process.env.MFD_CLOSES_AT || '2026-12-14T19:00:00+05:30');
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/** New ARN logins are refused from the cut-off on. */
export const mfdLoginClosed = (now = Date.now()) => now >= closesAt();

/** Existing ARN sessions stop (calendar page, saving) a little after the cut-off. */
export const mfdSessionClosed = (now = Date.now()) => now >= closesAt() + GRACE_MS;

/**
 * Employee portal cut-off. Default: 7:30 pm IST on 18 Dec 2026. Override with EMPLOYEE_CLOSES_AT (ISO time); set it far in the future to reopen.
 * Sessions already open get 5 minutes so a calendar generated just before the cut-off can still be saved.
 */
const EMP_GRACE_MS = 5 * 60 * 1000;

function empClosesAt(): number {
  const t = Date.parse(process.env.EMPLOYEE_CLOSES_AT || '2026-12-18T19:30:00+05:30');
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

export const employeeLoginClosed = (now = Date.now()) => now >= empClosesAt();
export const employeeSessionClosed = (now = Date.now()) => now >= empClosesAt() + EMP_GRACE_MS;

/** Is this logged-in id (ARN or EMP-...) past its cut-off? */
export const sessionClosedFor = (id: string, now = Date.now()) => (id.startsWith('EMP-') ? employeeSessionClosed(now) : mfdSessionClosed(now));

export const CLOSED_MESSAGE = 'The Helios 2027 calendar form is no longer accepting responses.';
