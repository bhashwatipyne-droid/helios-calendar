/**
 * Entries kept out of the admin pages, so they can't be browsed or downloaded there. The files and
 * database rows stay. Hiding is by id, so a re-saved calendar stays hidden until its id is removed here.
 */
// Test logins: hidden everywhere, including the Hidden calendars tab.
const TEST = new Set([
  'EMP-abc_at_helioscapital.in', 'EMP-aaa_at_helioscapital.in', 'EMP-uhn_at_helioscapital.in',
]);

// Real entries held back for a discrepancy: listed in the Hidden calendars tab.
const DISCREPANCY = new Set([
  'ARN-18523', 'ARN-135009', 'ARN-181278', 'ARN-184140', 'ARN-322929',
  // Possible test or wrong uploads, not yet cleared by the client
  'ARN-132324', 'ARN-52475',
  // Second upload by the same person: the client wants only sosthab_laik printed
  'EMP-sosthab.laik_at_helioscapital.in',
]);

// Held back earlier, then cleared by the client for printing: listed only in the Unhidden tab.
const CLEARED = new Set([
  'EMP-sushmita_gottupulla_at_helioscapital.in', 'EMP-sosthab_laik_at_helioscapital.in',
  'ARN-87690', 'ARN-92847', 'ARN-296419', 'ARN-158345', 'ARN-67682',
  'ARN-253274', 'ARN-167863', 'ARN-328006', 'ARN-315480', 'ARN-9539',
]);

const norm = (id: string) => id.replace(/^ARN-0+/, 'ARN-');
export const isDiscrepancy = (id: string) => DISCREPANCY.has(norm(id));
export const isHidden = (id: string) => TEST.has(norm(id)) || DISCREPANCY.has(norm(id));
export const isCleared = (id: string) => CLEARED.has(norm(id));
