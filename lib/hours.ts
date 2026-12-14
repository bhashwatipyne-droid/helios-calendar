/**
 * MFD (ARN) access cut-off. After this moment the ARN login is closed; employees are not affected.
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

export const CLOSED_MESSAGE = 'The Helios 2027 calendar form is no longer accepting responses.';
